import SwiftUI

public struct RootView: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var shouldShowMiniPlayer: Bool {
        ttsController.currentNovelId != nil && !environment.isReaderFocused
    }

    public var body: some View {
        @Bindable var env = environment

        ZStack(alignment: .bottom) {
            NavigationStack(path: $env.navigationPath) {
                TabView(selection: $env.selectedTab) {
                    LibraryView()
                        .tag(AppTab.library)
                        .tabItem {
                            Label("Tủ Sách", systemImage: "books.vertical.fill")
                        }

                    SettingsView()
                        .tag(AppTab.settings)
                        .tabItem {
                            Label("Cài Đặt", systemImage: "gearshape.fill")
                        }
                }
                .tint(palette.accent)
                .navigationDestination(for: ReaderDestination.self) { destination in
                    ReaderView(
                        novelId: destination.novelId,
                        initialChapterIndex: destination.initialChapterIndex,
                        initialParagraphIndex: destination.initialParagraphIndex
                    )
                }
            }
            .tint(palette.accent)

            if shouldShowMiniPlayer {
                GlobalMiniPlayer {
                    env.showFullPlayer = true
                }
                .padding(.horizontal, 12)
                .padding(.bottom, environment.navigationPath.isEmpty ? 58 : 12)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            if let toast = environment.toastMessage {
                ToastBanner(message: toast, palette: palette)
                    .padding(.horizontal, 16)
                    .padding(.bottom, shouldShowMiniPlayer ? 132 : 76)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .zIndex(50)
            }
        }
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: shouldShowMiniPlayer)
        .animation(.easeInOut(duration: 0.22), value: environment.toastMessage)
        .sheet(isPresented: $env.showFullPlayer) {
            FullPlayerSheet()
                .environment(environment)
                .environment(themeManager)
                .environment(ttsController)
                .presentationDragIndicator(.visible)
        }
    }
}

private struct ToastBanner: View {
    let message: String
    let palette: ReaderThemePalette

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "checkmark.circle.fill")
                .foregroundStyle(palette.accent)
            Text(message)
                .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .medium))
                .foregroundStyle(palette.text)
                .lineLimit(2)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(palette.surfaceElevated)
                .shadow(color: .black.opacity(0.24), radius: 12, x: 0, y: 6)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }
}
