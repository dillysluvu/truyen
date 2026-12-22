import Foundation
import SwiftData

@Model
public final class NovelEntity {
    @Attribute(.unique) public var id: String
    public var title: String
    public var author: String
    public var genres: [String]
    public var novelDescription: String
    public var coverUrl: String
    public var coverAccent: String
    public var statusRaw: String
    public var chapterCount: Int
    public var isSeeded: Bool
    public var createdAt: Int64
    public var updatedAt: Int64
    public var sourceURL: String?
    public var images: [String: String]?

    public init(
        id: String,
        title: String,
        author: String,
        genres: [String] = [],
        novelDescription: String = "",
        coverUrl: String = "",
        coverAccent: String = "#CFA25F",
        statusRaw: String = NovelStatus.ongoing.rawValue,
        chapterCount: Int = 0,
        isSeeded: Bool = false,
        createdAt: Int64 = EpochMillis.now(),
        updatedAt: Int64 = EpochMillis.now(),
        sourceURL: String? = nil,
        images: [String: String]? = nil
    ) {
        self.id = id
        self.title = title
        self.author = author
        self.genres = genres
        self.novelDescription = novelDescription
        self.coverUrl = coverUrl
        self.coverAccent = coverAccent
        self.statusRaw = statusRaw
        self.chapterCount = chapterCount
        self.isSeeded = isSeeded
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.sourceURL = sourceURL
        self.images = images
    }

    public func toDTO() -> NovelDTO {
        NovelDTO(
            id: id,
            title: title,
            author: author,
            genres: genres,
            description: novelDescription,
            coverUrl: coverUrl,
            coverAccent: coverAccent,
            status: NovelStatus(rawValue: statusRaw) ?? .ongoing,
            chapterCount: chapterCount,
            isSeeded: isSeeded ? true : nil,
            createdAt: createdAt,
            updatedAt: updatedAt,
            sourceURL: sourceURL,
            images: images
        )
    }

    public static func fromDTO(_ dto: NovelDTO) -> NovelEntity {
        NovelEntity(
            id: dto.id,
            title: dto.title,
            author: dto.author,
            genres: dto.genres,
            novelDescription: dto.description,
            coverUrl: dto.coverUrl,
            coverAccent: dto.coverAccent,
            statusRaw: dto.status.rawValue,
            chapterCount: dto.chapterCount,
            isSeeded: dto.isSeeded ?? false,
            createdAt: dto.createdAt,
            updatedAt: dto.updatedAt,
            sourceURL: dto.sourceURL,
            images: dto.images
        )
    }

    public func update(from dto: NovelDTO) {
        title = dto.title
        author = dto.author
        genres = dto.genres
        novelDescription = dto.description
        coverUrl = dto.coverUrl
        coverAccent = dto.coverAccent
        statusRaw = dto.status.rawValue
        chapterCount = dto.chapterCount
        isSeeded = dto.isSeeded ?? false
        createdAt = dto.createdAt
        updatedAt = dto.updatedAt
        sourceURL = dto.sourceURL
        if let incoming = dto.images, !incoming.isEmpty {
            images = incoming
        }
    }
}

@Model
public final class ChapterEntity {
    @Attribute(.unique) public var id: String
    public var novelId: String
    public var index: Int
    public var title: String
    public var paragraphs: [String]
    public var wordCount: Int
    public var createdAt: Int64
    public var updatedAt: Int64

    public init(
        id: String,
        novelId: String,
        index: Int,
        title: String,
        paragraphs: [String],
        wordCount: Int,
        createdAt: Int64 = EpochMillis.now(),
        updatedAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.index = index
        self.title = title
        self.paragraphs = paragraphs
        self.wordCount = wordCount
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    public func toDTO() -> ChapterDTO {
        ChapterDTO(
            id: id,
            novelId: novelId,
            index: index,
            title: title,
            paragraphs: paragraphs,
            wordCount: wordCount,
            createdAt: createdAt,
            updatedAt: updatedAt
        )
    }

    public static func fromDTO(_ dto: ChapterDTO) -> ChapterEntity {
        ChapterEntity(
            id: dto.id,
            novelId: dto.novelId,
            index: dto.index,
            title: dto.title,
            paragraphs: dto.paragraphs,
            wordCount: dto.wordCount,
            createdAt: dto.createdAt,
            updatedAt: dto.updatedAt
        )
    }

    public func update(from dto: ChapterDTO) {
        novelId = dto.novelId
        index = dto.index
        title = dto.title
        paragraphs = dto.paragraphs
        wordCount = dto.wordCount
        createdAt = dto.createdAt
        updatedAt = dto.updatedAt
    }
}

@Model
public final class ReadingProgressEntity {
    @Attribute(.unique) public var novelId: String
    public var chapterIndex: Int
    public var paragraphIndex: Int
    public var scrollPercent: Double
    public var lastReadAt: Int64

