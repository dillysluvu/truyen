import SwiftUI
import UIKit

public struct AddNovelSheet: View {
    private enum InputMode: String, CaseIterable, Identifiable {
        case file = "Từ Tệp"
        case web = "Từ Web"
        case paste = "Dán chữ"
        var id: String { rawValue }
    }

    private enum WebChapterRangePreset: String, CaseIterable, Identifiable {
        case first50 = "1–50"
        case first100 = "1–100"
        case all = "Tất cả"
        case custom = "Tùy chỉnh"
        var id: String { rawValue }
    }

    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(\.dismiss) private var dismiss

    @State private var mode: InputMode = .file
    @State private var selectedFileName: String?
    @State private var parsedResult: ParsedImportResult?

    // Web URL Scraper state
    @State private var webURLInput: String = ""
    @State private var isPreviewingWeb: Bool = false
    @State private var webPreview: WebNovelPreview?
    @State private var webRangePreset: WebChapterRangePreset = .first50
    @State private var customStartChapter: Int = 1
    @State private var customEndChapter: Int = 50
    @State private var webFetchProgressText: String?
    @State private var webFetchFraction: Double = 0

    @State private var title: String = ""
    @State private var author: String = ""
    @State private var descriptionText: String = ""
    @State private var rawContent: String = ""

    @State private var isParsingFile: Bool = false
    @State private var fileParseProgressText: String?
    @State private var fileParseFraction: Double = 0
    @State private var isSaving: Bool = false
    @State private var isSuggestingMetadata: Bool = false
    @State private var errorMessage: String?

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var livePastedChapterPreviewCount: Int {
        let trimmed = rawContent.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return 0 }
        let headingPattern = #"(?im)^(?:chương|hồi|quyển|tập|phần|chapter)\s+\d+"#
        let matches = (try? NSRegularExpression(pattern: headingPattern))?
            .numberOfMatches(in: trimmed, range: NSRange(trimmed.startIndex..., in: trimmed)) ?? 0
        return max(1, matches)
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    Picker("Phương thức", selection: $mode) {
                        ForEach(InputMode.allCases) { item in
                            Text(item.rawValue).tag(item)
                        }
                    }
                    .pickerStyle(.segmented)

                    if let errorMessage {
                        errorBanner(errorMessage)
                    }

                    switch mode {
                    case .file:
                        fileImportCard
                    case .web:
                        webImportCard
                    case .paste:
                        pasteTextCard
                    }

                    metadataCard

