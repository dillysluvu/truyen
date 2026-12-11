import BackgroundTasks
import Foundation

public struct BatchDownloadProgress: Sendable, Equatable {
    public let novelId: String
    public let totalChapters: Int
    public let completedChapters: Int
    public let totalSentences: Int
    public let completedSentences: Int
    public let failedChapters: Int
    public let isFinished: Bool
    public let isCancelled: Bool

    public var fractionCompleted: Double {
        guard totalSentences > 0 else {
            return totalChapters > 0 ? Double(completedChapters) / Double(totalChapters) : 0.0
        }
        return min(1.0, max(0.0, Double(completedSentences) / Double(totalSentences)))
    }

    public init(
        novelId: String,
        totalChapters: Int,
        completedChapters: Int,
        totalSentences: Int,
        completedSentences: Int,
        failedChapters: Int = 0,
        isFinished: Bool = false,
        isCancelled: Bool = false
    ) {
        self.novelId = novelId
        self.totalChapters = totalChapters
        self.completedChapters = completedChapters
        self.totalSentences = totalSentences
        self.completedSentences = completedSentences
        self.failedChapters = failedChapters
        self.isFinished = isFinished
        self.isCancelled = isCancelled
    }
}

/// Coordinates parallel sentence lookahead (2–3 sentences ahead), batch chapter
/// pre-downloading (5/10/20 next chapters), and `BGProcessingTask` prefetching.
public actor TTSPrefetchCoordinator {
    public static let bgTaskIdentifier = "com.macthanh.app.tts-prefetch"
    public static let defaultLookaheadCount = 3
    public static let maxConcurrentDownloads = 3

    public typealias Synthesizer = @Sendable (
        _ text: String,
        _ voice: TTSVoiceOption,
        _ settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult

    private let cache: TTSDiskCache
    private let synthesizer: Synthesizer

    private var lookaheadTask: Task<Void, Never>?
    private var batchTask: Task<Void, Never>?

    public init(cache: TTSDiskCache, synthesizer: @escaping Synthesizer) {
        self.cache = cache
        self.synthesizer = synthesizer
    }

    // MARK: - Parallel Sentence Lookahead (2-3 Sentences)

    public func scheduleLookahead(
        sentences: [TTSSentence],
        fromIndex: Int,
        lookaheadCount: Int = defaultLookaheadCount,
        settings: TTSSettings,
        pronunciationRules: [PronunciationRuleDTO],
        pronunciation: PronunciationApplying
    ) {
        lookaheadTask?.cancel()
        let clampedCount = min(3, max(1, lookaheadCount))
        let startIdx = fromIndex + 1
        guard startIdx >= 0, startIdx < sentences.count else { return }

        let endIdx = min(sentences.count, startIdx + clampedCount)
        let targetSlice = Array(sentences[startIdx..<endIdx])
        let voice = VietnameseNeuralVoices.voice(for: settings.voiceId)

        lookaheadTask = Task { [cache, synthesizer] in
            await withTaskGroup(of: Void.self) { group in
                for sentence in targetSlice {
                    if Task.isCancelled { break }
                    group.addTask {
                        let spokenText = pronunciation.applyRules(pronunciationRules, to: sentence.text)
                        let key = TTSDiskCache.cacheKey(
                            text: spokenText,
                            voiceId: voice.id,
                            rate: settings.rate,
                            pitch: settings.pitch,
                            style: settings.narrationStyle,
                            engine: voice.engine
                        )
                        if await cache.cachedFileURL(forKey: key) != nil {
                            return
                        }
                        if Task.isCancelled { return }
                        if let result = try? await synthesizer(spokenText, voice, settings),
                           !Task.isCancelled {
                            _ = try? await cache.store(data: result.audioData, forKey: key, format: result.format)
                        }
                    }
                }
            }
        }
    }

    public func cancelLookahead() {
        lookaheadTask?.cancel()
        lookaheadTask = nil
    }

    // MARK: - Batch Chapter Pre-Downloader (5 / 10 / 20 Chapters)

    public func downloadChapters(
        _ chapters: [ChapterDTO],
        novelId: String,
        settings: TTSSettings,
        pronunciationRules: [PronunciationRuleDTO],
        pronunciation: PronunciationApplying
    ) -> AsyncStream<BatchDownloadProgress> {
        batchTask?.cancel()

        let voice = VietnameseNeuralVoices.voice(for: settings.voiceId)
        let preparedChapters: [(chapter: ChapterDTO, chunks: [TTSSentence])] = chapters.map { chapter in
            let raw = VietnameseSentenceSplitter.splitVietnameseSentences(chapter.paragraphs)
            let grouped = voice.engine == .gemini
                ? VietnameseSentenceSplitter.groupSentencesForProTTS(raw)
                : VietnameseSentenceSplitter.groupSentencesForTTS(raw)
            return (chapter, grouped)
        }

        let totalChapters = preparedChapters.count
        let totalSentences = preparedChapters.reduce(0) { $0 + $1.chunks.count }

        return AsyncStream { continuation in
            let task = Task { [cache, synthesizer] in
                var completedChapters = 0
                var completedSentences = 0
                var failedChapters = 0

                continuation.yield(
                    BatchDownloadProgress(
                        novelId: novelId,
                        totalChapters: totalChapters,
                        completedChapters: 0,
                        totalSentences: totalSentences,
                        completedSentences: 0
                    )
                )

                for item in preparedChapters {
                    if Task.isCancelled {
                        continuation.yield(
                            BatchDownloadProgress(
                                novelId: novelId,
                                totalChapters: totalChapters,
                                completedChapters: completedChapters,
                                totalSentences: totalSentences,
                                completedSentences: completedSentences,
                                failedChapters: failedChapters,
                                isFinished: true,
                                isCancelled: true
                            )
                        )
                        continuation.finish()
                        return
                    }

                    var chapterHadFailure = false
                    let chunks = item.chunks
                    var cursor = 0

                    while cursor < chunks.count {
                        if Task.isCancelled { break }
                        let batchEnd = min(chunks.count, cursor + Self.maxConcurrentDownloads)
                        let window = Array(chunks[cursor..<batchEnd])

                        let outcomes = await withTaskGroup(of: Bool.self) { group -> [Bool] in
                            for chunk in window {
                                group.addTask {
                                    let spokenText = pronunciation.applyRules(pronunciationRules, to: chunk.text)
                                    let key = TTSDiskCache.cacheKey(
                                        text: spokenText,
                                        voiceId: voice.id,
                                        rate: settings.rate,
                                        pitch: settings.pitch,
                                        style: settings.narrationStyle,
                                        engine: voice.engine
                                    )
                                    if await cache.cachedFileURL(forKey: key) != nil {
                                        return true
                                    }
                                    if Task.isCancelled { return false }
                                    do {
                                        let result = try await synthesizer(spokenText, voice, settings)
                                        _ = try await cache.store(
                                            data: result.audioData,
                                            forKey: key,
                                            format: result.format
                                        )
                                        return true
                                    } catch {
                                        return false
                                    }
                                }
                            }

                            var results: [Bool] = []
                            for await ok in group {
                                results.append(ok)
                            }
                            return results
                        }

                        let successes = outcomes.filter { $0 }.count
                        if successes < outcomes.count {
                            chapterHadFailure = true
                        }
                        completedSentences += outcomes.count
                        cursor = batchEnd

                        continuation.yield(
                            BatchDownloadProgress(
                                novelId: novelId,
                                totalChapters: totalChapters,
                                completedChapters: completedChapters,
                                totalSentences: totalSentences,
                                completedSentences: completedSentences,
                                failedChapters: failedChapters
                            )
                        )
                    }

                    if !Task.isCancelled {
                        completedChapters += 1
                        if chapterHadFailure {
                            failedChapters += 1
                        }
                        continuation.yield(
                            BatchDownloadProgress(
                                novelId: novelId,
                                totalChapters: totalChapters,
                                completedChapters: completedChapters,
                                totalSentences: totalSentences,
                                completedSentences: completedSentences,
                                failedChapters: failedChapters
                            )
                        )
                    }
                }

                continuation.yield(
                    BatchDownloadProgress(
                        novelId: novelId,
                        totalChapters: totalChapters,
                        completedChapters: completedChapters,
                        totalSentences: totalSentences,
                        completedSentences: completedSentences,
                        failedChapters: failedChapters,
                        isFinished: true,
                        isCancelled: Task.isCancelled
                    )
                )
                continuation.finish()
            }

            Task { await self.setBatchTask(task) }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }

    public func cancelBatchDownload() {
        batchTask?.cancel()
        batchTask = nil
    }

    // MARK: - BGProcessingTask Support

    public static func scheduleBackgroundPrefetch(earliestBeginAfterSeconds: TimeInterval = 15 * 60) throws {
        let request = BGProcessingTaskRequest(identifier: bgTaskIdentifier)
        request.requiresNetworkConnectivity = true
        request.requiresExternalPower = false
        request.earliestBeginDate = Date(timeIntervalSinceNow: max(60, earliestBeginAfterSeconds))
        try BGTaskScheduler.shared.submit(request)
    }

    public func handleBackgroundTask(
        _ task: BGProcessingTask,
        libraryStore: LibraryStoring,
        pronunciation: PronunciationApplying
    ) {
        let workTask = Task {
            do {
                let settings = try await libraryStore.loadReaderSettings().tts
                let allProgress = try await libraryStore.fetchAllProgress()
                guard let latest = allProgress.max(by: { $0.lastReadAt < $1.lastReadAt }) else {
                    task.setTaskCompleted(success: true)
                    return
                }

                let chapters = try await libraryStore.fetchChapters(novelId: latest.novelId)
                let nextChapters = chapters
                    .filter { $0.index >= latest.chapterIndex }
                    .sorted { $0.index < $1.index }
                    .prefix(2)

                guard !nextChapters.isEmpty else {
                    task.setTaskCompleted(success: true)
                    return
                }

                let rules = try await libraryStore.fetchPronunciationRules(novelId: latest.novelId)
                let stream = await self.downloadChapters(
                    Array(nextChapters),
                    novelId: latest.novelId,
                    settings: settings,
                    pronunciationRules: rules,
                    pronunciation: pronunciation
                )

                var succeeded = true
                for await progress in stream {
                    if Task.isCancelled || progress.isCancelled {
                        succeeded = false
                        break
                    }
                    if progress.isFinished {
                        succeeded = progress.failedChapters < progress.totalChapters
                    }
                }
                task.setTaskCompleted(success: succeeded)
            } catch {
                task.setTaskCompleted(success: false)
            }
        }

        task.expirationHandler = {
            workTask.cancel()
        }
    }

    private func setBatchTask(_ task: Task<Void, Never>) {
        batchTask = task
    }
}
