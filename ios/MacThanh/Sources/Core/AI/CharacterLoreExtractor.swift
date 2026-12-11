import Foundation

public enum LoreCategory: String, CaseIterable, Identifiable, Sendable {
    case all = "all"
    case character = "character"
    case realm = "realm"
    case faction = "faction"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .all: return "Tất cả"
        case .character: return "Nhân vật"
        case .realm: return "Cảnh giới"
        case .faction: return "Thế lực"
        }
    }

    public static func from(role: String) -> LoreCategory {
        let normalized = role
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "vi_VN"))
            .trimmingCharacters(in: .whitespacesAndNewlines)

        if normalized.contains("canh gioi") ||
            normalized.contains("tu vi") ||
            normalized.contains("cap bac") ||
            normalized.contains("realm") {
            return .realm
        }

        if normalized.contains("the luc") ||
            normalized.contains("tong mon") ||
            normalized.contains("gia toc") ||
            normalized.contains("bang phai") ||
            normalized.contains("mon phai") ||
            normalized.contains("faction") {
            return .faction
        }

        return .character
    }
}

public enum CharacterLoreError: LocalizedError, Sendable, Equatable {
    case missingAPIKey
    case noChaptersAvailable
    case aiFailure(String)
    case malformedLoreResponse

    public var errorDescription: String? {
        switch self {
        case .missingAPIKey:
            return "Chưa có Gemini API Key trong Keychain. Hãy thêm khóa API trong Cài đặt để trích xuất Wiki."
        case .noChaptersAvailable:
            return "Không có nội dung chương nào trong phạm vi chương hiện tại để trích xuất."
        case .aiFailure(let message):
            return message
        case .malformedLoreResponse:
            return "AI trả về dữ liệu nhân vật / cảnh giới chưa đúng định dạng JSON."
        }
    }
}

public final class CharacterLoreExtractor: Sendable {
    public static let defaultAPIKeyStorageKey = GeminiAPIClient.defaultKeychainKey
    static let loreExtractionMarker = "__MACT_LORE_EXTRACT_JSON__"
    private static let cacheKind = "character-lore"

    private let aiService: AIServiceProviding
    private let store: LibraryStoring
    private let keychain: KeychainStoring
    private let apiKeyKey: String

    public convenience init(
        aiService: AIServiceProviding,
        store: LibraryStoring,
        keychain: KeychainStoring
    ) {
        self.init(
            aiService: aiService,
            store: store,
            keychain: keychain,
            apiKeyKey: Self.defaultAPIKeyStorageKey
        )
    }

    public init(
        aiService: AIServiceProviding,
        store: LibraryStoring,
        keychain: KeychainStoring,
        apiKeyKey: String
    ) {
        self.aiService = aiService
        self.store = store
        self.keychain = keychain
        self.apiKeyKey = apiKeyKey
    }

    /// Returns stored lore strictly capped at `firstSeenChapterIndex <= currentChapterIndex`.
    public func loadVisibleLore(
        novelId: String,
        upToChapterIndex currentChapterIndex: Int
    ) async throws -> [CharacterLoreDTO] {
        let allStored = try await store.fetchCharacterLore(novelId: novelId)
        return Self.filterAntiSpoiler(allStored, upToChapterIndex: currentChapterIndex)
    }

    /// Filters any lore collection so future chapters (`> currentChapterIndex`) or unknown chapters (`nil`) never leak.
    public static func filterAntiSpoiler(
        _ entries: [CharacterLoreDTO],
        upToChapterIndex currentChapterIndex: Int
    ) -> [CharacterLoreDTO] {
        guard currentChapterIndex >= 1 else { return [] }
        return entries
            .filter { entry in
                guard let firstSeen = entry.firstSeenChapterIndex else { return false }
                return firstSeen >= 1 && firstSeen <= currentChapterIndex
            }
            .sorted { lhs, rhs in
                let leftIdx = lhs.firstSeenChapterIndex ?? Int.max
                let rightIdx = rhs.firstSeenChapterIndex ?? Int.max
                if leftIdx != rightIdx {
                    return leftIdx < rightIdx
                }
                return lhs.name.localizedCaseInsensitiveCompare(rhs.name) == .orderedAscending
            }
    }

