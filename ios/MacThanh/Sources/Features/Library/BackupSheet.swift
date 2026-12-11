import SwiftUI

public struct BackupSheet: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(\.dismiss) private var dismiss

    @State private var exportedFileURL: URL?
    @State private var backupSummary: BackupPayload?
    @State private var pendingRestoreBackup: BackupPayload?
    @State private var statusMessage: String?
    @State private var errorMessage: String?
    @State private var isBusy: Bool = false

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    public var body: some View {
        NavigationStack {
            Form {
                Section {
                    if let summary = backupSummary {
                        LabeledContent("Số truyện", value: "\(summary.novels.count)")
                        LabeledContent("Số chương", value: "\(summary.chapters.count)")
                        LabeledContent("Tiến độ đọc", value: "\(summary.progress.count)")
                        LabeledContent("Dấu trang", value: "\(summary.bookmarks.count)")
                    } else {
                        ProgressView("Đang chuẩn bị bản sao lưu...")
                    }

                    if let exportedFileURL {
                        ShareLink(item: exportedFileURL) {
                            Label("Xuất tệp sao lưu (.json)", systemImage: "square.and.arrow.up")
                                .foregroundStyle(palette.accent)
                                .fontWeight(.semibold)
                        }
                    }
                } header: {
                    Text("Sao lưu toàn bộ thư viện (v1)")
                } footer: {
                    Text("Tương thích 100% với Mặc Thanh Web. Khóa API Keychain không được xuất vào tệp JSON.")
                }
                .listRowBackground(palette.surface)

                Section {
                    Button {
                        DocumentPickerPresenter.present(
                            contentTypes: MacThanhDocumentTypes.backupJsonTypes,
                            onPick: { localURL in
                                Task {
                                    defer { try? FileManager.default.removeItem(at: localURL) }
                                    await handleRestoreURL(localURL)
                                }
                            },
                            onError: { error in
                                errorMessage = error.localizedDescription
                            }
                        )
                    } label: {
                        Label("Chọn tệp sao lưu (.json) để khôi phục", systemImage: "arrow.down.doc")
                            .foregroundStyle(palette.accent)
                            .fontWeight(.semibold)
                    }
                    .disabled(isBusy)
                } header: {
                    Text("Khôi phục từ tệp")
                }
                .listRowBackground(palette.surface)

                if let statusMessage {
                    Section {
                        Label(statusMessage, systemImage: "checkmark.circle.fill")
                            .foregroundStyle(palette.accent)
                    }
                    .listRowBackground(palette.surface)
                }

                if let errorMessage {
                    Section {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.red)
                    }
                    .listRowBackground(palette.surface)
                }
            }
            .scrollContentBackground(.hidden)
            .background(palette.bg)
            .navigationTitle("Sao lưu & Khôi phục")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Đóng") { dismiss() }
                }
            }
            .task {
                await prepareBackupFile()
            }
            .confirmationDialog(
                "Khôi phục từ bản sao lưu?",
                isPresented: Binding(
                    get: { pendingRestoreBackup != nil },
                    set: { if !$0 { pendingRestoreBackup = nil } }
                ),
                titleVisibility: .visible
            ) {
                Button("Khôi phục dữ liệu", role: .destructive) {
                    Task { await confirmRestore() }
                }
                Button("Hủy", role: .cancel) {
                    pendingRestoreBackup = nil
                }
            } message: {
                if let pending = pendingRestoreBackup {
                    Text("Sẽ khôi phục \(pending.novels.count) truyện, \(pending.chapters.count) chương và tiến độ đọc.")
                }
            }
        }
    }

    private func prepareBackupFile() async {
        do {
            let payload = try await environment.libraryStore.exportBackup()
            backupSummary = payload

            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            let data = try encoder.encode(payload)

            let formatter = DateFormatter()
            formatter.dateFormat = "yyyyMMdd-HHmm"
            let fileName = "macthanh-backup-\(formatter.string(from: Date())).json"
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)
            try data.write(to: url, options: .atomic)
            exportedFileURL = url
        } catch {
            errorMessage = "Không thể tạo bản sao lưu: \(error.localizedDescription)"
        }
    }

    private func handleRestoreURL(_ url: URL) async {
        errorMessage = nil
        statusMessage = nil

        do {
            let data = try Data(contentsOf: url)
            let outcome = try await environment.importer.parseBackupOrJSON(
                data: data,
                fileName: url.lastPathComponent
            )
            switch outcome {
            case .backup(let payload):
                pendingRestoreBackup = payload
            case .novel(let parsed):
                let novel = try await environment.persistParsedNovel(parsed)
                await environment.refreshLibrary()
                statusMessage = "Đã nhập truyện \"\(novel.title)\" từ JSON."
            }
        } catch {
            errorMessage = "Tệp JSON không hợp lệ: \(error.localizedDescription)"
        }
    }

    private func confirmRestore() async {
        guard let payload = pendingRestoreBackup else { return }
        pendingRestoreBackup = nil
        isBusy = true
        defer { isBusy = false }

        do {
            try await environment.applyImportOutcome(.backup(payload))
            await prepareBackupFile()
            statusMessage = "Đã khôi phục \(payload.novels.count) truyện thành công."
        } catch {
            errorMessage = "Khôi phục thất bại: \(error.localizedDescription)"
        }
    }
}
