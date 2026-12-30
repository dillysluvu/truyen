import ActivityKit
import AppIntents
import BackgroundTasks
import CryptoKit
import Foundation
import Observation
import SwiftData
import SwiftUI
import WidgetKit

public enum AppTab: String, Hashable, Sendable {
    case library
    case settings
}

public struct ReaderDestination: Hashable, Identifiable, Sendable {
    public let novelId: String
    public let initialChapterIndex: Int?
    public let initialParagraphIndex: Int?

    public var id: String {
        "\(novelId)::\(initialChapterIndex ?? -1)::\(initialParagraphIndex ?? -1)"
    }

    public init(
        novelId: String,
        initialChapterIndex: Int? = nil,
        initialParagraphIndex: Int? = nil
    ) {
        self.novelId = novelId
        self.initialChapterIndex = initialChapterIndex
        self.initialParagraphIndex = initialParagraphIndex
    }
}

public enum MacThanhKeychainKeys {
    public static let geminiApiKey = "geminiApiKey"
    public static let azureSpeechKey = "azureSpeechKey"
    public static let azureSpeechRegion = "azureSpeechRegion"
    public static let personalServerURL = "customTTSBaseURL"
}

@Observable
@MainActor
public final class AppEnvironment {
    public static let prefetchBackgroundTaskId = "com.macthanh.app.tts-prefetch"

    @ObservationIgnored
    private static var hasRegisteredBackgroundTask = false

    // MARK: - Core Services
    public let modelContainer: ModelContainer
    public let libraryStore: SwiftDataLibraryStore
    public let keychain: KeychainStore
    public let importer: CompositeNovelImporter
    public let syncCodec: SyncCodeCodec
    public let bonjourSync: BonjourLanSyncService
    public let ambientEngine: ProceduralAmbientEngine
    public let nowPlayingManager: NowPlayingManager
    public let ttsCache: TTSDiskCache
    public let offlineVault: OfflineAudioVault
    public let offlineVoiceManager: OfflineVoicePackManager
    public let webScraper: WebNovelScraper
    public let cloudSyncManager: CloudAutoSyncManager
    public let pronunciationProcessor: PronunciationProcessor
    public let ttsController: TTSPlaybackController
    public let aiClient: GeminiAPIClient
    public let loreExtractor: CharacterLoreExtractor
    public let themeManager: ThemeManager

    // MARK: - UI & Library State
    public var selectedTab: AppTab = .library
    public var navigationPath: [ReaderDestination] = []
    public var showFullPlayer: Bool = false
    public var isReaderFocused: Bool = false

    public var novels: [NovelDTO] = []
    public var progressByNovelId: [String: ReadingProgressDTO] = [:]
    public var isRefreshingLibrary: Bool = false
    public var toastMessage: String?
    public private(set) var isBootstrapped: Bool = false

    @ObservationIgnored
    private var liveActivity: Activity<MacThanhLiveActivityAttributes>?
    @ObservationIgnored
    private var toastDismissTask: Task<Void, Never>?
    @ObservationIgnored
    private var notificationTokens: [NSObjectProtocol] = []
    @ObservationIgnored
    private var hasRegisteredDarwinObservers = false

    public init(inMemory: Bool = false) {
        let container: ModelContainer
        do {
            container = try MacThanhModelContainer.create(inMemory: inMemory)
        } catch {
            do {
                container = try MacThanhModelContainer.create(inMemory: true)
            } catch {
                fatalError("Failed to create MacThanh ModelContainer: \(error)")
            }
        }

        self.modelContainer = container
        self.libraryStore = SwiftDataLibraryStore(modelContainer: container)
        self.keychain = KeychainStore()
        self.importer = CompositeNovelImporter()
        self.syncCodec = SyncCodeCodec()
        self.bonjourSync = BonjourLanSyncService()
        self.ambientEngine = ProceduralAmbientEngine()
        self.nowPlayingManager = NowPlayingManager()
        self.ttsCache = TTSDiskCache()
        self.offlineVault = OfflineAudioVault()
        self.offlineVoiceManager = OfflineVoicePackManager()
        self.webScraper = WebNovelScraper()
        self.cloudSyncManager = CloudAutoSyncManager(
            store: self.libraryStore,
            keychain: self.keychain,
            codec: self.syncCodec
        )
        self.pronunciationProcessor = PronunciationProcessor()
        self.ttsController = TTSPlaybackController(
            libraryStore: self.libraryStore,
            keychain: self.keychain,
            pronunciation: self.pronunciationProcessor,
            ambient: self.ambientEngine,
            nowPlaying: self.nowPlayingManager,
            cache: self.ttsCache,
            offlineVault: self.offlineVault
        )
        self.aiClient = GeminiAPIClient()
        self.loreExtractor = CharacterLoreExtractor(
            aiService: self.aiClient,
            store: self.libraryStore,
            keychain: self.keychain
        )
        self.themeManager = ThemeManager()

        wireAudioCallbacks()
    }

