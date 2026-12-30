import AVFoundation
import BackgroundTasks
import Foundation
import Observation

/// Central `@Observable @MainActor` coordinator for Vietnamese audiobook playback,
/// managing sentence chunking, pronunciation rules, provider synthesis & gender-matched
/// fallback, disk caching, lookahead/batch prefetching, dual-bus audio, sleep timer,
/// lock-screen Now Playing, and Live Activity updates.
@Observable
@MainActor
public final class TTSPlaybackController: AudioEngineControlling {
    // MARK: - AudioEngineControlling State

    public private(set) var playbackState: TTSPlaybackState = .idle
    public private(set) var currentNovelId: String?
    public private(set) var currentChapterIndex: Int?
    public private(set) var currentSentenceIndex: Int = 0
    public var currentSentence: TTSSentence? {
        guard currentSentenceIndex >= 0, currentSentenceIndex < sentences.count else { return nil }
        return sentences[currentSentenceIndex]
    }
    public var sleepTimer: SleepTimerState {
        sleepTimerController.state
    }

    // MARK: - Convenience Observable Properties

    public private(set) var isLoading: Bool = false
    public private(set) var errorMessage: String?
    public private(set) var fallbackNotice: String?
    public private(set) var activeEngineLabel: String = ""
    public private(set) var isStudioEQEnabled: Bool = true
    public private(set) var progressFraction: Double = 0.0
    public private(set) var activeNovel: NovelDTO?
    public private(set) var activeChapter: ChapterDTO?
    public private(set) var settings: TTSSettings = .default
    public private(set) var batchDownloadProgress: BatchDownloadProgress?
    public private(set) var isDownloadingOffline: Bool = false
    public private(set) var offlineDownloadProgress: Double = 0.0
    public private(set) var offlineDownloadStatusText: String?
    public private(set) var downloadedChapters: Set<Int> = []
    public private(set) var sentences: [TTSSentence] = []
    public private(set) var activeParagraphIndex: Int = 0
    public private(set) var currentReadingPosition: ReadingPosition?
    public private(set) var previewingVoiceId: String? = nil
    public private(set) var isPreviewLoading: Bool = false
    public private(set) var previewErrorMessage: String? = nil

    public var onRequestChapterChange: ((Int) async -> Void)?
    public var onRequestLiveActivityUpdate: ((MacThanhLiveActivityAttributes.ContentState) -> Void)?

    // MARK: - Dependencies & Subsystems

    private let libraryStore: LibraryStoring
    private let keychain: KeychainStoring
    private let pronunciation: PronunciationApplying
    private let ambient: AmbientAudioControlling
    private let nowPlaying: NowPlayingUpdating
    private let cache: TTSDiskCache
    private let offlineVault: OfflineAudioVault

    private let dualBusEngine: DualBusAudioEngine
    private let sleepTimerController: SleepTimerController
    private let edgeProvider: EdgeTTSProvider
    private let tiktokProvider: TikTokTTSProvider
    private let geminiProvider: GeminiTTSProvider
    private let googleTranslateFallback: GoogleTranslateFallbackProvider
    private let avSpeechFallback: AVSpeechFallbackProvider
    private let localNeuralProvider: LocalNeuralTTSProvider
    private let prefetchCoordinator: TTSPrefetchCoordinator

    private static let studioEQDefaultsKey = "macthanh.tts.studioEQEnabled"

    private var rawSentences: [TTSSentence] = []
    private var pronunciationRules: [PronunciationRuleDTO] = []
    private let playbackTaskBox = ControllerTaskBox()
    private let progressTaskBox = ControllerTaskBox()
    private let batchTaskBox = ControllerTaskBox()
    private let offlineTaskBox = ControllerTaskBox()
    private let previewTaskBox = ControllerTaskBox()
    private var previewPlayer: AVAudioPlayer?
    private var previewDelegate: VoicePreviewAudioDelegate?
    private var previewTempFileURL: URL?
    private var playbackRunGeneration: UInt64 = 0
    private var loadGeneration: UInt64 = 0
    private var isPausedForInterruption = false
    private var usingAVSpeechFallback = false
    private var currentAppliedClientSideRate = false

    public init(
        libraryStore: LibraryStoring,
        keychain: KeychainStoring,
        pronunciation: PronunciationApplying,
        ambient: AmbientAudioControlling,
        nowPlaying: NowPlayingUpdating,
        cache: TTSDiskCache,
        offlineVault: OfflineAudioVault = OfflineAudioVault()
    ) {
        self.libraryStore = libraryStore
        self.keychain = keychain
        self.pronunciation = pronunciation
        self.ambient = ambient
        self.nowPlaying = nowPlaying
        self.cache = cache
        self.offlineVault = offlineVault

        let initialStudioEQ = UserDefaults.standard.object(forKey: Self.studioEQDefaultsKey) as? Bool ?? true
        self.isStudioEQEnabled = initialStudioEQ

        self.dualBusEngine = DualBusAudioEngine(ambient: ambient, studioEQEnabled: initialStudioEQ)
        self.sleepTimerController = SleepTimerController()
        self.edgeProvider = EdgeTTSProvider()
        self.tiktokProvider = TikTokTTSProvider(keychain: keychain)
        self.geminiProvider = GeminiTTSProvider(keychain: keychain)
        self.googleTranslateFallback = GoogleTranslateFallbackProvider()
        self.avSpeechFallback = AVSpeechFallbackProvider()
        self.localNeuralProvider = UnconfiguredLocalNeuralTTSProvider()

        let edge = self.edgeProvider
        let tiktok = self.tiktokProvider
        let gemini = self.geminiProvider
        let gtx = self.googleTranslateFallback
        let localNeural = self.localNeuralProvider
        self.prefetchCoordinator = TTSPrefetchCoordinator(cache: cache) { text, voice, ttsSettings in
            try await Self.synthesizeWithFallbackChain(
                text: text,
                voice: voice,
                settings: ttsSettings,
                edge: edge,
                tiktok: tiktok,
                gemini: gemini,
                googleTranslate: gtx,
                localNeural: localNeural,
                keychain: keychain
            )
        }

        wireCallbacks()
    }

    deinit {
        playbackTaskBox.cancel()
        progressTaskBox.cancel()
        batchTaskBox.cancel()
        offlineTaskBox.cancel()
        previewTaskBox.cancel()
    }

    // MARK: - AudioEngineControlling

