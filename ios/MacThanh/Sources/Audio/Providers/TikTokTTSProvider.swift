import Foundation

public enum TikTokTTSError: LocalizedError, Sendable {
    case emptyText
    case invalidEndpoint
    case timeout
    case httpError(Int, String?)
    case invalidPayload(String)

    public var errorDescription: String? {
        switch self {
        case .emptyText:
            return "Văn bản tổng hợp TikTok TTS bị rỗng."
        case .invalidEndpoint:
            return "Địa chỉ máy chủ TikTok TTS không hợp lệ."
        case .timeout:
            return "Hết thời gian chờ phản hồi từ TikTok TTS."
        case .httpError(let status, let detail):
            return "Lỗi máy chủ TikTok TTS (HTTP \(status)): \(detail ?? "Không xác định")"
        case .invalidPayload(let detail):
            return "Dữ liệu âm thanh TikTok TTS không hợp lệ: \(detail)"
        }
    }
}

/// Native Vietnamese TikTok Neural TTS provider supporting `tiktok-huong`, `tiktok-bv560`,
/// and `tiktok-bv075` (with optional custom personal MacThanh server base URL override).
public final class TikTokTTSProvider: TTSProvider, @unchecked Sendable {
    public let providerId: TTSProviderId = .edgeTTS

    public static let defaultUpstreamEndpoint = URL(string: "https://tiktok-tts.weilnet.workers.dev/api/generation")!
    public static let maxUtf8BytesPerChunk = 270
    public static let customServerDefaultsKey = "macthanh.tts.customServerBaseURL"

    private let urlSession: URLSession
    private let keychain: KeychainStoring?
    private let lock = NSLock()
    private var explicitCustomServerBaseURL: URL?

    public init(
        urlSession: URLSession = .shared,
        keychain: KeychainStoring? = nil,
        customServerBaseURL: URL? = nil
    ) {
        self.urlSession = urlSession
        self.keychain = keychain
        self.explicitCustomServerBaseURL = customServerBaseURL
    }

    public func setCustomServerBaseURL(_ url: URL?) {
        lock.lock()
        explicitCustomServerBaseURL = url
        lock.unlock()
    }

    public func supports(voice: TTSVoiceOption) -> Bool {
        voice.engine == .tiktok || voice.tiktokVoice != nil
    }

