import XCTest
@testable import MacThanh

final class AIStudioTests: XCTestCase {
    override func tearDown() {
        MockURLProtocol.reset()
        super.tearDown()
    }

    // MARK: - GeminiAPIClient.buildPrompt

    func testBuildPromptGenerateMetadata() {
        let longContent = String(repeating: "A", count: 7500)
        let payload = AIRequestPayload(
            action: .generateMetadata,
            novelTitle: "Phàm Nhân Tu Tiên",
            chapterTitle: "Chương 1",
            content: longContent
        )

        let prompt = GeminiAPIClient.buildPrompt(for: payload)

        XCTAssertTrue(prompt.contains("biên tập viên văn học mạng tiếng Việt"))
        XCTAssertTrue(prompt.contains("DUY NHẤT một JSON hợp lệ"))
        XCTAssertTrue(prompt.contains(#"Bộ truyện: "Phàm Nhân Tu Tiên"."#))
        XCTAssertTrue(prompt.contains("Đoạn trích:"))
        XCTAssertFalse(prompt.contains(String(repeating: "A", count: 6001)))
        XCTAssertTrue(prompt.contains(String(repeating: "A", count: 6000)))
    }

    func testBuildPromptSummarizeChapter() {
        let longContent = String(repeating: "B", count: 13000)
        let payload = AIRequestPayload(
            action: .summarizeChapter,
            novelTitle: "Mặc Thanh Ký",
            chapterTitle: "Chương 5: Nhập Môn",
            content: longContent
        )

        let prompt = GeminiAPIClient.buildPrompt(for: payload)

        XCTAssertTrue(prompt.contains("trợ lý đọc truyện tiếng Việt"))
        XCTAssertTrue(prompt.contains(#"Bộ truyện: "Mặc Thanh Ký". Chương: "Chương 5: Nhập Môn"."#))
        XCTAssertTrue(prompt.contains("3 đến 5 gạch đầu dòng"))
        XCTAssertFalse(prompt.contains(String(repeating: "B", count: 12001)))
        XCTAssertTrue(prompt.contains(String(repeating: "B", count: 12000)))
    }

    func testBuildPromptExplainTerm() {
        let longContent = String(repeating: "C", count: 7000)
        let payload = AIRequestPayload(
            action: .explainTerm,
            novelTitle: "Tiên Nghịch",
            chapterTitle: "Chương 10",
            content: longContent,
            term: "Trúc Cơ"
        )

        let prompt = GeminiAPIClient.buildPrompt(for: payload)

        XCTAssertTrue(prompt.contains("chuyên gia giải thích thuật ngữ tiên hiệp"))
        XCTAssertTrue(prompt.contains(#""Trúc Cơ""#))
        XCTAssertTrue(prompt.contains("Ngữ cảnh trích đoạn:"))
        XCTAssertFalse(prompt.contains(String(repeating: "C", count: 6001)))
        XCTAssertTrue(prompt.contains(String(repeating: "C", count: 6000)))
    }

    func testBuildPromptSmoothConvert() {
        let longContent = String(repeating: "D", count: 11000)
        let payload = AIRequestPayload(
            action: .smoothConvert,
            novelTitle: "Đấu Phá",
            chapterTitle: "Chương 2",
            content: longContent
        )

        let prompt = GeminiAPIClient.buildPrompt(for: payload)

        XCTAssertTrue(prompt.contains("biên tập viên văn học dịch tiếng Việt"))
        XCTAssertTrue(prompt.contains("đoạn văn convert thô"))
        XCTAssertFalse(prompt.contains(String(repeating: "D", count: 10001)))
        XCTAssertTrue(prompt.contains(String(repeating: "D", count: 10000)))
    }

    // MARK: - GeminiAPIClient.parseMetadataJSON

    func testParseMetadataJSONClean() {
        let raw = """
        {
          "title": "Thanh Vân Chí",
          "author": "Tiêu Đỉnh",
          "genres": ["Tiên Hiệp", "Huyền Huyễn", "Kiếm Hiệp", "Cổ Trang", "Thừa"],
          "description": "Thiếu niên Trương Tiểu Phàm bước vào con đường tu chân đầy biến cố."
        }
        """

        let result = GeminiAPIClient.parseMetadataJSON(raw)

        XCTAssertEqual(result?.title, "Thanh Vân Chí")
        XCTAssertEqual(result?.author, "Tiêu Đỉnh")
        XCTAssertEqual(result?.genres, ["Tiên Hiệp", "Huyền Huyễn", "Kiếm Hiệp", "Cổ Trang"])
        XCTAssertEqual(result?.description, "Thiếu niên Trương Tiểu Phàm bước vào con đường tu chân đầy biến cố.")
    }

    func testParseMetadataJSONFenced() {
        let raw = """
        ```json
        {
          "title": "Phàm Nhân Tu Tiên",
          "author": "Vong Ngữ",
          "genres": ["Tiên Hiệp", "Phàm Nhân Lưu"],
          "description": "Hành trình tu đạo thận trọng của Hàn Lập."
        }
        ```
        """

        let result = GeminiAPIClient.parseMetadataJSON(raw)

        XCTAssertNotNil(result)
        XCTAssertEqual(result?.title, "Phàm Nhân Tu Tiên")
        XCTAssertEqual(result?.author, "Vong Ngữ")
        XCTAssertEqual(result?.genres, ["Tiên Hiệp", "Phàm Nhân Lưu"])
    }

    func testParseMetadataJSONMalformedFallback() {
        XCTAssertNil(GeminiAPIClient.parseMetadataJSON("Không phải JSON hợp lệ {broken"))
        XCTAssertNil(GeminiAPIClient.parseMetadataJSON("[1, 2, 3]"))
        XCTAssertNil(GeminiAPIClient.parseMetadataJSON("   "))

        let partial = GeminiAPIClient.parseMetadataJSON(#"{"title": "Truyện Thử Nghiệm"}"#)
        XCTAssertEqual(partial?.title, "Truyện Thử Nghiệm")
        XCTAssertEqual(partial?.author, "Chưa rõ")
        XCTAssertEqual(partial?.genres, ["Tiên Hiệp"])
        XCTAssertEqual(partial?.description, "Chưa có mô tả.")
    }

    // MARK: - GeminiAPIClient URLProtocol Fallback & Error Handling

    func testGeminiAPIClientFallbackFromPrimaryToSecondaryModelOnHTTPError() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: config)

        var seenModels: [String] = []
        var seenAPIKeys: [String] = []

        MockURLProtocol.setHandler { request in
            let path = request.url?.path ?? ""
            seenAPIKeys.append(request.value(forHTTPHeaderField: "x-goog-api-key") ?? "")

            if path.contains("/gemini-4-hydrogen:generateContent") {
                seenModels.append("gemini-4-hydrogen")
                let response = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 503,
                    httpVersion: nil,
                    headerFields: nil
                )!
                let errorData = #"{"error":{"code":503,"message":"Model overloaded"}}"#.data(using: .utf8)!
                return (response, errorData)
            }

            if path.contains("/gemini-3.8-flash:generateContent") {
                seenModels.append("gemini-3.8-flash")
                let response = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: nil,
                    headerFields: nil
                )!
                let okData = #"{"candidates":[{"content":{"parts":[{"text":"- Ý chính 1\n- Ý chính 2"}]}}]}"#.data(using: .utf8)!
                return (response, okData)
            }

            XCTFail("Unexpected request URL: \(path)")
            throw URLError(.badURL)
        }

        let client = GeminiAPIClient(
            urlSession: session,
            models: ["gemini-4-hydrogen", "gemini-3.8-flash"]
        )
        let payload = AIRequestPayload(
            action: .summarizeChapter,
            novelTitle: "Test Novel",
            chapterTitle: "Chương 1",
            content: "Hàn Lập bước vào Thất Huyền Môn."
        )

        let result = try await client.runAction(payload, apiKey: "test-secret-key")

        XCTAssertTrue(result.ok)
        XCTAssertEqual(result.result, "- Ý chính 1\n- Ý chính 2")
        XCTAssertEqual(seenModels, ["gemini-4-hydrogen", "gemini-3.8-flash"])
        XCTAssertEqual(seenAPIKeys, ["test-secret-key", "test-secret-key"])
    }

    func testGeminiAPIClientFallbackOnEmptyPrimaryResponse() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: config)

        MockURLProtocol.setHandler { request in
            let path = request.url?.path ?? ""
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: nil,
                headerFields: nil
            )!

            if path.contains("/\(GeminiAPIClient.defaultModels[0]):generateContent") {
                let emptyData = #"{"candidates":[{"content":{"parts":[{"text":"   "}]}}]}"#.data(using: .utf8)!
                return (response, emptyData)
            }

            let okData = #"{"candidates":[{"content":{"parts":[{"text":"Giải thích Trúc Cơ kỳ."}]}}]}"#.data(using: .utf8)!
            return (response, okData)
        }

        let client = GeminiAPIClient(urlSession: session)
        let payload = AIRequestPayload(
            action: .explainTerm,
            content: "Trúc Cơ là cảnh giới thứ hai.",
            term: "Trúc Cơ"
        )

        let response = try await client.runAction(payload, apiKey: "abc")
        XCTAssertTrue(response.ok)
        XCTAssertEqual(response.result, "Giải thích Trúc Cơ kỳ.")
    }

