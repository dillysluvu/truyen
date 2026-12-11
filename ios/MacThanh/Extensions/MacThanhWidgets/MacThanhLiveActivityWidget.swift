import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

// Strictly extension-safe: compiles in MacThanhWidgets (APPLICATION_EXTENSION_API_ONLY = YES).
// Uses only ThemeTokens.swift, SharedWidgetModels.swift, and MacThanhWidgetIntents.swift.

public struct MacThanhLiveActivityWidget: Widget {
    public init() {}

    public var body: some WidgetConfiguration {
        ActivityConfiguration(for: MacThanhLiveActivityAttributes.self) { context in
            lockScreenView(context: context)
                .activityBackgroundTint(ThemeTokens.softDark.surface)
                .activitySystemActionForegroundColor(accentColor(for: context.attributes))
                .widgetURL(deepLinkURL(for: context))
        } dynamicIsland: { context in
            let accent = accentColor(for: context.attributes)
            let clampedRatio = clamped(context.state.progressRatio)
            let pctText = "\(Int((clampedRatio * 100).rounded()))%"

            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        Image(systemName: context.state.isPlaying ? "waveform" : "book.pages.fill")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(accent)
                        Text("Mặc Thanh")
                            .font(.system(size: 12, weight: .bold, design: .serif))
                            .foregroundStyle(ThemeTokens.softDark.text)
                            .lineLimit(1)
                    }
                    .padding(.leading, 4)
                }

                DynamicIslandExpandedRegion(.trailing) {
                    if let remaining = context.state.sleepTimerRemainingSeconds, remaining > 0 {
                        sleepTimerCountdownLabel(seconds: remaining, accent: accent)
                            .padding(.trailing, 4)
                    } else {
                        Text(String(format: "%.2gx · %@", context.state.playbackRate, pctText))
                            .font(.system(size: 11, weight: .semibold).monospacedDigit())
                            .foregroundStyle(accent)
                            .contentTransition(.numericText())
                            .padding(.trailing, 4)
                    }
                }

                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.attributes.novelTitle)
                            .font(.system(size: 14, weight: .bold, design: .serif))
                            .foregroundStyle(ThemeTokens.softDark.text)
                            .lineLimit(1)
                        Text(context.state.chapterTitle)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(ThemeTokens.softDark.muted)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }

                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 8) {
                        ProgressView(value: clampedRatio)
                            .tint(accent)

                        HStack(spacing: 8) {
                            Text(
                                "\(context.state.voiceName) · Câu \(max(1, context.state.sentenceIndex + 1))/\(max(1, context.state.totalSentences))"
                            )
                            .font(.system(size: 11))
                            .foregroundStyle(ThemeTokens.softDark.muted)
                            .lineLimit(1)

                            Spacer(minLength: 4)

                            Button(intent: TogglePlaybackWidgetIntent()) {
                                HStack(spacing: 5) {
                                    Image(systemName: context.state.isPlaying ? "pause.fill" : "play.fill")
                                        .font(.system(size: 11, weight: .bold))
                                    Text(context.state.isPlaying ? "Tạm dừng" : "Nghe tiếp")
                                        .font(.system(size: 12, weight: .semibold))
                                }
                                .foregroundStyle(Color.black)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(
                                    Capsule(style: .continuous)
                                        .fill(accent)
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.top, 2)
                }
            } compactLeading: {
                Image(systemName: context.state.isPlaying ? "waveform" : "book.closed.fill")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(accent)
            } compactTrailing: {
                if let remaining = context.state.sleepTimerRemainingSeconds, remaining > 0 {
                    let endDate = Date().addingTimeInterval(TimeInterval(remaining))
                    Text(timerInterval: Date()...endDate, countsDown: true)
                        .font(.system(size: 11, weight: .semibold).monospacedDigit())
                        .foregroundStyle(accent)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: 44)
                } else {
                    Text(pctText)
                        .font(.system(size: 11, weight: .semibold).monospacedDigit())
                        .foregroundStyle(accent)
                        .contentTransition(.numericText())
                }
            } minimal: {
                Image(systemName: context.state.isPlaying ? "waveform" : "headphones")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(accent)
            }
            .widgetURL(deepLinkURL(for: context))
            .keylineTint(accent)
        }
    }

    private func lockScreenView(context: ActivityViewContext<MacThanhLiveActivityAttributes>) -> some View {
        let palette = ThemeTokens.softDark
        let accent = accentColor(for: context.attributes)
        let ratio = clamped(context.state.progressRatio)

        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 10) {
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .fill(accent)
                    .frame(width: 4, height: 34)

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(context.attributes.novelTitle)
                            .font(.system(size: 14, weight: .bold, design: .serif))
                            .foregroundStyle(palette.text)
                            .lineLimit(1)

                        Spacer(minLength: 4)

                        if let remaining = context.state.sleepTimerRemainingSeconds, remaining > 0 {
                            sleepTimerCountdownLabel(seconds: remaining, accent: accent)
                        } else {
                            Text(String(format: "%.2gx", context.state.playbackRate))
                                .font(.system(size: 11, weight: .semibold).monospacedDigit())
                                .foregroundStyle(accent)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(
                                    Capsule(style: .continuous)
                                        .fill(accent.opacity(0.16))
                                )
                        }
                    }

                    Text(context.state.chapterTitle)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .lineLimit(1)
                }
            }

            ProgressView(value: ratio)
                .tint(accent)

            HStack(spacing: 8) {
                HStack(spacing: 5) {
                    Image(systemName: context.state.isPlaying ? "waveform" : "speaker.wave.2.fill")
                        .font(.system(size: 11))
                        .foregroundStyle(accent)
                    Text(
                        "\(context.state.voiceName) · Câu \(max(1, context.state.sentenceIndex + 1))/\(max(1, context.state.totalSentences))"
                    )
                    .font(.system(size: 11))
                    .foregroundStyle(palette.muted)
                    .lineLimit(1)
                }

                Spacer(minLength: 4)

                Button(intent: TogglePlaybackWidgetIntent()) {
                    HStack(spacing: 5) {
                        Image(systemName: context.state.isPlaying ? "pause.fill" : "play.fill")
                            .font(.system(size: 11, weight: .bold))
                        Text(context.state.isPlaying ? "Tạm dừng" : "Nghe tiếp")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(Color.black)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(
                        Capsule(style: .continuous)
                            .fill(accent)
                    )
                }
                .buttonStyle(.plain)
            }
        }
        .padding(14)
    }

    private func sleepTimerCountdownLabel(seconds: Int, accent: Color) -> some View {
        let endDate = Date().addingTimeInterval(TimeInterval(max(1, seconds)))
        return HStack(spacing: 4) {
            Image(systemName: "moon.zzz.fill")
                .font(.system(size: 10, weight: .semibold))
            Text(timerInterval: Date()...endDate, countsDown: true)
                .font(.system(size: 11, weight: .semibold).monospacedDigit())
        }
        .foregroundStyle(accent)
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(
            Capsule(style: .continuous)
                .fill(accent.opacity(0.16))
        )
    }

    private func accentColor(for attributes: MacThanhLiveActivityAttributes) -> Color {
        if attributes.coverAccentHex.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return ThemeTokens.softDark.accent
        }
        return Color(hex: attributes.coverAccentHex)
    }

    private func clamped(_ ratio: Double) -> Double {
        min(1.0, max(0.0, ratio))
    }

    private func deepLinkURL(for context: ActivityViewContext<MacThanhLiveActivityAttributes>) -> URL {
        MacThanhDeepLink.url(
            novelId: context.attributes.novelId,
            chapterIndex: context.state.chapterIndex
        )
    }
}
