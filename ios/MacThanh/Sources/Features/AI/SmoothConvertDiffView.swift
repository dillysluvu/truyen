import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

public struct SmoothConvertDiffView: View {
    private enum PreviewLayoutMode: String, CaseIterable, Identifiable {
        case byParagraph = "Theo đoạn"
        case fullComparison = "Toàn chương"

        var id: String { rawValue }
    }

    public let novelTitle: String
    public let chapter: ChapterDTO
    public let palette: ReaderThemePalette
    public let aiService: AIServiceProviding
    public let store: LibraryStoring
    public let keychain: KeychainStoring
    public let onChapterSaved: ((ChapterDTO) -> Void)?
    public let onOpenSettings: (() -> Void)?

    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    @State private var activeChapter: ChapterDTO
    @State private var smoothedParagraphs: [String] = []
    @State private var originalBackupParagraphs: [String]?
    @State private var layoutMode: PreviewLayoutMode = .byParagraph
    @State private var hasConfiguredKey = true
    @State private var isGenerating = false
    @State private var isSaving = false
    @State private var hasSavedCurrentDraft = false
    @State private var errorMessage: String?
    @State private var statusMessage: String?
    @State private var copied = false

    public init(
        novelTitle: String,
        chapter: ChapterDTO,
        palette: ReaderThemePalette,
        aiService: AIServiceProviding,
        store: LibraryStoring,
        keychain: KeychainStoring,
        onChapterSaved: ((ChapterDTO) -> Void)? = nil,
        onOpenSettings: (() -> Void)? = nil
    ) {
        self.novelTitle = novelTitle
        self.chapter = chapter
        self.palette = palette
        self.aiService = aiService
        self.store = store
        self.keychain = keychain
        self.onChapterSaved = onChapterSaved
        self.onOpenSettings = onOpenSettings
        self._activeChapter = State(initialValue: chapter)
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if !hasConfiguredKey && smoothedParagraphs.isEmpty {
                    MissingGeminiKeyCard(
                        palette: palette,
                        keychain: keychain,
                        featureDescription: "Thêm Gemini API Key để biên tập văn convert thô thành văn phong tiếng Việt tự nhiên.",
                        onOpenSettings: onOpenSettings
                    ) {
                        hasConfiguredKey = true
                        errorMessage = nil
                    }
                }

                headerCard

                if let errorMessage {
                    AIFeedbackBanner(text: errorMessage, isError: true, palette: palette)
                }

                if let statusMessage {
                    AIFeedbackBanner(text: statusMessage, isError: false, palette: palette)
                }

                if isGenerating {
                    AILoadingCard(
                        title: "Gemini đang biên tập chương...",
                        subtitle: "Trau chuốt câu chữ mượt mà nhưng giữ nguyên 100% cốt truyện & tên Hán-Việt.",
                        palette: palette
                    )
                } else if smoothedParagraphs.isEmpty {
                    emptyPreviewCard
                } else {
                    previewToolbar
                    diffContentSection
                    saveActionButtons
                }
            }
            .padding(16)
        }
        .background(palette.bg)
        .task(id: chapter.id) {
            activeChapter = chapter
            hasConfiguredKey = AIAssistKeychainHelper.hasGeminiAPIKey(in: keychain)
            await loadCachedState()
        }
    }

    // MARK: - Subviews

    private var headerCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "wand.and.stars")
                    .font(.headline)
                    .foregroundStyle(palette.accent)
                    .frame(width: 34, height: 34)
                    .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                VStack(alignment: .leading, spacing: 3) {
                    Text("Biên tập mượt văn convert")
                        .font(.headline)
                        .foregroundStyle(palette.text)
                    Text("\(activeChapter.title) · \(activeChapter.paragraphs.count) đoạn · \(activeChapter.wordCount) chữ")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                }

                Spacer()
            }

            Text("AI chỉnh văn phong Hán-Việt mượt mà, giữ nguyên cốt truyện, tên nhân vật và thuật ngữ trước khi lưu vào chương.")
                .font(.footnote)
                .foregroundStyle(palette.muted)

            Button {
                Task { await generateSmoothedProse() }
            } label: {
                HStack(spacing: 8) {
                    if isGenerating {
                        ProgressView()
                            .tint(palette.bg)
                    } else {
                        Image(systemName: smoothedParagraphs.isEmpty ? "sparkles" : "arrow.clockwise")
                    }
                    Text(
                        isGenerating
                            ? "Đang biên tập chương..."
                            : (smoothedParagraphs.isEmpty ? "Tạo bản biên tập mượt" : "Biên tập lại")
                    )
                    .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
                .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .foregroundStyle(palette.bg)
            }
            .disabled(isGenerating || isSaving)
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    private var emptyPreviewCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Xem trước bản gốc")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.muted)

            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(activeChapter.paragraphs.prefix(4).enumerated()), id: \.offset) { _, paragraph in
                    Text(paragraph)
                        .font(.callout)
                        .foregroundStyle(palette.text)
                        .lineSpacing(5)
                }
                if activeChapter.paragraphs.count > 4 {
                    Text("... còn \(activeChapter.paragraphs.count - 4) đoạn nữa")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(palette.border, lineWidth: 1)
            )
        }
    }

    private var previewToolbar: some View {
        HStack(spacing: 10) {
            Picker("Chế độ so sánh", selection: $layoutMode) {
                ForEach(PreviewLayoutMode.allCases) { mode in
                    Text(mode.rawValue).tag(mode)
                }
            }
            .pickerStyle(.segmented)

            Button {
                copySmoothedText()
            } label: {
                Label(copied ? "Đã chép" : "Chép", systemImage: copied ? "checkmark" : "doc.on.doc")
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(palette.border, lineWidth: 1)
                    )
                    .foregroundStyle(palette.text)
            }
        }
    }

    @ViewBuilder
    private var diffContentSection: some View {
        switch layoutMode {
        case .byParagraph:
            paragraphComparisonList
        case .fullComparison:
            if horizontalSizeClass == .regular {
                HStack(alignment: .top, spacing: 12) {
                    fullProseColumn(
                        title: "Bản gốc (\(activeChapter.paragraphs.count) đoạn)",
                        paragraphs: activeChapter.paragraphs,
                        isEdited: false
                    )
                    fullProseColumn(
                        title: "Bản biên tập (\(smoothedParagraphs.count) đoạn)",
                        paragraphs: smoothedParagraphs,
                        isEdited: true
                    )
                }
            } else {
                VStack(spacing: 12) {
                    fullProseColumn(
                        title: "Bản biên tập (\(smoothedParagraphs.count) đoạn)",
                        paragraphs: smoothedParagraphs,
                        isEdited: true
                    )
                    fullProseColumn(
                        title: "Bản gốc (\(activeChapter.paragraphs.count) đoạn)",
                        paragraphs: activeChapter.paragraphs,
                        isEdited: false
                    )
                }
            }
        }
    }

    private var paragraphComparisonList: some View {
        let pairCount = max(activeChapter.paragraphs.count, smoothedParagraphs.count)
        return LazyVStack(spacing: 10) {
            ForEach(0 ..< pairCount, id: \.self) { index in
                let original = index < activeChapter.paragraphs.count ? activeChapter.paragraphs[index] : nil
                let edited = index < smoothedParagraphs.count ? smoothedParagraphs[index] : nil

                VStack(alignment: .leading, spacing: 8) {
                    Text("Đoạn \(index + 1)")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(palette.muted)

                    if let original {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("BẢN GỐC")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(palette.muted)
                            Text(original)
                                .font(.footnote)
                                .foregroundStyle(palette.muted)
                                .lineSpacing(4)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                        .background(palette.bg.opacity(0.6), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    if let edited {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("BẢN BIÊN TẬP")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(palette.accent)
                            Text(edited)
                                .font(.callout)
                                .foregroundStyle(palette.text)
                                .lineSpacing(5)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                        .background(palette.highlightBg, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .stroke(palette.highlightBorder, lineWidth: 1)
                        )
                    }
                }
                .padding(12)
                .background(palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .stroke(palette.border, lineWidth: 1)
                )
            }
        }
    }

    private func fullProseColumn(title: String, paragraphs: [String], isEdited: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(.caption.weight(.bold))
                .foregroundStyle(isEdited ? palette.accent : palette.muted)

            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(paragraphs.enumerated()), id: \.offset) { _, paragraph in
                    Text(paragraph)
                        .font(isEdited ? .callout : .footnote)
                        .foregroundStyle(isEdited ? palette.text : palette.muted)
                        .lineSpacing(5)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(
            isEdited ? palette.surfaceElevated : palette.surface,
            in: RoundedRectangle(cornerRadius: 14, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(isEdited ? palette.highlightBorder : palette.border, lineWidth: 1)
        )
    }

    private var saveActionButtons: some View {
        VStack(spacing: 10) {
            Button {
                Task { await saveSmoothedIntoChapter() }
            } label: {
                HStack(spacing: 8) {
                    if isSaving {
                        ProgressView()
                            .tint(palette.bg)
                    } else {
                        Image(systemName: hasSavedCurrentDraft ? "checkmark.circle.fill" : "square.and.arrow.down.fill")
                    }
                    Text(hasSavedCurrentDraft ? "Đã lưu bản biên tập vào chương" : "Lưu bản biên tập vào chương")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 13)
                .background(palette.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .foregroundStyle(palette.bg)
            }
            .disabled(isSaving || isGenerating || smoothedParagraphs.isEmpty)

            if let originalBackupParagraphs,
               originalBackupParagraphs != activeChapter.paragraphs {
                Button {
                    Task { await restoreOriginalChapter(originalBackupParagraphs) }
                } label: {
                    Label("Khôi phục văn bản gốc trước biên tập", systemImage: "arrow.uturn.backward")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .stroke(palette.border, lineWidth: 1)
                        )
                        .foregroundStyle(palette.text)
                }
                .disabled(isSaving || isGenerating)
            }
        }
    }

    // MARK: - Actions

    private func loadCachedState() async {
        let smoothId = Self.makeSmoothCacheKey(novelId: activeChapter.novelId, chapterIndex: activeChapter.index)
        if let cached = try? await store.fetchAICache(id: smoothId) {
            let parsed = Self.splitParagraphs(from: cached.result)
            if !parsed.isEmpty && smoothedParagraphs.isEmpty {
                smoothedParagraphs = parsed
                hasSavedCurrentDraft = (parsed == activeChapter.paragraphs)
            }
        }

        let backupId = Self.makeOriginalBackupCacheKey(novelId: activeChapter.novelId, chapterIndex: activeChapter.index)
        if let backupEntry = try? await store.fetchAICache(id: backupId) {
            let parsedBackup = Self.splitParagraphs(from: backupEntry.result)
            if !parsedBackup.isEmpty {
                originalBackupParagraphs = parsedBackup
            }
        }
    }

    private func generateSmoothedProse() async {
        errorMessage = nil
        statusMessage = nil

        guard let apiKey = AIAssistKeychainHelper.loadGeminiAPIKey(from: keychain) else {
            hasConfiguredKey = false
            errorMessage = GeminiAPIError.missingAPIKey.localizedDescription
            return
        }

        isGenerating = true
        defer { isGenerating = false }

        do {
            let payload = AIRequestPayload(
                action: .smoothConvert,
                novelTitle: novelTitle,
                chapterTitle: activeChapter.title,
                content: String(activeChapter.paragraphs.joined(separator: "\n\n").prefix(10000))
            )
            let response = try await aiService.runAction(payload, apiKey: apiKey)
            guard response.ok, let result = response.result else {
                errorMessage = response.error ?? "Không thể biên tập chương bằng AI."
                return
            }

            let paragraphs = Self.splitParagraphs(from: result)
            guard !paragraphs.isEmpty else {
                errorMessage = "AI trả về văn bản trống."
                return
            }

            smoothedParagraphs = paragraphs
            hasSavedCurrentDraft = false

            let cacheEntry = AICacheEntryDTO(
                id: Self.makeSmoothCacheKey(novelId: activeChapter.novelId, chapterIndex: activeChapter.index),
                novelId: activeChapter.novelId,
                kind: "smooth-convert",
                chapterIndex: activeChapter.index,
                term: nil,
                result: paragraphs.joined(separator: "\n\n")
            )
            try? await store.saveAICache(cacheEntry)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func saveSmoothedIntoChapter() async {
        guard !smoothedParagraphs.isEmpty else { return }
        errorMessage = nil
        statusMessage = nil
        isSaving = true
        defer { isSaving = false }

        // Save original snapshot once before overwriting so user can revert cleanly.
        let backupId = Self.makeOriginalBackupCacheKey(novelId: activeChapter.novelId, chapterIndex: activeChapter.index)
        if originalBackupParagraphs == nil,
           (try? await store.fetchAICache(id: backupId)) == nil {
            let backupEntry = AICacheEntryDTO(
                id: backupId,
                novelId: activeChapter.novelId,
                kind: "original-backup",
                chapterIndex: activeChapter.index,
                term: nil,
                result: activeChapter.paragraphs.joined(separator: "\n\n")
            )
            try? await store.saveAICache(backupEntry)
            originalBackupParagraphs = activeChapter.paragraphs
        }

        let wordCount = smoothedParagraphs
            .joined(separator: " ")
            .split(whereSeparator: { $0.isWhitespace })
            .count

        let updatedChapter = ChapterDTO(
            id: activeChapter.id,
            novelId: activeChapter.novelId,
            index: activeChapter.index,
            title: activeChapter.title,
            paragraphs: smoothedParagraphs,
            wordCount: wordCount,
            createdAt: activeChapter.createdAt,
            updatedAt: EpochMillis.now()
        )

        do {
            try await store.upsertChapters([updatedChapter])
            activeChapter = updatedChapter
            hasSavedCurrentDraft = true
            statusMessage = "Đã lưu bản biên tập (\(smoothedParagraphs.count) đoạn) vào \(updatedChapter.title)."
            onChapterSaved?(updatedChapter)
        } catch {
            errorMessage = "Không thể lưu chương: \(error.localizedDescription)"
        }
    }

    private func restoreOriginalChapter(_ originalParagraphs: [String]) async {
        guard !originalParagraphs.isEmpty else { return }
        errorMessage = nil
        statusMessage = nil
        isSaving = true
        defer { isSaving = false }

        let wordCount = originalParagraphs
            .joined(separator: " ")
            .split(whereSeparator: { $0.isWhitespace })
            .count

        let restoredChapter = ChapterDTO(
            id: activeChapter.id,
            novelId: activeChapter.novelId,
            index: activeChapter.index,
            title: activeChapter.title,
            paragraphs: originalParagraphs,
            wordCount: wordCount,
            createdAt: activeChapter.createdAt,
            updatedAt: EpochMillis.now()
        )

        do {
            try await store.upsertChapters([restoredChapter])
            activeChapter = restoredChapter
            hasSavedCurrentDraft = (smoothedParagraphs == originalParagraphs)
            statusMessage = "Đã khôi phục bản gốc cho \(restoredChapter.title)."
            onChapterSaved?(restoredChapter)
        } catch {
            errorMessage = "Không thể khôi phục chương: \(error.localizedDescription)"
        }
    }

    private func copySmoothedText() {
        let joined = smoothedParagraphs.joined(separator: "\n\n")
        guard !joined.isEmpty else { return }
        #if canImport(UIKit)
        UIPasteboard.general.string = joined
        #endif
        copied = true
        Task {
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            copied = false
        }
    }

    private static func makeSmoothCacheKey(novelId: String, chapterIndex: Int) -> String {
        "smooth::\(novelId)::\(chapterIndex)"
    }

    private static func makeOriginalBackupCacheKey(novelId: String, chapterIndex: Int) -> String {
        "original-backup::\(novelId)::\(chapterIndex)"
    }

    private static func splitParagraphs(from rawText: String) -> [String] {
        let normalized = rawText.replacingOccurrences(of: "\r\n", with: "\n")
        let doubleNewlineSplit = normalized
            .components(separatedBy: "\n\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }

        if doubleNewlineSplit.count > 1 {
            return doubleNewlineSplit
        }

        return normalized
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }
}
