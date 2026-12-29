import Foundation

public enum GeminiAPIError: LocalizedError, Sendable, Equatable {
    case missingAPIKey
    case invalidAPIKey
    case emptyContent
    case invalidEndpoint(String)
    case rateLimited
    case safetyFiltered
    case networkUnavailable(String)
    case httpError(statusCode: Int, message: String)
    case emptyResponse
    case invalidMetadataJSON

    public var errorDescription: String? {
        switch self {
        case .missingAPIKey:
            return "Chưa có Gemini API Key. Hãy dán khóa API cá nhân hoặc thêm trong mục Cài đặt."
        case .invalidAPIKey:
            return "Gemini API Key không hợp lệ hoặc chưa được cấp quyền. Vui lòng kiểm tra lại khóa tại Google AI Studio."
        case .emptyContent:
            return "Nội dung đầu vào đang trống, không thể xử lý AI."
        case .invalidEndpoint(let model):
            return "Không thể tạo địa chỉ API hợp lệ cho mô hình \(model)."
        case .rateLimited:
            return "Đã vượt giới hạn lượt gọi Gemini (429). Vui lòng đợi vài giây rồi thử lại."
        case .safetyFiltered:
            return "Nội dung chương có chi tiết bị bộ lọc an toàn của Gemini từ chối xử lý."
        case .networkUnavailable(let detail):
            return detail
        case .httpError(let statusCode, let message):
            return "Lỗi Gemini (HTTP \(statusCode)): \(message)"
        case .emptyResponse:
            return "Không nhận được phản hồi từ Gemini."
        case .invalidMetadataJSON:
            return "AI trả về dữ liệu metadata chưa đúng định dạng JSON."
        }
    }

    var shouldFallbackToNextModel: Bool {
        switch self {
        case .missingAPIKey, .invalidAPIKey, .emptyContent, .invalidEndpoint, .safetyFiltered, .invalidMetadataJSON:
            return false
        case .rateLimited, .networkUnavailable, .httpError, .emptyResponse:
            return true
        }
    }
}

public final class GeminiAPIClient: AIServiceProviding {
    public static let defaultModels: [String] = [
        "gemini-4-neon",
        "gemini-4-argon",
        "gemini-4-hydrogen",
        "gemini-3.5-flash-lite",
    ]
    public static let defaultKeychainKey = "geminiApiKey"

    private static let baseEndpoint = "https://generativelanguage.googleapis.com/v1beta/models"

    private let urlSession: URLSession
    private let models: [String]
    private let requestTimeout: TimeInterval

    public init(
        urlSession: URLSession = .shared,
        models: [String] = GeminiAPIClient.defaultModels,
        requestTimeout: TimeInterval = 30
    ) {
        self.urlSession = urlSession
        self.models = models.isEmpty ? GeminiAPIClient.defaultModels : models
        self.requestTimeout = requestTimeout
    }

    public func runAction(
        _ payload: AIRequestPayload,
        apiKey: String
    ) async throws -> AIResponsePayload {
        let trimmedKey = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedKey.isEmpty else {
            return AIResponsePayload(
                ok: false,
                action: payload.action,
                error: GeminiAPIError.missingAPIKey.localizedDescription
            )
        }

        let trimmedContent = payload.content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedContent.isEmpty else {
            return AIResponsePayload(
                ok: false,
                action: payload.action,
                error: GeminiAPIError.emptyContent.localizedDescription
            )
        }

        let prompt = Self.buildPrompt(for: payload)
        var rawText = ""
        var lastError: Error?

        for model in models {
            try Task.checkCancellation()

            do {
                let candidateText = try await generateContent(
                    prompt: prompt,
                    model: model,
                    apiKey: trimmedKey
                ).trimmingCharacters(in: .whitespacesAndNewlines)

                if !candidateText.isEmpty {
                    rawText = candidateText
                    lastError = nil
                    break
                } else {
                    lastError = GeminiAPIError.emptyResponse
                }
            } catch is CancellationError {
                throw CancellationError()
            } catch let urlError as URLError where urlError.code == .cancelled {
                throw CancellationError()
            } catch let apiError as GeminiAPIError {
                lastError = apiError
                if !apiError.shouldFallbackToNextModel {
                    break
                }
            } catch let urlError as URLError {
                lastError = Self.mapURLError(urlError)
            } catch {
                lastError = error
            }
        }

        guard !rawText.isEmpty else {
            let message = lastError?.localizedDescription ?? GeminiAPIError.emptyResponse.localizedDescription
            return AIResponsePayload(
                ok: false,
                action: payload.action,
                error: "Lỗi gọi Gemini AI: \(message)"
            )
        }

        if payload.action == .generateMetadata {
            guard let metadata = Self.parseMetadataJSON(rawText) else {
                return AIResponsePayload(
                    ok: false,
                    action: payload.action,
                    result: rawText,
                    error: GeminiAPIError.invalidMetadataJSON.localizedDescription
                )
            }
            return AIResponsePayload(
                ok: true,
                action: payload.action,
                result: metadata.description,
                metadata: metadata
            )
        }

        return AIResponsePayload(
            ok: true,
            action: payload.action,
            result: rawText
        )
    }

