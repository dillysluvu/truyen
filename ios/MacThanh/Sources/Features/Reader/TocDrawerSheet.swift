import SwiftUI

public struct TocDrawerSheet: View {
    public let novelTitle: String
    public let chapters: [ChapterDTO]
    public let currentChapterIndex: Int
    public let palette: ReaderThemePalette
    public let onSelectChapter: (Int) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var searchQuery: String = ""
    @State private var newestFirst: Bool = false

    public init(
        novelTitle: String,
        chapters: [ChapterDTO],
        currentChapterIndex: Int,
        palette: ReaderThemePalette,
        onSelectChapter: @escaping (Int) -> Void
    ) {
        self.novelTitle = novelTitle
        self.chapters = chapters
        self.currentChapterIndex = currentChapterIndex
        self.palette = palette
        self.onSelectChapter = onSelectChapter
    }

    private var displayedChapters: [ChapterDTO] {
        let base = newestFirst ? chapters.reversed() : chapters
        let trimmed = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return Array(base) }
        return base.filter {
            $0.title.localizedCaseInsensitiveContains(trimmed)
                || String($0.index).contains(trimmed)
        }
    }

    public var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List(displayedChapters) { chapter in
                    let isCurrent = chapter.index == currentChapterIndex
                    Button {
                        onSelectChapter(chapter.index)
                        dismiss()
                    } label: {
                        HStack(spacing: 12) {
                            Text("\(chapter.index)")
                                .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                                .foregroundStyle(isCurrent ? palette.accent : palette.muted)
                                .frame(minWidth: 34, alignment: .leading)

                            VStack(alignment: .leading, spacing: 3) {
                                Text(chapter.title)
                                    .font(FontRegistrar.font(
                                        for: .beVietnamPro,
                                        size: 14,
                                        weight: isCurrent ? .semibold : .regular
                                    ))
                                    .foregroundStyle(isCurrent ? palette.accent : palette.text)
                                    .lineLimit(2)

                                Text("\(chapter.wordCount) chữ")
                                    .font(.caption2)
                                    .foregroundStyle(palette.muted)
                            }

                            Spacer()

                            if isCurrent {
                                Image(systemName: "bookmark.fill")
                                    .font(.caption)
                                    .foregroundStyle(palette.accent)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                    .id(chapter.index)
                    .listRowBackground(isCurrent ? palette.accentSoft : palette.surface)
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .background(palette.bg)
                .onAppear {
                    proxy.scrollTo(currentChapterIndex, anchor: .center)
                }
            }
            .navigationTitle("Mục lục · \(novelTitle)")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $searchQuery, prompt: "Tìm số hoặc tên chương...")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        newestFirst.toggle()
                    } label: {
                        Image(systemName: newestFirst ? "arrow.up.arrow.down.circle.fill" : "arrow.up.arrow.down.circle")
                            .foregroundStyle(palette.accent)
                    }
                    .accessibilityLabel("Đảo thứ tự chương")
                }

                ToolbarItem(placement: .confirmationAction) {
                    Button("Đóng") { dismiss() }
                }
            }
        }
    }
}
