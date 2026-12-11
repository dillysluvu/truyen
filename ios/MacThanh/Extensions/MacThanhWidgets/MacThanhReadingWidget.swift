import AppIntents
import SwiftUI
import WidgetKit

// Strictly extension-safe: compiles in MacThanhWidgets (APPLICATION_EXTENSION_API_ONLY = YES).
// Uses only ThemeTokens.swift, SharedWidgetModels.swift, and MacThanhWidgetIntents.swift.

public struct ReadingTimelineEntry: TimelineEntry {
    public let date: Date
    public let snapshot: WidgetReadingSnapshot?
    public let isPlaceholder: Bool

    public var palette: ReaderThemePalette {
        ThemeTokens.palette(forRawId: snapshot?.themeId ?? "warm-light")
    }

    public static let sampleSnapshot = WidgetReadingSnapshot(
        novelId: "sample-novel",
        novelTitle: "Phàm Nhân Tu Tiên",
        author: "Vong Ngữ",
        coverAccentHex: "#2C6B49",
        chapterIndex: 128,
        chapterTitle: "Chương 128: Trúc Cơ Kỳ",
        totalChapters: 2446,
        paragraphIndex: 14,
        scrollPercent: 42,
        isPlaying: false,
        voiceName: "Nữ Bắc · Trầm Ấm",
        themeId: "warm-light"
    )
}

public struct ReadingTimelineProvider: TimelineProvider {
    public init() {}

    public func placeholder(in context: Context) -> ReadingTimelineEntry {
        ReadingTimelineEntry(
            date: Date(),
            snapshot: ReadingTimelineEntry.sampleSnapshot,
            isPlaceholder: true
        )
    }

    public func getSnapshot(in context: Context, completion: @escaping (ReadingTimelineEntry) -> Void) {
        let loaded = SharedAppGroup.loadSnapshot()
        let entry = ReadingTimelineEntry(
            date: Date(),
            snapshot: loaded ?? (context.isPreview ? ReadingTimelineEntry.sampleSnapshot : nil),
            isPlaceholder: loaded == nil && context.isPreview
        )
        completion(entry)
    }

    public func getTimeline(in context: Context, completion: @escaping (Timeline<ReadingTimelineEntry>) -> Void) {
        let now = Date()
        let loaded = SharedAppGroup.loadSnapshot()
        let entry = ReadingTimelineEntry(
            date: now,
            snapshot: loaded,
            isPlaceholder: false
        )
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: now) ?? now.addingTimeInterval(900)
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
    }
}

public struct MacThanhReadingWidget: Widget {
    public static let kind = "com.macthanh.app.reading-widget"

    public init() {}