    /// Extracts characters, realms, and factions using ONLY chapters `<= currentChapterIndex`,
    /// caches the extraction snapshot in `AICacheEntryDTO`, and upserts `CharacterLoreDTO` items.
    @discardableResult
    public func extractLore(
        novelId: String,
        upToChapterIndex currentChapterIndex: Int,
        forceRefresh: Bool = false
    ) async throws -> [CharacterLoreDTO] {
        guard currentChapterIndex >= 1 else {
            return []
        }

        let cacheKey = Self.makeLoreCacheKey(novelId: novelId, chapterIndex: currentChapterIndex)

        if !forceRefresh,
           let cached = try await store.fetchAICache(id: cacheKey),
           let cachedLore = Self.decodeCachedLoreList(cached.result),
           !cachedLore.isEmpty {
            let safeCached = Self.filterAntiSpoiler(cachedLore, upToChapterIndex: currentChapterIndex)
            if !safeCached.isEmpty {
                let stored = try await loadVisibleLore(novelId: novelId, upToChapterIndex: currentChapterIndex)
                if !stored.isEmpty {
                    return stored
                }
                for item in safeCached {
                    try await store.upsertCharacterLore(item)
                }
                return safeCached
            }
        }

        let apiKey = try loadAPIKey()
        let novel = try await store.fetchNovel(id: novelId)
        let allChapters = try await store.fetchChapters(novelId: novelId)

        // Anti-spoiler guard: future chapters are never read into the prompt.
        let allowedChapters = allChapters
            .filter { $0.index >= 1 && $0.index <= currentChapterIndex }
            .sorted { $0.index < $1.index }

        guard !allowedChapters.isEmpty else {
            throw CharacterLoreError.noChaptersAvailable
        }

        let existingVisible = try await loadVisibleLore(
            novelId: novelId,
            upToChapterIndex: currentChapterIndex
        )

        let combinedContent = Self.buildChapterExcerptPayload(
            chapters: allowedChapters,
            existingLore: existingVisible,
            currentChapterIndex: currentChapterIndex
        )

        let payload = AIRequestPayload(
            action: .explainTerm,
            novelTitle: novel?.title,
            chapterTitle: allowedChapters.last?.title,
            content: combinedContent,
            term: Self.loreExtractionMarker
        )

        let response = try await aiService.runAction(payload, apiKey: apiKey)
        guard response.ok, let rawText = response.result, !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw CharacterLoreError.aiFailure(
                response.error ?? "Không thể trích xuất dữ liệu nhân vật từ Gemini."
            )
        }

        guard let parsedItems = Self.parseLoreJSON(rawText) else {
            throw CharacterLoreError.malformedLoreResponse
        }

        let now = EpochMillis.now()
        var existingByKey: [String: CharacterLoreDTO] = [:]
        for item in existingVisible {
            existingByKey[Self.normalizedKey(item.name)] = item
            for alias in item.aliases {
                let aliasKey = Self.normalizedKey(alias)
                if existingByKey[aliasKey] == nil {
                    existingByKey[aliasKey] = item
                }
            }
        }