    public static func buildPrompt(for payload: AIRequestPayload) -> String {
        let novelContext: String
        if let novelTitle = payload.novelTitle, !novelTitle.isEmpty {
            novelContext = "Bộ truyện: \"\(novelTitle)\". "
        } else {
            novelContext = ""
        }

        let chapterContext: String
        if let chapterTitle = payload.chapterTitle, !chapterTitle.isEmpty {
            chapterContext = "Chương: \"\(chapterTitle)\". "
        } else {
            chapterContext = ""
        }

        switch payload.action {
        case .generateMetadata:
            return [
                "Bạn là biên tập viên văn học mạng tiếng Việt giàu kinh nghiệm.",
                "Hãy đọc đoạn trích dưới đây và trả về DUY NHẤT một JSON hợp lệ (không bọc markdown ```json) theo cấu trúc:",
                #"{"title": "Tên truyện gợi ý", "author": "Tác giả (nếu đoán được hoặc Chưa rõ)", "genres": ["Thể loại 1", "Thể loại 2"], "description": "Đoạn giới thiệu hấp dẫn 2-3 câu bằng tiếng Việt"}"#,
                novelContext,
                "Đoạn trích:",
                String(payload.content.prefix(6000)),
            ].joined(separator: "\n\n")

        case .summarizeChapter:
            return [
                "Bạn là trợ lý đọc truyện tiếng Việt.",
                "\(novelContext)\(chapterContext)",
                "Hãy tóm tắt nội dung chương này thành 3 đến 5 gạch đầu dòng `- ` súc tích, giữ đúng tên nhân vật và tình tiết quan trọng, văn phong tự nhiên. Có thể dùng `**in đậm**` cho tên nhân vật hoặc sự kiện chính; không dùng thẻ HTML hay ký tự trang trí thừa:",
                String(payload.content.prefix(12000)),
            ].joined(separator: "\n\n")

        case .explainTerm:
            if payload.term == CharacterLoreExtractor.loreExtractionMarker {
                return [
                    "Bạn là chuyên gia phân tích hồ sơ nhân vật, cảnh giới tu luyện và thế lực trong tiểu thuyết tiên hiệp, huyền huyễn, kiếm hiệp và kỳ ảo.",
                    "\(novelContext)\(chapterContext)",
                    "Chỉ dựa vào các đoạn văn được cung cấp dưới đây (tuyệt đối không suy diễn hoặc tiết lộ nội dung chưa xuất hiện), hãy trích xuất danh sách nhân vật, cảnh giới và thế lực quan trọng.",
                    "Trả về DUY NHẤT một mảng JSON hợp lệ (không bọc markdown ```json), mỗi phần tử có cấu trúc:",
                    #"[{"name": "Tên thực thể", "aliases": ["Biệt danh"], "category": "character|realm|faction", "role": "Vai trò ngắn gọn (VD: Nhân vật chính, Cảnh giới, Thế lực)", "realmOrTitle": "Cảnh giới hoặc danh hiệu hiện tại", "summary": "Mô tả 1-2 câu chỉ dựa trên các chương đã đọc", "firstSeenChapterIndex": 1}]"#,
                    String(payload.content.prefix(24000)),
                ].joined(separator: "\n\n")
            }

            let term = payload.term ?? ""
            return [
                "Bạn là chuyên gia giải thích thuật ngữ tiên hiệp, huyền huyễn, kiếm hiệp và kỳ ảo Trung-Việt.",
                "\(novelContext)\(chapterContext)",
                "Hãy giải thích ngắn gọn, dễ hiểu (3-5 câu tiếng Việt hoặc 2-4 gạch đầu dòng `- ` rõ ý) về thuật ngữ / cảnh giới / nhân vật / điển tích sau trong ngữ cảnh đoạn truyện bên dưới: \"\(term)\". Chỉ dùng Markdown chuẩn sạch sẽ (không dùng thẻ HTML).",
                "Ngữ cảnh trích đoạn:",
                String(payload.content.prefix(6000)),
            ].joined(separator: "\n\n")

        case .smoothConvert:
            return [
                "Bạn là biên tập viên văn học dịch tiếng Việt.",
                "\(novelContext)\(chapterContext)",
                "Hãy biên tập lại đoạn văn convert thô bên dưới thành tiếng Việt văn học mượt mà, tự nhiên, giàu nhịp điệu, giữ nguyên 100% cốt truyện, tên nhân vật và thuật ngữ Hán-Việt. Không thêm bình luận ngoài lề, chỉ trả về văn bản đã biên tập:",
                String(payload.content.prefix(10000)),
            ].joined(separator: "\n\n")
        }
    }