    public var body: some WidgetConfiguration {
        StaticConfiguration(kind: Self.kind, provider: ReadingTimelineProvider()) { entry in
            MacThanhReadingWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("Mặc Thanh — Đang đọc")
        .description("Theo dõi truyện đang đọc và phát hoặc tạm dừng âm thanh ngay từ Màn hình chính và Màn hình khóa.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

private struct MacThanhReadingWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: ReadingTimelineEntry

    private var palette: ReaderThemePalette {
        entry.palette
    }

    private var deepLinkURL: URL {
        MacThanhDeepLink.url(for: entry.snapshot)
    }

    var body: some View {
        Group {
            switch family {
            case .systemSmall:
                smallView
            case .systemMedium:
                mediumView
            case .accessoryRectangular:
                accessoryRectangularView
            case .accessoryInline:
                accessoryInlineView
            default:
                smallView
            }
        }
        .widgetURL(deepLinkURL)
        .containerBackground(for: .widget) {
            switch family {
            case .accessoryRectangular, .accessoryInline:
                Color.clear
            default:
                LinearGradient(
                    colors: [palette.bg, palette.surface.opacity(0.65)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            }
        }
    }

    @ViewBuilder
    private var smallView: some View {
        if let snapshot = entry.snapshot {
            let progress = clampedProgress(snapshot.scrollPercent)
            let accent = resolvedAccent(for: snapshot)

            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    RoundedRectangle(cornerRadius: 2, style: .continuous)
                        .fill(accent)
                        .frame(width: 3, height: 14)
                    Text(snapshot.novelTitle)
                        .font(.system(size: 13, weight: .bold, design: .serif))
                        .foregroundStyle(palette.text)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                }

                Text(snapshot.chapterTitle)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(palette.muted)
                    .lineLimit(2)

                Spacer(minLength: 2)

                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("Ch.\(max(1, snapshot.chapterIndex))")
                            .font(.system(size: 10, weight: .semibold).monospacedDigit())
                            .foregroundStyle(palette.muted)
                        Spacer()
                        Text("\(Int((progress * 100).rounded()))%")
                            .font(.system(size: 10, weight: .bold).monospacedDigit())
                            .foregroundStyle(accent)
                            .contentTransition(.numericText())
                    }

                    progressBar(value: progress, trackColor: palette.border, fillColor: accent)
                }

                playbackButton(isPlaying: snapshot.isPlaying, accent: accent, compact: true)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        } else {
            emptyHomeWidgetView(compact: true)
        }
    }

    @ViewBuilder
    private var mediumView: some View {
        if let snapshot = entry.snapshot {
            let progress = clampedProgress(snapshot.scrollPercent)
            let accent = resolvedAccent(for: snapshot)

            HStack(spacing: 14) {
                miniBookCover(snapshot: snapshot, accent: accent)

                VStack(alignment: .leading, spacing: 6) {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(snapshot.novelTitle)
                                .font(.system(size: 15, weight: .bold, design: .serif))
                                .foregroundStyle(palette.text)
                                .lineLimit(1)
                            Spacer(minLength: 4)
                            Text("\(Int((progress * 100).rounded()))%")
                                .font(.system(size: 11, weight: .bold).monospacedDigit())
                                .foregroundStyle(accent)
                                .contentTransition(.numericText())
                        }

                        if !snapshot.author.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            Text(snapshot.author)
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(palette.muted.opacity(0.85))
                                .lineLimit(1)
                        }
                    }

                    Text(snapshot.chapterTitle)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(palette.muted)
                        .lineLimit(1)

                    progressBar(value: progress, trackColor: palette.border, fillColor: accent)

                    HStack(spacing: 8) {
                        playbackButton(isPlaying: snapshot.isPlaying, accent: accent, compact: false)

                        Spacer(minLength: 0)

                        HStack(spacing: 4) {
                            Image(systemName: snapshot.isPlaying ? "waveform" : "headphones")
                                .font(.system(size: 10, weight: .semibold))
                            Text(snapshot.voiceName)
                                .font(.system(size: 10, weight: .medium))
                                .lineLimit(1)
                        }
                        .foregroundStyle(palette.muted)
                    }
                    .padding(.top, 2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else {
            emptyHomeWidgetView(compact: false)
        }
    }

    @ViewBuilder
    private var accessoryRectangularView: some View {
        if let snapshot = entry.snapshot {
            let progress = clampedProgress(snapshot.scrollPercent)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Image(systemName: snapshot.isPlaying ? "waveform" : "book.closed.fill")
                        .font(.system(size: 11, weight: .semibold))
                        .widgetAccentable()
                    Text(snapshot.novelTitle)
                        .font(.system(size: 12, weight: .bold))
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    Text("\(Int((progress * 100).rounded()))%")
                        .font(.system(size: 11, weight: .semibold).monospacedDigit())
                        .contentTransition(.numericText())
                }

                Text(snapshot.chapterTitle)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                HStack(spacing: 6) {
                    ProgressView(value: progress)
                        .progressViewStyle(.linear)

                    Button(intent: TogglePlaybackWidgetIntent()) {
                        Label(
                            snapshot.isPlaying ? "Tạm dừng" : "Nghe tiếp",
                            systemImage: snapshot.isPlaying ? "pause.fill" : "play.fill"
                        )
                        .labelStyle(.iconOnly)
                        .font(.system(size: 11, weight: .bold))
                    }
                    .buttonStyle(.plain)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else {
            VStack(alignment: .leading, spacing: 2) {
                Text("Mặc Thanh")
                    .font(.system(size: 12, weight: .bold))
                Text("Chạm để chọn truyện đọc")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder
    private var accessoryInlineView: some View {
        if let snapshot = entry.snapshot {
            let pct = Int((clampedProgress(snapshot.scrollPercent) * 100).rounded())
            Label {
                Text("\(snapshot.novelTitle) · Ch.\(max(1, snapshot.chapterIndex)) (\(pct)%)")
            } icon: {
                Image(systemName: snapshot.isPlaying ? "headphones" : "book.closed")
            }
        } else {
            Label("Mặc Thanh · Mở tủ sách", systemImage: "books.vertical")
        }
    }

    private func miniBookCover(snapshot: WidgetReadingSnapshot, accent: Color) -> some View {
        ZStack(alignment: .leading) {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [palette.surfaceElevated, palette.surface],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .stroke(palette.border, lineWidth: 1)
                )

            HStack(spacing: 0) {
                Rectangle()
                    .fill(accent)
                    .frame(width: 5)
                Rectangle()
                    .fill(Color.black.opacity(palette.isDark ? 0.25 : 0.10))
                    .frame(width: 2)
                Spacer()
            }
            .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))

            VStack(alignment: .leading, spacing: 4) {
                Image(systemName: "book.pages.fill")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(accent)
                Spacer()
                Text("Ch.\(max(1, snapshot.chapterIndex))")
                    .font(.system(size: 11, weight: .bold).monospacedDigit())
                    .foregroundStyle(palette.text)
                if snapshot.totalChapters > 0 {
                    Text("/ \(snapshot.totalChapters)")
                        .font(.system(size: 9, weight: .medium).monospacedDigit())
                        .foregroundStyle(palette.muted)
                }
            }
            .padding(.leading, 12)
            .padding(.trailing, 8)
            .padding(.vertical, 10)
        }
        .frame(width: 74)
        .shadow(color: Color.black.opacity(palette.isDark ? 0.3 : 0.08), radius: 6, x: 0, y: 3)
    }

    private func playbackButton(isPlaying: Bool, accent: Color, compact: Bool) -> some View {
        Button(intent: TogglePlaybackWidgetIntent()) {
            HStack(spacing: 5) {
                Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                    .font(.system(size: compact ? 10 : 11, weight: .bold))
                Text(isPlaying ? "Tạm dừng" : "Nghe tiếp")
                    .font(.system(size: compact ? 11 : 12, weight: .semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(palette.isDark ? Color.black : Color.white)
            .padding(.horizontal, compact ? 10 : 12)
            .padding(.vertical, compact ? 5 : 6)
            .frame(maxWidth: compact ? .infinity : nil)
            .background(
                Capsule(style: .continuous)
                    .fill(accent)
            )
        }
        .buttonStyle(.plain)
    }

    private func progressBar(value: Double, trackColor: Color, fillColor: Color) -> some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule(style: .continuous)
                    .fill(trackColor)
                Capsule(style: .continuous)
                    .fill(fillColor)
                    .frame(width: value > 0 ? max(4, proxy.size.width * value) : 0)
            }
        }
        .frame(height: 5)
    }

    private func emptyHomeWidgetView(compact: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(palette.accentSoft)
                        .frame(width: 28, height: 28)
                    Image(systemName: "book.pages.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(palette.accent)
                }
                Text("Mặc Thanh")
                    .font(.system(size: 14, weight: .bold, design: .serif))
                    .foregroundStyle(palette.text)
            }

            Spacer(minLength: 0)

            Text(
                compact
                    ? "Chạm để mở tủ sách và nghe truyện."
                    : "Chưa có truyện đang đọc. Mở Mặc Thanh để thêm EPUB/TXT và bắt đầu nghe."
            )
            .font(.system(size: 11))
            .foregroundStyle(palette.muted)
            .lineLimit(compact ? 3 : 2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func clampedProgress(_ scrollPercent: Double) -> Double {
        min(1.0, max(0.0, scrollPercent / 100.0))
    }

    private func resolvedAccent(for snapshot: WidgetReadingSnapshot) -> Color {
        if snapshot.coverAccentHex.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return palette.accent
        }
        return Color(hex: snapshot.coverAccentHex)
    }
}