    public init(
        novelId: String,
        chapterIndex: Int,
        paragraphIndex: Int = 0,
        scrollPercent: Double = 0,
        lastReadAt: Int64 = EpochMillis.now()
    ) {
        self.novelId = novelId
        self.chapterIndex = chapterIndex
        self.paragraphIndex = paragraphIndex
        self.scrollPercent = scrollPercent
        self.lastReadAt = lastReadAt
    }

    public func toDTO() -> ReadingProgressDTO {
        ReadingProgressDTO(
            novelId: novelId,
            chapterIndex: chapterIndex,
            paragraphIndex: paragraphIndex,
            scrollPercent: scrollPercent,
            lastReadAt: lastReadAt
        )
    }

    public static func fromDTO(_ dto: ReadingProgressDTO) -> ReadingProgressEntity {
        ReadingProgressEntity(
            novelId: dto.novelId,
            chapterIndex: dto.chapterIndex,
            paragraphIndex: dto.paragraphIndex,
            scrollPercent: dto.scrollPercent,
            lastReadAt: dto.lastReadAt
        )
    }

    public func update(from dto: ReadingProgressDTO) {
        chapterIndex = dto.chapterIndex
        paragraphIndex = dto.paragraphIndex
        scrollPercent = dto.scrollPercent
        lastReadAt = dto.lastReadAt
    }
}

@Model
public final class BookmarkEntity {
    @Attribute(.unique) public var id: String
    public var novelId: String
    public var chapterIndex: Int
    public var chapterTitle: String
    public var paragraphIndex: Int
    public var excerpt: String
    public var note: String
    public var createdAt: Int64

    public init(
        id: String,
        novelId: String,
        chapterIndex: Int,
        chapterTitle: String,
        paragraphIndex: Int,
        excerpt: String,
        note: String = "",
        createdAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.chapterIndex = chapterIndex
        self.chapterTitle = chapterTitle
        self.paragraphIndex = paragraphIndex
        self.excerpt = excerpt
        self.note = note
        self.createdAt = createdAt
    }

    public func toDTO() -> BookmarkDTO {
        BookmarkDTO(
            id: id,
            novelId: novelId,
            chapterIndex: chapterIndex,
            chapterTitle: chapterTitle,
            paragraphIndex: paragraphIndex,
            excerpt: excerpt,
            note: note,
            createdAt: createdAt
        )
    }

    public static func fromDTO(_ dto: BookmarkDTO) -> BookmarkEntity {
        BookmarkEntity(
            id: dto.id,
            novelId: dto.novelId,
            chapterIndex: dto.chapterIndex,
            chapterTitle: dto.chapterTitle,
            paragraphIndex: dto.paragraphIndex,
            excerpt: dto.excerpt,
            note: dto.note,
            createdAt: dto.createdAt
        )
    }

    public func update(from dto: BookmarkDTO) {
        novelId = dto.novelId
        chapterIndex = dto.chapterIndex
        chapterTitle = dto.chapterTitle
        paragraphIndex = dto.paragraphIndex
        excerpt = dto.excerpt
        note = dto.note
        createdAt = dto.createdAt
    }
}

@Model
public final class PronunciationRuleEntity {
    @Attribute(.unique) public var id: String
    public var novelId: String?
    public var pattern: String
    public var replacement: String
    public var isRegex: Bool
    public var isCaseSensitive: Bool
    public var isEnabled: Bool
    public var createdAt: Int64
    public var updatedAt: Int64