    public func loadChapter(
        novel: NovelDTO,
        chapter: ChapterDTO,
        startParagraphIndex: Int,
        sentences incomingSentences: [TTSSentence]
    ) async {
        loadGeneration &+= 1
        let myLoadGen = loadGeneration
        stopPlaybackInternal(clearChapter: false)

        if let storedSettings = try? await libraryStore.loadReaderSettings() {
            guard loadGeneration == myLoadGen else { return }
            settings = storedSettings.tts
        }

        let fetchedRules = (try? await libraryStore.fetchPronunciationRules(novelId: novel.id)) ?? []
        guard loadGeneration == myLoadGen else { return }

        activeNovel = novel
        activeChapter = chapter
        currentNovelId = novel.id
        currentChapterIndex = chapter.index
        errorMessage = nil
        fallbackNotice = nil
        pronunciationRules = fetchedRules

        let baseSentences = incomingSentences.isEmpty
            ? VietnameseSentenceSplitter.splitVietnameseSentences(chapter.paragraphs)
            : incomingSentences
        rawSentences = baseSentences
        sentences = groupSentences(baseSentences, for: settings.voiceId)

        let safeParagraph = max(0, startParagraphIndex)
        if let matchIdx = sentences.firstIndex(where: {
            let endP = $0.endParagraphIndex ?? $0.paragraphIndex
            return safeParagraph >= $0.paragraphIndex && safeParagraph <= endP
        }) {
            currentSentenceIndex = matchIdx
        } else {
            currentSentenceIndex = 0
        }

        activeParagraphIndex = currentSentence?.paragraphIndex ?? safeParagraph
        updateProgressFraction()
        syncAmbientSettings(shouldPlay: false)
        publishNowPlayingAndLiveActivity(isPlaying: false)
        downloadedChapters = await offlineVault.downloadedChapterIndices(for: novel.id)
    }

    public func play() async {
        stopVoicePreview()
        guard activeChapter != nil, !sentences.isEmpty else { return }

        switch playbackState {
        case .playing, .loading:
            return
        case .paused:
            isPausedForInterruption = false
            playbackState = .playing
            dualBusEngine.setMasterOutputVolume(sleepTimerController.state.volumeFactor)
            if usingAVSpeechFallback {
                avSpeechFallback.resume()
            } else {
                do {
                    try dualBusEngine.resumeSpeech()
                } catch {
                    // If player buffer wasn't active, restart from current sentence
                    await startPlaybackLoop(from: currentSentenceIndex)
                    return
                }
            }
            syncAmbientSettings(shouldPlay: true)
            startProgressTicker()
            publishNowPlayingAndLiveActivity(isPlaying: true)
            return
        case .idle, .error:
            await startPlaybackLoop(from: currentSentenceIndex)
        }
    }

    public func pause() {
        guard case .playing = playbackState else { return }
        playbackState = .paused
        isLoading = false
        if usingAVSpeechFallback {
            avSpeechFallback.pause()
        } else {
            dualBusEngine.pauseSpeech()
        }
        ambient.pause()
        stopProgressTicker()
        publishNowPlayingAndLiveActivity(isPlaying: false)
    }

    public func stop() {
        stopPlaybackInternal(clearChapter: false)
        currentSentenceIndex = 0
        activeParagraphIndex = sentences.first?.paragraphIndex ?? 0
        updateProgressFraction()
        nowPlaying.clearNowPlaying()
        publishLiveActivity(isPlaying: false)
    }

    public func seekToSentence(index: Int) async {
        guard !sentences.isEmpty else { return }
        let clamped = min(sentences.count - 1, max(0, index))
        currentSentenceIndex = clamped
        activeParagraphIndex = sentences[clamped].paragraphIndex
        updateProgressFraction()

        let wasPlayingOrLoading: Bool
        switch playbackState {
        case .playing, .loading:
            wasPlayingOrLoading = true
        case .paused, .idle, .error:
            wasPlayingOrLoading = false
        }

        if wasPlayingOrLoading {
            await startPlaybackLoop(from: clamped)
        } else {
            publishNowPlayingAndLiveActivity(isPlaying: false)
        }
    }

    public func nextSentence() async {
        guard !sentences.isEmpty else { return }
        if currentSentenceIndex + 1 < sentences.count {
            await seekToSentence(index: currentSentenceIndex + 1)
        } else {
            await handleChapterCompleted()
        }
    }

    public func previousSentence() async {
        guard !sentences.isEmpty else { return }
        let target = max(0, currentSentenceIndex - 1)
        await seekToSentence(index: target)
    }

    public func updateSettings(_ newSettings: TTSSettings) async {
        let previousVoiceId = settings.voiceId
        let previousEngine = VietnameseNeuralVoices.voice(for: previousVoiceId).engine
        let nextEngine = VietnameseNeuralVoices.voice(for: newSettings.voiceId).engine

        settings = newSettings
        syncAmbientSettings(shouldPlay: isCurrentlyPlaying)

        if usingAVSpeechFallback {
            // Rate/pitch changes take effect on next utterance
        } else {
            dualBusEngine.applyTimePitch(
                rate: newSettings.rate,
                pitch: newSettings.pitch,
                applyClientSideRate: currentAppliedClientSideRate
            )
        }

        let voiceChanged = previousVoiceId != newSettings.voiceId
        if voiceChanged && !rawSentences.isEmpty {
            let currentParagraph = activeParagraphIndex
            let wasActive = isCurrentlyPlaying
            let regrouped = groupSentences(rawSentences, for: newSettings.voiceId)
            var targetIdx = regrouped.firstIndex {
                let endP = $0.endParagraphIndex ?? $0.paragraphIndex
                return currentParagraph >= $0.paragraphIndex && currentParagraph <= endP
            } ?? 0

            if previousEngine != nextEngine || nextEngine == .gemini || nextEngine == .edge || nextEngine == .tiktok {
                let split = VietnameseSentenceSplitter.splitSwitchHeadChunk(
                    chunks: regrouped,
                    targetIndex: targetIdx
                )
                sentences = split.chunks
                targetIdx = split.headIndex
            } else {
                sentences = regrouped
            }

            currentSentenceIndex = min(max(0, targetIdx), max(0, sentences.count - 1))
            activeParagraphIndex = currentSentence?.paragraphIndex ?? currentParagraph
            updateProgressFraction()

            if wasActive {
                await startPlaybackLoop(from: currentSentenceIndex)
            } else {
                publishNowPlayingAndLiveActivity(isPlaying: false)
            }
            return
        }

        publishNowPlayingAndLiveActivity(isPlaying: isCurrentlyPlaying)
    }

