import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

public enum AIAssistMode: String, CaseIterable, Identifiable, Sendable {
    case summary = "summary"
    case explainTerm = "explain-term"
    case smoothConvert = "smooth-convert"
    case characterWiki = "character-wiki"

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .summary: return "Tóm tắt"
        case .explainTerm: return "Thuật ngữ"
        case .smoothConvert: return "Biên tập"
        case .characterWiki: return "Wiki"
        }
    }

    public var systemImage: String {
        switch self {
        case .summary: return "text.alignleft"
        case .explainTerm: return "character.book.closed"
        case .smoothConvert: return "wand.and.stars"
        case .characterWiki: return "person.2.crop.square.stack"
        }
    }
}

public struct AIAssistSheet: View {
    public let novel: NovelDTO
    public let currentChapter: ChapterDTO
    public let previousChapter: ChapterDTO?
    public let initialMode: AIAssistMode
    public let initialTerm: String
    public let palette: ReaderThemePalette
    public let aiService: AIServiceProviding
    public let store: LibraryStoring
    public let keychain: KeychainStoring
    public let onChapterSaved: ((ChapterDTO) -> Void)?
    public let onOpenSettings: (() -> Void)?

    @Environment(\.dismiss) private var dismiss

    @State private var selectedMode: AIAssistMode
    @State private var activeChapter: ChapterDTO
    @State private var summarizePreviousChapter = false
    @State private var hasConfiguredKey = false

    // Summary state
    @State private var summaryText = ""
    @State private var summaryFromCache = false
    @State private var isSummarizing = false
    @State private var summaryError: String?

    // Term explanation state
    @State private var termInput: String
    @State private var termResultText = ""
    @State private var termHeading = ""
    @State private var termFromCache = false
    @State private var isExplainingTerm = false
    @State private var termError: String?
    @State private var recentTerms: [GlossaryIndexItem] = []

    @State private var copied = false
    @State private var hasAutoExplainedInitialTerm = false

    private let loreExtractor: CharacterLoreExtractor

    public init(
        novel: NovelDTO,
        currentChapter: ChapterDTO,
        previousChapter: ChapterDTO? = nil,
        initialMode: AIAssistMode = .summary,
        initialTerm: String = "",
        palette: ReaderThemePalette,
        aiService: AIServiceProviding = GeminiAPIClient(),
        store: LibraryStoring,
        keychain: KeychainStoring,
        onChapterSaved: ((ChapterDTO) -> Void)? = nil,
        onOpenSettings: (() -> Void)? = nil
    ) {
        self.novel = novel
        self.currentChapter = currentChapter
        self.previousChapter = previousChapter
        self.initialMode = initialMode
        self.initialTerm = initialTerm
        self.palette = palette
        self.aiService = aiService
        self.store = store
        self.keychain = keychain
        self.onChapterSaved = onChapterSaved
        self.onOpenSettings = onOpenSettings
        self.loreExtractor = CharacterLoreExtractor(
            aiService: aiService,
            store: store,
            keychain: keychain
        )

        let trimmedInitialTerm = initialTerm.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedMode: AIAssistMode = !trimmedInitialTerm.isEmpty && initialMode == .summary
            ? .explainTerm
            : initialMode

        self._selectedMode = State(initialValue: resolvedMode)
        self._activeChapter = State(initialValue: currentChapter)
        self._termInput = State(initialValue: trimmedInitialTerm)
    }

