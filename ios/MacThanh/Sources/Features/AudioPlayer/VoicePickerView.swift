import SwiftUI
import UIKit

public enum VoiceQuickFilter: String, CaseIterable, Identifiable, Sendable {
    case all = "Tất cả"
    case favorites = "Yêu thích"
    case nativeVN = "Thuần Việt"
    case female = "Nữ"
    case male = "Nam"
    case ai = "AI Studio"

    public var id: String { rawValue }
}

public enum VoicePickerCatalogLogic: Sendable {
    public static let favoritesDefaultsKey = "macthanh.tts.favoriteVoiceIds"

    public static func loadFavoriteIds(from defaults: UserDefaults = .standard) -> Set<String> {
        Set(defaults.stringArray(forKey: favoritesDefaultsKey) ?? [])
    }

    public static func saveFavoriteIds(_ ids: Set<String>, to defaults: UserDefaults = .standard) {
        defaults.set(Array(ids).sorted(), forKey: favoritesDefaultsKey)
    }

    public static func toggleFavorite(_ voiceId: String, in current: Set<String>) -> Set<String> {
        var next = current
        if next.contains(voiceId) {
            next.remove(voiceId)
        } else {
            next.insert(voiceId)
        }
        return next
    }

    public static func normalizedSearchText(_ text: String) -> String {
        text
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "đ", with: "d")
            .replacingOccurrences(of: "Đ", with: "D")
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "vi_VN"))
    }

    public static func filterAndSort(
        voices: [TTSVoiceOption],
        query: String,
        filter: VoiceQuickFilter,
        favoriteIds: Set<String>
    ) -> [TTSVoiceOption] {
        let normalizedQuery = normalizedSearchText(query)

        let filtered = voices.filter { voice in
            let matchesFilter: Bool
            switch filter {
            case .all:
                matchesFilter = true
            case .favorites:
                matchesFilter = favoriteIds.contains(voice.id)
            case .nativeVN:
                matchesFilter = voice.nativeVietnamese
            case .female:
                matchesFilter = voice.gender == .female
            case .male:
                matchesFilter = voice.gender == .male
            case .ai:
                matchesFilter = voice.engine == .gemini
            }

            guard matchesFilter else { return false }
            guard !normalizedQuery.isEmpty else { return true }

            let haystack = normalizedSearchText(
                "\(voice.name) \(voice.description) \(voice.badge ?? "") \(voice.id)"
            )
            return haystack.contains(normalizedQuery)
        }

        let favs = filtered.filter { favoriteIds.contains($0.id) }
        let rest = filtered.filter { !favoriteIds.contains($0.id) }
        return favs + rest
    }
}