    /// Applies live rate/pitch directly to the audio engine during slider drags
    /// without mutating `@Observable` settings, persisting SwiftData, or triggering
    /// NowPlaying/LiveActivity/Widget IPC on every frame.
    public func previewLiveAudioTuning(rate: Double, pitch: Double) {
        guard !usingAVSpeechFallback else { return }
        dualBusEngine.applyTimePitch(
            rate: rate,
            pitch: pitch,
            applyClientSideRate: currentAppliedClientSideRate
        )
    }

    public func setSleepTimerDuration(minutes: Int) {
        sleepTimerController.startDuration(minutes: minutes)
        publishNowPlayingAndLiveActivity(isPlaying: isCurrentlyPlaying)
    }

    public func setSleepTimerEndOfChapter() {
        sleepTimerController.startEndOfChapter()
        publishNowPlayingAndLiveActivity(isPlaying: isCurrentlyPlaying)
    }

    public func cancelSleepTimer() {
        sleepTimerController.cancel()
        dualBusEngine.setMasterOutputVolume(1.0)
        publishNowPlayingAndLiveActivity(isPlaying: isCurrentlyPlaying)
    }

    // MARK: - Additional Convenience API

    public func playFromParagraph(_ paragraphIndex: Int) async {
        guard !sentences.isEmpty else { return }
        if let idx = sentences.firstIndex(where: {
            let endP = $0.endParagraphIndex ?? $0.paragraphIndex
            return paragraphIndex >= $0.paragraphIndex && paragraphIndex <= endP
        }) {
            await seekToSentence(index: idx)
            if !isCurrentlyPlaying {
                await play()
            }
        }
    }

    public func setStudioEQEnabled(_ enabled: Bool) {
        isStudioEQEnabled = enabled
        UserDefaults.standard.set(enabled, forKey: Self.studioEQDefaultsKey)
        dualBusEngine.setStudioEQEnabled(enabled)
    }

    public func setCustomServerBaseURL(_ url: URL?) {
        tiktokProvider.setCustomServerBaseURL(url)
        if let url {
            UserDefaults.standard.set(url.absoluteString, forKey: TikTokTTSProvider.customServerDefaultsKey)
        } else {
            UserDefaults.standard.removeObject(forKey: TikTokTTSProvider.customServerDefaultsKey)
        }
    }

    public func startBatchDownload(nextChapterCount: Int) {
        guard let novel = activeNovel, let currentIdx = currentChapterIndex else { return }
        batchTaskBox.cancel()

        let task = Task { [weak self] in
            guard let self else { return }
            let allChapters = (try? await self.libraryStore.fetchChapters(novelId: novel.id)) ?? []
            let upcoming = allChapters
                .filter { $0.index >= currentIdx }
                .sorted { $0.index < $1.index }
                .prefix(max(1, nextChapterCount))

            let stream = await self.prefetchCoordinator.downloadChapters(
                Array(upcoming),
                novelId: novel.id,
                settings: self.settings,
                pronunciationRules: self.pronunciationRules,
                pronunciation: self.pronunciation
            )

            for await progress in stream {
                if Task.isCancelled { break }
                self.batchDownloadProgress = progress
            }
        }
        batchTaskBox.set(task)
    }

    public func cancelBatchDownload() {
        batchTaskBox.cancel()
        Task {
            await prefetchCoordinator.cancelBatchDownload()
        }
    }

    public func clearAudioCache() async throws {
        try await cache.clearAll()
    }

    // MARK: - Live Voice Preview

    public func stopVoicePreview() {
        previewTaskBox.cancel()
        previewPlayer?.stop()
        previewPlayer = nil
        previewDelegate = nil
        if let tempURL = previewTempFileURL {
            previewTempFileURL = nil
            try? FileManager.default.removeItem(at: tempURL)
        }
        previewingVoiceId = nil
        isPreviewLoading = false
    }

    public func previewVoice(_ voice: TTSVoiceOption) {
        if previewingVoiceId == voice.id {
            stopVoicePreview()
            return
        }

        stopVoicePreview()
        if playbackState == .playing || playbackState == .loading {
            pause()
        }

        previewingVoiceId = voice.id
        isPreviewLoading = true
        previewErrorMessage = nil

        var previewSettings = settings
        previewSettings.voiceId = voice.id
        previewSettings.pitch = voice.engine == .edge ? settings.pitch : 0

        let sampleText = "Xin chào, tôi là giọng \(voice.name) của Mặc Thanh. Chúc bạn đọc và nghe truyện thật thư giãn."
        let cacheKey = TTSDiskCache.cacheKey(
            text: sampleText,
            voiceId: voice.id,
            rate: previewSettings.rate,
            pitch: previewSettings.pitch,
            style: previewSettings.narrationStyle,
            engine: voice.engine
        )

        let cacheRef = cache
        let edge = edgeProvider
        let tiktok = tiktokProvider
        let gemini = geminiProvider
        let gtx = googleTranslateFallback
        let localNeural = localNeuralProvider
        let keychainRef = keychain

        let task = Task { [weak self] in
            do {
                let fileURL: URL
                let isTempFile: Bool
                let applyClientSideRate: Bool

                if let cachedURL = await cacheRef.cachedFileURL(forKey: cacheKey) {
                    fileURL = cachedURL
                    isTempFile = false
                    applyClientSideRate = voice.engine != .edge
                } else {
                    let envelope = try await Self.synthesizeEnvelopeWithFallbackChain(
                        text: sampleText,
                        voice: voice,
                        settings: previewSettings,
                        edge: edge,
                        tiktok: tiktok,
                        gemini: gemini,
                        googleTranslate: gtx,
                        localNeural: localNeural,
                        keychain: keychainRef
                    )
                    try Task.checkCancellation()

                    if envelope.shouldPersistCache,
                       let storedURL = try? await cacheRef.store(
                           data: envelope.result.audioData,
                           forKey: cacheKey,
                           format: envelope.result.format
                       ) {
                        fileURL = storedURL
                        isTempFile = false
                    } else {
                        let ext: String
                        switch envelope.result.format {
                        case .mp3: ext = "mp3"
                        case .wav, .pcm: ext = "wav"
                        case .m4a: ext = "m4a"
                        }
                        let tempURL = FileManager.default.temporaryDirectory
                            .appendingPathComponent("macthanh-preview-\(UUID().uuidString)")
                            .appendingPathExtension(ext)
                        try envelope.result.audioData.write(to: tempURL, options: .atomic)
                        fileURL = tempURL
                        isTempFile = true
                    }
                    applyClientSideRate = envelope.result.appliedClientSideRate
                }

                guard let self else {
                    if isTempFile { try? FileManager.default.removeItem(at: fileURL) }
                    return
                }
                guard !Task.isCancelled && self.previewingVoiceId == voice.id else {
                    if isTempFile { try? FileManager.default.removeItem(at: fileURL) }
                    return
                }

                let session = AVAudioSession.sharedInstance()
                do {
                    try session.setCategory(.playback, mode: .spokenAudio, options: [])
                } catch {
                    try? session.setCategory(.playback)
                }
                try? session.setActive(true)

                let player = try AVAudioPlayer(contentsOf: fileURL)
                player.enableRate = true
                if applyClientSideRate {
                    player.rate = Float(min(max(previewSettings.rate, 0.5), 2.0))
                }

                let delegate = VoicePreviewAudioDelegate(
                    onDidFinish: { [weak self] _ in
                        Task { @MainActor [weak self] in
                            self?.stopVoicePreview()
                        }
                    },
                    onDecodeError: { [weak self] error in
                        Task { @MainActor [weak self] in
                            self?.stopVoicePreview()
                            if let error {
                                self?.previewErrorMessage = "Không thể nghe thử giọng này: \(error.localizedDescription)"
                            }
                        }
                    }
                )
                player.delegate = delegate
                player.prepareToPlay()

                if isTempFile {
                    self.previewTempFileURL = fileURL
                }
                self.previewPlayer = player
                self.previewDelegate = delegate
                self.isPreviewLoading = false
                if !player.play() {
                    self.stopVoicePreview()
                    self.previewErrorMessage = "Không thể phát âm thanh nghe thử."
                }
            } catch is CancellationError {
                // Expected when user cancels or switches preview
            } catch {
                guard let self else { return }
                if self.previewingVoiceId == voice.id {
                    self.stopVoicePreview()
                    self.previewErrorMessage = "Không thể nghe thử giọng này: \(error.localizedDescription)"
                }
            }
        }
        previewTaskBox.set(task)
    }