    // MARK: - Bootstrap & Lifecycle

    public func bootstrap() async {
        guard !isBootstrapped else { return }
        FontRegistrar.registerBundledFonts()
        registerBackgroundTasksIfNeeded()
        registerIntentObserversIfNeeded()
        MacThanhShortcuts.updateAppShortcutParameters()

        do {
            try await SeedNovelLoader.ensureSeeded(into: libraryStore)
        } catch {
            showToast("Không thể khởi tạo dữ liệu mẫu: \(error.localizedDescription)")
        }

        await themeManager.load(from: libraryStore)
        applyInitialBrightThemeIfNeeded()
        await migrateLegacySecretsIfNeeded()
        seedBundledPersonalSecretsIfNeeded()
        await ttsController.updateSettings(themeManager.settings.tts)

        await drainPendingShareImports()
        await refreshLibrary()
        await syncWidgetSnapshot()

        isBootstrapped = true
    }

    public func refreshLibrary() async {
        isRefreshingLibrary = true
        defer { isRefreshingLibrary = false }

        do {
            let loadedNovels = try await libraryStore.fetchNovels()
            let allProgress = try await libraryStore.fetchAllProgress()

            var progressMap: [String: ReadingProgressDTO] = [:]
            for item in allProgress {
                progressMap[item.novelId] = item
            }

            self.progressByNovelId = progressMap
            self.novels = loadedNovels.sorted { lhs, rhs in
                let lhsLast = progressMap[lhs.id]?.lastReadAt ?? lhs.updatedAt
                let rhsLast = progressMap[rhs.id]?.lastReadAt ?? rhs.updatedAt
                return lhsLast > rhsLast
            }
        } catch {
            showToast("Lỗi tải thư viện: \(error.localizedDescription)")
        }
    }

    public func handleSceneDidBecomeActive() async {
        await drainPendingShareImports()
        await handlePendingWidgetCommandIfAny()
        await cloudSyncManager.autoSyncIfEnabled()
        if cloudSyncManager.lastSyncMessage != nil {
            await themeManager.load(from: libraryStore)
            await refreshLibrary()
        }
        await syncWidgetSnapshot()
    }

    public func handleSceneDidEnterBackground() async {
        await syncWidgetSnapshot()
        if let novelId = ttsController.currentNovelId,
           let chapterIndex = ttsController.currentChapterIndex {
            scheduleBackgroundPrefetch(novelId: novelId, startChapterIndex: chapterIndex)
        }
    }

    // MARK: - Navigation & Playback Helpers

    public func openNovel(
        _ novelId: String,
        chapterIndex: Int? = nil,
        paragraphIndex: Int? = nil
    ) {
        selectedTab = .library
        let destination = ReaderDestination(
            novelId: novelId,
            initialChapterIndex: chapterIndex,
            initialParagraphIndex: paragraphIndex
        )
        if navigationPath.last?.novelId == novelId {
            navigationPath[navigationPath.count - 1] = destination
        } else {
            navigationPath.append(destination)
        }
    }

