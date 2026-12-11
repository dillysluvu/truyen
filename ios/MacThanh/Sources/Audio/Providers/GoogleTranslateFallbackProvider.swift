import Foundation

public enum GoogleTranslateFallbackError: LocalizedError, Sendable {
    case emptyText
    case timeout
    case httpError(Int)
    case emptyAudio

    public var errorDescription: String? {
        switch self {
        case .emptyText:
            return "Văn bản dự phòng rỗng."
        case .timeout:
            return "Hết thời gian chờ Google Dịch TTS."
        case .httpError(let status):
            return "Google Dịch TTS trả về HTTP \(status)."
        case .emptyAudio:
            return "Google Dịch TTS không trả về âm thanh."
        }
    }
}

/// Emergency last-resort MP3 fallback (`translate.google.com/translate_tts?client=gtx&tl=vi`),
/// strictly used ONLY when ALL neural engines (Azure / TikTok / Edge / Gemini) fail,
/// matching `synthesizeGoogleTranslateTTS` in `src/app/api/tts/route.ts`.
public final class GoogleTranslateFallbackProvider: TTSProvider, @unchecked Sendable {
    public let providerId: TTSProviderId = .edgeTTS

    private let urlSession: URLSession
    private let timeoutSeconds: TimeInterval

    public init(urlSession: URLSession = .shared, timeoutSeconds: TimeInterval = 5.0) {
        self.urlSession = urlSession
        self.timeoutSeconds = timeoutSeconds
    }

    public func supports(voice: TTSVoiceOption) -> Bool {
        true
    }

    public func synthesize(
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult {
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(text)
        let effectiveText = normalized.isEmpty ? text.trimmingCharacters(in: .whitespacesAndNewlines) : normalized
        let chunks = VietnameseTextNormalizer.splitShortChunks(effectiveText, maxChars: 180)
        guard !chunks.isEmpty else {
            throw GoogleTranslateFallbackError.emptyText
        }

        let buffers: [Data] = try await withThrowingTaskGroup(of: (Int, Data).self) { group in
            for (index, chunk) in chunks.enumerated() {
                group.addTask { [self] in
                    try Task.checkCancellation()
                    let data = try await self.fetchChunk(chunk)
                    return (index, data)
                }
            }

            var ordered = Array<Data?>(repeating: nil, count: chunks.count)
            for try await (index, data) in group {
                ordered[index] = data
            }
            return ordered.compactMap { $0 }
        }

        var combined = Data()
        for buf in buffers {
            combined.append(buf)
        }
        guard !combined.isEmpty else {
            throw GoogleTranslateFallbackError.emptyAudio
        }

        return TTSAudioSynthesisResult(
            audioData: combined,
            format: .mp3,
            voiceId: voice.id,
            engine: voice.engine,
            appliedClientSideRate: true,
            fallbackNotice: "Đang dùng giọng dự phòng khẩn cấp"
        )
    }

    private func fetchChunk(_ chunk: String) async throws -> Data {
        var components = URLComponents(string: "https://translate.google.com/translate_tts")
        components?.queryItems = [
            URLQueryItem(name: "ie", value: "UTF-8"),
            URLQueryItem(name: "client", value: "gtx"),
            URLQueryItem(name: "tl", value: "vi"),
            URLQueryItem(name: "q", value: chunk)
        ]
        guard let url = components?.url else {
            throw GoogleTranslateFallbackError.emptyText
        }

        var request = URLRequest(url: url, timeoutInterval: timeoutSeconds)
        request.httpMethod = "GET"
        request.setValue(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
            forHTTPHeaderField: "User-Agent"
        )

        let (data, response) = try await withThrowingTaskGroup(of: (Data, URLResponse).self) { group in
            group.addTask { [urlSession] in
                try await urlSession.data(for: request)
            }
            group.addTask { [timeoutSeconds] in
                try await Task.sleep(nanoseconds: UInt64(timeoutSeconds * 1_000_000_000))
                throw GoogleTranslateFallbackError.timeout
            }
            let first = try await group.next()!
            group.cancelAll()
            return first
        }

        guard let http = response as? HTTPURLResponse else {
            throw GoogleTranslateFallbackError.emptyAudio
        }
        guard (200...299).contains(http.statusCode) else {
            throw GoogleTranslateFallbackError.httpError(http.statusCode)
        }
        guard !data.isEmpty else {
            throw GoogleTranslateFallbackError.emptyAudio
        }
        return data
    }
}