    // MARK: - Permanent Offline Audio Vault Downloads

    public func refreshDownloadedChapters(for novelId: String) async {
        downloadedChapters = await offlineVault.downloadedChapterIndices(for: novelId)
    }

    public func downloadChaptersToOfflineVault(
        novel: NovelDTO,
        startChapterIndex: Int,
        count: Int
    ) async {
        offlineTaskBox.cancel()

        isDownloadingOffline = true
        offlineDownloadProgress = 0.0
        offlineDownloadStatusText = "Đang chuẩn bị tải ngoại tuyến..."

        let currentSettings = settings
        let voice = VietnameseNeuralVoices.voice(for: currentSettings.voiceId)
        let rules = (try? await libraryStore.fetchPronunciationRules(novelId: novel.id)) ?? pronunciationRules
        let allChapters = (try? await libraryStore.fetchChapters(novelId: novel.id)) ?? []
        let targetChapters = allChapters
            .filter { $0.index >= startChapterIndex }
            .sorted { $0.index < $1.index }
            .prefix(max(1, count))

        guard !targetChapters.isEmpty else {
            isDownloadingOffline = false
            offlineDownloadProgress = 0.0
            offlineDownloadStatusText = "Không có chương nào để tải."
            return
        }

        let prepared: [(chapter: ChapterDTO, chunks: [TTSSentence])] = targetChapters.map { chapter in
            let raw = VietnameseSentenceSplitter.splitVietnameseSentences(chapter.paragraphs)
            let grouped = groupSentences(raw, for: voice.id)
            return (chapter, grouped)
        }
        let totalSentences = max(1, prepared.reduce(0) { $0 + $1.chunks.count })

        let edge = edgeProvider
        let tiktok = tiktokProvider
        let gemini = geminiProvider
        let gtx = googleTranslateFallback
        let localNeural = localNeuralProvider
        let keychainRef = keychain
        let vault = offlineVault
        let pronunciationRef = pronunciation

        let task = Task { [weak self] in
            var processedSentences = 0
            var failedSentences = 0

            for (chapOffset, entry) in prepared.enumerated() {
                if Task.isCancelled { break }
                let chapter = entry.chapter
                let chunks = entry.chunks

                await MainActor.run {
                    self?.offlineDownloadStatusText = "Đang tải chương \(chapter.index) (\(chapOffset + 1)/\(prepared.count))..."
                }

                var cursor = 0
                while cursor < chunks.count {
                    if Task.isCancelled { break }
                    let end = min(chunks.count, cursor + 3)
                    let window = Array(chunks[cursor..<end])

                    let failuresInWindow = await withTaskGroup(of: Int.self) { group -> Int in
                        for chunk in window {
                            group.addTask {
                                if Task.isCancelled { return 0 }
                                if await vault.cachedFileURL(
                                    novelId: novel.id,
                                    chapterIndex: chapter.index,
                                    sentenceIndex: chunk.globalIndex,
                                    voiceId: voice.id
                                ) != nil {
                                    return 0
                                }

                                let spokenText = pronunciationRef.applyRules(rules, to: chunk.text)
                                do {
                                    let envelope = try await Self.synthesizeEnvelopeWithFallbackChain(
                                        text: spokenText,
                                        voice: voice,
                                        settings: currentSettings,
                                        edge: edge,
                                        tiktok: tiktok,
                                        gemini: gemini,
                                        googleTranslate: gtx,
                                        localNeural: localNeural,
                                        keychain: keychainRef
                                    )
                                    let ext = Self.fileExtension(for: envelope.result.format)
                                    _ = try await vault.store(
                                        data: envelope.result.audioData,
                                        novelId: novel.id,
                                        chapterIndex: chapter.index,
                                        sentenceIndex: chunk.globalIndex,
                                        voiceId: voice.id,
                                        fileExtension: ext
                                    )
                                    return 0
                                } catch {
                                    return 1
                                }
                            }
                        }

                        var failures = 0
                        for await failCount in group {
                            failures += failCount
                        }
                        return failures
                    }

                    failedSentences += failuresInWindow
                    processedSentences += window.count
                    cursor = end

                    let frac = min(1.0, max(0.0, Double(processedSentences) / Double(totalSentences)))
                    await MainActor.run {
                        self?.offlineDownloadProgress = frac
                    }
                }

                let updatedIndices = await vault.downloadedChapterIndices(for: novel.id)
                await MainActor.run {
                    if self?.activeNovel?.id == novel.id {
                        self?.downloadedChapters = updatedIndices
                    }
                }
            }

            let cancelled = Task.isCancelled
            let finalIndices = await vault.downloadedChapterIndices(for: novel.id)
            await MainActor.run {
                guard let self else { return }
                if self.activeNovel?.id == novel.id {
                    self.downloadedChapters = finalIndices
                }
                self.isDownloadingOffline = false
                if cancelled {
                    self.offlineDownloadStatusText = "Đã hủy tải ngoại tuyến."
                } else if failedSentences == 0 {
                    self.offlineDownloadProgress = 1.0
                    self.offlineDownloadStatusText = "Đã tải xong \(prepared.count) chương ngoại tuyến."
                } else {
                    self.offlineDownloadProgress = 1.0
                    self.offlineDownloadStatusText = "Hoàn tất với \(failedSentences) câu chưa tải được."
                }
            }
        }

        offlineTaskBox.set(task)
        await task.value
    }

