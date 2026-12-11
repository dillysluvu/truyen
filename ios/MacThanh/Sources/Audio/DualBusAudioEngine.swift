import AVFoundation
import Foundation

public enum DualBusAudioError: LocalizedError, Sendable {
    case invalidAudioData
    case engineStartFailed(String)
    case audioFileLoadFailed(String)
    case audioConversionFailed(String)
    case playbackInterrupted

    public var errorDescription: String? {
        switch self {
        case .invalidAudioData:
            return "Dữ liệu âm thanh không hợp lệ hoặc bị rỗng."
        case .engineStartFailed(let detail):
            return "Không thể khởi động bộ phát âm thanh: \(detail)"
        case .audioFileLoadFailed(let detail):
            return "Không thể đọc tệp âm thanh: \(detail)"
        case .audioConversionFailed(let detail):
            return "Không thể chuyển đổi định dạng âm thanh: \(detail)"
        case .playbackInterrupted:
            return "Phát âm thanh bị gián đoạn."
        }
    }
}

/// Result of a scheduled speech audio buffer/file playback.
public enum ScheduledSpeechOutcome: Sendable, Equatable {
    case completed
    case cancelled
}

/// Configures `AVAudioSession` (`.playback`, `.spokenAudio`) and manages the dual-bus
/// `AVAudioEngine` audio graph:
/// - Speech bus: `AVAudioPlayerNode` -> `AVAudioUnitTimePitch` (overlap 24, bit-exact bypass at 1.0x)
///   -> 3-band Studio Audiobook `AVAudioUnitEQ` -> `mainMixerNode`
///   using canonical 44.1 kHz stereo float32 PCM with 12ms cosine micro-fades.
/// - Ambient bus: `ProceduralAmbientEngine` -> `mainMixerNode` (with automatic ducking)
@MainActor
public final class DualBusAudioEngine {
    public nonisolated static let duckedAmbientFactor: Double = 0.42
    public nonisolated static let normalAmbientFactor: Double = 1.0
    public nonisolated static let canonicalSampleRate: Double = 44_100
    public nonisolated static let canonicalChannelCount: AVAudioChannelCount = 2
    public nonisolated static let microFadeDurationSeconds: Double = 0.012
    public nonisolated static let preferredTimePitchOverlap: Float = 24.0

    public nonisolated static func makeCanonicalSpeechFormat() -> AVAudioFormat {
        AVAudioFormat(standardFormatWithSampleRate: canonicalSampleRate, channels: canonicalChannelCount)!
    }

    public var onInterruptionBegan: (() -> Void)?
    public var onInterruptionEnded: ((_ shouldResume: Bool) -> Void)?
    public var onRouteChangedPause: (() -> Void)?
    public var onEngineConfigurationChanged: (() -> Void)?

    public let studioEQUnit = AVAudioUnitEQ(numberOfBands: 3)

    private let engine = AVAudioEngine()
    private let speechPlayerNode = AVAudioPlayerNode()
    private let timePitchUnit = AVAudioUnitTimePitch()
    private let canonicalFormat = DualBusAudioEngine.makeCanonicalSpeechFormat()
    private weak var ambientEngine: ProceduralAmbientEngine?

    private let cleanupBag = DualBusCleanupBag()

    private var isAudioSessionConfigured = false
    private var isGraphWired = false

    private var currentBufferFrameLength: AVAudioFramePosition = 0
    private var currentBufferSampleRate: Double = DualBusAudioEngine.canonicalSampleRate
    private var playbackGeneration: UInt64 = 0
    private var activeContinuation: CheckedContinuation<ScheduledSpeechOutcome, Error>?

    private var fallbackPlayer: AVAudioPlayer?
    private var fallbackDelegate: FallbackAudioPlayerDelegate?
    private var fallbackTempFileURL: URL?

    public private(set) var currentMasterVolume: Float = 1.0
    public var timePitchOverlap: Float { timePitchUnit.overlap }
    public var isTimePitchBypassed: Bool { timePitchUnit.bypass }
    public var isStudioEQBypassed: Bool { studioEQUnit.bypass }

    public init(ambient: AmbientAudioControlling? = nil, studioEQEnabled: Bool = true) {
        self.ambientEngine = ambient as? ProceduralAmbientEngine
        configureTimePitchAndStudioEQ(studioEQEnabled: studioEQEnabled)
        setupNotifications()
    }

