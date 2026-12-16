import AVFoundation
import Foundation

// MARK: - Local Neural TTS Extension Point (Sherpa-ONNX / Piper)

public enum LocalNeuralTTSError: LocalizedError, Sendable {
    case modelNotInstalled(String)
    case synthesisFailed(String)

    public var errorDescription: String? {
        switch self {
        case .modelNotInstalled(let identifier):
            return "Chưa cài đặt mô hình giọng đọc ngoại tuyến (\(identifier))."
        case .synthesisFailed(let detail):
            return "Lỗi tổng hợp giọng đọc ngoại tuyến: \(detail)"
        }
    }
}

/// Hook protocol for future on-device neural Vietnamese TTS backends such as Sherpa-ONNX
/// (`vits-piper-vi_VN-vais1000-medium` / `vits-vivos`) or Piper C++ runtime.
/// Implementations load ONNX weights from the app's `Application Support/VoiceModels/`
/// directory and emit RIFF/WAV PCM16 audio `Data` for playback through `DualBusAudioEngine`.
public protocol LocalNeuralTTSProvider: Sendable {
    var modelIdentifier: String { get }
    var isModelAvailable: Bool { get async }
    func synthesizeToWAV(text: String, rate: Double) async throws -> Data
}

/// Default local neural hook when no ONNX/Piper model bundle is installed on-device.
public struct UnconfiguredLocalNeuralTTSProvider: LocalNeuralTTSProvider {
    public let modelIdentifier: String

    public init(modelIdentifier: String = "sherpa-onnx-piper-vi-vn") {
        self.modelIdentifier = modelIdentifier
    }

    public var isModelAvailable: Bool {
        get async { false }
    }

    public func synthesizeToWAV(text: String, rate: Double) async throws -> Data {
        throw LocalNeuralTTSError.modelNotInstalled(modelIdentifier)
    }
}

// MARK: - Offline AVSpeechSynthesizer Fallback

/// Offline Vietnamese speech fallback powered by `AVSpeechSynthesizer`, used when
/// online neural engines (Edge, TikTok, Gemini) and local neural models are unavailable.
@MainActor
public final class AVSpeechFallbackProvider: NSObject, AVSpeechSynthesizerDelegate {
    private let synthesizer = AVSpeechSynthesizer()
    private var activeContinuation: CheckedContinuation<ScheduledSpeechOutcome, Never>?
    private var speakGeneration: UInt64 = 0

    public override init() {
        super.init()
        synthesizer.delegate = self
    }

    public var isSpeaking: Bool {
        synthesizer.isSpeaking
    }

    /// Speaks normalized Vietnamese text offline and awaits natural completion or cancellation.
    public func speak(text: String, settings: TTSSettings) async -> ScheduledSpeechOutcome {
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(text)
        let trimmed = (normalized.isEmpty ? text : normalized)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .completed }

        stop()
        speakGeneration &+= 1
        let myGeneration = speakGeneration

        let utterance = AVSpeechUtterance(string: trimmed)
        let preferredGender = VietnameseNeuralVoices.voice(for: settings.voiceId).gender
        utterance.voice = Self.selectBestVietnameseVoice(for: preferredGender)
        utterance.rate = mapSpeechRate(settings.rate)
        utterance.pitchMultiplier = mapPitchMultiplier(settings.pitch)