public struct VoicePickerContent: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController

    @State private var searchText: String = ""
    @State private var voiceFilter: VoiceQuickFilter = .all
    @State private var favoriteIds: Set<String> = VoicePickerCatalogLogic.loadFavoriteIds()

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var ttsSettings: TTSSettings {
        themeManager.settings.tts
    }

    private var filteredVoices: [TTSVoiceOption] {
        VoicePickerCatalogLogic.filterAndSort(
            voices: VietnameseNeuralVoices.all,
            query: searchText,
            filter: voiceFilter,
            favoriteIds: favoriteIds
        )
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            headerRow
            searchField
            filterPillsRow

            if let previewError = ttsController.previewErrorMessage, !previewError.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                    Text(previewError)
                        .font(.caption)
                        .foregroundStyle(.red)
                }
                .padding(9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.red.opacity(0.10), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            if filteredVoices.isEmpty {
                emptyStateView
            } else {
                voiceRowsList
            }
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
        .onDisappear {
            ttsController.stopVoicePreview()
        }
    }

    private var headerRow: some View {
        HStack(spacing: 8) {
            Text("Giọng đọc AI tiếng Việt (\(VietnameseNeuralVoices.all.count) giọng)")
                .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .semibold))
                .foregroundStyle(palette.muted)

            Spacer()

            if !ttsController.activeEngineLabel.isEmpty {
                HStack(spacing: 4) {
                    Circle()
                        .fill(palette.accent)
                        .frame(width: 6, height: 6)
                    Text(ttsController.activeEngineLabel)
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 11, weight: .semibold))
                }
                .foregroundStyle(palette.accent)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(palette.accentSoft, in: Capsule())
            }
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline)
                .foregroundStyle(palette.muted)

            TextField("Tìm giọng đọc (Nữ Bắc, Nam, AI...)", text: $searchText)
                .font(FontRegistrar.font(for: .beVietnamPro, size: 13))
                .foregroundStyle(palette.text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()

            if !searchText.isEmpty {
                Button {
                    searchText = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.subheadline)
                        .foregroundStyle(palette.muted)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Xóa tìm kiếm giọng đọc")
            }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 8)
        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    private var filterPillsRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(VoiceQuickFilter.allCases) { filter in
                    let active = voiceFilter == filter
                    let title: String = {
                        if filter == .favorites {
                            return favoriteIds.isEmpty ? "Yêu thích ★" : "Yêu thích ★ (\(favoriteIds.count))"
                        }
                        return filter.rawValue
                    }()

                    Button {
                        voiceFilter = filter
                    } label: {
                        Text(title)
                            .font(.caption.weight(active ? .bold : .medium))
                            .foregroundStyle(active ? palette.onAccent : palette.muted)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(
                                active ? palette.accent : palette.surfaceElevated,
                                in: Capsule()
                            )
                            .overlay(
                                Capsule()
                                    .strokeBorder(active ? palette.accent : palette.border, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var emptyStateView: some View {
        VStack(spacing: 8) {
            Text(
                voiceFilter == .favorites && favoriteIds.isEmpty
                    ? "Chưa có giọng yêu thích nào. Chạm biểu tượng ★ để ghim giọng lên đầu."
                    : "Không tìm thấy giọng đọc phù hợp với bộ lọc hiện tại."
            )
            .font(.caption)
            .foregroundStyle(palette.muted)
            .multilineTextAlignment(.center)

            Button("Xóa bộ lọc") {
                searchText = ""
                voiceFilter = .all
            }
            .font(.caption.weight(.semibold))
            .foregroundStyle(palette.accent)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(palette.accentSoft, in: Capsule())
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 18)
    }

    private var voiceRowsList: some View {
        VStack(spacing: 8) {
            ForEach(filteredVoices) { voice in
                voiceRow(voice)
            }
        }
    }

    @ViewBuilder
    private func voiceRow(_ voice: TTSVoiceOption) -> some View {
        let isSelected = ttsSettings.voiceId == voice.id
        let isFavorite = favoriteIds.contains(voice.id)
        let isPreviewing = ttsController.previewingVoiceId == voice.id
        let isLoadingPreview = isPreviewing && ttsController.isPreviewLoading

        HStack(alignment: .center, spacing: 8) {
            Button {
                selectVoice(voice)
            } label: {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(isSelected ? palette.accent : palette.muted)
                        .padding(.top, 2)

                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(voice.name)
                                .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                                .foregroundStyle(palette.text)

                            if let badge = voice.badge {
                                Text(badge)
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.accent)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(palette.accentSoft, in: Capsule())
                            }
                        }

                        Text(voice.description)
                            .font(.caption)
                            .foregroundStyle(palette.muted)
                            .multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            HStack(spacing: 6) {
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    ttsController.previewVoice(voice)
                } label: {
                    Group {
                        if isLoadingPreview {
                            ProgressView()
                                .controlSize(.small)
                                .tint(palette.accent)
                        } else {
                            Image(systemName: isPreviewing ? "stop.circle.fill" : "play.circle.fill")
                                .font(.title3)
                                .foregroundStyle(isPreviewing ? palette.accent : palette.text)
                        }
                    }
                    .frame(width: 30, height: 30)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Nghe thử \(voice.name)")

                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    let updated = VoicePickerCatalogLogic.toggleFavorite(voice.id, in: favoriteIds)
                    favoriteIds = updated
                    VoicePickerCatalogLogic.saveFavoriteIds(updated)
                } label: {
                    Image(systemName: isFavorite ? "star.fill" : "star")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(isFavorite ? palette.accent : palette.muted)
                        .frame(width: 28, height: 30)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Yêu thích \(voice.name)")
            }
        }
        .padding(11)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(isSelected ? palette.accentSoft : palette.surfaceElevated)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(isSelected ? palette.accent.opacity(0.45) : palette.border, lineWidth: 1)
        )
    }

    private func selectVoice(_ voice: TTSVoiceOption) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        themeManager.update(persistTo: environment.libraryStore) { settings in
            settings.tts.voiceId = voice.id
            settings.tts.pitch = voice.engine == .edge ? settings.tts.pitch : 0
        }
        Task {
            await environment.ttsController.updateSettings(themeManager.settings.tts)
            await environment.syncWidgetSnapshot()
        }
    }
}

public struct VoicePickerScreen: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VoicePickerContent()

                Text("• Các giọng Nữ Bắc (Trầm Ấm, Sáng Rõ), Nam Nam, Nam Bắc và giọng Tải Nhanh/Biểu Cảm hoạt động miễn phí không giới hạn.\n• Hai giọng Tự Nhiên AI dùng Gemini Studio TTS (cần Gemini API Key hoặc Personal Server trong Cài Đặt).")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                    .padding(.horizontal, 4)
            }
            .padding(16)
        }
        .background(palette.bg.ignoresSafeArea())
        .navigationTitle("Giọng đọc AI")
        .navigationBarTitleDisplayMode(.inline)
        .onDisappear {
            ttsController.stopVoicePreview()
        }
    }
}