    deinit {
        cleanupBag.dispose()
    }

    // MARK: - Studio EQ & Session Setup

    public func setStudioEQEnabled(_ enabled: Bool) {
        studioEQUnit.bypass = !enabled
    }

    public func configureAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        do {
            // Do NOT pass [.allowBluetoothA2DP, .allowAirPlay] to .playback — those options
            // are only valid for .playAndRecord and throw OSStatus -50 (paramErr) on iPhone.
            // .playback routes to Bluetooth A2DP and AirPlay automatically.
            do {
                try session.setCategory(.playback, mode: .spokenAudio, options: [])
            } catch {
                try session.setCategory(.playback)
            }
            try session.setActive(true)
            isAudioSessionConfigured = true
        } catch {
            throw DualBusAudioError.engineStartFailed(error.localizedDescription)
        }
    }

    public func ensureEngineRunning() throws {
        if !isAudioSessionConfigured {
            try configureAudioSession()
        }
        wireGraphIfNeeded()
        if !engine.isRunning {
            engine.prepare()
            do {
                try engine.start()
            } catch {
                // One clean self-healing reset and retry before bubbling up
                engine.stop()
                engine.reset()
                ambientEngine?.detach()
                isGraphWired = false
                try configureAudioSession()
                wireGraphIfNeeded()
                engine.prepare()
                do {
                    try engine.start()
                } catch {
                    throw DualBusAudioError.engineStartFailed(error.localizedDescription)
                }
            }
        }
    }

    // MARK: - Playback Controls

    /// Decodes MP3/WAV/M4A audio `Data` (or an existing cached file URL), converts it to the
    /// canonical speech `AVAudioPCMBuffer` with 12ms cosine micro-fades, schedules it on
    /// `speechPlayerNode`, and awaits completion.
    public func playAudio(
        data: Data,
        format: TTSAudioFormat,
        cachedURL: URL? = nil,
        rate: Double,
        pitch: Double,
        applyClientSideRate: Bool
    ) async throws -> ScheduledSpeechOutcome {
        guard !data.isEmpty || cachedURL != nil else {
            throw DualBusAudioError.invalidAudioData
        }

        cancelActiveSpeech(outcome: .cancelled)
        playbackGeneration &+= 1
        let myGeneration = playbackGeneration

        let fileURL: URL
        let isTemporary: Bool
        if let cachedURL, FileManager.default.fileExists(atPath: cachedURL.path) {
            fileURL = cachedURL
            isTemporary = false
        } else {
            let ext = fileExtension(for: format)
            let tempURL = FileManager.default.temporaryDirectory
                .appendingPathComponent("macthanh-tts-\(UUID().uuidString)")
                .appendingPathExtension(ext)
            try data.write(to: tempURL, options: .atomic)
            cleanupBag.trackTemporaryFile(tempURL)
            fileURL = tempURL
            isTemporary = true
        }

        // Prefer AVAudioEngine dual-bus playback; seamlessly fall back to AVAudioPlayer
        // if AVAudioEngine fails to start or convert on device.
        do {
            try ensureEngineRunning()
            let pcmBuffer = try Self.convertAudioFileToCanonicalBuffer(
                at: fileURL,
                targetFormat: canonicalFormat
            )

            // Converted PCM buffer is now in memory; delete temp encoded file immediately.
            if isTemporary {
                removeTemporaryFile(fileURL)
            }

            applyTimePitch(rate: rate, pitch: pitch, applyClientSideRate: applyClientSideRate)

            currentBufferFrameLength = AVAudioFramePosition(pcmBuffer.frameLength)
            currentBufferSampleRate = max(1.0, pcmBuffer.format.sampleRate)
            setSpeechDucking(active: true)

            return try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<ScheduledSpeechOutcome, Error>) in
                    self.activeContinuation = continuation
                    self.speechPlayerNode.stop()

                    self.speechPlayerNode.scheduleBuffer(
                        pcmBuffer,
                        at: nil,
                        options: [],
                        completionCallbackType: .dataPlayedBack
                    ) { [weak self] _ in
                        Task { @MainActor [weak self] in
                            guard let self else { return }
                            guard self.playbackGeneration == myGeneration else { return }
                            self.finishActiveContinuation(with: .completed)
                        }
                    }

                    self.speechPlayerNode.play()
                }
            } onCancel: {
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    if self.playbackGeneration == myGeneration {
                        self.stopSpeech()
                    }
                }
            }
        } catch {
            if Task.isCancelled {
                if isTemporary {
                    removeTemporaryFile(fileURL)
                }
                throw error
            }

            return try await playWithFallbackAudioPlayer(
                fileURL: fileURL,
                isTemporary: isTemporary,
                rate: rate,
                applyClientSideRate: applyClientSideRate,
                generation: myGeneration
            )
        }
    }

    public func pauseSpeech() {
        if let fallbackPlayer, fallbackPlayer.isPlaying {
            fallbackPlayer.pause()
        }
        if speechPlayerNode.isPlaying {
            speechPlayerNode.pause()
        }
        setSpeechDucking(active: false)
    }

    public func resumeSpeech() throws {
        if let fallbackPlayer {
            if !isAudioSessionConfigured {
                try? configureAudioSession()
            }
            if !fallbackPlayer.isPlaying {
                fallbackPlayer.play()
            }
            setSpeechDucking(active: true)
            return
        }

        try ensureEngineRunning()
        if !speechPlayerNode.isPlaying {
            speechPlayerNode.play()
        }
        setSpeechDucking(active: true)
    }

    public func stopSpeech() {
        playbackGeneration &+= 1
        stopFallbackPlayer()
        speechPlayerNode.stop()
        currentBufferFrameLength = 0
        setSpeechDucking(active: false)
        finishActiveContinuation(with: .cancelled)
    }

    public func applyTimePitch(rate: Double, pitch: Double, applyClientSideRate: Bool) {
        if applyClientSideRate {
            let safeRate = rate.isFinite ? Float(min(2.5, max(0.75, rate))) : 1.0
            let safePitchHz = pitch.isFinite ? Float(min(20.0, max(-20.0, pitch))) : 0.0
            let isUnity = abs(safeRate - 1.0) < 0.005 && abs(safePitchHz) < 0.5
            timePitchUnit.rate = safeRate
            // Map -20...+20 Hz offset into subtle -500...+500 cents
            timePitchUnit.pitch = safePitchHz * 25.0
            timePitchUnit.bypass = isUnity
            fallbackPlayer?.rate = safeRate
        } else {
            timePitchUnit.rate = 1.0
            timePitchUnit.pitch = 0.0
            timePitchUnit.bypass = true
            fallbackPlayer?.rate = 1.0
        }
    }

    /// Clamps a master volume factor into `0.0...1.0`.
    public nonisolated static func clampMasterVolume(_ volumeFactor: Double) -> Float {
        volumeFactor.isFinite ? Float(min(1.0, max(0.0, volumeFactor))) : 1.0
    }

    /// Applies the sleep-timer fade volume (`0.0...1.0`) to `engine.mainMixerNode.outputVolume`
    /// and any active fallback `AVAudioPlayer`.
    public func setMasterOutputVolume(_ volumeFactor: Double) {
        let clamped = Self.clampMasterVolume(volumeFactor)
        currentMasterVolume = clamped
        engine.mainMixerNode.outputVolume = clamped
        fallbackPlayer?.volume = clamped
    }

    /// Returns the normalized playback fraction (`0...1`) inside the currently playing audio buffer.
    public func currentPlaybackFraction() -> Double {
        if let fallbackPlayer, fallbackPlayer.duration > 0 {
            let frac = fallbackPlayer.currentTime / fallbackPlayer.duration
            return min(1.0, max(0.0, frac))
        }
        guard currentBufferFrameLength > 0,
              let nodeTime = speechPlayerNode.lastRenderTime,
              let playerTime = speechPlayerNode.playerTime(forNodeTime: nodeTime) else {
            return 0.0
        }
        let frac = Double(playerTime.sampleTime) / Double(currentBufferFrameLength)
        return min(1.0, max(0.0, frac))
    }

    /// Returns elapsed and total seconds of the current audio buffer, if known.
    public func currentAudioTiming() -> (elapsed: TimeInterval, duration: TimeInterval) {
        if let fallbackPlayer, fallbackPlayer.duration > 0 {
            return (fallbackPlayer.currentTime, fallbackPlayer.duration)
        }
        guard currentBufferFrameLength > 0, currentBufferSampleRate > 0 else {
            return (0, 0)
        }
        let total = Double(currentBufferFrameLength) / currentBufferSampleRate
        let elapsed = currentPlaybackFraction() * total
        return (elapsed, total)
    }

    // MARK: - Canonical PCM Conversion & Cosine Micro-Fade

    /// Decodes an audio file (MP3, WAV, M4A), resamples/upmixes it into `targetFormat`
    /// using `AVAudioConverter`, and applies a 12ms cosine micro-fade on both ends.
    public nonisolated static func convertAudioFileToCanonicalBuffer(
        at url: URL,
        targetFormat: AVAudioFormat = makeCanonicalSpeechFormat()
    ) throws -> AVAudioPCMBuffer {
        let audioFile: AVAudioFile
        do {
            audioFile = try AVAudioFile(forReading: url)
        } catch {
            throw DualBusAudioError.audioFileLoadFailed(error.localizedDescription)
        }

        let sourceFormat = audioFile.processingFormat
        let sourceLength = max(0, audioFile.length)
        guard sourceLength > 0 else {
            throw DualBusAudioError.invalidAudioData
        }

        let outputBuffer: AVAudioPCMBuffer
        if sourceFormat.sampleRate == targetFormat.sampleRate,
           sourceFormat.channelCount == targetFormat.channelCount,
           sourceFormat.commonFormat == targetFormat.commonFormat,
           sourceFormat.isInterleaved == targetFormat.isInterleaved {
            let capacity = AVAudioFrameCount(sourceLength)
            guard let directBuffer = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else {
                throw DualBusAudioError.audioConversionFailed("Không thể cấp phát bộ nhớ âm thanh.")
            }
            do {
                try audioFile.read(into: directBuffer)
            } catch {
                throw DualBusAudioError.audioFileLoadFailed(error.localizedDescription)
            }
            outputBuffer = directBuffer
        } else {
            outputBuffer = try convertViaAudioConverter(
                audioFile: audioFile,
                sourceFormat: sourceFormat,
                sourceLength: sourceLength,
                targetFormat: targetFormat
            )
        }

        applyCosineMicroFade(to: outputBuffer, fadeDurationSeconds: microFadeDurationSeconds)
        return outputBuffer
    }

    /// Applies a smooth cosine micro-fade-in at the head and micro-fade-out at the tail
    /// of `buffer` to eliminate clicks/pops across chunk transitions.
    public nonisolated static func applyCosineMicroFade(
        to buffer: AVAudioPCMBuffer,
        fadeDurationSeconds: Double = microFadeDurationSeconds
    ) {
        let frameCount = Int(buffer.frameLength)
        guard frameCount >= 4,
              let channels = buffer.floatChannelData else {
            return
        }

        let sampleRate = max(1.0, buffer.format.sampleRate)
        let requestedFade = Int(floor(sampleRate * fadeDurationSeconds))
        let fadeFrames = min(requestedFade, frameCount / 4)
        guard fadeFrames > 0 else { return }

        let channelCount = Int(buffer.format.channelCount)
        for i in 0..<fadeFrames {
            let gain = 0.5 * (1.0 - cos(Float.pi * Float(i) / Float(fadeFrames)))
            let tailIdx = frameCount - 1 - i
            for ch in 0..<channelCount {
                channels[ch][i] *= gain
                channels[ch][tailIdx] *= gain
            }
        }
    }

    private nonisolated static func convertViaAudioConverter(
        audioFile: AVAudioFile,
        sourceFormat: AVAudioFormat,
        sourceLength: AVAudioFramePosition,
        targetFormat: AVAudioFormat
    ) throws -> AVAudioPCMBuffer {
        guard let converter = AVAudioConverter(from: sourceFormat, to: targetFormat) else {
            throw DualBusAudioError.audioConversionFailed(
                "Không hỗ trợ chuyển đổi từ \(sourceFormat.sampleRate)Hz (\(sourceFormat.channelCount)ch)."
            )
        }

        let ratio = targetFormat.sampleRate / max(1.0, sourceFormat.sampleRate)
        let estimatedOutFrames = AVAudioFrameCount(ceil(Double(sourceLength) * ratio)) + 4096
        guard let outputBuffer = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: estimatedOutFrames) else {
            throw DualBusAudioError.audioConversionFailed("Không thể cấp phát bộ đệm đầu ra.")
        }

        let chunkSize: AVAudioFrameCount = 8192
        guard let readBuffer = AVAudioPCMBuffer(pcmFormat: sourceFormat, frameCapacity: chunkSize),
              let tempOutBuffer = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: chunkSize) else {
            throw DualBusAudioError.audioConversionFailed("Không thể cấp phát bộ đệm chuyển đổi.")
        }

        var reachedEOF = false
        var totalWrittenFrames: AVAudioFrameCount = 0

        while true {
            tempOutBuffer.frameLength = 0
            var conversionError: NSError?

            let status = converter.convert(to: tempOutBuffer, error: &conversionError) { _, outStatus in
                if reachedEOF {
                    outStatus.pointee = .endOfStream
                    return nil
                }

                readBuffer.frameLength = 0
                do {
                    try audioFile.read(into: readBuffer, frameCount: chunkSize)
                } catch {
                    reachedEOF = true
                    outStatus.pointee = .endOfStream
                    return nil
                }

                if readBuffer.frameLength == 0 {
                    reachedEOF = true
                    outStatus.pointee = .endOfStream
                    return nil
                }

                outStatus.pointee = .haveData
                return readBuffer
            }

            if let conversionError {
                throw DualBusAudioError.audioConversionFailed(conversionError.localizedDescription)
            }

            if tempOutBuffer.frameLength > 0 {
                appendPCMFrames(from: tempOutBuffer, into: outputBuffer, currentOffset: &totalWrittenFrames)
            }

            switch status {
            case .endOfStream:
                outputBuffer.frameLength = totalWrittenFrames
                guard totalWrittenFrames > 0 else {
                    throw DualBusAudioError.invalidAudioData
                }
                return outputBuffer
            case .error:
                throw DualBusAudioError.audioConversionFailed("Lỗi bộ chuyển đổi AVAudioConverter.")
            case .inputRanDry, .haveData:
                if reachedEOF && tempOutBuffer.frameLength == 0 {
                    outputBuffer.frameLength = totalWrittenFrames
                    guard totalWrittenFrames > 0 else {
                        throw DualBusAudioError.invalidAudioData
                    }
                    return outputBuffer
                }
            @unknown default:
                break
            }
        }
    }

    private nonisolated static func appendPCMFrames(
        from source: AVAudioPCMBuffer,
        into destination: AVAudioPCMBuffer,
        currentOffset: inout AVAudioFrameCount
    ) {
        let framesToCopy = min(source.frameLength, destination.frameCapacity - currentOffset)
        guard framesToCopy > 0,
              let srcChannels = source.floatChannelData,
              let dstChannels = destination.floatChannelData else {
            return
        }

        let channels = Int(min(source.format.channelCount, destination.format.channelCount))
        for ch in 0..<channels {
            let dstPtr = dstChannels[ch].advanced(by: Int(currentOffset))
            dstPtr.update(from: srcChannels[ch], count: Int(framesToCopy))
        }
        currentOffset += framesToCopy
        destination.frameLength = currentOffset
    }

    // MARK: - Private Graph, EQ & Notification Helpers

    private func configureTimePitchAndStudioEQ(studioEQEnabled: Bool) {
        timePitchUnit.overlap = Self.preferredTimePitchOverlap
        timePitchUnit.bypass = true

        // 3-band Studio Audiobook EQ:
        // Band 0: High-pass 85 Hz (cleans low-end rumble)
        // Band 1: Parametric 2800 Hz +1.8 dB, bandwidth 1.2 octaves (warm Vietnamese vocal clarity)
        // Band 2: High-shelf 7500 Hz -1.5 dB (softens MP3 sibilance)
        let bands = studioEQUnit.bands
        if bands.count >= 3 {
            bands[0].filterType = .highPass
            bands[0].frequency = 85.0
            bands[0].bypass = false

            bands[1].filterType = .parametric
            bands[1].frequency = 2800.0
            bands[1].bandwidth = 1.2
            bands[1].gain = 1.8
            bands[1].bypass = false

            bands[2].filterType = .highShelf
            bands[2].frequency = 7500.0
            bands[2].gain = -1.5
            bands[2].bypass = false
        }
        studioEQUnit.bypass = !studioEQEnabled
    }

    private func wireGraphIfNeeded() {
        guard !isGraphWired else { return }

        engine.attach(speechPlayerNode)
        engine.attach(timePitchUnit)
        engine.attach(studioEQUnit)
        engine.connect(speechPlayerNode, to: timePitchUnit, format: canonicalFormat)
        engine.connect(timePitchUnit, to: studioEQUnit, format: canonicalFormat)
        engine.connect(studioEQUnit, to: engine.mainMixerNode, format: canonicalFormat)

        ambientEngine?.attach(to: engine, destination: engine.mainMixerNode)
        isGraphWired = true
    }

    private func setSpeechDucking(active: Bool) {
        ambientEngine?.setMasterFactor(active ? Self.duckedAmbientFactor : Self.normalAmbientFactor)
    }

    private func cancelActiveSpeech(outcome: ScheduledSpeechOutcome) {
        stopFallbackPlayer()
        speechPlayerNode.stop()
        finishActiveContinuation(with: outcome)
    }

    private func finishActiveContinuation(with outcome: ScheduledSpeechOutcome) {
        guard let continuation = activeContinuation else { return }
        activeContinuation = nil
        continuation.resume(returning: outcome)
    }

    private func failActiveContinuation(with error: Error) {
        guard let continuation = activeContinuation else { return }
        activeContinuation = nil
        continuation.resume(throwing: error)
    }

    private func playWithFallbackAudioPlayer(
        fileURL: URL,
        isTemporary: Bool,
        rate: Double,
        applyClientSideRate: Bool,
        generation: UInt64
    ) async throws -> ScheduledSpeechOutcome {
        if !isAudioSessionConfigured {
            try? configureAudioSession()
        }

        let player: AVAudioPlayer
        do {
            player = try AVAudioPlayer(contentsOf: fileURL)
        } catch {
            if isTemporary {
                removeTemporaryFile(fileURL)
            }
            throw DualBusAudioError.audioFileLoadFailed(error.localizedDescription)
        }

        player.enableRate = true
        let safeRate = rate.isFinite ? Float(min(2.5, max(0.75, rate))) : 1.0
        player.rate = applyClientSideRate ? safeRate : 1.0
        player.volume = currentMasterVolume

        let delegate = FallbackAudioPlayerDelegate(
            onDidFinish: { [weak self] _ in
                Task { @MainActor [weak self] in
                    guard let self else {
                        if isTemporary {
                            try? FileManager.default.removeItem(at: fileURL)
                        }
                        return
                    }
                    guard self.playbackGeneration == generation else { return }
                    self.stopFallbackPlayer()
                    self.setSpeechDucking(active: false)
                    self.finishActiveContinuation(with: .completed)
                }
            },
            onDecodeError: { [weak self] error in
                Task { @MainActor [weak self] in
                    guard let self else {
                        if isTemporary {
                            try? FileManager.default.removeItem(at: fileURL)
                        }
                        return
                    }
                    guard self.playbackGeneration == generation else { return }
                    self.stopFallbackPlayer()
                    self.setSpeechDucking(active: false)
                    self.failActiveContinuation(
                        with: error ?? DualBusAudioError.audioFileLoadFailed("Lỗi giải mã âm thanh AVAudioPlayer.")
                    )
                }
            }
        )

        player.delegate = delegate
        player.prepareToPlay()

        fallbackPlayer = player
        fallbackDelegate = delegate
        fallbackTempFileURL = isTemporary ? fileURL : nil
        setSpeechDucking(active: true)

        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<ScheduledSpeechOutcome, Error>) in
                self.activeContinuation = continuation
                if !player.play() {
                    self.stopFallbackPlayer()
                    self.setSpeechDucking(active: false)
                    self.failActiveContinuation(
                        with: DualBusAudioError.engineStartFailed("Không thể phát tệp âm thanh dự phòng.")
                    )
                }
            }
        } onCancel: {
            Task { @MainActor [weak self] in
                guard let self else { return }
                if self.playbackGeneration == generation {
                    self.stopSpeech()
                }
            }
        }
    }

    private func stopFallbackPlayer() {
        fallbackPlayer?.stop()
        fallbackPlayer = nil
        fallbackDelegate = nil
        if let tempURL = fallbackTempFileURL {
            fallbackTempFileURL = nil
            removeTemporaryFile(tempURL)
        }
    }

    private func removeTemporaryFile(_ url: URL) {
        cleanupBag.untrackTemporaryFile(url)
        try? FileManager.default.removeItem(at: url)
    }

    private func fileExtension(for format: TTSAudioFormat) -> String {
        switch format {
        case .mp3: return "mp3"
        case .wav: return "wav"
        case .m4a: return "m4a"
        case .pcm: return "wav"
        }
    }

    private func setupNotifications() {
        let center = NotificationCenter.default
        let interruptionObserver = center.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            let userInfo = notification.userInfo
            let rawType = userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let rawOptions = userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt
            Task { @MainActor [weak self] in
                self?.handleInterruption(rawType: rawType, rawOptions: rawOptions)
            }
        }
        cleanupBag.addObserver(interruptionObserver)

        let routeChangeObserver = center.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            let rawReason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            Task { @MainActor [weak self] in
                self?.handleRouteChange(rawReason: rawReason)
            }
        }
        cleanupBag.addObserver(routeChangeObserver)

        let configChangeObserver = center.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: engine,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.handleEngineConfigurationChange()
            }
        }
        cleanupBag.addObserver(configChangeObserver)
    }

    private func handleInterruption(rawType: UInt?, rawOptions: UInt?) {
        guard let rawType,
              let type = AVAudioSession.InterruptionType(rawValue: rawType) else {
            return
        }

        switch type {
        case .began:
            pauseSpeech()
            onInterruptionBegan?()
        case .ended:
            let options = rawOptions.map { AVAudioSession.InterruptionOptions(rawValue: $0) } ?? []
            let shouldResume = options.contains(.shouldResume)
            if shouldResume {
                try? AVAudioSession.sharedInstance().setActive(true)
            }
            onInterruptionEnded?(shouldResume)
        @unknown default:
            break
        }
    }

    private func handleRouteChange(rawReason: UInt?) {
        guard let rawReason,
              let reason = AVAudioSession.RouteChangeReason(rawValue: rawReason) else {
            return
        }

        if reason == .oldDeviceUnavailable {
            pauseSpeech()
            onRouteChangedPause?()
        }
    }

    private func handleEngineConfigurationChange() {
        if speechPlayerNode.isPlaying {
            do {
                try ensureEngineRunning()
            } catch {
                pauseSpeech()
                onRouteChangedPause?()
            }
        }
        onEngineConfigurationChanged?()
    }
}

