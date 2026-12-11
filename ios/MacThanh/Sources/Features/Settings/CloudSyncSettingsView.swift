import SwiftUI

public struct CloudSyncSettingsView: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager

    @State private var provider: CloudSyncProviderKind = .none
    @State private var autoSyncEnabled: Bool = false
    @State private var endpointURL: String = ""
    @State private var username: String = ""
    @State private var gistId: String = ""
    @State private var secretInput: String = ""
    @State private var revealSecret: Bool = false

    @State private var isTestingConnection: Bool = false
    @State private var feedbackMessage: String?
    @State private var feedbackIsError: Bool = false

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var manager: CloudAutoSyncManager {
        environment.cloudSyncManager
    }

    public var body: some View {
        Form {
            providerSection

            if provider != .none {
                configurationSection
                actionsSection
            }

            statusSection
        }
        .scrollContentBackground(.hidden)
        .background(palette.bg)
        .navigationTitle("Đồng bộ Đám mây & LAN")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            loadFromManager()
        }
        .onChange(of: provider) { _, newProvider in
            secretInput = manager.loadSecret(for: newProvider)
            persistConfigDraft()
        }
        .onChange(of: autoSyncEnabled) { _, _ in
            persistConfigDraft()
        }
    }

    // MARK: - Sections

    private var providerSection: some View {
        Section {
            Picker("Phương thức", selection: $provider) {
                ForEach(CloudSyncProviderKind.allCases) { item in
                    Text(item.displayName).tag(item)
                }
            }

            if provider != .none {
                Toggle("Tự động đồng bộ 2 chiều", isOn: $autoSyncEnabled)
                    .tint(palette.accent)
            }
        } header: {
            Text("Dịch vụ đồng bộ tự động")
        } footer: {
            Text("Đồng bộ tiến độ đọc, dấu trang và giao diện đọc. Mọi mật khẩu và token chỉ lưu trong iOS Keychain.")
        }
        .listRowBackground(palette.surface)
    }

    private var configurationSection: some View {
        Section {
            switch provider {
            case .none:
                EmptyView()

            case .webdav:
                TextField("https://dav.example.com/macthanh/sync.json", text: $endpointURL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                TextField("Tên đăng nhập", text: $username)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                secretRow(title: "Mật khẩu / App Password", placeholder: "Nhập mật khẩu WebDAV...")

            case .githubGist:
                secretRow(title: "GitHub Personal Access Token (gist)", placeholder: "ghp_... hoặc github_pat_...")
                TextField("Gist ID (để trống để tự tạo Gist riêng tư)", text: $gistId)
                    .font(.system(.subheadline, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

            case .lanWebServer:
                TextField("http://192.168.1.10:3000", text: $endpointURL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                secretRow(title: "Token bảo mật (tùy chọn)", placeholder: "Để trống nếu LAN nội bộ không đặt token")
            }

            Toggle("Hiện mật khẩu / token", isOn: $revealSecret)
                .tint(palette.accent)

            Button("Lưu cấu hình") {
                saveConfigurationAndSecret()
            }
            .fontWeight(.semibold)
            .foregroundStyle(palette.accent)
        } header: {
            Text("Thông tin kết nối (\(provider.displayName))")
        }
        .listRowBackground(palette.surface)
    }

    private var actionsSection: some View {
        Section("Thao tác đồng bộ") {
            Button {
                Task { await runConnectionTest() }
            } label: {
                HStack {
                    if isTestingConnection {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "network")
                    }
                    Text("Kiểm tra kết nối")
                }
                .foregroundStyle(palette.accent)
            }
            .disabled(isTestingConnection || manager.isSyncing)

            Button {
                Task { await runManualSync() }
            } label: {
                HStack {
                    if manager.isSyncing {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "arrow.triangle.2.circlepath")
                    }
                    Text("Đồng bộ 2 chiều ngay")
                        .fontWeight(.semibold)
                }
                .foregroundStyle(palette.accent)
            }
            .disabled(manager.isSyncing || isTestingConnection)
        }
        .listRowBackground(palette.surface)
    }

    private var statusSection: some View {
        Section("Trạng thái") {
            if let lastSyncedAt = manager.config.lastSyncedAt {
                let date = Date(timeIntervalSince1970: TimeInterval(lastSyncedAt) / 1000.0)
                LabeledContent("Lần đồng bộ cuối", value: date.formatted(date: .abbreviated, time: .shortened))
            } else {
                LabeledContent("Lần đồng bộ cuối", value: "Chưa đồng bộ")
            }

            if let feedbackMessage {
                Label(
                    feedbackMessage,
                    systemImage: feedbackIsError ? "exclamationmark.triangle.fill" : "checkmark.circle.fill"
                )
                .font(.footnote)
                .foregroundStyle(feedbackIsError ? .red : palette.accent)
            } else if let error = manager.lastSyncError, !error.isEmpty {
                Label(error, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(.red)
            } else if let message = manager.lastSyncMessage, !message.isEmpty {
                Label(message, systemImage: "checkmark.circle.fill")
                    .font(.footnote)
                    .foregroundStyle(palette.accent)
            }
        }
        .listRowBackground(palette.surface)
    }

    @ViewBuilder
    private func secretRow(title: String, placeholder: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(palette.muted)
            if revealSecret {
                TextField(placeholder, text: $secretInput)
                    .font(.system(.subheadline, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            } else {
                SecureField(placeholder, text: $secretInput)
                    .font(.system(.subheadline, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
        }
    }

    // MARK: - Helpers

    private func loadFromManager() {
        let cfg = manager.config
        provider = cfg.provider
        autoSyncEnabled = cfg.autoSyncEnabled
        endpointURL = cfg.endpointURL
        username = cfg.username
        gistId = cfg.gistId
        secretInput = manager.loadSecret(for: cfg.provider)
    }

    private func persistConfigDraft() {
        var updated = manager.config
        updated.provider = provider
        updated.autoSyncEnabled = autoSyncEnabled
        updated.endpointURL = endpointURL.trimmingCharacters(in: .whitespacesAndNewlines)
        updated.username = username.trimmingCharacters(in: .whitespacesAndNewlines)
        updated.gistId = gistId.trimmingCharacters(in: .whitespacesAndNewlines)
        manager.updateConfig(updated)
    }

    private func saveConfigurationAndSecret() {
        persistConfigDraft()
        do {
            try manager.saveSecret(secretInput, for: provider)
            feedbackIsError = false
            feedbackMessage = "Đã lưu cấu hình đồng bộ và mật khẩu vào Keychain."
        } catch {
            feedbackIsError = true
            feedbackMessage = "Lỗi lưu Keychain: \(error.localizedDescription)"
        }
    }

    private func runConnectionTest() async {
        saveConfigurationAndSecret()
        isTestingConnection = true
        defer { isTestingConnection = false }

        do {
            let result = try await manager.testConnection()
            feedbackIsError = false
            feedbackMessage = result
        } catch {
            feedbackIsError = true
            feedbackMessage = error.localizedDescription
        }
    }

    private func runManualSync() async {
        saveConfigurationAndSecret()
        await manager.syncNow()
        if let err = manager.lastSyncError {
            feedbackIsError = true
            feedbackMessage = err
        } else {
            await environment.themeManager.load(from: environment.libraryStore)
            await environment.refreshLibrary()
            await environment.syncWidgetSnapshot()
            gistId = manager.config.gistId
            feedbackIsError = false
            feedbackMessage = manager.lastSyncMessage ?? "Đã đồng bộ thành công."
        }
    }
}