    public init(
        id: String,
        novelId: String? = nil,
        pattern: String,
        replacement: String,
        isRegex: Bool = false,
        isCaseSensitive: Bool = false,
        isEnabled: Bool = true,
        createdAt: Int64 = EpochMillis.now(),
        updatedAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.pattern = pattern
        self.replacement = replacement
        self.isRegex = isRegex
        self.isCaseSensitive = isCaseSensitive
        self.isEnabled = isEnabled
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    public func toDTO() -> PronunciationRuleDTO {
        PronunciationRuleDTO(
            id: id,
            novelId: novelId,
            pattern: pattern,
            replacement: replacement,
            isRegex: isRegex,
            isCaseSensitive: isCaseSensitive,
            isEnabled: isEnabled,
            createdAt: createdAt,
            updatedAt: updatedAt
        )
    }

    public static func fromDTO(_ dto: PronunciationRuleDTO) -> PronunciationRuleEntity {
        PronunciationRuleEntity(
            id: dto.id,
            novelId: dto.novelId,
            pattern: dto.pattern,
            replacement: dto.replacement,
            isRegex: dto.isRegex,
            isCaseSensitive: dto.isCaseSensitive,
            isEnabled: dto.isEnabled,
            createdAt: dto.createdAt,
            updatedAt: dto.updatedAt
        )
    }

    public func update(from dto: PronunciationRuleDTO) {
        novelId = dto.novelId
        pattern = dto.pattern
        replacement = dto.replacement
        isRegex = dto.isRegex
        isCaseSensitive = dto.isCaseSensitive
        isEnabled = dto.isEnabled
        createdAt = dto.createdAt
        updatedAt = dto.updatedAt
    }
}

@Model
public final class CharacterLoreEntity {
    @Attribute(.unique) public var id: String
    public var novelId: String
    public var name: String
    public var aliases: [String]
    public var role: String
    public var realmOrTitle: String
    public var summary: String
    public var firstSeenChapterIndex: Int?
    public var createdAt: Int64
    public var updatedAt: Int64

    public init(
        id: String,
        novelId: String,
        name: String,
        aliases: [String] = [],
        role: String = "",
        realmOrTitle: String = "",
        summary: String = "",
        firstSeenChapterIndex: Int? = nil,
        createdAt: Int64 = EpochMillis.now(),
        updatedAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.name = name
        self.aliases = aliases
        self.role = role
        self.realmOrTitle = realmOrTitle
        self.summary = summary
        self.firstSeenChapterIndex = firstSeenChapterIndex
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    public func toDTO() -> CharacterLoreDTO {
        CharacterLoreDTO(
            id: id,
            novelId: novelId,
            name: name,
            aliases: aliases,
            role: role,
            realmOrTitle: realmOrTitle,
            summary: summary,
            firstSeenChapterIndex: firstSeenChapterIndex,
            createdAt: createdAt,
            updatedAt: updatedAt
        )
    }

    public static func fromDTO(_ dto: CharacterLoreDTO) -> CharacterLoreEntity {
        CharacterLoreEntity(
            id: dto.id,
            novelId: dto.novelId,
            name: dto.name,
            aliases: dto.aliases,
            role: dto.role,
            realmOrTitle: dto.realmOrTitle,
            summary: dto.summary,
            firstSeenChapterIndex: dto.firstSeenChapterIndex,
            createdAt: dto.createdAt,
            updatedAt: dto.updatedAt
        )
    }

    public func update(from dto: CharacterLoreDTO) {
        novelId = dto.novelId
        name = dto.name
        aliases = dto.aliases
        role = dto.role
        realmOrTitle = dto.realmOrTitle
        summary = dto.summary
        firstSeenChapterIndex = dto.firstSeenChapterIndex
        createdAt = dto.createdAt
        updatedAt = dto.updatedAt
    }
}

@Model
public final class AICacheEntity {
    @Attribute(.unique) public var id: String
    public var novelId: String
    public var kind: String
    public var chapterIndex: Int?
    public var term: String?
    public var result: String
    public var updatedAt: Int64

    public init(
        id: String,
        novelId: String,
        kind: String,
        chapterIndex: Int? = nil,
        term: String? = nil,
        result: String,
        updatedAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.kind = kind
        self.chapterIndex = chapterIndex
        self.term = term
        self.result = result
        self.updatedAt = updatedAt
    }

    public func toDTO() -> AICacheEntryDTO {
        AICacheEntryDTO(
            id: id,
            novelId: novelId,
            kind: kind,
            chapterIndex: chapterIndex,
            term: term,
            result: result,
            updatedAt: updatedAt
        )
    }

    public static func fromDTO(_ dto: AICacheEntryDTO) -> AICacheEntity {
        AICacheEntity(
            id: dto.id,
            novelId: dto.novelId,
            kind: dto.kind,
            chapterIndex: dto.chapterIndex,
            term: dto.term,
            result: dto.result,
            updatedAt: dto.updatedAt
        )
    }

    public func update(from dto: AICacheEntryDTO) {
        novelId = dto.novelId
        kind = dto.kind
        chapterIndex = dto.chapterIndex
        term = dto.term
        result = dto.result
        updatedAt = dto.updatedAt
    }
}
