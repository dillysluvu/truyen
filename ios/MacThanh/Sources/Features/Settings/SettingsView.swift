import SwiftUI

public struct SettingsView: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager

    @State private var geminiKeyInput: String = ""
    @State private var azureKeyInput: String = ""
    @State private var azureRegionInput: String = "southeastasia"
    @State private var personalServerInput: String = ""
    @State private var revealSecrets: Bool = false

    @State private var cacheBytes: Int = 0
    @State private var cacheEntries: Int = 0
    @State private var isClearingCache: Bool = false

    @State private var showSyncCodeSheet: Bool = false
    @State private var showBackupSheet: Bool = false
    @State private var statusBanner: String?

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    public var body: some View {
        Form {
            keychainSecretsSection
            syncAndBackupSection
            lanBonjourSyncSection
            pronunciationSection
            ttsCacheSection

            if let statusBanner {
                Section {
                    Label(statusBanner, systemImage: "checkmark.circle.fill")
                        .foregroundStyle(palette.accent)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(palette.bg)
        .navigationTitle("Cài Đặt")
        .navigationBarTitleDisplayMode(.large)
        .task {
            await loadSecretsAndCacheStats()
        }
        .sheet(isPresented: $showSyncCodeSheet) {
            SyncCodeSheet()
                .environment(environment)
                .environment(themeManager)
        }
        .sheet(isPresented: $showBackupSheet) {
            BackupSheet()
                .environment(environment)
                .environment(themeManager)
        }
    }

    // MARK: - Keychain API Keys & Personal Server

    private var keychainSecretsSection: some View {
        Section {
            Toggle("Hiện khóa API", isOn: $revealSecrets)
                .tint(palette.accent)

            secretFieldRow(title: "Gemini API Key", text: $geminiKeyInput, placeholder: "AIza...")
            secretFieldRow(title: "Azure Speech Key", text: $azureKeyInput, placeholder: "Tùy chọn...")

            HStack {
                Text("Azure Region")
                Spacer()
                TextField("southeastasia", text: $azureRegionInput)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .foregroundStyle(palette.muted)
            }

            HStack {
                Text("Personal Server")
                Spacer()
                TextField("https://tts.example.com", text: $personalServerInput)
                    .multilineTextAlignment(.trailing)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .foregroundStyle(palette.muted)
            }

            HStack {
                Button("Lưu vào Keychain") {
                    saveSecrets()
                }
                .foregroundStyle(palette.accent)
                .fontWeight(.semibold)

                Spacer()

                Button("Xóa khóa", role: .destructive) {
                    clearSecrets()
                }
            }
        } header: {
            Text("Khóa API & Máy chủ cá nhân (iOS Keychain)")
        } footer: {
            Text("Khóa được lưu an toàn bằng Security Keychain (AfterFirstUnlockThisDeviceOnly), không bao giờ xuất vào Sync Code hay JSON Backup.")
        }
        .listRowBackground(palette.surface)
    }

    @ViewBuilder
    private func secretFieldRow(title: String, text: Binding<String>, placeholder: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(palette.muted)
            if revealSecrets {
                TextField(placeholder, text: text)
                    .font(.system(.subheadline, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            } else {
                SecureField(placeholder, text: text)
                    .font(.system(.subheadline, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
        }
    }

    // MARK: - Sync & Backup

    private var syncAndBackupSection: some View {
        Section("Đồng bộ & Sao lưu") {
            Button {
                showSyncCodeSheet = true
            } label: {
                Label("Mã đồng bộ (TRUYENAM1 / QR)", systemImage: "qrcode")
                    .foregroundStyle(palette.text)
            }

            Button {
                showBackupSheet = true
            } label: {
                Label("Sao lưu & Khôi phục JSON (v1)", systemImage: "externaldrive.badge.icloud")
                    .foregroundStyle(palette.text)
            }
        }
        .listRowBackground(palette.surface)
    }

    // MARK: - Bonjour LAN Sync

    private var lanBonjourSyncSection: some View {
        let lan = environment.bonjourSync

        return Section {
            HStack {
                Label("Trạng thái LAN", systemImage: "antenna.radiowaves.left.and.right")
                Spacer()
                Text(lan.isAdvertising || lan.isBrowsing ? "Đang hoạt động" : "Tắt")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(lan.isAdvertising || lan.isBrowsing ? palette.accent : palette.muted)
            }

            HStack(spacing: 12) {
                Button(lan.isAdvertising ? "Ngừng phát LAN" : "Phát thiết bị này") {
                    if lan.isAdvertising {
                        lan.stopAdvertising()
                    } else {
                        lan.startAdvertising(store: environment.libraryStore, settings: themeManager.settings)
                    }
                }
                .foregroundStyle(palette.accent)

                Spacer()

                Button(lan.isBrowsing ? "Dừng tìm" : "Tìm thiết bị gần") {
                    if lan.isBrowsing {
                        lan.stopBrowsing()
                    } else {
                        lan.startBrowsing()
                    }
                }
                .foregroundStyle(palette.accent)
            }

            if !lan.discoveredPeers.isEmpty {
                ForEach(lan.discoveredPeers) { peer in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(peer.name)
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(palette.text)
                            Text("Đồng bộ tiến độ & dấu trang")
                                .font(.caption2)
                                .foregroundStyle(palette.muted)
                        }
                        Spacer()
                        Button("Đồng bộ") {
                            Task {
                                await lan.sync(
                                    with: peer,
                                    store: environment.libraryStore,
                                    settings: themeManager.settings
                                )
                                await environment.themeManager.load(from: environment.libraryStore)
                                await environment.refreshLibrary()
                                await environment.syncWidgetSnapshot()
                            }
                        }
                        .buttonStyle(.bordered)
                        .tint(palette.accent)
                    }
                }
            } else if lan.isBrowsing {
                Text("Đang tìm thiết bị Mặc Thanh cùng Wi-Fi (_macthanh-sync._tcp)...")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            }

            if let message = lan.statusMessage, !message.isEmpty {
                Text(message)
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            }
        } header: {
            Text("Đồng bộ Wi-Fi nội bộ (Bonjour)")
        }
        .listRowBackground(palette.surface)
    }

    // MARK: - Pronunciation Rules

    private var pronunciationSection: some View {
        Section("Phát âm & Từ điển đọc") {
            NavigationLink {
                PronunciationRulesView(
                    store: environment.libraryStore,
                    palette: palette,
                    pronunciationApplier: environment.pronunciationProcessor
                )
                .navigationTitle("Quy tắc phát âm")
                .navigationBarTitleDisplayMode(.inline)
            } label: {
                Label("Quy tắc phát âm Hán-Việt / Tên riêng", systemImage: "text.word.spacing")
                    .foregroundStyle(palette.text)
            }
        }
        .listRowBackground(palette.surface)
    }

    // MARK: - TTS Disk Cache

    private var ttsCacheSection: some View {
        Section {
            LabeledContent("Dung lượng đã lưu", value: formattedCacheSize)
            LabeledContent("Số tệp âm thanh", value: "\(cacheEntries)")

            Button(role: .destructive) {
                Task { await clearTTSCache() }
            } label: {
                HStack {
                    if isClearingCache { ProgressView().controlSize(.small) }
                    Text("Xóa bộ nhớ đệm âm thanh TTS")
                }
            }
            .disabled(isClearingCache || cacheBytes == 0)
        } header: {
            Text("Bộ nhớ đệm âm thanh (Caches/TTSAudio)")
        } footer: {
            Text("Tự động giới hạn tối đa 250 MB theo thuật toán LRU.")
        }
        .listRowBackground(palette.surface)
    }

    // MARK: - Helpers

    private var formattedCacheSize: String {
        let formatter = ByteCountFormatter()
        formatter.allowedUnits = [.useKB, .useMB]
        formatter.countStyle = .file
        return formatter.string(fromByteCount: Int64(cacheBytes))
    }

    private func loadSecretsAndCacheStats() async {
        geminiKeyInput = (try? environment.keychain.loadSecret(forKey: MacThanhKeychainKeys.geminiApiKey)) ?? ""
        azureKeyInput = (try? environment.keychain.loadSecret(forKey: MacThanhKeychainKeys.azureSpeechKey)) ?? ""
        let savedRegion = (try? environment.keychain.loadSecret(forKey: MacThanhKeychainKeys.azureSpeechRegion)) ?? ""
        azureRegionInput = savedRegion.isEmpty ? "southeastasia" : savedRegion
        personalServerInput = (try? environment.keychain.loadSecret(forKey: MacThanhKeychainKeys.personalServerURL)) ?? ""

        cacheBytes = await environment.ttsCache.totalBytes()
        cacheEntries = await environment.ttsCache.entryCount()
    }

    private func saveSecrets() {
        do {
            try saveOrDeleteSecret(geminiKeyInput, key: MacThanhKeychainKeys.geminiApiKey)
            try saveOrDeleteSecret(azureKeyInput, key: MacThanhKeychainKeys.azureSpeechKey)
            try saveOrDeleteSecret(azureRegionInput, key: MacThanhKeychainKeys.azureSpeechRegion)
            try saveOrDeleteSecret(personalServerInput, key: MacThanhKeychainKeys.personalServerURL)
            let trimmedServer = personalServerInput.trimmingCharacters(in: .whitespacesAndNewlines)
            environment.ttsController.setCustomServerBaseURL(URL(string: trimmedServer))
            statusBanner = "Đã lưu khóa API vào iOS Keychain."
        } catch {
            statusBanner = "Lỗi Keychain: \(error.localizedDescription)"
        }
    }

    private func clearSecrets() {
        do {
            try environment.keychain.deleteSecret(forKey: MacThanhKeychainKeys.geminiApiKey)
            try environment.keychain.deleteSecret(forKey: MacThanhKeychainKeys.azureSpeechKey)
            try environment.keychain.deleteSecret(forKey: MacThanhKeychainKeys.azureSpeechRegion)
            try environment.keychain.deleteSecret(forKey: MacThanhKeychainKeys.personalServerURL)
            environment.ttsController.setCustomServerBaseURL(nil)
            geminiKeyInput = ""
            azureKeyInput = ""
            azureRegionInput = "southeastasia"
            personalServerInput = ""
            statusBanner = "Đã xóa toàn bộ khóa API khỏi Keychain."
        } catch {
            statusBanner = "Không thể xóa Keychain: \(error.localizedDescription)"
        }
    }

    private func saveOrDeleteSecret(_ raw: String, key: String) throws {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            try environment.keychain.deleteSecret(forKey: key)
        } else {
            try environment.keychain.saveSecret(trimmed, forKey: key)
        }
    }

    private func clearTTSCache() async {
        isClearingCache = true
        defer { isClearingCache = false }
        try? await environment.ttsCache.clearAll()
        cacheBytes = await environment.ttsCache.totalBytes()
        cacheEntries = await environment.ttsCache.entryCount()
        statusBanner = "Đã dọn sạch bộ nhớ đệm âm thanh TTS."
    }
}