    func testGeminiAPIClientReturnsVietnameseRateLimitErrorWhenAllModels429() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: config)

        var attempts = 0
        MockURLProtocol.setHandler { request in
            attempts += 1
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 429,
                httpVersion: nil,
                headerFields: nil
            )!
            let data = #"{"error":{"code":429,"message":"Quota exceeded"}}"#.data(using: .utf8)!
            return (response, data)
        }

        let client = GeminiAPIClient(urlSession: session)
        let response = try await client.runAction(
            AIRequestPayload(action: .smoothConvert, content: "Văn bản convert"),
            apiKey: "key"
        )

        XCTAssertFalse(response.ok)
        XCTAssertEqual(attempts, GeminiAPIClient.defaultModels.count)
        XCTAssertTrue(response.error?.contains("429") == true)
        XCTAssertTrue(response.error?.contains("giới hạn lượt gọi") == true)
    }

    func testGeminiAPIClientInvalidAPIKeyFailsFastWithoutRetry() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: config)

        var attempts = 0
        MockURLProtocol.setHandler { request in
            attempts += 1
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 400,
                httpVersion: nil,
                headerFields: nil
            )!
            let data = #"{"error":{"code":400,"message":"API key not valid. Please pass a valid API key."}}"#.data(using: .utf8)!
            return (response, data)
        }

        let client = GeminiAPIClient(urlSession: session)
        let response = try await client.runAction(
            AIRequestPayload(action: .summarizeChapter, content: "Nội dung chương 1."),
            apiKey: "bad-key"
        )

        XCTAssertFalse(response.ok)
        XCTAssertEqual(attempts, 1)
        XCTAssertTrue(response.error?.contains("API Key không hợp lệ") == true)
    }

    func testGeminiAPIClientOfflineReturnsFriendlyVietnameseMessage() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: config)

        MockURLProtocol.setHandler { _ in
            throw URLError(.notConnectedToInternet)
        }

        let client = GeminiAPIClient(urlSession: session, models: ["gemini-3.8-flash"])
        let response = try await client.runAction(
            AIRequestPayload(action: .summarizeChapter, content: "Nội dung chương."),
            apiKey: "valid-key"
        )

        XCTAssertFalse(response.ok)
        XCTAssertTrue(response.error?.contains("Không có kết nối mạng") == true)
    }

    func testGeminiAPIClientFiltersThoughtPartsAndHandlesSafetyFinishReason() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: config)

        MockURLProtocol.setHandler { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: nil,
                headerFields: nil
            )!
            let data = #"{"candidates":[{"content":{"parts":[{"text":"Internal chain of thought","thought":true},{"text":"Kết quả sạch sẽ."}]},"finishReason":"STOP"}]}"#.data(using: .utf8)!
            return (response, data)
        }

        let client = GeminiAPIClient(urlSession: session)
        let okResponse = try await client.runAction(
            AIRequestPayload(action: .summarizeChapter, content: "Nội dung."),
            apiKey: "valid-key"
        )
        XCTAssertTrue(okResponse.ok)
        XCTAssertEqual(okResponse.result, "Kết quả sạch sẽ.")

        MockURLProtocol.setHandler { request in
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: nil,
                headerFields: nil
            )!
            let data = #"{"candidates":[{"finishReason":"SAFETY"}]}"#.data(using: .utf8)!
            return (response, data)
        }

        let blockedResponse = try await client.runAction(
            AIRequestPayload(action: .summarizeChapter, content: "Nội dung."),
            apiKey: "valid-key"
        )
        XCTAssertFalse(blockedResponse.ok)
        XCTAssertTrue(blockedResponse.error?.contains("bộ lọc an toàn") == true)
    }

    // MARK: - CharacterLoreExtractor Anti-Spoiler Filtering

    func testCharacterLoreExtractorLoadVisibleLoreAntiSpoiler() async throws {
        let store = InMemoryLibraryStore()
        let keychain = InMemoryKeychainStore()
        let aiService = MockAIService()

        try await store.upsertCharacterLore(
            CharacterLoreDTO(
                id: "c1",
                novelId: "novel-1",
                name: "Hàn Lập",
                role: "Nhân vật chính",
                realmOrTitle: "Luyện Khí tầng 3",
                summary: "Thiếu niên cẩn trọng.",
                firstSeenChapterIndex: 1
            )
        )
        try await store.upsertCharacterLore(
            CharacterLoreDTO(
                id: "c2",
                novelId: "novel-1",
                name: "Mặc Đại Phu",
                role: "Nhân vật phụ",
                realmOrTitle: "Giang hồ cao thủ",
                summary: "Thầy thuốc bí ẩn.",
                firstSeenChapterIndex: 3
            )
        )
        try await store.upsertCharacterLore(
            CharacterLoreDTO(
                id: "c3-spoiler",
                novelId: "novel-1",
                name: "Nam Cung Uyển",
                role: "Nhân vật chính",
                realmOrTitle: "Kết Đan kỳ",
                summary: "Xuất hiện ở phần sau.",
                firstSeenChapterIndex: 4
            )
        )
        try await store.upsertCharacterLore(
            CharacterLoreDTO(
                id: "c4-unknown-spoiler",
                novelId: "novel-1",
                name: "Ẩn Sĩ Tương Lai",
                role: "Thế lực",
                realmOrTitle: "",
                summary: "Chưa rõ chương xuất hiện.",
                firstSeenChapterIndex: nil
            )
        )

        let extractor = CharacterLoreExtractor(aiService: aiService, store: store, keychain: keychain)
        let visibleAtCh3 = try await extractor.loadVisibleLore(novelId: "novel-1", upToChapterIndex: 3)

        XCTAssertEqual(visibleAtCh3.map(\.name), ["Hàn Lập", "Mặc Đại Phu"])
        XCTAssertFalse(visibleAtCh3.contains { $0.name == "Nam Cung Uyển" })
        XCTAssertFalse(visibleAtCh3.contains { $0.name == "Ẩn Sĩ Tương Lai" })
    }

    func testCharacterLoreExtractorNeverSendsOrSavesFutureChapters() async throws {
        let store = InMemoryLibraryStore()
        let keychain = InMemoryKeychainStore()
        try keychain.saveSecret("gemini-test-key", forKey: CharacterLoreExtractor.defaultAPIKeyStorageKey)

        let novel = NovelDTO(id: "n1", title: "Phàm Nhân", author: "Vong Ngữ", chapterCount: 4)
        try await store.upsertNovel(novel)
        try await store.upsertChapters([
            ChapterDTO(novelId: "n1", index: 1, title: "Chương 1", paragraphs: ["Hàn Lập rời làng."], wordCount: 4),
            ChapterDTO(novelId: "n1", index: 2, title: "Chương 2", paragraphs: ["Gia nhập Thất Huyền Môn."], wordCount: 5),
            ChapterDTO(novelId: "n1", index: 3, title: "Chương 3", paragraphs: ["SPOILER_CH3_SECRET"], wordCount: 1),
            ChapterDTO(novelId: "n1", index: 4, title: "Chương 4", paragraphs: ["SPOILER_CH4_SECRET"], wordCount: 1),
        ])

        let mockAI = MockAIService()
        await mockAI.setStubResponse(
            AIResponsePayload(
                ok: true,
                action: .explainTerm,
                result: """
                ```json
                [
                  {
                    "name": "Hàn Lập",
                    "aliases": ["Tiểu Hàn"],
                    "category": "character",
                    "role": "Nhân vật chính",
                    "realmOrTitle": "Phàm nhân",
                    "summary": "Xuất phát từ sơn thôn.",
                    "firstSeenChapterIndex": 1
                  },
                  {
                    "name": "Thất Huyền Môn",
                    "aliases": [],
                    "category": "faction",
                    "role": "Thế lực",
                    "realmOrTitle": "Môn phái giang hồ",
                    "summary": "Nơi Hàn Lập bái sư.",
                    "firstSeenChapterIndex": 2
                  },
                  {
                    "name": "Trùm Cuối Tương Lai",
                    "aliases": [],
                    "category": "character",
                    "role": "Phản diện",
                    "realmOrTitle": "Nguyên Anh",
                    "summary": "Spoiler chương 4.",
                    "firstSeenChapterIndex": 4
                  }
                ]
                ```
                """
            )
        )

        let extractor = CharacterLoreExtractor(aiService: mockAI, store: store, keychain: keychain)
        let extracted = try await extractor.extractLore(novelId: "n1", upToChapterIndex: 2)

        // Verify prompt sent to AI never contained chapters > 2
        let capturedPayloads = await mockAI.capturedPayloads
        XCTAssertEqual(capturedPayloads.count, 1)
        let sentContent = capturedPayloads[0].content
        XCTAssertTrue(sentContent.contains("Hàn Lập rời làng."))
        XCTAssertTrue(sentContent.contains("Gia nhập Thất Huyền Môn."))
        XCTAssertFalse(sentContent.contains("SPOILER_CH3_SECRET"))
        XCTAssertFalse(sentContent.contains("SPOILER_CH4_SECRET"))

        // Verify returned & persisted lore drops the future chapter 4 item
        XCTAssertEqual(extracted.map(\.name), ["Hàn Lập", "Thất Huyền Môn"])
        let storedAll = try await store.fetchCharacterLore(novelId: "n1")
        XCTAssertFalse(storedAll.contains { $0.name == "Trùm Cuối Tương Lai" })

        // Verify AICacheEntryDTO was saved and reused on second call when forceRefresh == false
        let cacheId = CharacterLoreExtractor.makeLoreCacheKey(novelId: "n1", chapterIndex: 2)
        let cachedEntry = try await store.fetchAICache(id: cacheId)
        XCTAssertNotNil(cachedEntry)

        let cachedRead = try await extractor.extractLore(novelId: "n1", upToChapterIndex: 2, forceRefresh: false)
        XCTAssertEqual(cachedRead.map(\.name), ["Hàn Lập", "Thất Huyền Môn"])
        let callCountAfterCache = await mockAI.capturedPayloads.count
        XCTAssertEqual(callCountAfterCache, 1)
    }
}