    public func cancelOfflineDownload() {
        offlineTaskBox.cancel()
        isDownloadingOffline = false
        offlineDownloadStatusText = "Đã hủy tải ngoại tuyến."
    }

    public func handleBackgroundPrefetchTask(_ task: AnyObject) {
        // Typed BGProcessingTask forwarding without requiring BackgroundTasks import in callers
        if let bgTask = task as? BGProcessingTask {
            Task {
                await prefetchCoordinator.handleBackgroundTask(
                    bgTask,
                    libraryStore: libraryStore,
                    pronunciation: pronunciation
                )
            }
        }
    }

    // MARK: - Private Playback Loop

    private var isCurrentlyPlaying: Bool {
        if case .playing = playbackState { return true }
        return false
    }

    private func startPlaybackLoop(from startIndex: Int) async {
        stopPlaybackInternal(clearChapter: false)
        guard !sentences.isEmpty else { return }

        playbackRunGeneration &+= 1
        let runGen = playbackRunGeneration

        currentSentenceIndex = min(sentences.count - 1, max(0, startIndex))
        errorMessage = nil
        playbackState = .loading
        isLoading = true
        syncAmbientSettings(shouldPlay: true)
        dualBusEngine.setMasterOutputVolume(sleepTimerController.state.volumeFactor)

        let task = Task { [weak self] in
            guard let self else { return }
            await self.runPlaybackSequence(generation: runGen)
        }
        playbackTaskBox.set(task)
    }

    private func runPlaybackSequence(generation: UInt64) async {
        while !Task.isCancelled && playbackRunGeneration == generation {
            guard currentSentenceIndex >= 0 && currentSentenceIndex < sentences.count else {
                await handleChapterCompleted()
                return
            }

            let sentence = sentences[currentSentenceIndex]
            activeParagraphIndex = sentence.paragraphIndex
            updateProgressFraction()
            persistCurrentProgress(sentence: sentence)

            // Trigger 2-3 sentence lookahead prefetch in parallel
            await prefetchCoordinator.scheduleLookahead(
                sentences: sentences,
                fromIndex: currentSentenceIndex,
                lookaheadCount: 3,
                settings: settings,
                pronunciationRules: pronunciationRules,
                pronunciation: pronunciation
            )

            let voice = VietnameseNeuralVoices.voice(for: settings.voiceId)
            let spokenText = pronunciation.applyRules(pronunciationRules, to: sentence.text)
            let cacheKey = TTSDiskCache.cacheKey(
                text: spokenText,
                voiceId: voice.id,
                rate: settings.rate,
                pitch: settings.pitch,
                style: settings.narrationStyle,
                engine: voice.engine
            )

            // Phase A: Resolve audio bytes (Permanent Offline Vault -> LRU Disk Cache -> Synthesis chain).
            // Only genuine synthesis failures (offline / all online engines unreachable) trigger AVSpeechFallback.
            var resolvedResult: TTSAudioSynthesisResult?
            var resolvedEngineLabel: String = Self.defaultEngineLabel(for: voice.engine)
            var resolvedCachedURL: URL?

            let vaultHit: URL?
            if let novelId = currentNovelId, let chapterIdx = currentChapterIndex {
                vaultHit = await offlineVault.cachedFileURL(
                    novelId: novelId,
                    chapterIndex: chapterIdx,
                    sentenceIndex: sentence.globalIndex,
                    voiceId: voice.id
                )
            } else {
                vaultHit = nil
            }

            if let vaultHit, let vaultData = try? Data(contentsOf: vaultHit), !vaultData.isEmpty {
                let ext = vaultHit.pathExtension.lowercased()
                let format: TTSAudioFormat = ext == "wav" ? .wav : (ext == "m4a" ? .m4a : .mp3)
                let clientRate = (voice.engine != .edge)
                resolvedResult = TTSAudioSynthesisResult(
                    audioData: vaultData,
                    format: format,
                    voiceId: voice.id,
                    engine: voice.engine,
                    appliedClientSideRate: clientRate,
                    fallbackNotice: nil
                )
                resolvedEngineLabel = "Ngoại tuyến (Đã tải)"
                resolvedCachedURL = vaultHit
            } else if let cachedHit = await cache.cachedFileURL(forKey: cacheKey),
                      let cachedData = try? Data(contentsOf: cachedHit), !cachedData.isEmpty {
                let ext = cachedHit.pathExtension.lowercased()
                let format: TTSAudioFormat = ext == "wav" ? .wav : (ext == "m4a" ? .m4a : .mp3)
                let clientRate = (voice.engine != .edge)
                resolvedResult = TTSAudioSynthesisResult(
                    audioData: cachedData,
                    format: format,
                    voiceId: voice.id,
                    engine: voice.engine,
                    appliedClientSideRate: clientRate,
                    fallbackNotice: nil
                )
                resolvedCachedURL = cachedHit
            } else {
                isLoading = true
                if case .playing = playbackState {} else {
                    playbackState = .loading
                }
                do {
                    let envelope = try await Self.synthesizeEnvelopeWithFallbackChain(
                        text: spokenText,
                        voice: voice,
                        settings: settings,
                        edge: edgeProvider,
                        tiktok: tiktokProvider,
                        gemini: geminiProvider,
                        googleTranslate: googleTranslateFallback,
                        localNeural: localNeuralProvider,
                        keychain: keychain
                    )
                    resolvedResult = envelope.result
                    resolvedEngineLabel = envelope.engineLabel
                    if envelope.shouldPersistCache {
                        _ = try? await cache.store(
                            data: envelope.result.audioData,
                            forKey: cacheKey,
                            format: envelope.result.format
                        )
                    }
                } catch {
                    guard !Task.isCancelled && playbackRunGeneration == generation else { return }

                    // All online engines failed -> speak cleanly via offline AVSpeechSynthesizer
                    usingAVSpeechFallback = true
                    isLoading = false
                    activeEngineLabel = "Ngoại tuyến (iOS)"
                    fallbackNotice = "Mất kết nối mạng — đang đọc ngoại tuyến (iOS)"
                    playbackState = .playing
                    publishNowPlayingAndLiveActivity(isPlaying: true)

                    let outcome = await avSpeechFallback.speak(text: spokenText, settings: settings)
                    guard !Task.isCancelled && playbackRunGeneration == generation else { return }
                    if outcome == .cancelled {
                        return
                    }
                    currentSentenceIndex += 1
                    continue
                }
            }

            guard !Task.isCancelled && playbackRunGeneration == generation,
                  let synthResult = resolvedResult else { return }

            // Phase B: Play synthesized PCM buffer via DualBusAudioEngine.
            // Playback/route errors must NEVER fall back into robotic AVSpeechSynthesizer.
            usingAVSpeechFallback = false
            currentAppliedClientSideRate = synthResult.appliedClientSideRate
            activeEngineLabel = resolvedEngineLabel
            fallbackNotice = synthResult.fallbackNotice
            isLoading = false
            playbackState = .playing
            startProgressTicker()
            publishNowPlayingAndLiveActivity(isPlaying: true)

            do {
                let outcome = try await dualBusEngine.playAudio(
                    data: synthResult.audioData,
                    format: synthResult.format,
                    cachedURL: resolvedCachedURL,
                    rate: settings.rate,
                    pitch: settings.pitch,
                    applyClientSideRate: synthResult.appliedClientSideRate
                )

                guard !Task.isCancelled && playbackRunGeneration == generation else { return }
                if outcome == .cancelled {
                    return
                }
            } catch {
                guard !Task.isCancelled && playbackRunGeneration == generation else { return }
                isLoading = false
                stopProgressTicker()
                ambient.pause()
                let message = error.localizedDescription
                errorMessage = message
                playbackState = .error(message)
                publishNowPlayingAndLiveActivity(isPlaying: false)
                return
            }

            currentSentenceIndex += 1
        }
    }