    public func resumeOrStartPlayback(
        novelId: String? = nil,
        chapterIndex: Int? = nil,
        paragraphIndex: Int = 0
    ) async {
        if ttsController.playbackState == .paused,
           novelId == nil || novelId == ttsController.currentNovelId {
            await ttsController.play()
            await syncWidgetSnapshot(isPlaying: true)
            return
        }

        let targetNovelId = novelId
            ?? ttsController.currentNovelId
            ?? mostRecentNovel?.id
        guard let targetNovelId,
              let novel = try? await libraryStore.fetchNovel(id: targetNovelId) else {
            showToast("Chưa có truyện nào để phát âm thanh")
            return
        }

        let progress = try? await libraryStore.fetchProgress(novelId: novel.id)
        let targetChapterIndex = chapterIndex ?? progress?.chapterIndex ?? 1
        let targetParagraphIndex = paragraphIndex > 0 ? paragraphIndex : (progress?.paragraphIndex ?? 0)

        var resolvedChapter = try? await libraryStore.fetchChapter(novelId: novel.id, index: targetChapterIndex)
        if resolvedChapter == nil {
            resolvedChapter = try? await libraryStore.fetchChapters(novelId: novel.id).first
        }
        guard let chapter = resolvedChapter else {
            showToast("Không tìm thấy nội dung chương để phát")
            return
        }

        let sentences = VietnameseSentenceSplitter.splitVietnameseSentences(chapter.paragraphs)
        await ttsController.updateSettings(themeManager.settings.tts)
        await ttsController.loadChapter(
            novel: novel,
            chapter: chapter,
            startParagraphIndex: targetParagraphIndex,
            sentences: sentences
        )
        await ttsController.play()
        await syncWidgetSnapshot(isPlaying: true)
    }

    public func toggleGlobalPlayback() async {
        switch ttsController.playbackState {
        case .playing, .loading:
            ttsController.pause()
            await syncWidgetSnapshot(isPlaying: false)
        case .paused:
            await ttsController.play()
            await syncWidgetSnapshot(isPlaying: true)
        case .idle, .error:
            await resumeOrStartPlayback()
        }
    }

    public var mostRecentNovel: NovelDTO? {
        novels.first
    }

    // MARK: - Deep Links & Incoming Files

    public func handleIncomingURL(_ url: URL) async {
        if url.scheme?.lowercased() == "macthanh" {
            await handleDeepLinkURL(url)
            return
        }

        let didAccess = url.startAccessingSecurityScopedResource()
        defer {
            if didAccess {
                url.stopAccessingSecurityScopedResource()
            }
        }

        do {
            let outcome = try await importer.parseFile(at: url)
            try await applyImportOutcome(outcome)
        } catch {
            showToast("Không thể nhập tệp: \(error.localizedDescription)")
        }
    }

    private func handleDeepLinkURL(_ url: URL) async {
        let host = url.host?.lowercased() ?? ""
        let segments = url.pathComponents.filter { $0 != "/" }

        switch host {
        case "read":
            guard let novelId = segments.first, !novelId.isEmpty else { return }
            let chapterIndex = segments.count > 1 ? Int(segments[1]) : nil
            openNovel(novelId, chapterIndex: chapterIndex)
        case "play":
            await toggleGlobalPlayback()
        default:
            break
        }
    }

    public func applyImportOutcome(_ outcome: ImportParseOutcome) async throws {
        switch outcome {
        case .novel(let parsed):
            let novel = try await persistParsedNovel(parsed)
            await refreshLibrary()
            await syncWidgetSnapshot()
            showToast("Đã nhập \"\(novel.title)\" (\(novel.chapterCount) chương)")
            openNovel(novel.id, chapterIndex: 1)

        case .backup(let backup):
            migrateLegacySecrets(from: backup.settings)
            try await libraryStore.restoreBackup(backup)
            await themeManager.load(from: libraryStore)
            await migrateLegacySecretsIfNeeded()
            await refreshLibrary()
            await syncWidgetSnapshot()
            showToast("Đã khôi phục \(backup.novels.count) truyện từ bản sao lưu")
        }
    }

    public func cycleTheme() async {
        let order: [ReaderThemeId] = ThemeTokens.allPalettes.compactMap { ReaderThemeId(rawValue: $0.id) }
        guard !order.isEmpty else { return }
        let currentIndex = order.firstIndex(of: themeManager.settings.theme) ?? 0
        let nextTheme = order[(currentIndex + 1) % order.count]
        themeManager.update(persistTo: libraryStore, debounceMilliseconds: 0) {
            $0.theme = nextTheme
        }
        await themeManager.saveNow(to: libraryStore)
        await syncWidgetSnapshot()
        let label = ReaderThemePalette.palette(for: nextTheme).label
        showToast("Giao diện: \(label)")
    }