    public func synthesize(
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult {
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(text)
        let effectiveText = normalized.isEmpty ? text.trimmingCharacters(in: .whitespacesAndNewlines) : normalized
        guard !effectiveText.isEmpty else {
            throw TikTokTTSError.emptyText
        }

        // If a personal MacThanh server base URL is configured, try its `/api/tts` endpoint first.
        if let customBase = resolveCustomServerBaseURL() {
            do {
                return try await synthesizeViaCustomServer(
                    baseURL: customBase,
                    text: effectiveText,
                    voice: voice,
                    settings: settings
                )
            } catch {
                if Task.isCancelled { throw error }
                // Fall back cleanly to direct TikTok endpoint
            }
        }

        let tiktokVoiceId = voice.tiktokVoice ?? (voice.gender == .male ? "BV560_streaming" : "vi_female_huong")
        let chunks = VietnameseTextNormalizer.splitChunksByUtf8Bytes(
            effectiveText,
            maxBytes: Self.maxUtf8BytesPerChunk
        )
        guard !chunks.isEmpty else {
            throw TikTokTTSError.emptyText
        }

        var combined = Data()
        for chunk in chunks {
            try Task.checkCancellation()
            let mp3 = try await synthesizeChunkWithRetry(chunk: chunk, tiktokVoice: tiktokVoiceId)
            combined.append(mp3)
        }

        guard !combined.isEmpty else {
            throw TikTokTTSError.invalidPayload("Dữ liệu MP3 trả về rỗng.")
        }

        return TTSAudioSynthesisResult(
            audioData: combined,
            format: .mp3,
            voiceId: voice.id,
            engine: .tiktok,
            appliedClientSideRate: true,
            fallbackNotice: nil
        )
    }

    // MARK: - Custom Personal Server

    private func resolveCustomServerBaseURL() -> URL? {
        lock.lock()
        let explicit = explicitCustomServerBaseURL
        lock.unlock()
        if let explicit { return explicit }

        if let keychain {
            for key in ["customTTSBaseURL", "macthanh.customTTSBaseURL", "customServerUrl"] {
                if let raw = try? keychain.loadSecret(forKey: key),
                   let url = sanitizedServerURL(raw) {
                    return url
                }
            }
        }

        if let raw = UserDefaults.standard.string(forKey: Self.customServerDefaultsKey),
           let url = sanitizedServerURL(raw) {
            return url
        }

        return nil
    }

    private func sanitizedServerURL(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else {
            return nil
        }
        return url
    }

    private func synthesizeViaCustomServer(
        baseURL: URL,
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult {
        let endpoint = baseURL.appendingPathComponent("api/tts")
        var request = URLRequest(url: endpoint, timeoutInterval: 15.0)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let payload: [String: Any] = [
            "text": text,
            "voice": voice.id,
            "rate": settings.rate,
            "pitch": settings.pitch,
            "style": (settings.narrationStyle ?? .natural).rawValue
        ]
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)

        let (data, response) = try await performRequestWithTimeout(request, timeoutSeconds: 15.0)
        guard let http = response as? HTTPURLResponse else {
            throw TikTokTTSError.invalidPayload("Phản hồi HTTP không hợp lệ.")
        }
        guard (200...299).contains(http.statusCode) else {
            let msg = String(data: data, encoding: .utf8)
            throw TikTokTTSError.httpError(http.statusCode, msg)
        }
        guard !data.isEmpty else {
            throw TikTokTTSError.invalidPayload("Máy chủ cá nhân trả về âm thanh rỗng.")
        }

        let contentType = http.value(forHTTPHeaderField: "Content-Type")?.lowercased() ?? ""
        if contentType.contains("text/html") || contentType.contains("application/json") {
            throw TikTokTTSError.invalidPayload("Máy chủ cá nhân không trả về luồng âm thanh.")
        }
        let format: TTSAudioFormat = contentType.contains("wav") ? .wav : .mp3
        let fallbackHeader = http.value(forHTTPHeaderField: "X-TTS-Fallback")
        let engineHeader = http.value(forHTTPHeaderField: "X-TTS-Engine")?.lowercased() ?? "tiktok"
        let appliedClientRate = (engineHeader != "edge" && engineHeader != "azure")

        return TTSAudioSynthesisResult(
            audioData: data,
            format: format,
            voiceId: voice.id,
            engine: voice.engine,
            appliedClientSideRate: appliedClientRate,
            fallbackNotice: fallbackHeader
        )
    }

    // MARK: - Direct TikTok Chunk Synthesis

    private func synthesizeChunkWithRetry(chunk: String, tiktokVoice: String) async throws -> Data {
        do {
            return try await synthesizeChunkOnce(chunk: chunk, tiktokVoice: tiktokVoice)
        } catch {
            if Task.isCancelled || shouldSkipRetry(for: error) { throw error }
            return try await synthesizeChunkOnce(chunk: chunk, tiktokVoice: tiktokVoice)
        }
    }

    private func synthesizeChunkOnce(chunk: String, tiktokVoice: String) async throws -> Data {
        var request = URLRequest(url: Self.defaultUpstreamEndpoint, timeoutInterval: 10.0)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let body = TikTokGenerationRequest(text: chunk, voice: tiktokVoice)
        request.httpBody = try JSONEncoder().encode(body)

        let (data, response) = try await performRequestWithTimeout(request, timeoutSeconds: 12.0)
        guard let http = response as? HTTPURLResponse else {
            throw TikTokTTSError.invalidPayload("Phản hồi không phải HTTP.")
        }
        guard (200...299).contains(http.statusCode) else {
            let msg = String(data: data, encoding: .utf8)
            throw TikTokTTSError.httpError(http.statusCode, msg)
        }

        let decoded = try JSONDecoder().decode(TikTokGenerationResponse.self, from: data)
        guard let base64 = decoded.data, !base64.isEmpty else {
            throw TikTokTTSError.invalidPayload(decoded.error ?? "Thiếu dữ liệu base64.")
        }
        guard let audioBytes = Data(base64Encoded: base64), !audioBytes.isEmpty else {
            throw TikTokTTSError.invalidPayload("Không thể giải mã base64 từ TikTok TTS.")
        }
        return audioBytes
    }

    private func performRequestWithTimeout(
        _ request: URLRequest,
        timeoutSeconds: TimeInterval
    ) async throws -> (Data, URLResponse) {
        try await withThrowingTaskGroup(of: (Data, URLResponse).self) { group in
            group.addTask { [urlSession] in
                try await urlSession.data(for: request)
            }
            group.addTask {
                try await Task.sleep(nanoseconds: UInt64(timeoutSeconds * 1_000_000_000))
                throw TikTokTTSError.timeout
            }
            let result = try await group.next()!
            group.cancelAll()
            return result
        }
    }

    private func shouldSkipRetry(for error: Error) -> Bool {
        if case TikTokTTSError.timeout = error { return true }
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain {
            return nsError.code == NSURLErrorNotConnectedToInternet
                || nsError.code == NSURLErrorNetworkConnectionLost
                || nsError.code == NSURLErrorTimedOut
                || nsError.code == NSURLErrorCannotFindHost
                || nsError.code == NSURLErrorCannotConnectToHost
        }
        return false
    }
}

private struct TikTokGenerationRequest: Encodable {
    let text: String
    let voice: String
}

private struct TikTokGenerationResponse: Decodable {
    let success: Bool?
    let data: String?
    let error: String?
}