    private func handleChapterCompleted() async {
        if sleepTimerController.consumeEndOfChapterIfNeeded() {
            stop()
            return
        }

        guard settings.autoAdvanceChapter, let currentIdx = currentChapterIndex else {
            stop()
            return
        }

        stopPlaybackInternal(clearChapter: false)
        let nextIndex = currentIdx + 1
        if let onRequestChapterChange {
            await onRequestChapterChange(nextIndex)
        } else if let novelId = currentNovelId,
                  let nextChapter = try? await libraryStore.fetchChapter(novelId: novelId, index: nextIndex),
                  let novel = activeNovel {
            await loadChapter(novel: novel, chapter: nextChapter, startParagraphIndex: 0, sentences: [])
            await play()
        } else {
            stop()
        }
    }

    private func stopPlaybackInternal(clearChapter: Bool) {
        stopVoicePreview()
        playbackRunGeneration &+= 1
        playbackTaskBox.cancel()
        stopProgressTicker()

        Task { await prefetchCoordinator.cancelLookahead() }

        dualBusEngine.stopSpeech()
        avSpeechFallback.stop()
        ambient.stop()

        isLoading = false
        isPausedForInterruption = false
        usingAVSpeechFallback = false
        playbackState = .idle

        if clearChapter {
            activeNovel = nil
            activeChapter = nil
            currentNovelId = nil
            currentChapterIndex = nil
            sentences = []
            rawSentences = []
        }
    }

    // MARK: - Provider Orchestration Chain (Matching src/app/api/tts/route.ts)

    internal struct SynthesisEnvelope: Sendable {
        let result: TTSAudioSynthesisResult
        let engineLabel: String
        let shouldPersistCache: Bool
    }

    internal static func defaultEngineLabel(for engine: TTSVoiceEngine) -> String {
        switch engine {
        case .tiktok: return "TikTok Neural"
        case .edge: return "Edge Neural"
        case .gemini: return "Gemini Studio AI"
        }
    }

    internal static func synthesizeWithFallbackChain(
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings,
        edge: any TTSProvider,
        tiktok: any TTSProvider,
        gemini: any TTSProvider,
        googleTranslate: (any TTSProvider)? = nil,
        localNeural: LocalNeuralTTSProvider,
        keychain: KeychainStoring? = nil
    ) async throws -> TTSAudioSynthesisResult {
        try await synthesizeEnvelopeWithFallbackChain(
            text: text,
            voice: voice,
            settings: settings,
            edge: edge,
            tiktok: tiktok,
            gemini: gemini,
            googleTranslate: googleTranslate,
            localNeural: localNeural,
            keychain: keychain
        ).result
    }