// MARK: - Test Doubles

private final class MockURLProtocol: URLProtocol {
    private final class HandlerBox: @unchecked Sendable {
        let lock = NSLock()
        var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    }

    private static let box = HandlerBox()

    static func setHandler(_ handler: @escaping (URLRequest) throws -> (HTTPURLResponse, Data)) {
        box.lock.lock()
        box.handler = handler
        box.lock.unlock()
    }

    static func reset() {
        box.lock.lock()
        box.handler = nil
        box.lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        Self.box.lock.lock()
        let handler = Self.box.handler
        Self.box.lock.unlock()

        guard let handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }

        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private actor MockAIService: AIServiceProviding {
    private(set) var capturedPayloads: [AIRequestPayload] = []
    private var stubResponse: AIResponsePayload = AIResponsePayload(ok: true, action: .explainTerm, result: "[]")

    func setStubResponse(_ response: AIResponsePayload) {
        stubResponse = response
    }

    func runAction(_ payload: AIRequestPayload, apiKey: String) async throws -> AIResponsePayload {
        capturedPayloads.append(payload)
        return stubResponse
    }
}

private final class InMemoryKeychainStore: KeychainStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [String: String] = [:]

    func saveSecret(_ value: String, forKey key: String) throws {
        lock.lock()
        storage[key] = value
        lock.unlock()
    }

