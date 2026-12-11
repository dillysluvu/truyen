import AVFoundation
import SwiftUI
import UIKit

public struct OfflineVoicesView: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager

    @State private var vaultSummaries: [(novelId: String, bytes: Int64, fileCount: Int)] = []
    @State private var isLoadingVault: Bool = false
    @State private var confirmDeleteAllVault: Bool = false
    @State private var statusBanner: String?

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var voiceManager: OfflineVoicePackManager {
        environment.offlineVoiceManager
    }

    public var body: some View {
        Form {
            appleSystemVoicesSection
            piperPacksSection
            offlineVaultSection

            if let error = voiceManager.errorMessage, !error.isEmpty {
                Section {
                    Label(error, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                }
                .listRowBackground(palette.surface)
            }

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
        .navigationTitle("Giọng & Kho Offline")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            voiceManager.refreshSystemVoices()
            voiceManager.refreshPackStates()
            await reloadVaultSummaries()
        }
        .confirmationDialog(
            "Xóa toàn bộ Kho âm thanh Offline?",
            isPresented: $confirmDeleteAllVault,
            titleVisibility: .visible
        ) {
            Button("Xóa tất cả", role: .destructive) {
                Task { await clearAllVault() }
            }
            Button("Hủy", role: .cancel) {}
        } message: {
            Text("Các chương đã tải vĩnh viễn sẽ bị xóa khỏi thiết bị.")
        }
    }

    // MARK: - Apple System Voices

    private var appleSystemVoicesSection: some View {
        Section {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Chất lượng giọng iOS hiện tại")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.text)
                    Text(voiceManager.bestSystemVoiceName)
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                }
                Spacer()
                qualityBadge(for: voiceManager.systemQualityTier)
            }

            if !voiceManager.installedSystemVoices.isEmpty {
                ForEach(voiceManager.installedSystemVoices, id: \.identifier) { voice in
                    HStack {
                        Text(voice.name)
                            .font(.subheadline)
                            .foregroundStyle(palette.text)
                        Spacer()
                        Text(tierLabel(for: voice.quality))
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.muted)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                Label("Cách nâng cấp giọng Tiếng Việt (miễn phí từ Apple)", systemImage: "lightbulb.fill")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.accent)
                Text("Mở Cài đặt iOS → Trợ năng → Nội dung được đọc → Giọng nói → Tiếng Việt → tải giọng Chất lượng Nâng cao / Cao cấp (Linh / An / Lân).")
                    .font(.caption)
                    .foregroundStyle(palette.muted)

                if let settingsURL = URL(string: UIApplication.openSettingsURLString) {
                    Link(destination: settingsURL) {
                        Label("Mở Cài đặt iOS", systemImage: "arrow.up.forward.app")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accent)
                    }
                    .padding(.top, 2)
                }
            }
            .padding(.vertical, 4)

            Button {
                voiceManager.refreshSystemVoices()
                statusBanner = "Đã làm mới danh sách giọng iOS."
            } label: {
                Label("Kiểm tra lại giọng iOS", systemImage: "arrow.clockwise")
                    .foregroundStyle(palette.accent)
            }
        } header: {
            Text("Giọng đọc Apple Offline (AVSpeech)")
        }
        .listRowBackground(palette.surface)
    }

    // MARK: - Piper ONNX Neural Packs

    private var piperPacksSection: some View {
        Section {
            ForEach(voiceManager.packs) { pack in
                let progress = voiceManager.downloadProgressByPackId[pack.id]
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(pack.name)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(palette.text)
                            Text(pack.description)
                                .font(.caption)
                                .foregroundStyle(palette.muted)
                            Text(String(format: "Dung lượng: %.1f MB", pack.sizeMB))
                                .font(.caption2)
                                .foregroundStyle(palette.muted)
                        }

                        Spacer(minLength: 10)

                        if pack.isInstalled {
                            Button("Xóa", role: .destructive) {
                                voiceManager.deletePack(packId: pack.id)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        } else if progress != nil {
                            Button("Hủy") {
                                voiceManager.cancelDownload(packId: pack.id)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        } else {
                            Button("Tải về") {
                                voiceManager.downloadPack(pack)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(palette.accent)
                            .controlSize(.small)
                        }
                    }

                    if let progress {
                        VStack(alignment: .leading, spacing: 4) {
                            ProgressView(value: progress)
                                .tint(palette.accent)
                            Text("Đang tải mô hình neural... \(Int((progress * 100).rounded()))%")
                                .font(.caption2)
                                .foregroundStyle(palette.muted)
                        }
                    } else if pack.isInstalled {
                        Label("Đã cài đặt sẵn sàng", systemImage: "checkmark.circle.fill")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.accent)
                    }
                }
                .padding(.vertical, 4)
            }
        } header: {
            Text("Gói giọng Neural Piper (.onnx)")
        } footer: {
            Text("Tổng dung lượng gói Piper đã cài: \(formattedBytes(voiceManager.totalInstalledBytes)).")
        }
        .listRowBackground(palette.surface)
    }

    // MARK: - Per-Novel Offline Audio Vault

    private var offlineVaultSection: some View {
        Section {
            if isLoadingVault {
                ProgressView("Đang tính dung lượng kho Offline...")
            } else if vaultSummaries.isEmpty {
                Text("Chưa có chương nào được tải nghe Offline vĩnh viễn. Mở Trình phát âm thanh để tải sẵn 10/30/50 chương.")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            } else {
                ForEach(vaultSummaries, id: \.novelId) { summary in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(novelTitle(for: summary.novelId))
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(palette.text)
                            Text("\(summary.fileCount) tệp · \(formattedBytes(summary.bytes))")
                                .font(.caption2)
                                .foregroundStyle(palette.muted)
                        }
                        Spacer()
                        Button(role: .destructive) {
                            Task { await deleteVault(for: summary.novelId) }
                        } label: {
                            Image(systemName: "trash")
                        }
                        .buttonStyle(.borderless)
                    }
                }

                Button("Xóa toàn bộ kho Offline", role: .destructive) {
                    confirmDeleteAllVault = true
                }
            }
        } header: {
            Text("Kho âm thanh Offline vĩnh viễn")
        } footer: {
            Text("Lưu riêng trong Application Support/OfflineAudio và không bị tự động xóa bởi bộ nhớ đệm LRU.")
        }
        .listRowBackground(palette.surface)
    }

    // MARK: - Helpers

    private func qualityBadge(for tier: OfflineVoiceQualityTier) -> some View {
        let label: String
        let color: Color
        switch tier {
        case .premium:
            label = "Cao cấp (Premium)"
            color = palette.accent
        case .enhanced:
            label = "Nâng cao (Enhanced)"
            color = palette.accent
        case .standard:
            label = "Cơ bản (Standard)"
            color = palette.muted
        case .unavailable:
            label = "Chưa có giọng Việt"
            color = .red
        }

        return Text(label)
            .font(.caption2.weight(.bold))
            .foregroundStyle(color)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(color.opacity(0.14), in: Capsule())
    }

    private func tierLabel(for quality: AVSpeechSynthesisVoiceQuality) -> String {
        switch quality {
        case .premium: return "Cao cấp"
        case .enhanced: return "Nâng cao"
        case .default: return "Cơ bản"
        @unknown default: return "Cơ bản"
        }
    }

    private func novelTitle(for novelId: String) -> String {
        environment.novels.first(where: { $0.id == novelId })?.title ?? novelId
    }

    private func formattedBytes(_ bytes: Int64) -> String {
        let formatter = ByteCountFormatter()
        formatter.allowedUnits = [.useKB, .useMB, .useGB]
        formatter.countStyle = .file
        return formatter.string(fromByteCount: bytes)
    }

    private func reloadVaultSummaries() async {
        isLoadingVault = true
        defer { isLoadingVault = false }
        vaultSummaries = await environment.offlineVault.storageSummaries()
    }

    private func deleteVault(for novelId: String) async {
        try? await environment.offlineVault.deleteOfflineAudio(for: novelId)
        await reloadVaultSummaries()
        statusBanner = "Đã xóa âm thanh Offline của truyện."
    }

    private func clearAllVault() async {
        try? await environment.offlineVault.deleteAll()
        await reloadVaultSummaries()
        statusBanner = "Đã dọn sạch toàn bộ Kho âm thanh Offline."
    }
}