    internal static func synthesizeEnvelopeWithFallbackChain(
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings,
        edge: any TTSProvider,
        tiktok: any TTSProvider,
        gemini: any TTSProvider,
        googleTranslate: (any TTSProvider)? = nil,
        localNeural: LocalNeuralTTSProvider,
        keychain: KeychainStoring? = nil
    ) async throws -> SynthesisEnvelope {
        // Optional Azure Speech fast-path for non-Gemini voices (or Gemini fallback)
        if voice.engine != .gemini,
           let keychain,
           let edgeConcrete = edge as? EdgeTTSProvider,
           let azureResult = await edgeConcrete.synthesizeAzureFastPathIfConfigured(
               text: text,
               gender: voice.gender,
               publicVoiceId: voice.id,
               settings: settings,
               keychain: keychain
           ) {
            return SynthesisEnvelope(
                result: azureResult,
                engineLabel: "Azure Neural",
                shouldPersistCache: true
            )
        }

        switch voice.engine {
        case .gemini:
            do {
                let res = try await gemini.synthesize(text: text, voice: voice, settings: settings)
                return SynthesisEnvelope(result: res, engineLabel: "Gemini Studio AI", shouldPersistCache: true)
            } catch {
                if Task.isCancelled { throw error }
                if let keychain,
                   let edgeConcrete = edge as? EdgeTTSProvider,
                   let azureFallback = await edgeConcrete.synthesizeAzureFastPathIfConfigured(
                       text: text,
                       gender: voice.gender,
                       publicVoiceId: voice.id,
                       settings: settings,
                       keychain: keychain
                   ) {
                    let wrapped = TTSAudioSynthesisResult(
                        audioData: azureFallback.audioData,
                        format: azureFallback.format,
                        voiceId: azureFallback.voiceId,
                        engine: azureFallback.engine,
                        appliedClientSideRate: azureFallback.appliedClientSideRate,
                        fallbackNotice: "Giọng AI tạm gián đoạn — đang dùng giọng Azure dự phòng"
                    )
                    return SynthesisEnvelope(result: wrapped, engineLabel: "Azure Neural", shouldPersistCache: true)
                }
                if let fallback = try? await runGenderMatchedNeuralFallback(
                    text: text,
                    gender: voice.gender,
                    settings: settings,
                    edge: edge,
                    tiktok: tiktok
                ) {
                    let wrapped = TTSAudioSynthesisResult(
                        audioData: fallback.audioData,
                        format: fallback.format,
                        voiceId: fallback.voiceId,
                        engine: fallback.engine,
                        appliedClientSideRate: fallback.appliedClientSideRate,
                        fallbackNotice: "Giọng AI tạm gián đoạn — đang dùng giọng dự phòng"
                    )
                    return SynthesisEnvelope(
                        result: wrapped,
                        engineLabel: defaultEngineLabel(for: fallback.engine),
                        shouldPersistCache: true
                    )
                }
            }

        case .tiktok:
            do {
                let res = try await tiktok.synthesize(text: text, voice: voice, settings: settings)
                return SynthesisEnvelope(result: res, engineLabel: "TikTok Neural", shouldPersistCache: true)
            } catch {
                if Task.isCancelled { throw error }
                if let fallback = try? await runGenderMatchedNeuralFallback(
                    text: text,
                    gender: voice.gender,
                    settings: settings,
                    edge: edge,
                    tiktok: tiktok,
                    excludingVoiceId: voice.id
                ) {
                    let wrapped = TTSAudioSynthesisResult(
                        audioData: fallback.audioData,
                        format: fallback.format,
                        voiceId: fallback.voiceId,
                        engine: fallback.engine,
                        appliedClientSideRate: fallback.appliedClientSideRate,
                        fallbackNotice: "Đang dùng giọng neural dự phòng"
                    )
                    return SynthesisEnvelope(
                        result: wrapped,
                        engineLabel: defaultEngineLabel(for: fallback.engine),
                        shouldPersistCache: true
                    )
                }
            }

        case .edge:
            do {
                let res = try await edge.synthesize(text: text, voice: voice, settings: settings)
                return SynthesisEnvelope(result: res, engineLabel: "Edge Neural", shouldPersistCache: true)
            } catch {
                if Task.isCancelled { throw error }
                if let fallback = try? await runGenderMatchedNeuralFallback(
                    text: text,
                    gender: voice.gender,
                    settings: settings,
                    edge: edge,
                    tiktok: tiktok,
                    excludingVoiceId: voice.id
                ) {
                    let wrapped = TTSAudioSynthesisResult(
                        audioData: fallback.audioData,
                        format: fallback.format,
                        voiceId: fallback.voiceId,
                        engine: fallback.engine,
                        appliedClientSideRate: fallback.appliedClientSideRate,
                        fallbackNotice: "Đang dùng giọng neural dự phòng"
                    )
                    return SynthesisEnvelope(
                        result: wrapped,
                        engineLabel: defaultEngineLabel(for: fallback.engine),
                        shouldPersistCache: true
                    )
                }
            }
        }

        if await localNeural.isModelAvailable,
           let wav = try? await localNeural.synthesizeToWAV(text: text, rate: settings.rate) {
            let localResult = TTSAudioSynthesisResult(
                audioData: wav,
                format: .wav,
                voiceId: voice.id,
                engine: voice.engine,
                appliedClientSideRate: false,
                fallbackNotice: "Đang dùng giọng ngoại tuyến cục bộ"
            )
            return SynthesisEnvelope(result: localResult, engineLabel: "Ngoại tuyến (Local)", shouldPersistCache: false)
        }

        if let googleTranslate {
            let gtxResult = try await googleTranslate.synthesize(text: text, voice: voice, settings: settings)
            return SynthesisEnvelope(
                result: gtxResult,
                engineLabel: "Google Dịch (Dự phòng)",
                shouldPersistCache: false
            )
        }

        throw EdgeTTSError.emptyAudio
    }

    private static func runGenderMatchedNeuralFallback(
        text: String,
        gender: TTSVoiceGender,
        settings: TTSSettings,
        edge: any TTSProvider,
        tiktok: any TTSProvider,
        excludingVoiceId: String? = nil
    ) async throws -> TTSAudioSynthesisResult {
        let candidates: [TTSVoiceOption] = VietnameseNeuralVoices.all.filter { option in
            option.engine != .gemini && option.gender == gender && option.id != excludingVoiceId
        }

        var lastError: Error?
        for candidate in candidates {
            if Task.isCancelled { throw CancellationError() }
            do {
                switch candidate.engine {
                case .tiktok:
                    return try await tiktok.synthesize(text: text, voice: candidate, settings: settings)
                case .edge:
                    return try await edge.synthesize(text: text, voice: candidate, settings: settings)
                case .gemini:
                    continue
                }
            } catch {
                lastError = error
            }
        }

        // Additional web-parity neural backups matching buildStepsForVoice in route.ts
        if gender == .female {
            if let tiktokConcrete = tiktok as? TikTokTTSProvider,
               let bv074 = try? await tiktokConcrete.synthesizeRawTikTokVoice(
                   text: text,
                   tiktokVoiceId: "BV074_streaming",
                   publicVoiceId: "tiktok-bv074"
               ) {
                return bv074
            }
            if let edgeConcrete = edge as? EdgeTTSProvider,
               let ava = try? await edgeConcrete.synthesizeEdgeVoice(
                   text: text,
                   edgeVoiceName: "en-US-AvaMultilingualNeural",
                   publicVoiceId: "edge-emma",
                   settings: settings
               ) {
                return ava
            }
        } else {
            if let edgeConcrete = edge as? EdgeTTSProvider,
               let brian = try? await edgeConcrete.synthesizeEdgeVoice(
                   text: text,
                   edgeVoiceName: "en-US-BrianMultilingualNeural",
                   publicVoiceId: "edge-emma",
                   settings: settings
               ) {
                return brian
            }
        }

        // Cross-gender Edge fallback if all gender-matched candidates failed
        let edgeFallback = VietnameseNeuralVoices.voice(for: "edge-emma")
        if edgeFallback.id != excludingVoiceId {
            return try await edge.synthesize(text: text, voice: edgeFallback, settings: settings)
        }

        throw lastError ?? EdgeTTSError.emptyAudio
    }

    // MARK: - Helpers & Callback Wiring

    private nonisolated static func fileExtension(for format: TTSAudioFormat) -> String {
        switch format {
        case .mp3: return "mp3"
        case .wav: return "wav"
        case .m4a: return "m4a"
        case .pcm: return "wav"
        }
    }

    private func groupSentences(_ input: [TTSSentence], for voiceId: String) -> [TTSSentence] {
        let voice = VietnameseNeuralVoices.voice(for: voiceId)
        return voice.engine == .gemini
            ? VietnameseSentenceSplitter.groupSentencesForProTTS(input)
            : VietnameseSentenceSplitter.groupSentencesForTTS(input)
    }