    func loadSecret(forKey key: String) throws -> String? {
        lock.lock()
        defer { lock.unlock() }
        return storage[key]
    }

    func deleteSecret(forKey key: String) throws {
        lock.lock()
        storage.removeValue(forKey: key)
        lock.unlock()
    }
}

private actor InMemoryLibraryStore: LibraryStoring {
    private var novels: [String: NovelDTO] = [:]
    private var chapters: [String: ChapterDTO] = [:]
    private var progress: [String: ReadingProgressDTO] = [:]
    private var bookmarks: [String: BookmarkDTO] = [:]
    private var settings: ReaderSettings = .default
    private var rules: [String: PronunciationRuleDTO] = [:]
    private var lore: [String: CharacterLoreDTO] = [:]
    private var aiCache: [String: AICacheEntryDTO] = [:]

    func fetchNovels() async throws -> [NovelDTO] {
        Array(novels.values)
    }

    func fetchNovel(id: String) async throws -> NovelDTO? {
        novels[id]
    }

    func upsertNovel(_ novel: NovelDTO) async throws {
        novels[novel.id] = novel
    }

    func deleteNovel(id: String) async throws {
        novels.removeValue(forKey: id)
    }

    func fetchChapters(novelId: String) async throws -> [ChapterDTO] {
        chapters.values
            .filter { $0.novelId == novelId }
            .sorted { $0.index < $1.index }
    }

    func fetchChapter(novelId: String, index: Int) async throws -> ChapterDTO? {
        chapters.values.first { $0.novelId == novelId && $0.index == index }
    }

    func upsertChapters(_ newChapters: [ChapterDTO]) async throws {
        for chapter in newChapters {
            chapters[chapter.id] = chapter
        }
    }

    func fetchAllProgress() async throws -> [ReadingProgressDTO] {
        Array(progress.values)
    }

    func fetchProgress(novelId: String) async throws -> ReadingProgressDTO? {
        progress[novelId]
    }

    func saveProgress(_ item: ReadingProgressDTO) async throws {
        progress[item.novelId] = item
    }

    func fetchBookmarks(novelId: String?) async throws -> [BookmarkDTO] {
        bookmarks.values.filter { novelId == nil || $0.novelId == novelId }
    }

    func addBookmark(_ bookmark: BookmarkDTO) async throws {
        bookmarks[bookmark.id] = bookmark
    }

    func deleteBookmark(id: String) async throws {
        bookmarks.removeValue(forKey: id)
    }

    func loadReaderSettings() async throws -> ReaderSettings {
        settings
    }

    func saveReaderSettings(_ newSettings: ReaderSettings) async throws {
        settings = newSettings
    }

    func fetchPronunciationRules(novelId: String?) async throws -> [PronunciationRuleDTO] {
        rules.values.filter { $0.novelId == novelId }
    }

    func upsertPronunciationRule(_ rule: PronunciationRuleDTO) async throws {
        rules[rule.id] = rule
    }

    func deletePronunciationRule(id: String) async throws {
        rules.removeValue(forKey: id)
    }

    func fetchCharacterLore(novelId: String) async throws -> [CharacterLoreDTO] {
        lore.values.filter { $0.novelId == novelId }
    }

    func upsertCharacterLore(_ item: CharacterLoreDTO) async throws {
        lore[item.id] = item
    }

    func deleteCharacterLore(id: String) async throws {
        lore.removeValue(forKey: id)
    }

    func fetchAICache(id: String) async throws -> AICacheEntryDTO? {
        aiCache[id]
    }

    func saveAICache(_ entry: AICacheEntryDTO) async throws {
        aiCache[entry.id] = entry
    }

    func exportBackup() async throws -> BackupPayload {
        BackupPayload(
            novels: Array(novels.values),
            chapters: Array(chapters.values),
            progress: Array(progress.values),
            bookmarks: Array(bookmarks.values),
            settings: settings
        )
    }

    func restoreBackup(_ payload: BackupPayload) async throws {
        for novel in payload.novels { novels[novel.id] = novel }
        for chapter in payload.chapters { chapters[chapter.id] = chapter }
        for prog in payload.progress { progress[prog.novelId] = prog }
        for bm in payload.bookmarks { bookmarks[bm.id] = bm }
        settings = payload.settings
    }
}