    public func deleteNovel(_ novel: NovelDTO) async {
        if ttsController.currentNovelId == novel.id {
            ttsController.stop()
        }
        do {
            try await libraryStore.deleteNovel(id: novel.id)
            try? await offlineVault.deleteOfflineAudio(for: novel.id)
            await refreshLibrary()
            await syncWidgetSnapshot()
            showToast("Đã xóa \"\(novel.title)\"")
        } catch {
            showToast("Không thể xóa truyện: \(error.localizedDescription)")
        }
    }

    @discardableResult
    public func checkNewChapters(for novel: NovelDTO) async -> Int {
        do {
            let newInputs = try await webScraper.checkNewChapters(
                for: novel,
                existingChapterCount: novel.chapterCount
            )
            guard !newInputs.isEmpty else {
                showToast("Chưa có chương mới cho \"\(novel.title)\"")
                return 0
            }
            let added = try await libraryStore.appendChapters(newInputs, toNovelId: novel.id)
            await refreshLibrary()
            await syncWidgetSnapshot()
            showToast("Đã thêm \(added) chương mới cho \"\(novel.title)\"")
            return added
        } catch {
            showToast(error.localizedDescription)
            return 0
        }
    }

    public func exportNovelAsJSONFile(_ novel: NovelDTO) async -> URL? {
        do {
            let chapters = try await libraryStore.fetchChapters(novelId: novel.id)
            let progress = try await libraryStore.fetchProgress(novelId: novel.id).map { [$0] } ?? []
            let bookmarks = try await libraryStore.fetchBookmarks(novelId: novel.id)
            let payload = BackupPayload(
                version: 1,
                exportedAt: EpochMillis.now(),
                appName: "Mặc Thanh",
                novels: [novel],
                chapters: chapters,
                progress: progress,
                bookmarks: bookmarks,
                settings: themeManager.settings
            )
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            let data = try encoder.encode(payload)
            let safeSlug = novel.id.isEmpty ? "novel" : novel.id
            let fileURL = FileManager.default.temporaryDirectory
                .appendingPathComponent("\(safeSlug)-backup.json")
            try data.write(to: fileURL, options: .atomic)
            return fileURL
        } catch {
            showToast("Không thể xuất JSON: \(error.localizedDescription)")
            return nil
        }
    }

    @discardableResult
    public func persistParsedNovel(_ parsed: ParsedImportResult, sourceURL: String? = nil) async throws -> NovelDTO {
        guard !parsed.chapters.isEmpty else {
            throw NSError(
                domain: "MacThanhImport",
                code: 1001,
                userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy nội dung chương hợp lệ để lưu."]
            )
        }

        let now = EpochMillis.now()
        let storedNovels = (try? await libraryStore.fetchNovels()) ?? novels
        let existingIds = Set(storedNovels.map(\.id))
        let novelId = makeUniqueNovelId(from: parsed.suggestedTitle, existingIds: existingIds)
        let accents = ["#2C6B49", "#8F5422", "#CFA25F", "#4A6F8A", "#9B4D5B"]
        let accent = accents[abs(novelId.hashValue) % accents.count]

        let novel = NovelDTO(
            id: novelId,
            title: parsed.suggestedTitle.isEmpty ? "Truyện mới nhập" : parsed.suggestedTitle,
            author: parsed.suggestedAuthor?.isEmpty == false ? parsed.suggestedAuthor! : "Chưa rõ",
            genres: [],
            description: parsed.suggestedDescription ?? "",
            coverUrl: parsed.suggestedCoverUrl ?? "",
            coverAccent: accent,
            status: .ongoing,
            chapterCount: parsed.chapters.count,
            isSeeded: false,
            createdAt: now,
            updatedAt: now,
            sourceURL: sourceURL,
            images: parsed.images
        )

        let chapters = parsed.chapters.enumerated().map { offset, input in
            let chapterIndex = offset + 1
            return ChapterDTO(
                id: "\(novel.id)::\(chapterIndex)",
                novelId: novel.id,
                index: chapterIndex,
                title: input.title,
                paragraphs: input.paragraphs,
                wordCount: input.wordCount,
                createdAt: now,
                updatedAt: now
            )
        }

        try await libraryStore.upsertNovel(novel)
        try await libraryStore.upsertChapters(chapters)
        return novel
    }