        var mergedEntries: [CharacterLoreDTO] = []
        for parsed in parsedItems {
            let cleanName = parsed.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !cleanName.isEmpty else { continue }

            // Anti-spoiler check: reject any item marked as appearing after currentChapterIndex.
            if let reportedFirstSeen = parsed.firstSeenChapterIndex,
               reportedFirstSeen > currentChapterIndex {
                continue
            }

            let resolvedFirstSeen = Self.resolveFirstSeenChapterIndex(
                reported: parsed.firstSeenChapterIndex,
                name: cleanName,
                aliases: parsed.aliases,
                allowedChapters: allowedChapters,
                fallbackChapterIndex: currentChapterIndex
            )
            guard resolvedFirstSeen <= currentChapterIndex else { continue }

            let key = Self.normalizedKey(cleanName)
            let matchedExisting = existingByKey[key]
                ?? parsed.aliases.compactMap { existingByKey[Self.normalizedKey($0)] }.first

            let normalizedRole = Self.normalizeRole(parsed.role, categoryHint: parsed.category)
            let cleanAliases = Self.dedupeStrings(
                (matchedExisting?.aliases ?? []) + parsed.aliases
            ).filter { Self.normalizedKey($0) != key }

            let finalFirstSeen: Int
            if let existingFirst = matchedExisting?.firstSeenChapterIndex {
                finalFirstSeen = min(existingFirst, resolvedFirstSeen)
            } else {
                finalFirstSeen = resolvedFirstSeen
            }

            let entryId = matchedExisting?.id
                ?? Self.makeLoreID(
                    novelId: novelId,
                    category: LoreCategory.from(role: normalizedRole),
                    name: cleanName
                )

            let cleanRealm = parsed.realmOrTitle.trimmingCharacters(in: .whitespacesAndNewlines)
            let cleanSummary = parsed.summary.trimmingCharacters(in: .whitespacesAndNewlines)

            let dto = CharacterLoreDTO(
                id: entryId,
                novelId: novelId,
                name: matchedExisting?.name ?? cleanName,
                aliases: cleanAliases,
                role: normalizedRole.isEmpty ? (matchedExisting?.role ?? "Nhân vật") : normalizedRole,
                realmOrTitle: cleanRealm.isEmpty ? (matchedExisting?.realmOrTitle ?? "") : cleanRealm,
                summary: cleanSummary.isEmpty ? (matchedExisting?.summary ?? "") : cleanSummary,
                firstSeenChapterIndex: finalFirstSeen,
                createdAt: matchedExisting?.createdAt ?? now,
                updatedAt: now
            )

            try await store.upsertCharacterLore(dto)
            mergedEntries.append(dto)
        }

        let visibleAfterMerge = try await loadVisibleLore(
            novelId: novelId,
            upToChapterIndex: currentChapterIndex
        )

        if let encodedData = try? JSONEncoder().encode(visibleAfterMerge),
           let encodedJSON = String(data: encodedData, encoding: .utf8) {
            let cacheEntry = AICacheEntryDTO(
                id: cacheKey,
                novelId: novelId,
                kind: Self.cacheKind,
                chapterIndex: currentChapterIndex,
                term: nil,
                result: encodedJSON,
                updatedAt: now
            )
            try await store.saveAICache(cacheEntry)
        }

