import SwiftUI

public struct GlobalMiniPlayer: View {
    public let onExpand: () -> Void

    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController

    public init(onExpand: @escaping () -> Void) {
        self.onExpand = onExpand
    }

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var isPlayingOrLoading: Bool {
        ttsController.playbackState == .playing || ttsController.playbackState == .loading
    }

    public var body: some View {
        if let novel = ttsController.activeNovel {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    BookCoverView(
                        title: novel.title,
                        author: novel.author,
                        coverUrl: novel.coverUrl,
                        coverAccent: novel.coverAccent,
                        cornerRadius: 7,
                        showTitleOverlayOnFallback: false
                    )
                    .frame(width: 34)

                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            if ttsController.playbackState == .playing {
                                MiniEqualizerBars(color: palette.accent)
                            }
                            Text(novel.title)
                                .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .semibold))
                                .foregroundStyle(palette.text)
                                .lineLimit(1)
                        }

                        Text(subtitleText)
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 11))
                            .foregroundStyle(palette.muted)
                            .lineLimit(1)
                    }

                    Spacer(minLength: 6)

                    Button {
                        Task { await environment.toggleGlobalPlayback() }
                    } label: {
                        Group {
                            if ttsController.playbackState == .loading {
                                ProgressView()
                                    .controlSize(.small)
                            } else {
                                Image(systemName: isPlayingOrLoading ? "pause.fill" : "play.fill")
                                    .font(.system(size: 15, weight: .bold))
                            }
                        }
                        .foregroundStyle(palette.isDark ? .black : .white)
                        .frame(width: 36, height: 36)
                        .background(palette.accent, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(isPlayingOrLoading ? "Tạm dừng" : "Phát")

                    Button {
                        Task { await ttsController.nextSentence() }
                    } label: {
                        Image(systemName: "forward.fill")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(palette.text)
                            .frame(width: 32, height: 32)
                            .background(palette.surface, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Câu tiếp theo")
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)

                GeometryReader { proxy in
                    Rectangle()
                        .fill(palette.border.opacity(0.6))
                        .overlay(alignment: .leading) {
                            Rectangle()
                                .fill(palette.accent)
                                .frame(width: proxy.size.width * min(max(ttsController.progressFraction, 0), 1))
                        }
                }
                .frame(height: 2.5)
            }
            .background(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .fill(palette.surfaceElevated.opacity(0.96))
                    .shadow(color: Color.black.opacity(palette.isDark ? 0.34 : 0.14), radius: 14, x: 0, y: 6)
            )
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(palette.border, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .onTapGesture {
                onExpand()
            }
        }
    }

    private var subtitleText: String {
        let chapterTitle = ttsController.activeChapter?.title
            ?? ttsController.currentChapterIndex.map { "Chương \($0)" }
            ?? "Đang chuẩn bị"
        if ttsController.sleepTimer.mode != .off {
            if ttsController.sleepTimer.mode == .endOfChapter {
                return "\(chapterTitle) · Ngủ: Hết chương"
            }
            return "\(chapterTitle) · Ngủ: \(formattedCountdown(ttsController.sleepTimer.remainingSeconds))"
        }
        return chapterTitle
    }

    private func formattedCountdown(_ totalSeconds: Int) -> String {
        let clamped = max(0, totalSeconds)
        let mins = clamped / 60
        let secs = clamped % 60
        return String(format: "%02d:%02d", mins, secs)
    }
}

private struct MiniEqualizerBars: View {
    let color: Color
    @State private var animate = false

    var body: some View {
        HStack(alignment: .bottom, spacing: 2) {
            ForEach(0..<3, id: \.self) { index in
                RoundedRectangle(cornerRadius: 1)
                    .fill(color)
                    .frame(width: 2.5, height: animate ? CGFloat([11, 6, 13][index]) : CGFloat([5, 12, 7][index]))
                    .animation(
                        .easeInOut(duration: 0.45 + Double(index) * 0.12)
                            .repeatForever(autoreverses: true),
                        value: animate
                    )
            }
        }
        .frame(height: 13)
        .onAppear { animate = true }
    }
}
