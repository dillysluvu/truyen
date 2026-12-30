import SwiftUI
import UIKit

public struct SettingsView: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController

    @AppStorage("macthanh.reader.brightnessGestureEnabled") private var brightnessGestureEnabled: Bool = true
    @AppStorage("macthanh.reader.volumePageTurnEnabled") private var volumePageTurnEnabled: Bool = false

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

    private var hasGeminiKey: Bool {
        !geminiKeyInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var hasAzureKey: Bool {
        !azureKeyInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    public var body: some View {
        Form {
            brandHeaderSection
            themeSelectorSection
            voiceSelectorSection
            readingErgonomicsSection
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
                .listRowBackground(palette.surface)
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

    // MARK: - Brand Header & Theme Swatches

    private var appVersionLabel: String {
        let info = Bundle.main.infoDictionary
        let shortVersion = (info?["CFBundleShortVersionString"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let buildNumber = (info?["CFBundleVersion"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let commit = (info?["MacThanhBuildCommit"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)

        let versionStr = (shortVersion?.isEmpty == false) ? shortVersion! : "1.3.3"
        let buildStr = (buildNumber?.isEmpty == false) ? buildNumber! : "12"

        var variant = "Sideload"
        if let plugInsPath = Bundle.main.builtInPlugInsPath,
           let items = try? FileManager.default.contentsOfDirectory(atPath: plugInsPath),
           items.contains(where: { $0.hasSuffix(".appex") }) {
            variant = "Full"
        }

        if let commit, !commit.isEmpty {
            return "v\(versionStr) (Build \(buildStr) · \(variant) · \(commit))"
        }
        return "v\(versionStr) (Build \(buildStr) · \(variant))"
    }

    private var brandHeaderSection: some View {
        Section {
            HStack(spacing: 14) {
                MacThanhLogoView(size: 52)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Mặc Thanh iOS")
                        .font(FontRegistrar.font(for: .literata, size: 18, weight: .bold))
                        .foregroundStyle(palette.text)
                    Text("Thư Các Hiện Đại · Đọc truyện & Sách nói AI tiếng Việt")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                    Text(appVersionLabel)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(palette.accent)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(palette.accentSoft, in: Capsule())
                }
                Spacer()
            }
            .padding(.vertical, 4)
        }
        .listRowBackground(palette.surfaceElevated)
    }

    private var voiceSelectorSection: some View {
        let activeVoice = VietnameseNeuralVoices.voice(for: themeManager.settings.tts.voiceId)
        return Section("Giọng đọc AI tiếng Việt") {
            NavigationLink {
                VoicePickerScreen()
                    .environment(environment)
                    .environment(themeManager)
                    .environment(ttsController)
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "waveform.circle.fill")
                        .font(.title2)
                        .foregroundStyle(palette.accent)
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(activeVoice.name)
                                .font(FontRegistrar.font(for: .beVietnamPro, size: 15, weight: .semibold))
                                .foregroundStyle(palette.text)
                            if let badge = activeVoice.badge {
                                Text(badge)
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.accent)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(palette.accentSoft, in: Capsule())
                            }
                        }
                        Text("Tìm kiếm, lọc nhanh, yêu thích ★ và nghe thử trực tiếp")
                            .font(.caption)
                            .foregroundStyle(palette.muted)
                    }
                }
                .padding(.vertical, 2)
            }
        }
        .listRowBackground(palette.surface)
    }

    private var themeSelectorSection: some View {
        Section("Bảng màu đọc Thư Các Hiện Đại (\(ThemeTokens.allPalettes.count) màu)") {
            VStack(alignment: .leading, spacing: 10) {
                settingsThemeRow(title: "Tối dịu mắt", items: ThemeTokens.darkPalettes)
                settingsThemeRow(title: "Sáng dịu mắt", items: ThemeTokens.lightPalettes)
            }
            .padding(.vertical, 4)
        }
        .listRowBackground(palette.surface)
    }

    @ViewBuilder
    private func settingsThemeRow(title: String, items: [ReaderThemePalette]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.muted)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(items) { item in
                        let isSelected = item.id == themeManager.settings.theme.rawValue
                        Button {
                            guard let themeId = ReaderThemeId(rawValue: item.id) else { return }
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            themeManager.update(persistTo: environment.libraryStore, debounceMilliseconds: 0) {
                                $0.theme = themeId
                            }
                            Task { await environment.syncWidgetSnapshot() }
                        } label: {
                            VStack(spacing: 6) {
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .fill(item.bg)
                                    .frame(width: 68, height: 50)
                                    .overlay(
                                        Text("Aa")
                                            .font(FontRegistrar.font(for: themeManager.settings.fontFamily, size: 17, weight: .semibold))
                                            .foregroundStyle(item.text)
                                    )
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            .strokeBorder(
                                                isSelected ? item.accent : item.border,
                                                lineWidth: isSelected ? 2.5 : 1
                                            )
                                    )
                                Text(item.label)
                                    .font(.caption2.weight(isSelected ? .bold : .regular))
                                    .foregroundStyle(isSelected ? palette.accent : palette.text)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private var readingErgonomicsSection: some View {
        Section("Trải nghiệm đọc & Điều khiển") {
            Toggle("Vuốt dọc cạnh trái chỉnh độ sáng", isOn: $brightnessGestureEnabled)
                .tint(palette.accent)

            Toggle("Nút âm lượng cuộn đoạn (tùy chọn)", isOn: $volumePageTurnEnabled)
                .tint(palette.accent)

            Toggle("Giữ màn hình sáng khi đọc", isOn: Binding(
                get: { themeManager.settings.tts.keepAwake },
                set: { val in
                    themeManager.update(persistTo: environment.libraryStore) {
                        $0.tts.keepAwake = val
                    }
                }
            ))
            .tint(palette.accent)
        }
        .listRowBackground(palette.surface)
    }

    // MARK: - Keychain API Keys & Personal Server

    private var keychainSecretsSection: some View {
        Section {
            Toggle("Hiện khóa API", isOn: $revealSecrets)
                .tint(palette.accent)

            secretFieldRow(
                title: "Gemini API Key",
                isConfigured: hasGeminiKey,
                text: $geminiKeyInput,
                placeholder: "AIza..."
            )
            secretFieldRow(
                title: "Azure Speech Key",
                isConfigured: hasAzureKey,
                text: $azureKeyInput,
                placeholder: "Tùy chọn..."
            )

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
            Text("• Nữ Bắc · Trầm Ấm (tiktok-huong), Nam Nam, Nam Bắc và Nữ · Tải Nhanh hoạt động miễn phí ngay lập tức giống hệt Mặc Thanh Web.\n• Hai giọng Tự Nhiên AI (Nữ Bắc / Nam Bắc · Tự Nhiên AI) dùng Gemini Studio TTS, cần Gemini API Key miễn phí hoặc URL máy chủ Mặc Thanh Web cá nhân.\n• Khóa được lưu an toàn bằng Security Keychain (AfterFirstUnlockThisDeviceOnly), không bao giờ xuất vào Sync Code hay JSON Backup.")
        }
        .listRowBackground(palette.surface)
    }

    @ViewBuilder
    private func secretFieldRow(
        title: String,
        isConfigured: Bool,
        text: Binding<String>,
        placeholder: String
    ) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(title)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(palette.muted)
                Spacer()
                Text(isConfigured ? "Đã cấu hình" : "Chưa có")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(isConfigured ? palette.accent : palette.muted)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(
                        isConfigured ? palette.accentSoft : palette.surfaceElevated,
                        in: Capsule()
                    )
            }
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

    // MARK: - Sync, Backup & Offline Voices

    private var syncAndBackupSection: some View {
        Section("Đồng bộ, Sao lưu & Offline") {
            NavigationLink {
                CloudSyncSettingsView()
                    .environment(environment)
                    .environment(themeManager)
            } label: {
                HStack {
                    Label("Đồng bộ Đám mây / LAN tự động", systemImage: "icloud.and.arrow.up")
                        .foregroundStyle(palette.text)
                    Spacer()
                    if environment.cloudSyncManager.config.provider != .none {
                        Text(environment.cloudSyncManager.config.provider.displayName)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.accent)
                    }
                }
            }

            NavigationLink {
                OfflineVoicesView()
                    .environment(environment)
                    .environment(themeManager)
            } label: {
                Label("Giọng đọc & Kho âm thanh Offline", systemImage: "arrow.down.circle")
                    .foregroundStyle(palette.text)
            }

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