    public var body: some View {
        VStack(spacing: 0) {
            sheetHeader
            modePickerBar

            Divider()
                .overlay(palette.border)

            Group {
                switch selectedMode {
                case .summary:
                    summaryTabView
                case .explainTerm:
                    explainTermTabView
                case .smoothConvert:
                    SmoothConvertDiffView(
                        novelTitle: novel.title,
                        chapter: activeChapter,
                        palette: palette,
                        aiService: aiService,
                        store: store,
                        keychain: keychain,
                        onChapterSaved: { updatedChapter in
                            activeChapter = updatedChapter
                            onChapterSaved?(updatedChapter)
                        },
                        onOpenSettings: onOpenSettings
                    )
                case .characterWiki:
                    CharacterWikiView(
                        novel: novel,
                        currentChapterIndex: activeChapter.index,
                        palette: palette,
                        extractor: loreExtractor,
                        store: store,
                        keychain: keychain,
                        onOpenSettings: onOpenSettings
                    )
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(palette.bg)
        .preferredColorScheme(palette.colorScheme)
        .tint(palette.accent)
        .task {
            refreshKeyStatus()
            await loadGlossaryIndex()
            await loadCachedSummary(forPrevious: summarizePreviousChapter)

            let trimmed = termInput.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty && !hasAutoExplainedInitialTerm && selectedMode == .explainTerm {
                hasAutoExplainedInitialTerm = true
                await explainTerm(trimmed, bypassCache: false)
            }
        }
        .onChange(of: summarizePreviousChapter) { _, newValue in
            Task {
                await loadCachedSummary(forPrevious: newValue)
            }
        }
        .onChange(of: selectedMode) { _, _ in
            refreshKeyStatus()
        }
    }

    // MARK: - Header & Mode Switcher

    private var sheetHeader: some View {
        HStack(spacing: 12) {
            Image(systemName: "sparkles")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.accent)
                .frame(width: 36, height: 36)
                .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .stroke(palette.highlightBorder, lineWidth: 1)
                )

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text("Trợ lý AI Mặc Thanh")
                        .font(.headline)
                        .foregroundStyle(palette.text)

                    Circle()
                        .fill(hasConfiguredKey ? Color.green : Color.orange)
                        .frame(width: 7, height: 7)
                }
                Text("\(novel.title) · Chương \(activeChapter.index)")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                    .lineLimit(1)
            }

            Spacer()

            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(palette.text)
                    .frame(width: 32, height: 32)
                    .background(palette.surfaceElevated, in: Circle())
                    .overlay(Circle().stroke(palette.border, lineWidth: 1))
            }
            .accessibilityLabel("Đóng Trợ lý AI")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(palette.surface)
    }

    private var modePickerBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(AIAssistMode.allCases) { mode in
                    let isSelected = selectedMode == mode
                    Button {
                        withAnimation(.snappy(duration: 0.22)) {
                            selectedMode = mode
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: mode.systemImage)
                                .font(.caption.weight(.semibold))
                            Text(mode.title)
                                .font(.subheadline.weight(.semibold))
                        }
                        .padding(.horizontal, 13)
                        .padding(.vertical, 8)
                        .background(
                            isSelected ? palette.accent : palette.surfaceElevated,
                            in: Capsule()
                        )
                        .overlay(
                            Capsule()
                                .stroke(isSelected ? palette.accent : palette.border, lineWidth: 1)
                        )
                        .foregroundStyle(isSelected ? palette.bg : palette.text)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
        .background(palette.surface)
    }

    // MARK: - Summary Tab

    private var summaryTargetChapter: ChapterDTO {
        if summarizePreviousChapter, let previousChapter {
            return previousChapter
        }
        return activeChapter
    }

    private var summaryTabView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if !hasConfiguredKey && summaryText.isEmpty {
                    MissingGeminiKeyCard(
                        palette: palette,
                        keychain: keychain,
                        featureDescription: "Thêm Gemini API Key để tóm tắt nhanh tình tiết chương hiện tại hoặc chương trước.",
                        onOpenSettings: onOpenSettings
                    ) {
                        refreshKeyStatus()
                        summaryError = nil
                    }
                }

                VStack(alignment: .leading, spacing: 12) {
                    if let previousChapter {
                        Picker("Chương cần tóm tắt", selection: $summarizePreviousChapter) {
                            Text("Chương hiện tại (Ch.\(activeChapter.index))").tag(false)
                            Text("Chương trước (Ch.\(previousChapter.index))").tag(true)
                        }
                        .pickerStyle(.segmented)
                    }

                    HStack(spacing: 10) {
                        Button {
                            Task { await summarizeTargetChapter(bypassCache: false) }
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "text.book.closed")
                                Text("Tóm tắt \(summaryTargetChapter.title)")
                                    .fontWeight(.semibold)
                                    .lineLimit(1)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .padding(.horizontal, 12)
                            .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .foregroundStyle(palette.bg)
                        }
                        .disabled(isSummarizing)

                        if !summaryText.isEmpty {
                            Button {
                                Task { await summarizeTargetChapter(bypassCache: true) }
                            } label: {
                                Image(systemName: "arrow.clockwise")
                                    .font(.subheadline.weight(.semibold))
                                    .frame(width: 44, height: 44)
                                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            .stroke(palette.border, lineWidth: 1)
                                    )
                                    .foregroundStyle(palette.text)
                            }
                            .disabled(isSummarizing)
                            .accessibilityLabel("Tóm tắt lại")
                        }
                    }
                }
                .padding(14)
                .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(palette.border, lineWidth: 1)
                )

                if let summaryError {
                    AIFeedbackBanner(text: summaryError, isError: true, palette: palette)
                }

                if isSummarizing {
                    AILoadingCard(
                        title: "Gemini đang tóm tắt chương...",
                        subtitle: "Tổng hợp 3–5 ý chính giữ nguyên tên nhân vật & tình tiết.",
                        palette: palette
                    )
                } else if !summaryText.isEmpty {
                    resultCard(
                        heading: summarizePreviousChapter
                            ? "Tóm tắt chương trước (\(summaryTargetChapter.title))"
                            : "Tóm tắt \(summaryTargetChapter.title)",
                        markdownBody: summaryText,
                        fromCache: summaryFromCache
                    )
                } else if hasConfiguredKey {
                    emptyHintCard(
                        icon: "text.alignleft",
                        title: "Chưa có bản tóm tắt",
                        message: "Nhấn nút phía trên để Gemini tóm tắt 3–5 ý chính và tự động lưu bộ nhớ đệm cho chương này."
                    )
                }
            }
            .padding(16)
        }
    }

    // MARK: - Explain Term Tab

    private var explainTermTabView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if !hasConfiguredKey && termResultText.isEmpty {
                    MissingGeminiKeyCard(
                        palette: palette,
                        keychain: keychain,
                        featureDescription: "Thêm Gemini API Key để tra cứu nhân vật, cảnh giới tu luyện và thuật ngữ Hán-Việt theo ngữ cảnh.",
                        onOpenSettings: onOpenSettings
                    ) {
                        refreshKeyStatus()
                        termError = nil
                    }
                }

                VStack(alignment: .leading, spacing: 10) {
                    Text("Giải thích nhân vật / Cảnh giới / Thuật ngữ")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.muted)

                    HStack(spacing: 8) {
                        HStack(spacing: 6) {
                            TextField("VD: Trúc Cơ, Hàn Lập, Kiếm Ý...", text: $termInput)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .foregroundStyle(palette.text)
                                .onSubmit {
                                    Task { await explainTerm(termInput, bypassCache: false) }
                                }

                            if !termInput.isEmpty {
                                Button {
                                    termInput = ""
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.caption)
                                        .foregroundStyle(palette.muted)
                                }
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .stroke(palette.border, lineWidth: 1)
                        )

                        Button {
                            Task { await explainTerm(termInput, bypassCache: false) }
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "magnifyingglass")
                                Text("Hỏi")
                                    .fontWeight(.semibold)
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 11)
                            .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .foregroundStyle(palette.bg)
                        }
                        .disabled(isExplainingTerm || termInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .padding(14)
                .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(palette.border, lineWidth: 1)
                )

                if !recentTerms.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Thuật ngữ đã tra (\(recentTerms.count))")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.muted)

                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(recentTerms) { item in
                                    Button {
                                        termInput = item.term
                                        Task { await explainTerm(item.term, bypassCache: false) }
                                    } label: {
                                        Text(item.term)
                                            .font(.caption.weight(.medium))
                                            .padding(.horizontal, 11)
                                            .padding(.vertical, 6)
                                            .background(palette.surfaceElevated, in: Capsule())
                                            .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                                            .foregroundStyle(palette.text)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(14)
                    .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(palette.border, lineWidth: 1)
                    )
                }

                if let termError {
                    AIFeedbackBanner(text: termError, isError: true, palette: palette)
                }

                if isExplainingTerm {
                    AILoadingCard(
                        title: "Đang tra cứu thuật ngữ...",
                        subtitle: "Đối chiếu ngữ cảnh từ Chương \(activeChapter.index).",
                        palette: palette
                    )
                } else if !termResultText.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        resultCard(
                            heading: termHeading.isEmpty ? "Giải thích thuật ngữ" : termHeading,
                            markdownBody: termResultText,
                            fromCache: termFromCache
                        )

                        Button {
                            Task { await explainTerm(termInput, bypassCache: true) }
                        } label: {
                            Label("Tra lại trực tiếp từ Gemini", systemImage: "arrow.clockwise")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.accent)
                                .padding(.horizontal, 4)
                        }
                        .disabled(isExplainingTerm)
                    }
                } else if hasConfiguredKey {
                    emptyHintCard(
                        icon: "character.book.closed",
                        title: "Tra cứu theo ngữ cảnh chương",
                        message: "Nhập tên nhân vật, cảnh giới hoặc thuật ngữ Hán-Việt để AI giải thích ngắn gọn theo đúng ngữ cảnh đang đọc."
                    )
                }
            }
            .padding(16)
        }
    }

    // MARK: - Shared Result Components

    private func resultCard(heading: String, markdownBody: String, fromCache: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 8) {
                Text(heading)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(palette.accent)

                Spacer()

                if fromCache {
                    Text("Bộ nhớ đệm")
                        .font(.caption2.weight(.semibold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(palette.accentSoft, in: Capsule())
                        .foregroundStyle(palette.accent)
                }

                Button {
                    copyToClipboard(markdownBody)
                } label: {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc")
                        .font(.caption)
                        .foregroundStyle(palette.text)
                        .frame(width: 28, height: 28)
                        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .accessibilityLabel("Sao chép kết quả")
            }

            AIMarkdownContentView(text: markdownBody, palette: palette)
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    private func emptyHintCard(icon: String, title: String, message: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: icon)
                .font(.title2)
                .foregroundStyle(palette.muted)
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.text)
            Text(message)
                .font(.caption)
                .multilineTextAlignment(.center)
                .foregroundStyle(palette.muted)
        }
        .frame(maxWidth: .infinity)
        .padding(22)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    // MARK: - Actions & Cache Logic

    private func refreshKeyStatus() {
        hasConfiguredKey = AIAssistKeychainHelper.hasGeminiAPIKey(in: keychain)
    }

    private func loadCachedSummary(forPrevious: Bool) async {
        let target = (forPrevious ? previousChapter : nil) ?? activeChapter
        let cacheId = Self.makeSummaryCacheKey(novelId: novel.id, chapterIndex: target.index)

        if let cached = try? await store.fetchAICache(id: cacheId),
           !cached.result.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            summaryText = cached.result
            summaryFromCache = true
            summaryError = nil
        } else {
            summaryText = ""
            summaryFromCache = false
        }
    }

    private func summarizeTargetChapter(bypassCache: Bool) async {
        let target = summaryTargetChapter
        let cacheId = Self.makeSummaryCacheKey(novelId: novel.id, chapterIndex: target.index)
        summaryError = nil

        if !bypassCache,
           let cached = try? await store.fetchAICache(id: cacheId),
           !cached.result.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            summaryText = cached.result
            summaryFromCache = true
            return
        }

        guard let apiKey = AIAssistKeychainHelper.loadGeminiAPIKey(from: keychain) else {
            hasConfiguredKey = false
            summaryError = GeminiAPIError.missingAPIKey.localizedDescription
            return
        }

        isSummarizing = true
        defer { isSummarizing = false }

        do {
            let payload = AIRequestPayload(
                action: .summarizeChapter,
                novelTitle: novel.title,
                chapterTitle: target.title,
                content: String(target.paragraphs.joined(separator: "\n\n").prefix(12000))
            )
            let response = try await aiService.runAction(payload, apiKey: apiKey)
            guard response.ok, let rawResult = response.result else {
                summaryError = response.error ?? "Không thể tóm tắt chương."
                return
            }

            let cleaned = rawResult.trimmingCharacters(in: .whitespacesAndNewlines)
            summaryText = cleaned
            summaryFromCache = false

            if !cleaned.isEmpty {
                let entry = AICacheEntryDTO(
                    id: cacheId,
                    novelId: novel.id,
                    kind: "summary",
                    chapterIndex: target.index,
                    term: nil,
                    result: cleaned
                )
                try? await store.saveAICache(entry)
            }
        } catch {
            summaryError = error.localizedDescription
        }
    }

    private func explainTerm(_ rawTerm: String, bypassCache: Bool) async {
        let cleanedTerm = rawTerm.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanedTerm.isEmpty else { return }

        termError = nil
        let cacheId = Self.makeTermCacheKey(novelId: novel.id, term: cleanedTerm)

        if !bypassCache,
           let cached = try? await store.fetchAICache(id: cacheId),
           !cached.result.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let displayTerm = cached.term ?? cleanedTerm
            termHeading = "Giải thích: \(displayTerm)"
            termResultText = cached.result
            termFromCache = true
            return
        }

        guard let apiKey = AIAssistKeychainHelper.loadGeminiAPIKey(from: keychain) else {
            hasConfiguredKey = false
            termError = GeminiAPIError.missingAPIKey.localizedDescription
            return
        }

        isExplainingTerm = true
        defer { isExplainingTerm = false }

        do {
            let payload = AIRequestPayload(
                action: .explainTerm,
                novelTitle: novel.title,
                chapterTitle: activeChapter.title,
                content: String(activeChapter.paragraphs.joined(separator: "\n\n").prefix(6000)),
                term: cleanedTerm
            )
            let response = try await aiService.runAction(payload, apiKey: apiKey)
            guard response.ok, let rawResult = response.result else {
                termError = response.error ?? "Không thể giải thích thuật ngữ."
                return
            }

            let cleanedResult = rawResult.trimmingCharacters(in: .whitespacesAndNewlines)
            termHeading = "Giải thích: \(cleanedTerm)"
            termResultText = cleanedResult
            termFromCache = false

            if !cleanedResult.isEmpty {
                let entry = AICacheEntryDTO(
                    id: cacheId,
                    novelId: novel.id,
                    kind: "term",
                    chapterIndex: activeChapter.index,
                    term: cleanedTerm,
                    result: cleanedResult
                )
                try? await store.saveAICache(entry)
                await recordGlossaryTerm(cleanedTerm)
            }
        } catch {
            termError = error.localizedDescription
        }
    }

    private func loadGlossaryIndex() async {
        let indexId = Self.makeGlossaryIndexCacheKey(novelId: novel.id)
        guard let entry = try? await store.fetchAICache(id: indexId),
              let data = entry.result.data(using: .utf8),
              let decoded = try? JSONDecoder().decode([GlossaryIndexItem].self, from: data) else {
            return
        }
        recentTerms = decoded
    }

    private func recordGlossaryTerm(_ term: String) async {
        let normalized = Self.normalizeTerm(term)
        var updated = recentTerms.filter { Self.normalizeTerm($0.term) != normalized }
        updated.insert(
            GlossaryIndexItem(term: term, chapterIndex: activeChapter.index, updatedAt: EpochMillis.now()),
            at: 0
        )
        if updated.count > 24 {
            updated = Array(updated.prefix(24))
        }
        recentTerms = updated

        if let data = try? JSONEncoder().encode(updated),
           let json = String(data: data, encoding: .utf8) {
            let entry = AICacheEntryDTO(
                id: Self.makeGlossaryIndexCacheKey(novelId: novel.id),
                novelId: novel.id,
                kind: "glossary-index",
                chapterIndex: activeChapter.index,
                term: nil,
                result: json
            )
            try? await store.saveAICache(entry)
        }
    }

    private func copyToClipboard(_ text: String) {
        #if canImport(UIKit)
        UIPasteboard.general.string = text
        #endif
        copied = true
        Task {
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            copied = false
        }
    }

    private static func makeSummaryCacheKey(novelId: String, chapterIndex: Int) -> String {
        "summary::\(novelId)::\(chapterIndex)"
    }

    private static func makeTermCacheKey(novelId: String, term: String) -> String {
        "term::\(novelId)::\(normalizeTerm(term))"
    }

    private static func makeGlossaryIndexCacheKey(novelId: String) -> String {
        "glossary-index::\(novelId)"
    }

    private static func normalizeTerm(_ term: String) -> String {
        term
            .precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
            .lowercased()
    }
}

private struct GlossaryIndexItem: Identifiable, Codable, Equatable {
    var id: String { term.lowercased() }
    let term: String
    let chapterIndex: Int
    let updatedAt: Int64
}