private final class DualBusCleanupBag: @unchecked Sendable {
    private let lock = NSLock()
    private var observers: [NSObjectProtocol] = []
    private var tempFiles: Set<URL> = []

    func addObserver(_ observer: NSObjectProtocol) {
        lock.lock()
        observers.append(observer)
        lock.unlock()
    }

    func trackTemporaryFile(_ url: URL) {
        lock.lock()
        tempFiles.insert(url)
        lock.unlock()
    }

    func untrackTemporaryFile(_ url: URL) {
        lock.lock()
        tempFiles.remove(url)
        lock.unlock()
    }

    func dispose() {
        lock.lock()
        let obs = observers
        let files = tempFiles
        observers.removeAll()
        tempFiles.removeAll()
        lock.unlock()

        for observer in obs {
            NotificationCenter.default.removeObserver(observer)
        }
        for url in files {
            try? FileManager.default.removeItem(at: url)
        }
    }
}

private final class FallbackAudioPlayerDelegate: NSObject, AVAudioPlayerDelegate, @unchecked Sendable {
    private let onDidFinish: @Sendable (Bool) -> Void
    private let onDecodeError: @Sendable (Error?) -> Void

    init(
        onDidFinish: @escaping @Sendable (Bool) -> Void,
        onDecodeError: @escaping @Sendable (Error?) -> Void
    ) {
        self.onDidFinish = onDidFinish
        self.onDecodeError = onDecodeError
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        onDidFinish(flag)
    }

    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        onDecodeError(error)
    }
}