        return visibleAfterMerge.isEmpty
            ? Self.filterAntiSpoiler(mergedEntries, upToChapterIndex: currentChapterIndex)
            : visibleAfterMerge
    }

    public static func makeLoreCacheKey(novelId: String, chapterIndex: Int) -> String {
        "lore::\(novelId)::ch::\(chapterIndex)"
    }

    // MARK: - Parsing & Helpers

    static func parseLoreJSON(_ rawText: String) -> [RawLoreItem]? {
        var cleaned = GeminiAPIClient.stripMarkdownCodeFences(rawText)

        if !cleaned.hasPrefix("["),
           let start = cleaned.firstIndex(of: "["),
           let end = cleaned.lastIndex(of: "]"),
           start <= end {
            cleaned = String(cleaned[start ... end])
        }

        guard let data = cleaned.data(using: .utf8),
              let rawArray = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return nil
        }

        return rawArray.compactMap { dict in
            guard let name = dict["name"] as? String else { return nil }
            let aliases = (dict["aliases"] as? [Any])?.compactMap { $0 as? String } ?? []
            let category = dict["category"] as? String
            let role = (dict["role"] as? String) ?? ""
            let realmOrTitle = (dict["realmOrTitle"] as? String) ?? ""
            let summary = (dict["summary"] as? String) ?? ""

            let firstSeen: Int?
            if let intVal = dict["firstSeenChapterIndex"] as? Int {
                firstSeen = intVal
            } else if let numVal = dict["firstSeenChapterIndex"] as? NSNumber {
                firstSeen = numVal.intValue
            } else {
                firstSeen = nil
            }

            return RawLoreItem(
                name: name,
                aliases: aliases,
                category: category,
                role: role,
                realmOrTitle: realmOrTitle,
                summary: summary,
                firstSeenChapterIndex: firstSeen
            )
        }
    }

    private func loadAPIKey() throws -> String {
        if let primary = try keychain.loadSecret(forKey: apiKeyKey)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !primary.isEmpty {
            return primary
        }

        if apiKeyKey == Self.defaultAPIKeyStorageKey {
            let fallbackKeys = ["gemini_api_key", "com.macthanh.geminiApiKey"]
            for candidateKey in fallbackKeys {
                if let value = try keychain.loadSecret(forKey: candidateKey)?
                    .trimmingCharacters(in: .whitespacesAndNewlines),
                   !value.isEmpty {
                    return value
                }
            }
        }

        throw CharacterLoreError.missingAPIKey
    }

    private static func buildChapterExcerptPayload(
        chapters: [ChapterDTO],
        existingLore: [CharacterLoreDTO],
        currentChapterIndex: Int
    ) -> String {
        var sections: [String] = []

        sections.append("Phạm vi cho phép: Chương 1 đến Chương \(currentChapterIndex). Tuyệt đối không nhắc tới sự kiện sau Chương \(currentChapterIndex).")

        if !existingLore.isEmpty {
            let existingSummary = existingLore.prefix(30).map { item in
                "- \(item.name) [\(item.role)] (từ Ch.\(item.firstSeenChapterIndex ?? 1)): \(item.realmOrTitle)"
            }.joined(separator: "\n")
            sections.append("Thực thể đã biết tới hiện tại:\n\(existingSummary)")
        }

        // Prioritize the most recent chapters in full/high detail within budget, plus opening chapters.
        let totalBudget = 20000
        var usedChars = sections.joined(separator: "\n\n").count
        var chapterBlocks: [(Int, String)] = []

        for chapter in chapters.reversed() {
            let body = chapter.paragraphs.joined(separator: "\n")
            let maxPerChapter = chapter.index == currentChapterIndex ? 8000 : 3000
            let snippet = String(body.prefix(maxPerChapter))
            let block = "=== Chương \(chapter.index): \(chapter.title) ===\n\(snippet)"

            if usedChars + block.count <= totalBudget || chapterBlocks.isEmpty {
                chapterBlocks.append((chapter.index, block))
                usedChars += block.count + 2
            } else {
                break
            }
        }

        chapterBlocks.sort { $0.0 < $1.0 }
        sections.append(contentsOf: chapterBlocks.map(\.1))
        return sections.joined(separator: "\n\n")
    }

    private static func resolveFirstSeenChapterIndex(
        reported: Int?,
        name: String,
        aliases: [String],
        allowedChapters: [ChapterDTO],
        fallbackChapterIndex: Int
    ) -> Int {
        if let reported, reported >= 1, reported <= fallbackChapterIndex {
            return reported
        }

        let searchTerms = ([name] + aliases)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { $0.count >= 2 }

        for chapter in allowedChapters {
            let haystack = chapter.title + "\n" + chapter.paragraphs.joined(separator: "\n")
            if searchTerms.contains(where: { haystack.localizedCaseInsensitiveContains($0) }) {
                return chapter.index
            }
        }

        return fallbackChapterIndex
    }

    private static func normalizeRole(_ role: String, categoryHint: String?) -> String {
        let trimmedRole = role.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedRole.isEmpty {
            return trimmedRole
        }
        switch categoryHint?.lowercased() {
        case "realm": return "Cảnh giới"
        case "faction": return "Thế lực"
        default: return "Nhân vật"
        }
    }

    private static func makeLoreID(
        novelId: String,
        category: LoreCategory,
        name: String
    ) -> String {
        let slug = normalizedKey(name)
            .replacingOccurrences(of: " ", with: "-")
        return "lore::\(novelId)::\(category.rawValue)::\(slug)"
    }

    private static func normalizedKey(_ text: String) -> String {
        text
            .precomposedStringWithCanonicalMapping
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "vi_VN"))
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    private static func dedupeStrings(_ values: [String]) -> [String] {
        var seen: Set<String> = []
        var result: [String] = []
        for raw in values {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            let key = normalizedKey(trimmed)
            if seen.insert(key).inserted {
                result.append(trimmed)
            }
        }
        return result
    }

    private static func decodeCachedLoreList(_ rawJSON: String) -> [CharacterLoreDTO]? {
        guard let data = rawJSON.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode([CharacterLoreDTO].self, from: data)
    }

    struct RawLoreItem: Sendable {
        let name: String
        let aliases: [String]
        let category: String?
        let role: String
        let realmOrTitle: String
        let summary: String
        let firstSeenChapterIndex: Int?
    }
}
