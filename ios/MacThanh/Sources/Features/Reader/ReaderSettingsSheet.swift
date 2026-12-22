import SwiftUI
import UIKit

public struct ReaderSettingsSheet: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(\.dismiss) private var dismiss

    @Binding public var touchToListenEnabled: Bool
    @Binding public var volumePageTurnEnabled: Bool
    @Binding public var brightnessGestureEnabled: Bool

    public init(
        touchToListenEnabled: Binding<Bool>,
        volumePageTurnEnabled: Binding<Bool>,
        brightnessGestureEnabled: Binding<Bool> = .constant(true)
    ) {
        self._touchToListenEnabled = touchToListenEnabled
        self._volumePageTurnEnabled = volumePageTurnEnabled
        self._brightnessGestureEnabled = brightnessGestureEnabled
    }

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var settings: ReaderSettings {
        themeManager.settings
    }

    public var body: some View {
        NavigationStack {
            Form {
                themeSection
                typographySection
                eyeCareSection
                readingBehaviorSection
            }
            .scrollContentBackground(.hidden)
            .background(palette.bg)
            .navigationTitle("Giao diện đọc")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
            }
        }
    }

    private var themeSection: some View {
        Section("Bảng màu Thư Các Hiện Đại (\(ThemeTokens.allPalettes.count) màu)") {
            VStack(alignment: .leading, spacing: 10) {
                themeRow(title: "Tối dịu mắt", items: ThemeTokens.darkPalettes)
                themeRow(title: "Sáng dịu mắt", items: ThemeTokens.lightPalettes)
            }
            .padding(.vertical, 4)
            .listRowBackground(palette.surface)
        }
    }

    @ViewBuilder
    private func themeRow(title: String, items: [ReaderThemePalette]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.muted)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(items) { item in
                        let isSelected = item.id == settings.theme.rawValue
                        Button {
                            guard let themeId = ReaderThemeId(rawValue: item.id) else { return }
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            themeManager.update(persistTo: environment.libraryStore) {
                                $0.theme = themeId
                            }
                            Task { await environment.syncWidgetSnapshot() }
                        } label: {
                            VStack(spacing: 6) {
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .fill(item.bg)
                                    .frame(width: 64, height: 48)
                                    .overlay(
                                        Text("Aa")
                                            .font(FontRegistrar.font(for: settings.fontFamily, size: 17, weight: .semibold))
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

    private var typographySection: some View {
        Section("Kiểu chữ & Bố cục") {
            Picker("Chế độ đọc", selection: Binding(
                get: { settings.readingMode },
                set: { newMode in
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    themeManager.update(persistTo: environment.libraryStore) {
                        $0.readingMode = newMode
                    }
                }
            )) {
                ForEach(ReaderReadingMode.allCases) { mode in
                    Text(mode.displayName).tag(mode)
                }
            }
            .pickerStyle(.segmented)

            if settings.readingMode == .scroll {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("Tốc độ tự cuộn rảnh tay")
                        Spacer()
                        Text(String(format: "%.1fx", settings.autoScrollSpeed))
                            .foregroundStyle(palette.muted)
                    }
                    Slider(
                        value: Binding(
                            get: { settings.autoScrollSpeed },
                            set: { value in
                                themeManager.update(persistTo: environment.libraryStore) {
                                    $0.autoScrollSpeed = value
                                }
                            }
                        ),
                        in: 0.5...3.0,
                        step: 0.1
                    )
                    .tint(palette.accent)
                }
            }

            Picker("Phông chữ", selection: Binding(
                get: { settings.fontFamily },
                set: { newFont in
                    themeManager.update(persistTo: environment.libraryStore) {
                        $0.fontFamily = newFont
                    }
                }
            )) {
                ForEach(ReaderFontId.allCases) { font in
                    Text(font.displayName).tag(font)
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("Cỡ chữ")
                    Spacer()
                    Text("\(Int(settings.fontSize)) pt")
                        .foregroundStyle(palette.muted)
                }
                Slider(
                    value: Binding(
                        get: { settings.fontSize },
                        set: { value in
                            themeManager.update(persistTo: environment.libraryStore) {
                                $0.fontSize = value
                            }
                        }
                    ),
                    in: 14...32,
                    step: 1
                )
                .tint(palette.accent)
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("Giãn dòng")
                    Spacer()
                    Text(String(format: "%.1fx", settings.lineHeight))
                        .foregroundStyle(palette.muted)
                }
                Slider(
                    value: Binding(
                        get: { settings.lineHeight },
                        set: { value in
                            themeManager.update(persistTo: environment.libraryStore) {
                                $0.lineHeight = value
                            }
                        }
                    ),
                    in: 1.4...2.4,
                    step: 0.1
                )
                .tint(palette.accent)
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("Khoảng cách đoạn")
                    Spacer()
                    Text(String(format: "%.2f", settings.paragraphSpacing))
                        .foregroundStyle(palette.muted)
                }
                Slider(
                    value: Binding(
                        get: { settings.paragraphSpacing },
                        set: { value in
                            themeManager.update(persistTo: environment.libraryStore) {
                                $0.paragraphSpacing = value
                            }
                        }
                    ),
                    in: 0.6...2.2,
                    step: 0.05
                )
                .tint(palette.accent)
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("Lề trang")
                    Spacer()
                    Text("\(Int(settings.pageMargin)) pt")
                        .foregroundStyle(palette.muted)
                }
                Slider(
                    value: Binding(
                        get: { settings.pageMargin },
                        set: { value in
                            themeManager.update(persistTo: environment.libraryStore) {
                                $0.pageMargin = value
                            }
                        }
                    ),
                    in: 12...48,
                    step: 2
                )
                .tint(palette.accent)
            }
        }
        .listRowBackground(palette.surface)
    }

    private var eyeCareSection: some View {
        Section("Bảo vệ mắt") {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("Lọc ánh sáng xanh")
                    Spacer()
                    Text("\(Int(settings.blueLightFilter))%")
                        .foregroundStyle(palette.muted)
                }
                Slider(
                    value: Binding(
                        get: { settings.blueLightFilter },
                        set: { value in
                            themeManager.update(persistTo: environment.libraryStore) {
                                $0.blueLightFilter = value
                            }
                        }
                    ),
                    in: 0...40,
                    step: 2
                )
                .tint(palette.accent)
            }

            Toggle("Giữ màn hình luôn sáng khi đọc", isOn: Binding(
                get: { settings.tts.keepAwake },
                set: { newValue in
                    themeManager.update(persistTo: environment.libraryStore) {
                        $0.tts.keepAwake = newValue
                    }
                }
            ))
            .tint(palette.accent)
        }
        .listRowBackground(palette.surface)
    }

    private var readingBehaviorSection: some View {
        Section("Tương tác & Nghe") {
            Toggle("Chạm đoạn để nghe ngay (Touch-to-Listen)", isOn: $touchToListenEnabled)
                .tint(palette.accent)

            Toggle("Tự động cuộn theo giọng đọc", isOn: Binding(
                get: { settings.tts.autoScroll },
                set: { newValue in
                    themeManager.update(persistTo: environment.libraryStore) {
                        $0.tts.autoScroll = newValue
                    }
                    Task {
                        await environment.ttsController.updateSettings(themeManager.settings.tts)
                    }
                }
            ))
            .tint(palette.accent)

            Toggle("Tự chuyển chương tiếp theo khi đọc xong", isOn: Binding(
                get: { settings.tts.autoAdvanceChapter },
                set: { newValue in
                    themeManager.update(persistTo: environment.libraryStore) {
                        $0.tts.autoAdvanceChapter = newValue
                    }
                    Task {
                        await environment.ttsController.updateSettings(themeManager.settings.tts)
                    }
                }
            ))
            .tint(palette.accent)

            Toggle("Vuốt dọc cạnh trái chỉnh độ sáng", isOn: $brightnessGestureEnabled)
                .tint(palette.accent)

            Toggle(
                settings.readingMode == .paged
                    ? "Nút âm lượng lật trang (khi không phát audio)"
                    : "Nút âm lượng cuộn đoạn (khi không phát audio)",
                isOn: $volumePageTurnEnabled
            )
                .tint(palette.accent)
        }
        .listRowBackground(palette.surface)
    }
}
