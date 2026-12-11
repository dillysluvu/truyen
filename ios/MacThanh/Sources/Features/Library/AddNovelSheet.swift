import SwiftUI
import UniformTypeIdentifiers

public struct AddNovelSheet: View {
    private enum InputMode: String, CaseIterable, Identifiable {
        case file = "Nhập tệp"
        case paste = "Dán văn bản"
        var id: String { rawValue }
    }

    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(\.dismiss) private var dismiss

    @State private var mode: InputMode = .file
    @State private var showFileImporter: Bool = false
    @State private var parsedResult: ParsedImportResult?

    @State private var title: String = ""
    @State private var author: String = ""
    @State private var descriptionText: String = ""
    @State private var rawContent: String = ""

    @State private var isWorking: Bool = false
    @State private var isSuggestingMetadata: Bool = false
    @State private var errorMessage: String?

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var allowedTypes: [UTType] {
        var types: [UTType] = [.plainText, .json]
        if let epub = UTType(filenameExtension: "epub") {
            types.insert(epub, at: 0)
        }
        return types
    }

    public var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Phương thức", selection: $mode) {
                        ForEach(InputMode.allCases) { item in
                            Text(item.rawValue).tag(item)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                if mode == .file {
                    fileImportSection
                } else {
                    pasteTextSection
                }

                metadataSection

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(palette.bg)
            .navigationTitle("Thêm truyện mới")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Đóng") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Lưu") {
                        Task { await saveNovel() }
                    }
                    .disabled(isWorking || !canSave)
                }
            }
            .fileImporter(
                isPresented: $showFileImporter,
                allowedContentTypes: allowedTypes,
                allowsMultipleSelection: false
            ) { result in
                Task {
                    await handlePickedFile(result)
                }
            }
        }
    }

    private var fileImportSection: some View {
        Section("Chọn tệp EPUB / TXT / JSON") {
            Button {
                showFileImporter = true
            } label: {
                Label(
                    parsedResult == nil ? "Chọn tệp từ Tệp / iCloud" : "Chọn tệp khác",
                    systemImage: "doc.fill"
                )
                .foregroundStyle(palette.accent)
            }

            if let parsedResult {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Đã phân tích \(parsedResult.chapters.count) chương")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.text)
                    if parsedResult.removedSpamLines > 0 {
                        Text("Đã lọc \(parsedResult.removedSpamLines) dòng quảng cáo / rác")
                            .font(.caption)
                            .foregroundStyle(palette.muted)
                    }
                }
            }
        }
    }

    private var pasteTextSection: some View {
        Section("Nội dung truyện") {
            TextEditor(text: $rawContent)
                .frame(minHeight: 180)
                .font(FontRegistrar.font(for: .literata, size: 15))
                .overlay(alignment: .topLeading) {
                    if rawContent.isEmpty {
                        Text("Dán nội dung chương hoặc nhiều chương (Chương 1, Chương 2...) tại đây...")
                            .font(.subheadline)
                            .foregroundStyle(palette.muted)
                            .padding(.top, 8)
                            .padding(.leading, 4)
                            .allowsHitTesting(false)
                    }
                }
        }
    }

    private var metadataSection: some View {
        Section {
            TextField("Tên truyện", text: $title)
            TextField("Tác giả", text: $author)
            TextField("Giới thiệu ngắn", text: $descriptionText, axis: .vertical)
                .lineLimit(2...5)

            Button {
                Task { await suggestMetadataWithAI() }
            } label: {
                HStack {
                    if isSuggestingMetadata {
                        ProgressView()
                            .controlSize(.small)
                    } else {
                        Image(systemName: "sparkles")
                    }
                    Text("Gợi ý thông tin bằng Gemini AI")
                }
                .foregroundStyle(palette.accent)
            }
            .disabled(isSuggestingMetadata || sampleContentForAI.isEmpty)
        } header: {
            Text("Thông tin truyện")
        } footer: {
            Text("Gợi ý AI sử dụng khóa Gemini lưu an toàn trong iOS Keychain.")
        }
    }

    private var canSave: Bool {
        switch mode {
        case .file:
            return parsedResult != nil
        case .paste:
            return !rawContent.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }

    private var sampleContentForAI: String {
        if let parsedResult, let firstChapter = parsedResult.chapters.first {
            return firstChapter.paragraphs.prefix(12).joined(separator: "\n")
        }
        return String(rawContent.prefix(2500))
    }

    private func handlePickedFile(_ result: Result<[URL], Error>) async {
        errorMessage = nil
        switch result {
        case .failure(let error):
            errorMessage = error.localizedDescription
        case .success(let urls):
            guard let url = urls.first else { return }
            isWorking = true
            defer { isWorking = false }

            let didAccess = url.startAccessingSecurityScopedResource()
            defer {
                if didAccess {
                    url.stopAccessingSecurityScopedResource()
                }
            }

            do {
                let outcome = try await environment.importer.parseFile(at: url)
                switch outcome {
                case .novel(let parsed):
                    parsedResult = parsed
                    title = parsed.suggestedTitle
                    author = parsed.suggestedAuthor ?? ""
                    descriptionText = parsed.suggestedDescription ?? ""
                case .backup(let backup):
                    try await environment.applyImportOutcome(.backup(backup))
                    dismiss()
                }
            } catch {
                errorMessage = error.localizedDescription
            }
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
        isWorking = true
        defer { isWorking = false }

        do {
            var finalParsed: ParsedImportResult
            if mode == .file, let existing = parsedResult {
                finalParsed = existing
            } else {
                let data = Data(rawContent.utf8)
                let fileName = title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    ? "truyen-moi.txt"
                    : "\(title).txt"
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

            let novel = try await environment.persistParsedNovel(finalParsed)
            await environment.refreshLibrary()
            await environment.syncWidgetSnapshot()
            environment.showToast("Đã thêm \"\(novel.title)\" (\(novel.chapterCount) chương)")
            dismiss()
            environment.openNovel(novel.id, chapterIndex: 1)
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
