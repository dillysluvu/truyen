import AVFoundation
import Foundation

public enum DualBusAudioError: LocalizedError, Sendable {
    case invalidAudioData
    case engineStartFailed(String)
    case audioFileLoadFailed(String)
    case playbackInterrupted

    public var errorDescription: String? {
        switch self {
        case .invalidAudioData:
            return "Dữ liệu âm thanh không hợp lệ hoặc bị rỗng."
        case .engineStartFailed(let detail):
            return "Không thể khởi động bộ phát âm thanh: \(detail)"
        case .audioFileLoadFailed(let detail):
            return "Không thể đọc tệp âm thanh: \(detail)"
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
/// - Ambient bus: `ProceduralAmbientEngine` -> `mainMixerNode` (with automatic ducking)
@MainActor
public final class DualBusAudioEngine {
    public static let duckedAmbientFactor: Double = 0.42
    public static let normalAmbientFactor: Double = 1.0

    public var onInterruptionBegan: (() -> Void)?
    public var onInterruptionEnded: ((_ shouldResume: Bool) -> Void)?
    public var onRouteChangedPause: (() -> Void)?

    private let engine = AVAudioEngine()
    private let speechPlayerNode = AVAudioPlayerNode()
    private let timePitchUnit = AVAudioUnitTimePitch()
    private weak var ambientEngine: ProceduralAmbientEngine?

    private let cleanupBag = DualBusCleanupBag()

    private var isAudioSessionConfigured = false
    private var isGraphWired = false
    private var connectedSpeechFormat: AVAudioFormat?

    private var currentAudioFileLength: AVAudioFramePosition = 0
    private var currentAudioSampleRate: Double = 24_000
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
        wireGraphIfNeeded(speechFormat: nil)
        if !engine.isRunning {
            do {
                try engine.start()
            } catch {
                throw DualBusAudioError.engineStartFailed(error.localizedDescription)
            }
        }
    }

    // MARK: - Playback Controls

    /// Plays encoded MP3/WAV/M4A audio `Data` (or an existing cached file URL) through
    /// `AVAudioPlayerNode` -> `AVAudioUnitTimePitch` -> `mainMixerNode` and awaits completion.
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

        let audioFile: AVAudioFile
        do {
            audioFile = try AVAudioFile(forReading: fileURL)
        } catch {
            if isTemporary {
                removeTemporaryFile(fileURL)
            }
            throw DualBusAudioError.audioFileLoadFailed(error.localizedDescription)
        }

        let processingFormat = audioFile.processingFormat
        wireGraphIfNeeded(speechFormat: processingFormat)
        applyTimePitch(rate: rate, pitch: pitch, applyClientSideRate: applyClientSideRate)

        if !isAudioSessionConfigured {
            try configureAudioSession()
        }
        if !engine.isRunning {
            do {
                try engine.start()
            } catch {
                if isTemporary {
                    removeTemporaryFile(fileURL)
                }
                throw DualBusAudioError.engineStartFailed(error.localizedDescription)
            }
        }

        currentAudioFileLength = audioFile.length
        currentAudioSampleRate = max(1.0, processingFormat.sampleRate)
        setSpeechDucking(active: true)

        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<ScheduledSpeechOutcome, Error>) in
                self.activeContinuation = continuation
                self.speechPlayerNode.stop()

                self.speechPlayerNode.scheduleFile(
                    audioFile,
                    at: nil,
                    completionCallbackType: .dataPlayedBack
                ) { [weak self] _ in
                    Task { @MainActor [weak self] in
                        guard let self else {
                            if isTemporary {
                                try? FileManager.default.removeItem(at: fileURL)
                            }
                            return
                        }
                        if isTemporary {
                            self.removeTemporaryFile(fileURL)
                        }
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
                if isTemporary {
                    self.removeTemporaryFile(fileURL)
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
        currentAudioFileLength = 0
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

    /// Returns the normalized playback fraction (`0...1`) inside the currently playing audio file.
    public func currentPlaybackFraction() -> Double {
        guard currentAudioFileLength > 0,
              let nodeTime = speechPlayerNode.lastRenderTime,
              let playerTime = speechPlayerNode.playerTime(forNodeTime: nodeTime) else {
            return 0.0
        }
        let frac = Double(playerTime.sampleTime) / Double(currentAudioFileLength)
        return min(1.0, max(0.0, frac))
    }

    /// Returns elapsed and total seconds of the current audio file, if known.
    public func currentAudioTiming() -> (elapsed: TimeInterval, duration: TimeInterval) {
        guard currentAudioFileLength > 0, currentAudioSampleRate > 0 else {
            return (0, 0)
        }
        let total = Double(currentAudioFileLength) / currentAudioSampleRate
        let elapsed = currentPlaybackFraction() * total
        return (elapsed, total)
    }

    // MARK: - Private Graph & Notification Helpers

    private func wireGraphIfNeeded(speechFormat: AVAudioFormat?) {
        if !isGraphWired {
            engine.attach(speechPlayerNode)
            engine.attach(timePitchUnit)
            ambientEngine?.attach(to: engine, destination: engine.mainMixerNode)
            isGraphWired = true
        }

        let targetFormat = speechFormat ?? connectedSpeechFormat
            ?? AVAudioFormat(standardFormatWithSampleRate: 24_000, channels: 1)

        if let targetFormat, !formatsEqual(connectedSpeechFormat, targetFormat) {
            let wasRunning = engine.isRunning
            if wasRunning {
                speechPlayerNode.stop()
                engine.disconnectNodeOutput(speechPlayerNode)
                engine.disconnectNodeOutput(timePitchUnit)
            }
            engine.connect(speechPlayerNode, to: timePitchUnit, format: targetFormat)
            engine.connect(timePitchUnit, to: engine.mainMixerNode, format: targetFormat)
            connectedSpeechFormat = targetFormat
        }
    }

    private func formatsEqual(_ lhs: AVAudioFormat?, _ rhs: AVAudioFormat?) -> Bool {
        guard let lhs, let rhs else { return false }
        return lhs.sampleRate == rhs.sampleRate && lhs.channelCount == rhs.channelCount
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
