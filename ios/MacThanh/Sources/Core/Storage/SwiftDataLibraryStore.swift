import Foundation
import SwiftData

public enum LibraryStoreError: LocalizedError, Sendable {
    case invalidBackupPayload(String)

    public var errorDescription: String? {
        switch self {
        case .invalidBackupPayload(let message):
            return message
        }
    }
}

@ModelActor
public actor SwiftDataLibraryStore: LibraryStoring {
    private static let settingsDefaultsKey = "macthanh.readerSettings.v1"
    private var inMemorySettings: ReaderSettings?

    private var isInMemoryContainer: Bool {
        modelContainer.configurations.first?.isStoredInMemoryOnly == true
    }

    // MARK: - Novels

    public func fetchNovels() async throws -> [NovelDTO] {
        let descriptor = FetchDescriptor<NovelEntity>(
            sortBy: [SortDescriptor(\NovelEntity.updatedAt, order: .reverse)]
        )
        return try modelContext.fetch(descriptor).map { $0.toDTO() }
    }

    public func fetchNovel(id: String) async throws -> NovelDTO? {
        let targetId = id
        var descriptor = FetchDescriptor<NovelEntity>(
            predicate: #Predicate<NovelEntity> { $0.id == targetId }
        )
        descriptor.fetchLimit = 1
        return try modelContext.fetch(descriptor).first?.toDTO()
    }

    public func upsertNovel(_ novel: NovelDTO) async throws {
        try upsertNovelEntity(novel)
        try modelContext.save()
    }

    public func deleteNovel(id: String) async throws {
        let targetId = id

        let novels = try modelContext.fetch(
            FetchDescriptor<NovelEntity>(predicate: #Predicate<NovelEntity> { $0.id == targetId })
        )
        for entity in novels {
            modelContext.delete(entity)
        }

        let chapters = try modelContext.fetch(
            FetchDescriptor<ChapterEntity>(predicate: #Predicate<ChapterEntity> { $0.novelId == targetId })
        )
        for entity in chapters {
            modelContext.delete(entity)
        }

        let progresses = try modelContext.fetch(
            FetchDescriptor<ReadingProgressEntity>(predicate: #Predicate<ReadingProgressEntity> { $0.novelId == targetId })
        )
        for entity in progresses {
            modelContext.delete(entity)
        }

        let bookmarks = try modelContext.fetch(
            FetchDescriptor<BookmarkEntity>(predicate: #Predicate<BookmarkEntity> { $0.novelId == targetId })
        )
        for entity in bookmarks {
            modelContext.delete(entity)
        }

        let rules = try modelContext.fetch(FetchDescriptor<PronunciationRuleEntity>())
        for entity in rules where entity.novelId == targetId {
            modelContext.delete(entity)
        }

        let lore = try modelContext.fetch(
            FetchDescriptor<CharacterLoreEntity>(predicate: #Predicate<CharacterLoreEntity> { $0.novelId == targetId })
        )
        for entity in lore {
            modelContext.delete(entity)
        }

        let cache = try modelContext.fetch(
            FetchDescriptor<AICacheEntity>(predicate: #Predicate<AICacheEntity> { $0.novelId == targetId })
        )
        for entity in cache {
            modelContext.delete(entity)
        }

        try modelContext.save()
    }

    // MARK: - Chapters

    public func fetchChapters(novelId: String) async throws -> [ChapterDTO] {
        let targetNovelId = novelId
        let descriptor = FetchDescriptor<ChapterEntity>(
            predicate: #Predicate<ChapterEntity> { $0.novelId == targetNovelId },
            sortBy: [SortDescriptor(\ChapterEntity.index, order: .forward)]
        )
        return try modelContext.fetch(descriptor).map { $0.toDTO() }
    }

    public func fetchChapter(novelId: String, index: Int) async throws -> ChapterDTO? {
        let targetNovelId = novelId
        let targetIndex = index
        var descriptor = FetchDescriptor<ChapterEntity>(
            predicate: #Predicate<ChapterEntity> {
                $0.novelId == targetNovelId && $0.index == targetIndex
            }
        )
        descriptor.fetchLimit = 1
        return try modelContext.fetch(descriptor).first?.toDTO()
    }

    public func upsertChapters(_ chapters: [ChapterDTO]) async throws {
        guard !chapters.isEmpty else { return }
        try batchUpsertChapters(chapters)
    }

    @discardableResult
    public func appendChapters(
        _ inputs: [ParsedChapterInput],
        toNovelId novelId: String
    ) async throws -> Int {
        guard !inputs.isEmpty else { return 0 }
        let existingChapters = try await fetchChapters(novelId: novelId)
        let maxIndex = existingChapters.reduce(0) { max($0, $1.index) }
        let now = EpochMillis.now()

        let newChapters: [ChapterDTO] = inputs.enumerated().map { offset, input in
            let nextIndex = maxIndex + offset + 1
            return ChapterDTO(
                id: "\(novelId)::\(nextIndex)",
                novelId: novelId,
                index: nextIndex,
                title: input.title,
                paragraphs: input.paragraphs,
                wordCount: input.wordCount > 0 ? input.wordCount : countWords(input.paragraphs),
                createdAt: now,
                updatedAt: now
            )
        }

        try batchUpsertChapters(newChapters)

        if var novel = try await fetchNovel(id: novelId) {
            novel.chapterCount = existingChapters.count + newChapters.count
            novel.updatedAt = now
            try upsertNovelEntity(novel)
            try modelContext.save()
        }

        return newChapters.count
    }

    public func makeUniqueNovelId(from title: String) async throws -> String {
        let folded = title
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "vi_VN"))
            .lowercased()
            .replacingOccurrences(of: "đ", with: "d")
        let slug = folded
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: "-")
        let base = slug.isEmpty ? "novel" : String(slug.prefix(42))

        let existingIds = Set(try await fetchNovels().map(\.id))
        if !existingIds.contains(base) {
            return base
        }

        var suffix = 2
        while existingIds.contains("\(base)-\(suffix)") {
            suffix += 1
        }
        return "\(base)-\(suffix)"
    }

    // MARK: - Reading Progress

    public func fetchAllProgress() async throws -> [ReadingProgressDTO] {
        let descriptor = FetchDescriptor<ReadingProgressEntity>(
            sortBy: [SortDescriptor(\ReadingProgressEntity.lastReadAt, order: .reverse)]
        )
        return try modelContext.fetch(descriptor).map { $0.toDTO() }
    }

    public func fetchProgress(novelId: String) async throws -> ReadingProgressDTO? {
        let targetNovelId = novelId
        var descriptor = FetchDescriptor<ReadingProgressEntity>(
            predicate: #Predicate<ReadingProgressEntity> { $0.novelId == targetNovelId }
        )
        descriptor.fetchLimit = 1
        return try modelContext.fetch(descriptor).first?.toDTO()
    }

    public func saveProgress(_ progress: ReadingProgressDTO) async throws {
        try upsertProgressEntity(progress)
        try modelContext.save()
    }

    // MARK: - Bookmarks

    public func fetchBookmarks(novelId: String?) async throws -> [BookmarkDTO] {
        if let novelId {
            let targetNovelId = novelId
            let descriptor = FetchDescriptor<BookmarkEntity>(
                predicate: #Predicate<BookmarkEntity> { $0.novelId == targetNovelId },
                sortBy: [SortDescriptor(\BookmarkEntity.createdAt, order: .reverse)]
            )
            return try modelContext.fetch(descriptor).map { $0.toDTO() }
        } else {
            let descriptor = FetchDescriptor<BookmarkEntity>(
                sortBy: [SortDescriptor(\BookmarkEntity.createdAt, order: .reverse)]
            )
            return try modelContext.fetch(descriptor).map { $0.toDTO() }
        }
    }

    public func addBookmark(_ bookmark: BookmarkDTO) async throws {
        try upsertBookmarkEntity(bookmark)
        try modelContext.save()
    }

    public func deleteBookmark(id: String) async throws {
        let targetId = id
        let entities = try modelContext.fetch(
            FetchDescriptor<BookmarkEntity>(predicate: #Predicate<BookmarkEntity> { $0.id == targetId })
        )
        for entity in entities {
            modelContext.delete(entity)
        }
        try modelContext.save()
    }

    // MARK: - Reader Settings

    public func loadReaderSettings() async throws -> ReaderSettings {
        if isInMemoryContainer {
            if var cached = inMemorySettings {
                cached.tts.voiceId = VietnameseNeuralVoices.resolveSupportedVoiceId(cached.tts.voiceId)
                return cached
            }
            var initial = ReaderSettings.default
            initial.updatedAt = EpochMillis.now()
            inMemorySettings = initial
            return initial
        }

        let defaults = SharedAppGroup.sharedDefaults ?? UserDefaults.standard
        if let data = defaults.data(forKey: Self.settingsDefaultsKey),
           var decoded = try? JSONDecoder().decode(ReaderSettings.self, from: data) {
            decoded.tts.voiceId = VietnameseNeuralVoices.resolveSupportedVoiceId(decoded.tts.voiceId)
            decoded.geminiApiKey = nil
            decoded.azureSpeechKey = nil
            decoded.azureSpeechRegion = nil
            return decoded
        }

        var initial = ReaderSettings.default
        initial.updatedAt = EpochMillis.now()
        try await saveReaderSettings(initial)
        return initial
    }

    public func saveReaderSettings(_ settings: ReaderSettings) async throws {
        var sanitized = settings
        sanitized.id = "default"
        sanitized.tts.voiceId = VietnameseNeuralVoices.resolveSupportedVoiceId(settings.tts.voiceId)
        sanitized.geminiApiKey = nil
        sanitized.azureSpeechKey = nil
        sanitized.azureSpeechRegion = nil
        if sanitized.updatedAt <= 0 {
            sanitized.updatedAt = EpochMillis.now()
        }

        if isInMemoryContainer {
            inMemorySettings = sanitized
            return
        }

        let defaults = SharedAppGroup.sharedDefaults ?? UserDefaults.standard
        let data = try JSONEncoder().encode(sanitized)
        defaults.set(data, forKey: Self.settingsDefaultsKey)
    }

    // MARK: - Pronunciation Rules

    public func fetchPronunciationRules(novelId: String?) async throws -> [PronunciationRuleDTO] {
        let descriptor = FetchDescriptor<PronunciationRuleEntity>(
            sortBy: [SortDescriptor(\PronunciationRuleEntity.createdAt, order: .forward)]
        )
        let all = try modelContext.fetch(descriptor).map { $0.toDTO() }
        guard let novelId else {
            return all
        }
        return all.filter { $0.novelId == nil || $0.novelId == novelId }
    }

    public func upsertPronunciationRule(_ rule: PronunciationRuleDTO) async throws {
        let targetId = rule.id
        var descriptor = FetchDescriptor<PronunciationRuleEntity>(
            predicate: #Predicate<PronunciationRuleEntity> { $0.id == targetId }
        )
        descriptor.fetchLimit = 1

        if let existing = try modelContext.fetch(descriptor).first {
            existing.update(from: rule)
        } else {
            modelContext.insert(PronunciationRuleEntity.fromDTO(rule))
        }
        try modelContext.save()
    }

    public func deletePronunciationRule(id: String) async throws {
        let targetId = id
        let entities = try modelContext.fetch(
            FetchDescriptor<PronunciationRuleEntity>(
                predicate: #Predicate<PronunciationRuleEntity> { $0.id == targetId }
            )
        )
        for entity in entities {
            modelContext.delete(entity)
        }
        try modelContext.save()
    }

    // MARK: - Character Lore

    public func fetchCharacterLore(novelId: String) async throws -> [CharacterLoreDTO] {
        let targetNovelId = novelId
        let descriptor = FetchDescriptor<CharacterLoreEntity>(
            predicate: #Predicate<CharacterLoreEntity> { $0.novelId == targetNovelId },
            sortBy: [SortDescriptor(\CharacterLoreEntity.createdAt, order: .forward)]
        )
        return try modelContext.fetch(descriptor).map { $0.toDTO() }
    }

    public func upsertCharacterLore(_ lore: CharacterLoreDTO) async throws {
        let targetId = lore.id
        var descriptor = FetchDescriptor<CharacterLoreEntity>(
            predicate: #Predicate<CharacterLoreEntity> { $0.id == targetId }
        )
        descriptor.fetchLimit = 1

        if let existing = try modelContext.fetch(descriptor).first {
            existing.update(from: lore)
        } else {
            modelContext.insert(CharacterLoreEntity.fromDTO(lore))
        }
        try modelContext.save()
    }

    public func deleteCharacterLore(id: String) async throws {
        let targetId = id
        let entities = try modelContext.fetch(
            FetchDescriptor<CharacterLoreEntity>(
                predicate: #Predicate<CharacterLoreEntity> { $0.id == targetId }
            )
        )
        for entity in entities {
            modelContext.delete(entity)
        }
        try modelContext.save()
    }

    // MARK: - AI Cache

    public func fetchAICache(id: String) async throws -> AICacheEntryDTO? {
        let targetId = id
        var descriptor = FetchDescriptor<AICacheEntity>(
            predicate: #Predicate<AICacheEntity> { $0.id == targetId }
        )
        descriptor.fetchLimit = 1
        return try modelContext.fetch(descriptor).first?.toDTO()
    }

    public func saveAICache(_ entry: AICacheEntryDTO) async throws {
        let targetId = entry.id
        var descriptor = FetchDescriptor<AICacheEntity>(
            predicate: #Predicate<AICacheEntity> { $0.id == targetId }
        )
        descriptor.fetchLimit = 1

        if let existing = try modelContext.fetch(descriptor).first {
            existing.update(from: entry)
        } else {
            modelContext.insert(AICacheEntity.fromDTO(entry))
        }
        try modelContext.save()
    }

    // MARK: - Backup & Restore

    public func exportBackup() async throws -> BackupPayload {
        let novels = try await fetchNovels()
        let chapterDescriptor = FetchDescriptor<ChapterEntity>(
            sortBy: [
                SortDescriptor(\ChapterEntity.novelId, order: .forward),
                SortDescriptor(\ChapterEntity.index, order: .forward),
            ]
        )
        let chapters = try modelContext.fetch(chapterDescriptor).map { $0.toDTO() }
        let progress = try await fetchAllProgress()
        let bookmarks = try await fetchBookmarks(novelId: nil)
        let settings = try await loadReaderSettings()

        return BackupPayload(
            version: 1,
            exportedAt: EpochMillis.now(),
            appName: "Mặc Thanh",
            novels: novels,
            chapters: chapters,
            progress: progress,
            bookmarks: bookmarks,
            settings: settings
        )
    }

    public func restoreBackup(_ payload: BackupPayload) async throws {
        guard payload.version == 1 else {
            throw LibraryStoreError.invalidBackupPayload(
                "Phiên bản sao lưu không được hỗ trợ (yêu cầu version 1)."
            )
        }
        if !payload.appName.isEmpty && !BackupPayload.supportedAppNames.contains(payload.appName) {
            throw LibraryStoreError.invalidBackupPayload(
                "File sao lưu không phải định dạng Mặc Thanh hoặc Truyện Âm."
            )
        }

        let deduplicatedNovels = deduplicateById(payload.novels) { $0.id }
        for novel in deduplicatedNovels {
            try upsertNovelEntity(novel)
        }

        try batchUpsertChapters(payload.chapters, saveAtEnd: false)

        let deduplicatedProgress = deduplicateById(payload.progress) { $0.novelId }
        for progress in deduplicatedProgress {
            try upsertProgressEntity(progress)
        }

        let deduplicatedBookmarks = deduplicateById(payload.bookmarks) { $0.id }
        for bookmark in deduplicatedBookmarks {
            try upsertBookmarkEntity(bookmark)
        }

        try modelContext.save()
        try await saveReaderSettings(payload.settings)
    }

    // MARK: - Private Upsert Helpers

    private func batchUpsertChapters(_ chapters: [ChapterDTO], saveAtEnd: Bool = true) throws {
        let deduplicated = deduplicateChaptersById(chapters)
        guard !deduplicated.isEmpty else { return }

        let priorAutosave = modelContext.autosaveEnabled
        modelContext.autosaveEnabled = false
        defer { modelContext.autosaveEnabled = priorAutosave }

        let groupedByNovel = Dictionary(grouping: deduplicated, by: \.novelId)
        let chunkSize = 100

        for (novelId, novelChapters) in groupedByNovel {
            let targetNovelId = novelId
            let existingEntities = try modelContext.fetch(
                FetchDescriptor<ChapterEntity>(
                    predicate: #Predicate<ChapterEntity> { $0.novelId == targetNovelId }
                )
            )
            var existingById: [String: ChapterEntity] = [:]
            if !existingEntities.isEmpty {
                existingById.reserveCapacity(existingEntities.count)
                for entity in existingEntities {
                    existingById[entity.id] = entity
                }
            }

            var start = 0
            while start < novelChapters.count {
                let end = min(start + chunkSize, novelChapters.count)
                try autoreleasepool {
                    for idx in start..<end {
                        let chapter = novelChapters[idx]
                        if let existing = existingById[chapter.id] {
                            existing.update(from: chapter)
                        } else {
                            modelContext.insert(ChapterEntity.fromDTO(chapter))
                        }
                    }
                    try modelContext.save()
                }
                start = end
            }
        }

        if saveAtEnd {
            try modelContext.save()
        }
    }

    private func upsertNovelEntity(_ novel: NovelDTO) throws {
        let targetId = novel.id
        var descriptor = FetchDescriptor<NovelEntity>(
            predicate: #Predicate<NovelEntity> { $0.id == targetId }
        )
        descriptor.fetchLimit = 1

        if let existing = try modelContext.fetch(descriptor).first {
            existing.update(from: novel)
        } else {
            modelContext.insert(NovelEntity.fromDTO(novel))
        }
    }

    private func upsertChapterEntity(_ chapter: ChapterDTO) throws {
        let targetId = chapter.id
        var descriptor = FetchDescriptor<ChapterEntity>(
            predicate: #Predicate<ChapterEntity> { $0.id == targetId }
        )
        descriptor.fetchLimit = 1

        if let existing = try modelContext.fetch(descriptor).first {
            existing.update(from: chapter)
        } else {
            modelContext.insert(ChapterEntity.fromDTO(chapter))
        }
    }

    private func upsertProgressEntity(_ progress: ReadingProgressDTO) throws {
        let targetNovelId = progress.novelId
        var descriptor = FetchDescriptor<ReadingProgressEntity>(
            predicate: #Predicate<ReadingProgressEntity> { $0.novelId == targetNovelId }
        )
        descriptor.fetchLimit = 1

        var normalized = progress
        if normalized.lastReadAt <= 0 {
            normalized.lastReadAt = EpochMillis.now()
        }

        if let existing = try modelContext.fetch(descriptor).first {
            existing.update(from: normalized)
        } else {
            modelContext.insert(ReadingProgressEntity.fromDTO(normalized))
        }
    }

    private func upsertBookmarkEntity(_ bookmark: BookmarkDTO) throws {
        let targetId = bookmark.id
        var descriptor = FetchDescriptor<BookmarkEntity>(
            predicate: #Predicate<BookmarkEntity> { $0.id == targetId }
        )
        descriptor.fetchLimit = 1

        if let existing = try modelContext.fetch(descriptor).first {
            existing.update(from: bookmark)
        } else {
            modelContext.insert(BookmarkEntity.fromDTO(bookmark))
        }
    }

    private func deduplicateChaptersById(_ chapters: [ChapterDTO]) -> [ChapterDTO] {
        var seen = Set<String>()
        seen.reserveCapacity(chapters.count)
        var needsRebuild = false
        for chapter in chapters {
            if chapter.id.isEmpty || chapter.wordCount <= 0 || !seen.insert(chapter.id).inserted {
                needsRebuild = true
                break
            }
        }
        if !needsRebuild {
            return chapters
        }

        var byId: [String: ChapterDTO] = [:]
        byId.reserveCapacity(chapters.count)
        var order: [String] = []
        order.reserveCapacity(chapters.count)
        for chapter in chapters {
            let normalizedId = chapter.id.isEmpty ? "\(chapter.novelId)::\(chapter.index)" : chapter.id
            let normalized = ChapterDTO(
                id: normalizedId,
                novelId: chapter.novelId,
                index: chapter.index,
                title: chapter.title,
                paragraphs: chapter.paragraphs,
                wordCount: chapter.wordCount > 0 ? chapter.wordCount : countWords(chapter.paragraphs),
                createdAt: chapter.createdAt,
                updatedAt: chapter.updatedAt
            )
            if byId[normalizedId] == nil {
                order.append(normalizedId)
            }
            byId[normalizedId] = normalized
        }
        return order.compactMap { byId[$0] }
    }

    private func deduplicateById<T>(_ items: [T], id: (T) -> String) -> [T] {
        var byId: [String: T] = [:]
        var order: [String] = []
        for item in items {
            let key = id(item)
            if byId[key] == nil {
                order.append(key)
            }
            byId[key] = item
        }
        return order.compactMap { byId[$0] }
    }

    private func countWords(_ paragraphs: [String]) -> Int {
        paragraphs.reduce(0) { count, paragraph in
            count + paragraph.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).count
        }
    }
}