    public static func parseMetadataJSON(_ rawText: String) -> AIMetadataResult? {
        let cleaned = stripMarkdownCodeFences(rawText)
        guard !cleaned.isEmpty, let data = cleaned.data(using: .utf8) else {
            return nil
        }

        guard let rawObject = try? JSONSerialization.jsonObject(with: data),
              let dict = rawObject as? [String: Any] else {
            return nil
        }

        let title = (dict["title"] as? String) ?? "Truyện mới"
        let author = (dict["author"] as? String) ?? "Chưa rõ"

        let genres: [String]
        if let rawGenres = dict["genres"] as? [Any] {
            genres = Array(rawGenres.compactMap { $0 as? String }.prefix(4))
        } else {
            genres = ["Tiên Hiệp"]
        }

        let description = (dict["description"] as? String) ?? "Chưa có mô tả."

        return AIMetadataResult(
            title: title,
            author: author,
            genres: genres,
            description: description
        )
    }

    static func stripMarkdownCodeFences(_ rawText: String) -> String {
        var cleaned = rawText.trimmingCharacters(in: .whitespacesAndNewlines)

        if let leadingRange = cleaned.range(
            of: #"^```(?:json)?\s*"#,
            options: [.regularExpression, .caseInsensitive]
        ) {
            cleaned.removeSubrange(leadingRange)
        }

        if let trailingRange = cleaned.range(
            of: #"\s*```$"#,
            options: [.regularExpression]
        ) {
            cleaned.removeSubrange(trailingRange)
        }

        return cleaned.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func classifyHTTPStatus(
        _ statusCode: Int,
        apiMessage: String?,
        model: String
    ) -> GeminiAPIError {
        let trimmed = apiMessage?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let lower = trimmed.lowercased()

        switch statusCode {
        case 401:
            return .invalidAPIKey
        case 403:
            if lower.contains("api key") || lower.contains("api_key") || lower.contains("unauthenticated") || lower.contains("invalid key") {
                return .invalidAPIKey
            }
            let detail = trimmed.isEmpty ? "Không có quyền truy cập mô hình \(model)." : trimmed
            return .httpError(statusCode: 403, message: detail)
        case 400:
            if lower.contains("api key") || lower.contains("api_key") || lower.contains("permission") {
                return .invalidAPIKey
            }
            let detail = trimmed.isEmpty ? "Dữ liệu gửi lên không hợp lệ." : trimmed
            return .httpError(statusCode: 400, message: detail)
        case 404:
            return .httpError(statusCode: 404, message: "Mô hình \(model) hiện không khả dụng.")
        case 429:
            return .rateLimited
        case 500 ... 599:
            let detail = trimmed.isEmpty
                ? "Máy chủ Gemini tạm thời quá tải, đang thử mô hình dự phòng."
                : trimmed
            return .httpError(statusCode: statusCode, message: detail)
        default:
            let detail = trimmed.isEmpty
                ? HTTPURLResponse.localizedString(forStatusCode: statusCode)
                : trimmed
            return .httpError(statusCode: statusCode, message: detail)
        }
    }

    static func mapURLError(_ error: URLError) -> GeminiAPIError {
        switch error.code {
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed:
            return .networkUnavailable("Không có kết nối mạng. Vui lòng kiểm tra Wi-Fi hoặc dữ liệu di động.")
        case .timedOut:
            return .networkUnavailable("Kết nối tới Gemini quá thời gian chờ. Vui lòng thử lại.")
        case .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .secureConnectionFailed:
            return .networkUnavailable("Không thể kết nối tới máy chủ Gemini (\(error.localizedDescription)).")
        default:
            return .networkUnavailable("Lỗi kết nối mạng: \(error.localizedDescription)")
        }
    }

    private static func generationConfig(for model: String) -> GenerateContentConfig? {
        switch model {
        case "gemini-4-neon", "gemini-4-argon", "gemini-4-hydrogen":
            return GenerateContentConfig(thinkingConfig: ThinkingConfig(thinkingLevel: "medium"))
        case "gemini-3.5-flash-lite", "gemini-3.8-flash":
            return GenerateContentConfig(thinkingConfig: ThinkingConfig(thinkingLevel: "low"))
        default:
            return nil
        }
    }

    // MARK: - Private Networking

    private func generateContent(
        prompt: String,
        model: String,
        apiKey: String
    ) async throws -> String {
        let encodedModel = model.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? model
        guard let url = URL(string: "\(Self.baseEndpoint)/\(encodedModel):generateContent") else {
            throw GeminiAPIError.invalidEndpoint(model)
        }

        var request = URLRequest(url: url, timeoutInterval: requestTimeout)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(apiKey, forHTTPHeaderField: "x-goog-api-key")

        let requestBody = GenerateContentRequest(
            contents: [
                GenerateContentMessage(
                    parts: [GenerateContentPart(text: prompt)]
                ),
            ],
            generationConfig: Self.generationConfig(for: model)
        )
        request.httpBody = try JSONEncoder().encode(requestBody)

        let (data, response) = try await urlSession.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw GeminiAPIError.emptyResponse
        }

        guard (200 ..< 300).contains(httpResponse.statusCode) else {
            let apiErrorMessage = Self.extractErrorMessage(from: data)
            throw Self.classifyHTTPStatus(
                httpResponse.statusCode,
                apiMessage: apiErrorMessage,
                model: model
            )
        }

        let decoded = try JSONDecoder().decode(GenerateContentResponse.self, from: data)
        if let error = decoded.error {
            throw Self.classifyHTTPStatus(
                error.code ?? httpResponse.statusCode,
                apiMessage: error.message,
                model: model
            )
        }

        let candidate = decoded.candidates?.first
        let finishReason = candidate?.finishReason?.uppercased() ?? ""

        guard let parts = candidate?.content?.parts else {
            if finishReason == "SAFETY" || finishReason == "PROHIBITED_CONTENT" || finishReason == "BLOCKLIST" {
                throw GeminiAPIError.safetyFiltered
            }
            return ""
        }

        let text = parts
            .filter { $0.thought != true }
            .compactMap(\.text)
            .joined()
            .trimmingCharacters(in: .whitespacesAndNewlines)

        if text.isEmpty && (finishReason == "SAFETY" || finishReason == "PROHIBITED_CONTENT" || finishReason == "BLOCKLIST") {
            throw GeminiAPIError.safetyFiltered
        }

        return text
    }

