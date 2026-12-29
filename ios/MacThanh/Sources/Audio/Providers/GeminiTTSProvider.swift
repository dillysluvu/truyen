import CryptoKit
import Foundation

public enum GeminiTTSError: LocalizedError, Sendable {
    case missingAPIKey
    case emptyText
    case quotaExhausted(String)
    case httpError(Int, String?)
    case emptyAudio

    public var errorDescription: String? {
        switch self {
        case .missingAPIKey:
            return "Chưa cấu hình Gemini API key trong Keychain."
        case .emptyText:
            return "Văn bản tổng hợp Gemini TTS bị rỗng."
        case .quotaExhausted(let model):
            return "Gemini TTS tạm hết hạn mức (429) trên mô hình \(model)."
        case .httpError(let status, let detail):
            return "Lỗi Gemini TTS (HTTP \(status)): \(detail ?? "Không xác định")"
        case .emptyAudio:
            return "Gemini TTS không trả về dữ liệu âm thanh."
        }
    }
}

/// Gemini 3.8 Studio TTS provider (`pro-nu-bac-sang`, `pro-nam-bac-am`) reading the user's
/// Gemini API key from `KeychainStoring`, with automatic model fallback and 5-minute 429 cooldown.
public final class GeminiTTSProvider: TTSProvider, @unchecked Sendable {
    public let providerId: TTSProviderId = .edgeTTS

    public static let interactionsEndpoint = URL(string: "https://generativelanguage.googleapis.com/v1beta/interactions")!
    public static let models = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"]
    public static let quotaCooldownSeconds: TimeInterval = 5 * 60

    private let keychain: KeychainStoring
    private let urlSession: URLSession
    private let lock = NSLock()
    private var cooldownUntil: [String: Date] = [:]

    public init(keychain: KeychainStoring, urlSession: URLSession = .shared) {
        self.keychain = keychain
        self.urlSession = urlSession
    }

    public func supports(voice: TTSVoiceOption) -> Bool {
        voice.engine == .gemini || voice.geminiVoice != nil
    }

    public func synthesize(
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult {
        let apiKey = resolveApiKey()
        guard !apiKey.isEmpty else {
            throw GeminiTTSError.missingAPIKey
        }

        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(text)
        let effectiveText = normalized.isEmpty ? text.trimmingCharacters(in: .whitespacesAndNewlines) : normalized
        guard !effectiveText.isEmpty else {
            throw GeminiTTSError.emptyText
        }

        let voiceName = voice.geminiVoice ?? voice.id.replacingOccurrences(of: "gemini-", with: "")
        let styleId = settings.narrationStyle ?? .natural
        let combinedStyle = Self.buildSpeechStyle(voice: voice, styleId: styleId)
        let keyHash = Self.hashApiKey(apiKey)

        var lastError: Error?
        var skippedDueToCooldown = false

        for model in Self.models {
            let cooldownKey = "\(model)|\(keyHash)"
            if let until = cooldownDate(for: cooldownKey), until > Date() {
                skippedDueToCooldown = true
                continue
            }

            let timeout: TimeInterval = model == "gemini-3.8-flash-tts" ? 14.0 : 12.0
            do {
                let wavData = try await synthesizeRequest(
                    model: model,
                    text: effectiveText,
                    voiceName: voiceName,
                    combinedStyle: combinedStyle,
                    apiKey: apiKey,
                    timeout: timeout
                )
                return TTSAudioSynthesisResult(
                    audioData: wavData,
                    format: .wav,
                    voiceId: voice.id,
                    engine: .gemini,
                    appliedClientSideRate: true,
                    fallbackNotice: nil
                )
            } catch let error as GeminiTTSError {
                lastError = error
                if case .quotaExhausted = error {
                    setCooldownDate(Date().addingTimeInterval(Self.quotaCooldownSeconds), for: cooldownKey)
                }
            } catch {
                lastError = error
            }
        }

        if let lastError {
            throw lastError
        }
        if skippedDueToCooldown {
            throw GeminiTTSError.quotaExhausted(Self.models.joined(separator: ", "))
        }
        throw GeminiTTSError.emptyAudio
    }

    // MARK: - Style & WAV Helpers

    public static func buildSpeechStyle(voice: TTSVoiceOption, styleId: NarrationStyleId) -> String {
        let base = voice.defaultStyle ?? "warm, natural Vietnamese audiobook narrator, clear pronunciation"
        let extra: String
        switch styleId {
        case .natural:
            extra = "balanced brisk audiobook rhythm (~245 WPM), crisp short comma pauses (~0.3s), clean sentence breaks (~0.7s), natural paragraph breath (~1.0s), subtle conversational inflection inside quotes"
        case .wuxia:
            extra = "poised heroic wuxia and xianxia storytelling tone, confident measured emphasis on martial arts and Sino-Vietnamese terms, crisp pacing without melodrama"
        case .bedtime:
            extra = "soft gentle soothing late-night bedtime reading tone, slightly slower relaxed cadence, mellow low-energy warmth"
        case .dramatic:
            extra = "expressive vivid emotional modulation for dialogue and tense action scenes, clear vocal contrast while staying natural and grounded"
        }
        return "\(base), \(extra)"
    }

    public static func wrapPCM16AsWAV(_ pcm: Data, sampleRate: Int = 24_000) -> Data {
        var header = Data(capacity: 44)
        let dataSize = UInt32(pcm.count)
        let riffSize = UInt32(36) &+ dataSize
        let rate = UInt32(sampleRate > 0 ? sampleRate : 24_000)
        let byteRate = rate &* 2

        header.append(contentsOf: "RIFF".utf8)
        appendUInt32LE(riffSize, to: &header)
        header.append(contentsOf: "WAVE".utf8)
        header.append(contentsOf: "fmt ".utf8)
        appendUInt32LE(16, to: &header)
        appendUInt16LE(1, to: &header)       // PCM
        appendUInt16LE(1, to: &header)       // Mono
        appendUInt32LE(rate, to: &header)
        appendUInt32LE(byteRate, to: &header)
        appendUInt16LE(2, to: &header)       // Block align
        appendUInt16LE(16, to: &header)      // Bits per sample
        header.append(contentsOf: "data".utf8)
        appendUInt32LE(dataSize, to: &header)

        var wav = Data(capacity: 44 + pcm.count)
        wav.append(header)
        wav.append(pcm)
        return wav
    }

    // MARK: - Private Network & State Helpers

    private func resolveApiKey() -> String {
        for key in ["geminiApiKey", "macthanh.geminiApiKey", "gemini_api_key", "GEMINI_API_KEY"] {
            if let value = try? keychain.loadSecret(forKey: key) {
                let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    return trimmed
                }
            }
        }
        return ""
    }