    public func drainPendingShareImports() async {
        let pending = SharedAppGroup.loadPendingShareImports()
        guard !pending.isEmpty else { return }

        var importedCount = 0
        for item in pending {
            guard let fileURL = item.resolvedFileURL(),
                  FileManager.default.fileExists(atPath: fileURL.path) else {
                SharedAppGroup.removePendingShareImport(id: item.id)
                continue
            }

            do {
                let kind = item.sourceType.lowercased()
                if kind == "weburl" || kind == "url" {
                    let rawURL = try String(contentsOf: fileURL, encoding: .utf8)
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    guard let targetURL = URL(string: rawURL) else {
                        throw WebScraperError.invalidURL
                    }
                    let preview = try await webScraper.previewNovel(from: targetURL)
                    let range: ClosedRange<Int>? = preview.isSingleChapter
                        ? nil
                        : (1...min(30, max(1, preview.chapters.count)))
                    var parsed = try await webScraper.fetchChapters(from: preview, range: range, onProgress: nil)
                    if let suggested = item.suggestedTitle, !suggested.isEmpty,
                       parsed.suggestedTitle.isEmpty || parsed.suggestedTitle == "Truyện mới" {
                        parsed.suggestedTitle = suggested
                    }
                    _ = try await persistParsedNovel(parsed, sourceURL: preview.sourceURL)
                } else {
                    let outcome = try await importer.parseFile(at: fileURL)
                    switch outcome {
                    case .novel(var parsed):
                        if let suggested = item.suggestedTitle, !suggested.isEmpty,
                           parsed.suggestedTitle.isEmpty || parsed.suggestedTitle == "Truyện mới" {
                            parsed.suggestedTitle = suggested
                        }
                        _ = try await persistParsedNovel(parsed)
                    case .backup(let backup):
                        migrateLegacySecrets(from: backup.settings)
                        try await libraryStore.restoreBackup(backup)
                        await themeManager.load(from: libraryStore)
                    }
                }
                importedCount += 1
                try? FileManager.default.removeItem(at: fileURL)
                SharedAppGroup.removePendingShareImport(id: item.id)
            } catch {
                try? FileManager.default.removeItem(at: fileURL)
                SharedAppGroup.removePendingShareImport(id: item.id)
            }
        }

        if importedCount > 0 {
            await refreshLibrary()
            await syncWidgetSnapshot()
            showToast("Đã nhập \(importedCount) nội dung từ Share Sheet")
        }
    }

    // MARK: - Widget Snapshot, Live Activity & Background Tasks

    public func syncWidgetSnapshot(isPlaying: Bool? = nil) async {
        let playingFlag = isPlaying ?? (ttsController.playbackState == .playing)

        let targetNovel: NovelDTO?
        if let active = ttsController.activeNovel {
            targetNovel = active
        } else if let recent = mostRecentNovel {
            targetNovel = recent
        } else {
            targetNovel = try? await libraryStore.fetchNovels().first
        }

        guard let novel = targetNovel else { return }

        let progress = try? await libraryStore.fetchProgress(novelId: novel.id)
        let chapterIndex = ttsController.currentChapterIndex ?? progress?.chapterIndex ?? 1
        let chapter: ChapterDTO?
        if let activeChapter = ttsController.activeChapter,
           activeChapter.novelId == novel.id,
           activeChapter.index == chapterIndex {
            chapter = activeChapter
        } else {
            chapter = try? await libraryStore.fetchChapter(novelId: novel.id, index: chapterIndex)
        }

        let voice = VietnameseNeuralVoices.voice(for: themeManager.settings.tts.voiceId)
        let snapshot = WidgetReadingSnapshot(
            novelId: novel.id,
            novelTitle: novel.title,
            author: novel.author,
            coverAccentHex: novel.coverAccent,
            chapterIndex: chapterIndex,
            chapterTitle: chapter?.title ?? "Chương \(chapterIndex)",
            totalChapters: max(novel.chapterCount, 1),
            paragraphIndex: ttsController.currentSentence?.paragraphIndex ?? progress?.paragraphIndex ?? 0,
            scrollPercent: progress?.scrollPercent ?? 0,
            isPlaying: playingFlag,
            voiceName: voice.name,
            themeId: themeManager.settings.theme.rawValue,
            updatedAt: EpochMillis.now()
        )

        AppGroupSnapshotStore.shared.saveSnapshot(snapshot)
        WidgetCenter.shared.reloadAllTimelines()
    }