    private static func extractErrorMessage(from data: Data) -> String? {
        guard let decoded = try? JSONDecoder().decode(GenerateContentResponse.self, from: data),
              let message = decoded.error?.message?.trimmingCharacters(in: .whitespacesAndNewlines),
              !message.isEmpty else {
            return nil
        }
        return message
    }
}

// MARK: - Gemini REST Payloads

private struct GenerateContentRequest: Encodable {
    let contents: [GenerateContentMessage]
    let generationConfig: GenerateContentConfig?
}

private struct GenerateContentConfig: Encodable {
    let thinkingConfig: ThinkingConfig
}

private struct ThinkingConfig: Encodable {
    let thinkingLevel: String
}

private struct GenerateContentMessage: Encodable {
    let parts: [GenerateContentPart]
}

private struct GenerateContentPart: Encodable {
    let text: String
}

private struct GenerateContentResponse: Decodable {
    let candidates: [ResponseCandidate]?
    let error: ResponseError?

    struct ResponseCandidate: Decodable {
        let content: ResponseContent?
        let finishReason: String?
    }

    struct ResponseContent: Decodable {
        let parts: [ResponsePart]?
    }

    struct ResponsePart: Decodable {
        let text: String?
        let thought: Bool?
    }

    struct ResponseError: Decodable {
        let code: Int?
        let message: String?
    }
}