    private func synthesizeRequest(
        model: String,
        text: String,
        voiceName: String,
        combinedStyle: String,
        apiKey: String,
        timeout: TimeInterval
    ) async throws -> Data {
        var request = URLRequest(url: Self.interactionsEndpoint, timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(apiKey, forHTTPHeaderField: "x-goog-api-key")

        let body: [String: Any] = [
            "model": model,
            "store": false,
            "input": [
                [
                    "type": "user_input",
                    "content": [
                        [
                            "type": "text",
                            "text": text,
                            "annotations": [
                                [
                                    "type": "speech_metadata",
                                    "style": combinedStyle
                                ]
                            ]
                        ]
                    ]
                ]
            ],
            "response_format": ["type": "audio"],
            "generation_config": [
                "speech_config": [["voice": voiceName]]
            ]
        ]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await urlSession.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw GeminiTTSError.emptyAudio
        }

        if http.statusCode == 429 {
            throw GeminiTTSError.quotaExhausted(model)
        }

        guard (200...299).contains(http.statusCode) else {
            let bodyText = String(data: data, encoding: .utf8) ?? ""
            if bodyText.range(of: "RESOURCE_EXHAUSTED|quota|limit", options: [.regularExpression, .caseInsensitive]) != nil {
                throw GeminiTTSError.quotaExhausted(model)
            }
            throw GeminiTTSError.httpError(http.statusCode, bodyText.isEmpty ? nil : bodyText)
        }

        let decoded = try JSONDecoder().decode(GeminiInteractionsResponse.self, from: data)
        let stepAudio = decoded.steps?
            .first { $0.type == "model_output" }?
            .content?
            .first { $0.type == "audio" }

        let base64 = decoded.outputAudio?.data ?? stepAudio?.data
        let mime = (decoded.outputAudio?.mimeType ?? stepAudio?.mimeType ?? "").lowercased()

        guard let base64, let raw = Data(base64Encoded: base64), !raw.isEmpty else {
            throw GeminiTTSError.emptyAudio
        }

        if mime.contains("wav") || raw.prefix(4) == Data("RIFF".utf8) {
            return raw
        }

        let sampleRate = Self.extractSampleRate(from: mime) ?? 24_000
        return Self.wrapPCM16AsWAV(raw, sampleRate: sampleRate)
    }

    private func cooldownDate(for key: String) -> Date? {
        lock.lock()
        defer { lock.unlock() }
        return cooldownUntil[key]
    }

    private func setCooldownDate(_ date: Date, for key: String) {
        lock.lock()
        cooldownUntil[key] = date
        lock.unlock()
    }

    private static func hashApiKey(_ apiKey: String) -> String {
        let digest = SHA256.hash(data: Data(apiKey.utf8))
        return digest.prefix(6).map { String(format: "%02x", $0) }.joined()
    }

    private static func extractSampleRate(from mime: String) -> Int? {
        guard let regex = try? NSRegularExpression(pattern: #"rate=(\d+)"#),
              let match = regex.firstMatch(in: mime, range: NSRange(mime.startIndex..<mime.endIndex, in: mime)),
              match.numberOfRanges >= 2,
              let range = Range(match.range(at: 1), in: mime) else {
            return nil
        }
        return Int(mime[range])
    }

    private static func appendUInt32LE(_ value: UInt32, to data: inout Data) {
        var le = value.littleEndian
        withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
    }

    private static func appendUInt16LE(_ value: UInt16, to data: inout Data) {
        var le = value.littleEndian
        withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
    }
}

private struct GeminiInteractionsResponse: Decodable {
    struct AudioPayload: Decodable {
        let data: String?
        let mimeType: String?

        enum CodingKeys: String, CodingKey {
            case data
            case mimeType = "mime_type"
        }
    }

    struct StepContent: Decodable {
        let type: String?
        let data: String?
        let mimeType: String?

        enum CodingKeys: String, CodingKey {
            case type
            case data
            case mimeType = "mime_type"
        }
    }

    struct Step: Decodable {
        let type: String?
        let content: [StepContent]?
    }

    let outputAudio: AudioPayload?
    let steps: [Step]?

    enum CodingKeys: String, CodingKey {
        case outputAudio = "output_audio"
        case steps
    }
}
