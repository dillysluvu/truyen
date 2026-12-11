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
                        cornerRadius: 6,
                        showTitleOverlayOnFallback: false
                    )
                    .frame(width: 34)

                    VStack(alignment: .leading, spacing: 2) {
                        Text(novel.title)
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .semibold))
                            .foregroundStyle(palette.text)
                            .lineLimit(1)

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
                                    .font(.system(size: 16, weight: .bold))
                            }
                        }
                        .foregroundStyle(palette.accent)
                        .frame(width: 36, height: 36)
                        .background(palette.accentSoft, in: Circle())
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
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Câu tiếp theo")
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)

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
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(palette.surfaceElevated)
                    .shadow(color: .black.opacity(0.24), radius: 12, x: 0, y: 5)
            )
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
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