        return await withTaskCancellationHandler {
            await withCheckedContinuation { (continuation: CheckedContinuation<ScheduledSpeechOutcome, Never>) in
                self.activeContinuation = continuation
                self.synthesizer.speak(utterance)
            }
        } onCancel: {
            Task { @MainActor [weak self] in
                guard let self, self.speakGeneration == myGeneration else { return }
                self.stop()
            }
        }
    }

    public func pause() {
        if synthesizer.isSpeaking {
            synthesizer.pauseSpeaking(at: .word)
        }
    }

    public func resume() {
        if synthesizer.isPaused {
            synthesizer.continueSpeaking()
        }
    }

    public func stop() {
        speakGeneration &+= 1
        if synthesizer.isSpeaking || synthesizer.isPaused {
            synthesizer.stopSpeaking(at: .immediate)
        }
        finishContinuation(with: .cancelled)
    }

    // MARK: - AVSpeechSynthesizerDelegate

    nonisolated public func speechSynthesizer(
        _ synthesizer: AVSpeechSynthesizer,
        didFinish utterance: AVSpeechUtterance
    ) {
        Task { @MainActor [weak self] in
            self?.finishContinuation(with: .completed)
        }
    }

    nonisolated public func speechSynthesizer(
        _ synthesizer: AVSpeechSynthesizer,
        didCancel utterance: AVSpeechUtterance
    ) {
        Task { @MainActor [weak self] in
            self?.finishContinuation(with: .cancelled)
        }
    }

    // MARK: - Private Helpers

    private func finishContinuation(with outcome: ScheduledSpeechOutcome) {
        guard let continuation = activeContinuation else { return }
        activeContinuation = nil
        continuation.resume(returning: outcome)
    }

    /// Selects the highest-quality Apple Vietnamese voice (`.premium` > `.enhanced` > `.default`),
    /// preferring a voice whose gender matches `preferredGender` within the highest available tier.
    public nonisolated static func selectBestVietnameseVoice(
        for preferredGender: TTSVoiceGender,
        from voices: [AVSpeechSynthesisVoice] = AVSpeechSynthesisVoice.speechVoices()
    ) -> AVSpeechSynthesisVoice? {
        let viVoices = voices.filter { $0.language.lowercased().hasPrefix("vi") }
        guard !viVoices.isEmpty else {
            return AVSpeechSynthesisVoice(language: "vi-VN")
        }

        let sorted = viVoices.sorted { lhs, rhs in
            let lhsQuality = OfflineVoicePackManager.qualityRank(lhs.quality)
            let rhsQuality = OfflineVoicePackManager.qualityRank(rhs.quality)
            if lhsQuality != rhsQuality {
                return lhsQuality > rhsQuality
            }
            let lhsGenderMatch = matchesPreferredGender(lhs, preferred: preferredGender) ? 1 : 0
            let rhsGenderMatch = matchesPreferredGender(rhs, preferred: preferredGender) ? 1 : 0
            if lhsGenderMatch != rhsGenderMatch {
                return lhsGenderMatch > rhsGenderMatch
            }
            return lhs.name < rhs.name
        }

        return sorted.first
    }

    private nonisolated static func matchesPreferredGender(
        _ voice: AVSpeechSynthesisVoice,
        preferred: TTSVoiceGender
    ) -> Bool {
        switch preferred {
        case .male:
            if voice.gender == .male { return true }
            let lowered = voice.name.lowercased()
            return lowered.contains("lân") || lowered.contains("lan (male)") || lowered.contains("an")
        case .female:
            if voice.gender == .female { return true }
            let lowered = voice.name.lowercased()
            return lowered.contains("linh") || lowered.contains("my") || lowered.contains("hương")
        }
    }

    private func mapSpeechRate(_ rate: Double) -> Float {
        let clamped = rate.isFinite ? min(2.5, max(0.75, rate)) : 1.0
        // Map 1.0x -> AVSpeechUtteranceDefaultSpeechRate (~0.5), scaling cleanly within Apple's bounds.
        let scaled = Float(clamped) * AVSpeechUtteranceDefaultSpeechRate
        return min(AVSpeechUtteranceMaximumSpeechRate, max(AVSpeechUtteranceMinimumSpeechRate, scaled))
    }

    private func mapPitchMultiplier(_ pitch: Double) -> Float {
        let clamped = pitch.isFinite ? min(20.0, max(-20.0, pitch)) : 0.0
        let multiplier = Float(1.0 + clamped / 100.0)
        return min(1.5, max(0.5, multiplier))
    }
}