    public func showToast(_ message: String) {
        toastDismissTask?.cancel()
        toastMessage = message
        toastDismissTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_200_000_000)
            guard !Task.isCancelled else { return }
            self?.toastMessage = nil
        }
    }

    public func scheduleBackgroundPrefetch(novelId: String, startChapterIndex: Int) {
        let request = BGProcessingTaskRequest(identifier: Self.prefetchBackgroundTaskId)
        request.requiresNetworkConnectivity = true
        request.requiresExternalPower = false
        request.earliestBeginDate = Date(timeIntervalSinceNow: 30)
        SharedAppGroup.sharedDefaults?.set(novelId, forKey: "macthanh.bg.prefetch.novelId")
        SharedAppGroup.sharedDefaults?.set(startChapterIndex, forKey: "macthanh.bg.prefetch.chapterIndex")
        try? BGTaskScheduler.shared.submit(request)
    }

    // MARK: - Private Wiring & Helpers

    private func wireAudioCallbacks() {
        ttsController.onRequestChapterChange = { [weak self] nextChapterIndex in
            guard let self,
                  let novelId = self.ttsController.currentNovelId else { return }
            guard let novel = try? await self.libraryStore.fetchNovel(id: novelId),
                  let chapter = try? await self.libraryStore.fetchChapter(novelId: novelId, index: nextChapterIndex) else {
                return
            }
            let sentences = VietnameseSentenceSplitter.splitVietnameseSentences(chapter.paragraphs)
            await self.ttsController.loadChapter(
                novel: novel,
                chapter: chapter,
                startParagraphIndex: 0,
                sentences: sentences
            )
            await self.ttsController.play()
            await self.syncWidgetSnapshot(isPlaying: true)
        }

        ttsController.onRequestLiveActivityUpdate = { [weak self] state in
            guard let self, let novel = self.ttsController.activeNovel else { return }
            self.updateLiveActivity(novel: novel, state: state)
        }
    }

    private func updateLiveActivity(
        novel: NovelDTO,
        state: MacThanhLiveActivityAttributes.ContentState
    ) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }

        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(60 * 30))

        if let existing = liveActivity, existing.attributes.novelId == novel.id {
            Task {
                await existing.update(content)
            }
        } else {
            if let existing = liveActivity {
                Task {
                    await existing.end(nil, dismissalPolicy: .immediate)
                }
                liveActivity = nil
            }
            let attributes = MacThanhLiveActivityAttributes(
                novelId: novel.id,
                novelTitle: novel.title,
                author: novel.author,
                coverAccentHex: novel.coverAccent
            )
            do {
                liveActivity = try Activity.request(attributes: attributes, content: content, pushType: nil)
            } catch {
                // Live Activity creation can fail when backgrounded or restricted.
            }
        }
    }

    private func handlePendingWidgetCommandIfAny() async {
        guard let defaults = SharedAppGroup.sharedDefaults else { return }

        if let pendingLink = defaults.string(forKey: MacThanhDeepLink.pendingDeepLinkKey),
           !pendingLink.isEmpty {
            defaults.removeObject(forKey: MacThanhDeepLink.pendingDeepLinkKey)
            if let url = URL(string: pendingLink) {
                await handleDeepLinkURL(url)
            }
        }

        guard let command = defaults.string(forKey: SharedAppGroup.pendingWidgetCommandKey),
              !command.isEmpty else {
            return
        }
        defaults.removeObject(forKey: SharedAppGroup.pendingWidgetCommandKey)

        if command.hasPrefix("macthanh://"), let url = URL(string: command) {
            await handleDeepLinkURL(url)
            return
        }

        if command.hasPrefix("sleepTimer:") {
            let suffix = command.replacingOccurrences(of: "sleepTimer:", with: "")
            if let mins = Int(suffix), mins > 0 {
                ttsController.setSleepTimerDuration(minutes: mins)
                await syncWidgetSnapshot()
            }
            return
        }

        switch command {
        case "toggle", "togglePlayback":
            await toggleGlobalPlayback()
        case "play", "resume":
            await resumeOrStartPlayback()
        case "pause":
            ttsController.pause()
            await syncWidgetSnapshot(isPlaying: false)
        default:
            break
        }
    }

    private func registerIntentObserversIfNeeded() {
        let center = NotificationCenter.default
        if notificationTokens.isEmpty {
            let resumeToken = center.addObserver(
                forName: .macThanhSiriResumeReading,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor [weak self] in
                    await self?.resumeOrStartPlayback()
                }
            }
            let pauseToken = center.addObserver(
                forName: .macThanhSiriPausePlayback,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.ttsController.pause()
                    await self?.syncWidgetSnapshot(isPlaying: false)
                }
            }
            let sleepToken = center.addObserver(
                forName: .macThanhSiriStartSleepTimer,
                object: nil,
                queue: .main
            ) { [weak self] note in
                let minutes = note.userInfo?["minutes"] as? Int
                    ?? SharedAppGroup.sharedDefaults?.integer(forKey: MacThanhSiriCommandKeys.sleepTimerMinutesKey)
                    ?? 30
                Task { @MainActor [weak self] in
                    self?.ttsController.setSleepTimerDuration(minutes: max(1, minutes))
                    await self?.syncWidgetSnapshot()
                }
            }
            notificationTokens = [resumeToken, pauseToken, sleepToken]
        }

        guard !hasRegisteredDarwinObservers else { return }
        hasRegisteredDarwinObservers = true

        let darwinCenter = CFNotificationCenterGetDarwinNotifyCenter()
        let observerPtr = Unmanaged.passUnretained(self).toOpaque()
        let callback: CFNotificationCallback = { _, observer, name, _, _ in
            guard let observer else { return }
            let env = Unmanaged<AppEnvironment>.fromOpaque(observer).takeUnretainedValue()
            let notifName = name?.rawValue as String?
            Task { @MainActor in
                if notifName == MacThanhDarwinNotification.shareInboxUpdated {
                    await env.drainPendingShareImports()
                } else {
                    await env.handlePendingWidgetCommandIfAny()
                }
            }
        }

        for name in [
            MacThanhDarwinNotification.togglePlayback,
            MacThanhDarwinNotification.openCurrentNovel,
            MacThanhDarwinNotification.sleepTimerRequested,
            MacThanhDarwinNotification.shareInboxUpdated,
        ] {
            CFNotificationCenterAddObserver(
                darwinCenter,
                observerPtr,
                callback,
                name as CFString,
                nil,
                .deliverImmediately
            )
        }
    }

    private func registerBackgroundTasksIfNeeded() {
        guard !Self.hasRegisteredBackgroundTask else { return }
        Self.hasRegisteredBackgroundTask = true

        BGTaskScheduler.shared.register(
            forTaskWithIdentifier: Self.prefetchBackgroundTaskId,
            using: nil
        ) { [weak self] task in
            guard let processingTask = task as? BGProcessingTask else {
                task.setTaskCompleted(success: false)
                return
            }
            Task { @MainActor [weak self] in
                self?.handlePrefetchBackgroundTask(processingTask)
            }
        }
    }

    private func handlePrefetchBackgroundTask(_ task: BGProcessingTask) {
        ttsController.handleBackgroundPrefetchTask(task)
    }

    @discardableResult
    private func migrateLegacySecrets(from sourceSettings: ReaderSettings) -> Bool {
        var didMigrate = false

        if let gemini = sourceSettings.geminiApiKey?.trimmingCharacters(in: .whitespacesAndNewlines),
           !gemini.isEmpty {
            if (try? keychain.loadSecret(forKey: MacThanhKeychainKeys.geminiApiKey)) == nil {
                try? keychain.saveSecret(gemini, forKey: MacThanhKeychainKeys.geminiApiKey)
            }
            didMigrate = true
        }

        if let azure = sourceSettings.azureSpeechKey?.trimmingCharacters(in: .whitespacesAndNewlines),
           !azure.isEmpty {
            if (try? keychain.loadSecret(forKey: MacThanhKeychainKeys.azureSpeechKey)) == nil {
                try? keychain.saveSecret(azure, forKey: MacThanhKeychainKeys.azureSpeechKey)
            }
            didMigrate = true
        }

        if let region = sourceSettings.azureSpeechRegion?.trimmingCharacters(in: .whitespacesAndNewlines),
           !region.isEmpty {
            if (try? keychain.loadSecret(forKey: MacThanhKeychainKeys.azureSpeechRegion)) == nil {
                try? keychain.saveSecret(region, forKey: MacThanhKeychainKeys.azureSpeechRegion)
            }
            didMigrate = true
        }

        return didMigrate
    }

    private func migrateLegacySecretsIfNeeded() async {
        var settings = themeManager.settings
        let didMigrate = migrateLegacySecrets(from: settings)
        if didMigrate {
            settings.geminiApiKey = nil
            settings.azureSpeechKey = nil
            settings.azureSpeechRegion = nil
            themeManager.applySettings(settings)
            await themeManager.saveNow(to: libraryStore)
        }
    }

    private func seedBundledPersonalSecretsIfNeeded() {
        let pairs: [(String, String)] = [
            (MacThanhKeychainKeys.geminiApiKey, BundledPersonalSecrets.geminiApiKey),
            (MacThanhKeychainKeys.azureSpeechKey, BundledPersonalSecrets.azureSpeechKey),
            (MacThanhKeychainKeys.azureSpeechRegion, BundledPersonalSecrets.azureSpeechRegion),
        ]

        let defaults = UserDefaults.standard
        for (key, bundledValue) in pairs {
            guard !bundledValue.isEmpty else { continue }
            let hashKey = "macthanh.bundledSecretHash.\(key)"
            let bundledHash = Self.sha256Hex(bundledValue)
            let lastSeededHash = defaults.string(forKey: hashKey)
            let existing = (try? keychain.loadSecret(forKey: key))?
                .trimmingCharacters(in: .whitespacesAndNewlines)

            if existing == nil || existing?.isEmpty == true {
                try? keychain.saveSecret(bundledValue, forKey: key)
                defaults.set(bundledHash, forKey: hashKey)
            } else if let existing,
                      let lastSeededHash,
                      Self.sha256Hex(existing) == lastSeededHash,
                      bundledHash != lastSeededHash {
                try? keychain.saveSecret(bundledValue, forKey: key)
                defaults.set(bundledHash, forKey: hashKey)
            }
        }
    }

    private static func sha256Hex(_ value: String) -> String {
        let digest = SHA256.hash(data: Data(value.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    private func applyInitialBrightThemeIfNeeded() {
        let defaultsKey = "macthanh.didApplyInitialBrightTheme.v1"
        guard !UserDefaults.standard.bool(forKey: defaultsKey) else { return }
        UserDefaults.standard.set(true, forKey: defaultsKey)

        if themeManager.settings.theme == .softDark {
            themeManager.update(persistTo: libraryStore, debounceMilliseconds: 0) {
                $0.theme = .warmLight
            }
        }
    }

    private func makeUniqueNovelId(from title: String, existingIds: Set<String>) -> String {
        let folded = title
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "vi_VN"))
            .lowercased()
            .replacingOccurrences(of: "đ", with: "d")
        let slug = folded
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: "-")
        let base = slug.isEmpty ? "novel" : String(slug.prefix(42))
        if !existingIds.contains(base) {
            return base
        }
        var suffix = Int(EpochMillis.now() % 100_000)
        while existingIds.contains("\(base)-\(suffix)") {
            suffix += 1
        }
        return "\(base)-\(suffix)"
    }
}
