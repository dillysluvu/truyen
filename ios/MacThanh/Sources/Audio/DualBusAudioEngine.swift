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
/// - Speech bus: `AVAudioPlayerNode` -> `AVAudioUnitTimePitch` -> `mainMixerNode`
///   using a canonical 44.1 kHz stereo float32 PCM format converted via `AVAudioConverter`
///   so 24 kHz mono MP3/WAV and 44.1 kHz M4A never cause graph format-mismatch crashes.
/// - Ambient bus: `ProceduralAmbientEngine` -> `mainMixerNode` (with automatic ducking)
@MainActor
public final class DualBusAudioEngine {
    public nonisolated static let duckedAmbientFactor: Double = 0.42
    public nonisolated static let normalAmbientFactor: Double = 1.0
    public nonisolated static let canonicalSampleRate: Double = 44_100
    public nonisolated static let canonicalChannelCount: AVAudioChannelCount = 2

    public nonisolated static func makeCanonicalSpeechFormat() -> AVAudioFormat {
        AVAudioFormat(standardFormatWithSampleRate: canonicalSampleRate, channels: canonicalChannelCount)!
    }

    public var onInterruptionBegan: (() -> Void)?
    public var onInterruptionEnded: ((_ shouldResume: Bool) -> Void)?
    public var onRouteChangedPause: (() -> Void)?
    public var onEngineConfigurationChanged: (() -> Void)?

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

    public init(ambient: AmbientAudioControlling? = nil) {
        self.ambientEngine = ambient as? ProceduralAmbientEngine
        setupNotifications()
    }

    deinit {
        cleanupBag.dispose()
    }

    // MARK: - Session & Graph Setup

    public func configureAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(
                .playback,
                mode: .spokenAudio,
                options: [.allowBluetoothA2DP, .allowAirPlay]
            )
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
            do {
                try engine.start()
            } catch {
                throw DualBusAudioError.engineStartFailed(error.localizedDescription)
            }
        }
    }

    // MARK: - Playback Controls

    /// Decodes MP3/WAV/M4A audio `Data` (or an existing cached file URL), converts it to the
    /// canonical speech `AVAudioPCMBuffer`, schedules it on `speechPlayerNode`, and awaits completion.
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

        let pcmBuffer: AVAudioPCMBuffer
        do {
            pcmBuffer = try Self.convertAudioFileToCanonicalBuffer(
                at: fileURL,
                targetFormat: canonicalFormat
            )
        } catch {
            if isTemporary {
                removeTemporaryFile(fileURL)
            }
            throw error
        }

        // Converted PCM buffer is now in memory; delete temp encoded file immediately.
        if isTemporary {
            removeTemporaryFile(fileURL)
        }

        wireGraphIfNeeded()
        applyTimePitch(rate: rate, pitch: pitch, applyClientSideRate: applyClientSideRate)

        if !isAudioSessionConfigured {
            try configureAudioSession()
        }
        if !engine.isRunning {
            do {
                try engine.start()
            } catch {
                throw DualBusAudioError.engineStartFailed(error.localizedDescription)
            }
        }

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
    }

    public func pauseSpeech() {
        if speechPlayerNode.isPlaying {
            speechPlayerNode.pause()
        }
        setSpeechDucking(active: false)
    }

    public func resumeSpeech() throws {
        try ensureEngineRunning()
        if !speechPlayerNode.isPlaying {
            speechPlayerNode.play()
        }
        setSpeechDucking(active: true)
    }

    public func stopSpeech() {
        playbackGeneration &+= 1
        speechPlayerNode.stop()
        currentBufferFrameLength = 0
        setSpeechDucking(active: false)
        finishActiveContinuation(with: .cancelled)
    }

    public func applyTimePitch(rate: Double, pitch: Double, applyClientSideRate: Bool) {
        if applyClientSideRate {
            let safeRate = rate.isFinite ? Float(min(2.5, max(0.75, rate))) : 1.0
            let safePitchHz = pitch.isFinite ? Float(min(20.0, max(-20.0, pitch))) : 0.0
            timePitchUnit.rate = safeRate
            // Map -20...+20 Hz offset into subtle -500...+500 cents
            timePitchUnit.pitch = safePitchHz * 25.0
        } else {
            timePitchUnit.rate = 1.0
            timePitchUnit.pitch = 0.0
        }
    }

    /// Applies the sleep-timer fade volume (`0.0...1.0`) to `engine.mainMixerNode.outputVolume`.
    public func setMasterOutputVolume(_ volumeFactor: Double) {
        let clamped = volumeFactor.isFinite ? Float(min(1.0, max(0.0, volumeFactor))) : 1.0
        engine.mainMixerNode.outputVolume = clamped
    }

    /// Returns the normalized playback fraction (`0...1`) inside the currently playing audio buffer.
    public func currentPlaybackFraction() -> Double {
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
        guard currentBufferFrameLength > 0, currentBufferSampleRate > 0 else {
            return (0, 0)
        }
        let total = Double(currentBufferFrameLength) / currentBufferSampleRate
        let elapsed = currentPlaybackFraction() * total
        return (elapsed, total)
    }

    // MARK: - Canonical PCM Conversion

    /// Decodes an audio file (MP3, WAV, M4A) and resamples/upmixes it into `targetFormat`
    /// using `AVAudioConverter`, eliminating real-device format-mismatch graph crashes.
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

        // Fast-path if already matching sample rate, channels, and float32 non-interleaved format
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
                return directBuffer
            } catch {
                throw DualBusAudioError.audioFileLoadFailed(error.localizedDescription)
            }
        }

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
        guard let readBuffer = AVAudioPCMBuffer(pcmFormat: sourceFormat, frameCapacity: chunkSize) else {
            throw DualBusAudioError.audioConversionFailed("Không thể cấp phát bộ đệm đọc.")
        }

        // Read all source frames into an intermediate buffer when modest, or stream chunk-by-chunk
        let tempOutCapacity: AVAudioFrameCount = 8192
        guard let tempOutBuffer = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: tempOutCapacity) else {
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

    // MARK: - Private Graph & Notification Helpers

    private func wireGraphIfNeeded() {
        guard !isGraphWired else { return }

        engine.attach(speechPlayerNode)
        engine.attach(timePitchUnit)
        engine.connect(speechPlayerNode, to: timePitchUnit, format: canonicalFormat)
        engine.connect(timePitchUnit, to: engine.mainMixerNode, format: canonicalFormat)

        ambientEngine?.attach(to: engine, destination: engine.mainMixerNode)
        isGraphWired = true
    }

    private func setSpeechDucking(active: Bool) {
        ambientEngine?.setMasterFactor(active ? Self.duckedAmbientFactor : Self.normalAmbientFactor)
    }

    private func cancelActiveSpeech(outcome: ScheduledSpeechOutcome) {
        speechPlayerNode.stop()
        finishActiveContinuation(with: outcome)
    }

    private func finishActiveContinuation(with outcome: ScheduledSpeechOutcome) {
        guard let continuation = activeContinuation else { return }
        activeContinuation = nil
        continuation.resume(returning: outcome)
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
        // AVAudioEngine stops automatically on hardware route reconfiguration (e.g. AirPods connect/disconnect).
        // Preserve graph connections; restart cleanly if speech was active, or notify controller.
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