                    primarySaveButton
                }
                .padding(16)
            }
            .background(palette.bg.ignoresSafeArea())
            .navigationTitle("Thêm truyện mới")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Đóng") { dismiss() }
                }
            }
        }
    }

    // MARK: - File Tab

    private var fileImportCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Button {
                errorMessage = nil
                DocumentPickerPresenter.present(
                    contentTypes: MacThanhDocumentTypes.novelImportTypes,
                    onPick: { localURL in
                        Task { await handlePickedURL(localURL) }
                    },
                    onError: { error in
                        errorMessage = "Không thể đọc tệp đã chọn: \(error.localizedDescription)"
                    }
                )
            } label: {
                VStack(spacing: 10) {
                    ZStack {
                        Circle()
                            .fill(palette.accentSoft)
                            .frame(width: 56, height: 56)
                        if isParsingFile {
                            ProgressView()
                                .tint(palette.accent)
                        } else {
                            Image(systemName: parsedResult == nil ? "doc.badge.plus" : "arrow.triangle.2.circlepath.doc.on.clipboard")
                                .font(.title2.weight(.semibold))
                                .foregroundStyle(palette.accent)
                        }
                    }

                    Text(
                        isParsingFile
                            ? (fileParseProgressText ?? "Đang giải nén và phân tích tệp EPUB...")
                            : (parsedResult == nil ? "Chọn tệp từ Tệp / iCloud Drive" : (selectedFileName ?? "Chọn tệp khác"))
                    )
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 15, weight: .semibold))
                    .foregroundStyle(palette.text)

                    if isParsingFile {
                        ProgressView(value: min(max(fileParseFraction, 0), 1))
                            .tint(palette.accent)
                            .padding(.horizontal, 12)
                    }

                    Text("Hỗ trợ EPUB, TXT (UTF-8/UTF-16/1258), và JSON sao lưu")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 12))
                        .foregroundStyle(palette.muted)

                    HStack(spacing: 6) {
                        formatChip("EPUB")
                        formatChip("TXT")
                        formatChip("JSON")
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 20)
                .padding(.horizontal, 14)
                .background(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .fill(palette.surfaceElevated)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(palette.accent.opacity(0.4), style: StrokeStyle(lineWidth: 1.5, dash: [6, 5]))
                )
            }
            .buttonStyle(.plain)
            .disabled(isParsingFile || isSaving)

            if let parsedResult {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Label("Đã đọc thành công", systemImage: "checkmark.seal.fill")
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .semibold))
                            .foregroundStyle(palette.accent)
                        Spacer()
                        Text("\(parsedResult.chapters.count) chương")
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .bold))
                            .foregroundStyle(palette.accent)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4)
                            .background(palette.accentSoft, in: Capsule())
                    }

                    if parsedResult.removedSpamLines > 0 {
                        Text("Đã tự động lọc \(parsedResult.removedSpamLines) dòng quảng cáo / watermark.")
                            .font(.caption)
                            .foregroundStyle(palette.muted)
                    }
                }
                .padding(12)
                .background(palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    // MARK: - Web URL Tab

    private var webImportCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Nhập liên kết truyện hoặc trang chương")
                .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                .foregroundStyle(palette.text)

            HStack(spacing: 8) {
                TextField("https://truyenfull.vision/...", text: $webURLInput)
                    .font(.system(.subheadline, design: .monospaced))
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(palette.border, lineWidth: 1)
                    )

                Button {
                    if let pasted = UIPasteboard.general.string {
                        webURLInput = pasted.trimmingCharacters(in: .whitespacesAndNewlines)
                        errorMessage = nil
                    }
                } label: {
                    Image(systemName: "doc.on.clipboard")
                        .font(.subheadline.weight(.semibold))
                        .padding(10)
                        .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .foregroundStyle(palette.accent)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dán liên kết")
            }

            Button {
                Task { await previewWebNovel() }
            } label: {
                HStack(spacing: 8) {
                    if isPreviewingWeb {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "globe")
                    }
                    Text(isPreviewingWeb ? "Đang phân tích trang web..." : "Phân tích mục lục / chương")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .semibold))
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 10)
                .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .foregroundStyle(palette.accent)
            }
            .buttonStyle(.plain)
            .disabled(isPreviewingWeb || isSaving || webURLInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

            if let preview = webPreview {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 10) {
                        BookCoverView(
                            title: preview.title,
                            author: preview.author,
                            coverUrl: preview.coverURL ?? "",
                            coverAccent: "#2C6B49",
                            cornerRadius: 8
                        )
                        .frame(width: 52)

                        VStack(alignment: .leading, spacing: 4) {
                            Text(preview.title)
                                .font(FontRegistrar.font(for: .literata, size: 15, weight: .bold))
                                .foregroundStyle(palette.text)
                                .lineLimit(2)
                            if !preview.author.isEmpty {
                                Text(preview.author)
                                    .font(.caption)
                                    .foregroundStyle(palette.muted)
                            }
                            Text(preview.isSingleChapter ? "Trang đơn (1 chương)" : "Tìm thấy \(preview.chapters.count) chương")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(palette.accent)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(palette.accentSoft, in: Capsule())
                        }
                    }

                    if !preview.isSingleChapter && preview.chapters.count > 1 {
                        Picker("Phạm vi tải", selection: $webRangePreset) {
                            ForEach(WebChapterRangePreset.allCases) { preset in
                                Text(preset.rawValue).tag(preset)
                            }
                        }
                        .pickerStyle(.segmented)

                        if webRangePreset == .custom {
                            HStack(spacing: 12) {
                                Stepper("Từ: \(customStartChapter)", value: $customStartChapter, in: 1...max(1, preview.chapters.count))
                                    .font(.caption)
                                Stepper("Đến: \(customEndChapter)", value: $customEndChapter, in: customStartChapter...max(customStartChapter, preview.chapters.count))
                                    .font(.caption)
                            }
                        }
                    }

                    if let progressText = webFetchProgressText {
                        VStack(alignment: .leading, spacing: 5) {
                            ProgressView(value: webFetchFraction)
                                .tint(palette.accent)
                            Text(progressText)
                                .font(.caption)
                                .foregroundStyle(palette.muted)
                        }
                    }
                }
                .padding(12)
                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(palette.border, lineWidth: 1)
                )
            }
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    // MARK: - Paste Tab

    private var pasteTextCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Nội dung truyện")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                    .foregroundStyle(palette.text)
                Spacer()
                if livePastedChapterPreviewCount > 0 {
                    Text("Ước tính \(livePastedChapterPreviewCount) chương")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 11, weight: .semibold))
                        .foregroundStyle(palette.accent)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(palette.accentSoft, in: Capsule())
                }
            }

            TextEditor(text: $rawContent)
                .frame(minHeight: 190)
                .padding(8)
                .scrollContentBackground(.hidden)
                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(palette.border, lineWidth: 1)
                )
                .font(FontRegistrar.font(for: .literata, size: 15))
                .foregroundStyle(palette.text)
                .overlay(alignment: .topLeading) {
                    if rawContent.isEmpty {
                        Text("Dán nội dung một chương hoặc nhiều chương (Chương 1, Chương 2...) tại đây. Nếu không có tiêu đề chương, Mặc Thanh sẽ tự tạo Chương 1.")
                            .font(.subheadline)
                            .foregroundStyle(palette.muted)
                            .padding(16)
                            .allowsHitTesting(false)
                    }
                }

            HStack {
                Button {
                    if let pasted = UIPasteboard.general.string {
                        rawContent = pasted
                        errorMessage = nil
                    }
                } label: {
                    Label("Dán từ bộ nhớ tạm", systemImage: "doc.on.clipboard")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accent)
                }
                .buttonStyle(.plain)

                Spacer()

                if !rawContent.isEmpty {
                    Button("Xóa trắng") {
                        rawContent = ""
                    }
                    .font(.caption.weight(.medium))
                    .foregroundStyle(palette.muted)
                }
            }
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    // MARK: - Metadata & Save

    private var metadataCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Thông tin truyện")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                    .foregroundStyle(palette.text)
                Spacer()
                Button {
                    Task { await suggestMetadataWithAI() }
                } label: {
                    HStack(spacing: 5) {
                        if isSuggestingMetadata {
                            ProgressView().controlSize(.mini)
                        } else {
                            Image(systemName: "sparkles")
                        }
                        Text("Gợi ý AI")
                    }
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(palette.accentSoft, in: Capsule())
                    .foregroundStyle(palette.accent)
                }
                .buttonStyle(.plain)
                .disabled(isSuggestingMetadata || sampleContentForAI.isEmpty)
            }

            VStack(spacing: 10) {
                styledTextField("Tên truyện", text: $title)
                styledTextField("Tác giả (tùy chọn)", text: $author)
                styledTextField("Giới thiệu ngắn (tùy chọn)", text: $descriptionText, axis: .vertical)
                    .lineLimit(2...5)
            }

            Text("Gợi ý AI sử dụng Gemini API Key lưu an toàn trong iOS Keychain.")
                .font(.caption2)
                .foregroundStyle(palette.muted)
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    private var primarySaveButton: some View {
        Button {
            Task { await saveNovel() }
        } label: {
            HStack(spacing: 8) {
                if isSaving {
                    ProgressView()
                        .tint(palette.isDark ? .black : .white)
                } else {
                    Image(systemName: "checkmark.circle.fill")
                }
                Text(isSaving ? "Đang tải & lưu vào Tủ Sách..." : "Lưu vào Tủ Sách & Đọc ngay")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 15, weight: .semibold))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(
                canSave ? palette.accent : palette.border,
                in: RoundedRectangle(cornerRadius: 14, style: .continuous)
            )
            .foregroundStyle(
                canSave ? (palette.isDark ? Color.black : Color.white) : palette.muted
            )
        }
        .buttonStyle(.plain)
        .disabled(isSaving || isParsingFile || isPreviewingWeb || !canSave)
    }

    private func formatChip(_ label: String) -> some View {
        Text(label)
            .font(FontRegistrar.font(for: .beVietnamPro, size: 10, weight: .bold))
            .foregroundStyle(palette.accent)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.accentSoft, in: Capsule())
    }

    private func styledTextField(
        _ placeholder: String,
        text: Binding<String>,
        axis: Axis = .horizontal
    ) -> some View {
        TextField(placeholder, text: text, axis: axis)
            .font(FontRegistrar.font(for: .beVietnamPro, size: 14))
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(palette.border, lineWidth: 1)
            )
            .foregroundStyle(palette.text)
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(.red)
            Text(message)
                .font(.footnote)
                .foregroundStyle(palette.text)
            Spacer()
        }
        .padding(12)
        .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Color.red.opacity(0.35), lineWidth: 1)
        )
    }

    private var canSave: Bool {
        switch mode {
        case .file:
            return parsedResult != nil
        case .web:
            return webPreview != nil
        case .paste:
            return !rawContent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }

    private var sampleContentForAI: String {
        if let parsedResult, let firstChapter = parsedResult.chapters.first {
            return firstChapter.paragraphs.prefix(12).joined(separator: "\n")
        }
        if let webPreview {
            return "\(webPreview.title)\n\(webPreview.description)"
        }
        return String(rawContent.prefix(2500))
    }

    // MARK: - Actions

    private func handlePickedURL(_ localURL: URL) async {
        errorMessage = nil
        isParsingFile = true
        fileParseFraction = 0.02
        fileParseProgressText = "Đang giải nén và phân tích tệp EPUB..."
        defer {
            isParsingFile = false
            fileParseProgressText = nil
            try? FileManager.default.removeItem(at: localURL)
        }

        do {
            let outcome = try await environment.importer.parseFile(at: localURL) { done, total in
                Task { @MainActor in
                    let safeTotal = max(1, total)
                    fileParseFraction = Double(done) / Double(safeTotal)
                    fileParseProgressText = "Đang đọc chương \(done)/\(safeTotal)..."
                }
            }
            switch outcome {
            case .novel(let parsed):
                guard !parsed.chapters.isEmpty else {
                    errorMessage = "Tệp không chứa nội dung chương hợp lệ."
                    return
                }
                selectedFileName = localURL.lastPathComponent
                parsedResult = parsed
                title = parsed.suggestedTitle
                author = parsed.suggestedAuthor ?? ""
                descriptionText = parsed.suggestedDescription ?? ""
                UIImpactFeedbackGenerator(style: .light).impactOccurred()

            case .backup(let backup):
                try await environment.applyImportOutcome(.backup(backup))
                dismiss()
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func previewWebNovel() async {
        errorMessage = nil
        let trimmed = webURLInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed) else {
            errorMessage = "Liên kết web không hợp lệ."
            return
        }

        isPreviewingWeb = true
        defer { isPreviewingWeb = false }

        do {
            let preview = try await environment.webScraper.previewNovel(from: url)
            webPreview = preview
            customStartChapter = 1
            customEndChapter = min(50, max(1, preview.chapters.count))
            if title.isEmpty { title = preview.title }
            if author.isEmpty { author = preview.author }
            if descriptionText.isEmpty { descriptionText = preview.description }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func selectedWebRange(for preview: WebNovelPreview) -> ClosedRange<Int>? {
        if preview.isSingleChapter || preview.chapters.count <= 1 {
            return nil
        }
        let maxCount = preview.chapters.count
        switch webRangePreset {
        case .first50:
            return 1...min(50, maxCount)
        case .first100:
            return 1...min(100, maxCount)
        case .all:
            return nil
        case .custom:
            let start = min(max(1, customStartChapter), maxCount)
            let end = min(max(start, customEndChapter), maxCount)
            return start...end
        }
    }

    private func suggestMetadataWithAI() async {
        errorMessage = nil
        guard let apiKey = try? environment.keychain.loadSecret(forKey: MacThanhKeychainKeys.geminiApiKey),
              !apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            errorMessage = "Vui lòng nhập Gemini API Key trong Cài Đặt trước khi dùng Gợi ý AI."
            return
        }

        isSuggestingMetadata = true
        defer { isSuggestingMetadata = false }

        do {
            let response = try await environment.aiClient.runAction(
                AIRequestPayload(
                    action: .generateMetadata,
                    novelTitle: title.isEmpty ? nil : title,
                    content: sampleContentForAI
                ),
                apiKey: apiKey
            )
            if response.ok, let meta = response.metadata {
                if !meta.title.isEmpty { title = meta.title }
                if !meta.author.isEmpty { author = meta.author }
                if !meta.description.isEmpty { descriptionText = meta.description }
            } else {
                errorMessage = response.error ?? "AI không trả về thông tin hợp lệ."
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func saveNovel() async {
        errorMessage = nil
        isSaving = true
        defer { isSaving = false }

        var detachedFileParsed: ParsedImportResult?

        do {
            var finalParsed: ParsedImportResult
            var sourceURLToSave: String?

            switch mode {
            case .file:
                guard let existing = parsedResult else { return }
                // Release duplicate SwiftUI @State buffer before SwiftData inserts chapters.
                parsedResult = nil
                detachedFileParsed = existing
                finalParsed = existing

            case .web:
                guard let preview = webPreview else { return }
                sourceURLToSave = preview.sourceURL
                let range = selectedWebRange(for: preview)
                webFetchFraction = 0.02
                webFetchProgressText = "Đang tải chương 0/\(range?.count ?? preview.chapters.count)..."
                finalParsed = try await environment.webScraper.fetchChapters(
                    from: preview,
                    range: range
                ) { done, total in
                    Task { @MainActor in
                        let safeTotal = max(1, total)
                        webFetchFraction = Double(done) / Double(safeTotal)
                        webFetchProgressText = "Đang tải chương \(done)/\(safeTotal)..."
                    }
                }

            case .paste:
                let trimmedRaw = rawContent.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmedRaw.isEmpty else {
                    errorMessage = "Vui lòng dán nội dung truyện trước khi lưu."
                    return
                }
                let data = Data(trimmedRaw.utf8)
                let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
                let fileName = trimmedTitle.isEmpty ? "truyen-moi.txt" : "\(trimmedTitle).txt"
                finalParsed = try await environment.importer.parseTXT(data: data, fileName: fileName)
            }

            let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedTitle.isEmpty {
                finalParsed.suggestedTitle = trimmedTitle
            }
            let trimmedAuthor = author.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedAuthor.isEmpty {
                finalParsed.suggestedAuthor = trimmedAuthor
            }
            let trimmedDesc = descriptionText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedDesc.isEmpty {
                finalParsed.suggestedDescription = trimmedDesc
            }

            let novel = try await environment.persistParsedNovel(finalParsed, sourceURL: sourceURLToSave)
            await environment.refreshLibrary()
            await environment.syncWidgetSnapshot()
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            environment.showToast("Đã thêm \"\(novel.title)\" (\(novel.chapterCount) chương)")
            dismiss()
            environment.openNovel(novel.id, chapterIndex: 1)
        } catch {
            if mode == .file, parsedResult == nil, let restored = detachedFileParsed {
                parsedResult = restored
            }
            errorMessage = error.localizedDescription
        }
    }
}