    private func syncAmbientSettings(shouldPlay: Bool) {
        let mode = settings.ambientMode ?? .off
        let vol = settings.ambientVolume ?? ProceduralAmbientEngine.defaultVolume
        ambient.configure(mode: mode, volume: vol)
        if shouldPlay && mode != .off {
            ambient.start()
        } else if !shouldPlay {
            ambient.pause()
        }
    }

    private func updateProgressFraction() {
        guard !sentences.isEmpty else {
            progressFraction = 0.0
            return
        }
        progressFraction = min(1.0, max(0.0, Double(currentSentenceIndex) / Double(sentences.count)))
    }

    private func startProgressTicker() {
        stopProgressTicker()
        let task = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                if Task.isCancelled { return }
                guard let self, self.isCurrentlyPlaying, let sentence = self.currentSentence else { return }
                let localFrac = self.dualBusEngine.currentPlaybackFraction()
                let pos = VietnameseSentenceSplitter.resolveReadingPosition(sentence: sentence, rawFrac: localFrac)
                self.currentReadingPosition = pos
                self.activeParagraphIndex = pos.paragraphIndex
            }
        }
        progressTaskBox.set(task)
    }

    private func stopProgressTicker() {
        progressTaskBox.cancel()
    }

    private func persistCurrentProgress(sentence: TTSSentence) {
        guard let novelId = currentNovelId, let chapterIndex = currentChapterIndex else { return }
        let percent = sentences.isEmpty ? 0.0 : (Double(currentSentenceIndex) / Double(sentences.count)) * 100.0
        let progress = ReadingProgressDTO(
            novelId: novelId,
            chapterIndex: chapterIndex,
            paragraphIndex: sentence.paragraphIndex,
            scrollPercent: min(100.0, max(0.0, percent)),
            lastReadAt: EpochMillis.now()
        )
        Task { [libraryStore] in
            try? await libraryStore.saveProgress(progress)
        }
    }

    private func publishNowPlayingAndLiveActivity(isPlaying: Bool) {
        guard let novel = activeNovel, let chapter = activeChapter else { return }
        let remaining: Int? = sleepTimer.mode == .duration ? sleepTimer.remainingSeconds : nil
        nowPlaying.updateNowPlaying(
            novel: novel,
            chapter: chapter,
            sentenceIndex: currentSentenceIndex,
            totalSentences: max(1, sentences.count),
            isPlaying: isPlaying,
            playbackRate: settings.rate,
            sleepTimerRemainingSeconds: remaining
        )
        publishLiveActivity(isPlaying: isPlaying)
    }

    private func publishLiveActivity(isPlaying: Bool) {
        guard let chapter = activeChapter else { return }
        let voice = VietnameseNeuralVoices.voice(for: settings.voiceId)
        let remaining: Int? = sleepTimer.mode == .duration ? sleepTimer.remainingSeconds : nil
        let state = MacThanhLiveActivityAttributes.ContentState(
            chapterIndex: chapter.index,
            chapterTitle: chapter.title,
            sentenceIndex: currentSentenceIndex,
            totalSentences: max(1, sentences.count),
            progressRatio: progressFraction,
            isPlaying: isPlaying,
            voiceName: voice.name,
            playbackRate: settings.rate,
            sleepTimerRemainingSeconds: remaining
        )
        onRequestLiveActivityUpdate?(state)
    }

    private func wireCallbacks() {
        sleepTimerController.onVolumeFactorChanged = { [weak self] factor in
            self?.dualBusEngine.setMasterOutputVolume(factor)
        }
        sleepTimerController.onTimerExpired = { [weak self] in
            self?.pause()
            self?.dualBusEngine.setMasterOutputVolume(1.0)
        }

        dualBusEngine.onInterruptionBegan = { [weak self] in
            guard let self else { return }
            if self.isCurrentlyPlaying {
                self.isPausedForInterruption = true
                self.pause()
            }
        }
        dualBusEngine.onInterruptionEnded = { [weak self] shouldResume in
            guard let self else { return }
            if shouldResume && self.isPausedForInterruption {
                self.isPausedForInterruption = false
                Task { @MainActor [weak self] in
                    await self?.play()
                }
            } else {
                self.isPausedForInterruption = false
            }
        }
        dualBusEngine.onRouteChangedPause = { [weak self] in
            self?.pause()
        }

        if let np = nowPlaying as? NowPlayingManager {
            np.onPlay = { [weak self] in
                Task { @MainActor [weak self] in
                    await self?.play()
                }
            }
            np.onPause = { [weak self] in
                self?.pause()
            }
            np.onTogglePlayPause = { [weak self] in
                guard let self else { return }
                if self.isCurrentlyPlaying {
                    self.pause()
                } else {
                    Task { @MainActor [weak self] in
                        await self?.play()
                    }
                }
            }
            np.onNextTrack = { [weak self] in
                guard let self, let chapterIdx = self.currentChapterIndex else { return }
                Task { @MainActor [weak self] in
                    await self?.onRequestChapterChange?(chapterIdx + 1)
                }
            }
            np.onPreviousTrack = { [weak self] in
                guard let self, let chapterIdx = self.currentChapterIndex else { return }
                let prev = max(1, chapterIdx - 1)
                Task { @MainActor [weak self] in
                    await self?.onRequestChapterChange?(prev)
                }
            }
            np.onSkipForward = { [weak self] _ in
                Task { @MainActor [weak self] in
                    await self?.nextSentence()
                }
            }
            np.onSkipBackward = { [weak self] _ in
                Task { @MainActor [weak self] in
                    await self?.previousSentence()
                }
            }
        }
    }
}

private final class ControllerTaskBox: @unchecked Sendable {
    private let lock = NSLock()
    private var task: Task<Void, Never>?

    func set(_ newTask: Task<Void, Never>?) {
        lock.lock()
        task?.cancel()
        task = newTask
        lock.unlock()
    }

    func cancel() {
        lock.lock()
        let current = task
        task = nil
        lock.unlock()
        current?.cancel()
    }
}

private final class VoicePreviewAudioDelegate: NSObject, AVAudioPlayerDelegate, @unchecked Sendable {
    private let onDidFinish: @Sendable (Bool) -> Void
    private let onDecodeError: @Sendable (Error?) -> Void

    init(
        onDidFinish: @escaping @Sendable (Bool) -> Void,
        onDecodeError: @escaping @Sendable (Error?) -> Void
    ) {
        self.onDidFinish = onDidFinish
        self.onDecodeError = onDecodeError
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        onDidFinish(flag)
    }

    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        onDecodeError(error)
    }
}
