import Foundation

// MARK: - Supporting Outcome & Audio Types

public enum ImportParseOutcome: Sendable, Equatable {
    case novel(ParsedImportResult)
    case backup(BackupPayload)
}

public enum TTSAudioFormat: String, Codable, Sendable {
    case mp3
    case wav
    case pcm
    case m4a
}

public struct TTSAudioSynthesisResult: Sendable, Equatable {
    public let audioData: Data
    public let format: TTSAudioFormat
    public let voiceId: String
    public let engine: TTSVoiceEngine
    public let appliedClientSideRate: Bool
    public let fallbackNotice: String?

    public init(
        audioData: Data,
        format: TTSAudioFormat,
        voiceId: String,
        engine: TTSVoiceEngine,
        appliedClientSideRate: Bool,
        fallbackNotice: String? = nil
    ) {
        self.audioData = audioData
        self.format = format
        self.voiceId = voiceId
        self.engine = engine
        self.appliedClientSideRate = appliedClientSideRate
        self.fallbackNotice = fallbackNotice
    }
}

public enum TTSPlaybackState: Sendable, Equatable {
    case idle
    case loading
    case playing
    case paused
    case error(String)
}

// MARK: - Storage & Security Protocols

public protocol LibraryStoring: Sendable {
    func fetchNovels() async throws -> [NovelDTO]
    func fetchNovel(id: String) async throws -> NovelDTO?
    func upsertNovel(_ novel: NovelDTO) async throws
    func deleteNovel(id: String) async throws

    func fetchChapters(novelId: String) async throws -> [ChapterDTO]
    func fetchChapter(novelId: String, index: Int) async throws -> ChapterDTO?
    func upsertChapters(_ chapters: [ChapterDTO]) async throws

    func fetchAllProgress() async throws -> [ReadingProgressDTO]
    func fetchProgress(novelId: String) async throws -> ReadingProgressDTO?
    func saveProgress(_ progress: ReadingProgressDTO) async throws

    func fetchBookmarks(novelId: String?) async throws -> [BookmarkDTO]
    func addBookmark(_ bookmark: BookmarkDTO) async throws
    func deleteBookmark(id: String) async throws

    func loadReaderSettings() async throws -> ReaderSettings
    func saveReaderSettings(_ settings: ReaderSettings) async throws

    func fetchPronunciationRules(novelId: String?) async throws -> [PronunciationRuleDTO]
    func upsertPronunciationRule(_ rule: PronunciationRuleDTO) async throws
    func deletePronunciationRule(id: String) async throws

    func fetchCharacterLore(novelId: String) async throws -> [CharacterLoreDTO]
    func upsertCharacterLore(_ lore: CharacterLoreDTO) async throws
    func deleteCharacterLore(id: String) async throws

    func fetchAICache(id: String) async throws -> AICacheEntryDTO?
    func saveAICache(_ entry: AICacheEntryDTO) async throws

    func exportBackup() async throws -> BackupPayload
    func restoreBackup(_ payload: BackupPayload) async throws
}

public protocol KeychainStoring: Sendable {
    func saveSecret(_ value: String, forKey key: String) throws
    func loadSecret(forKey key: String) throws -> String?
    func deleteSecret(forKey key: String) throws
}

// MARK: - Sync & Import Protocols

public protocol SyncCodeCoding: Sendable {
    func encode(payload: SyncPayload, preferGzip: Bool) throws -> String
    func decode(code: String) throws -> SyncPayload
    func sanitizeSettings(_ settings: ReaderSettings) -> SyncSettingsDTO
    func merge(payload: SyncPayload, into store: LibraryStoring) async throws -> SyncMergeResult
}

public protocol NovelImporting: Sendable {
    func parseFile(at url: URL) async throws -> ImportParseOutcome
    func parseTXT(data: Data, fileName: String) async throws -> ParsedImportResult
    func parseEPUB(data: Data, fileName: String) async throws -> ParsedImportResult
    func parseBackupOrJSON(data: Data, fileName: String) async throws -> ImportParseOutcome
}

// MARK: - Audio & TTS Protocols

public protocol TTSProvider: Sendable {
    var providerId: TTSProviderId { get }
    func supports(voice: TTSVoiceOption) -> Bool
    func synthesize(
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult
}

@MainActor
public protocol AudioEngineControlling: AnyObject {
    var playbackState: TTSPlaybackState { get }
    var currentNovelId: String? { get }
    var currentChapterIndex: Int? { get }
    var currentSentenceIndex: Int { get }
    var currentSentence: TTSSentence? { get }
    var sleepTimer: SleepTimerState { get }

    func loadChapter(
        novel: NovelDTO,
        chapter: ChapterDTO,
        startParagraphIndex: Int,
        sentences: [TTSSentence]
    ) async
    func play() async
    func pause()
    func stop()
    func seekToSentence(index: Int) async
    func nextSentence() async
    func previousSentence() async
    func updateSettings(_ settings: TTSSettings) async
    func setSleepTimerDuration(minutes: Int)
    func setSleepTimerEndOfChapter()
    func cancelSleepTimer()
}

@MainActor
public protocol AmbientAudioControlling: AnyObject {
    var mode: AmbientSoundMode { get }
    var volume: Double { get }
    var isActive: Bool { get }

    func configure(mode: AmbientSoundMode, volume: Double)
    func setMasterFactor(_ factor: Double)
    func start()
    func pause()
    func stop()
}

@MainActor
public protocol NowPlayingUpdating: AnyObject {
    func updateNowPlaying(
        novel: NovelDTO,
        chapter: ChapterDTO,
        sentenceIndex: Int,
        totalSentences: Int,
        isPlaying: Bool,
        playbackRate: Double,
        sleepTimerRemainingSeconds: Int?
    )
    func clearNowPlaying()
}

// MARK: - AI & Pronunciation Protocols

public protocol AIServiceProviding: Sendable {
    func runAction(_ payload: AIRequestPayload, apiKey: String) async throws -> AIResponsePayload
}

public protocol PronunciationApplying: Sendable {
    func applyRules(_ rules: [PronunciationRuleDTO], to text: String) -> String
}

// MARK: - Web Scraper & Cloud Sync Protocols

public protocol WebNovelScraping: Sendable {
    func previewNovel(from url: URL) async throws -> WebNovelPreview
    func fetchChapters(
        from preview: WebNovelPreview,
        range: ClosedRange<Int>?,
        onProgress: (@Sendable (Int, Int) -> Void)?
    ) async throws -> ParsedImportResult
    func checkNewChapters(
        for novel: NovelDTO,
        existingChapterCount: Int
    ) async throws -> [ParsedChapterInput]
}

public protocol CloudSyncing: Sendable {
    func push(payload: SyncPayload) async throws
    func pull() async throws -> SyncPayload?
    func testConnection() async throws -> String
}
