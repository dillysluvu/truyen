import SwiftUI
import UIKit

public struct BookmarkSheet: View {
    public let novelId: String
    public let currentChapter: ChapterDTO?
    public let currentParagraphIndex: Int
    public let palette: ReaderThemePalette
    public let libraryStore: LibraryStoring
    public let onSelectBookmark: (BookmarkDTO) -> Void
    public var onBookmarkChanged: (() -> Void)?

    @Environment(\.dismiss) private var dismiss
    @State private var bookmarks: [BookmarkDTO] = []
    @State private var newNote: String = ""
    @State private var isLoading: Bool = true

    public init(
        novelId: String,
        currentChapter: ChapterDTO?,
        currentParagraphIndex: Int,
        palette: ReaderThemePalette,
        libraryStore: LibraryStoring,
        onSelectBookmark: @escaping (BookmarkDTO) -> Void,
        onBookmarkChanged: (() -> Void)? = nil
    ) {
        self.novelId = novelId
        self.currentChapter = currentChapter
        self.currentParagraphIndex = currentParagraphIndex
        self.palette = palette
        self.libraryStore = libraryStore
        self.onSelectBookmark = onSelectBookmark
        self.onBookmarkChanged = onBookmarkChanged
    }

    public var body: some View {
        NavigationStack {
            List {
                if let currentChapter {
                    Section("Đánh dấu vị trí hiện tại") {
                        Text("\(currentChapter.title) · Đoạn \(currentParagraphIndex + 1)")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(palette.text)

                        TextField("Ghi chú ngắn (tùy chọn)...", text: $newNote)

                        Button {
                            Task { await addCurrentBookmark(chapter: currentChapter) }
                        } label: {
                            Label("Lưu dấu trang tại đây", systemImage: "bookmark.fill")
                                .foregroundStyle(palette.accent)
                        }
                    }
                    .listRowBackground(palette.surface)
                }

                Section("Danh sách dấu trang (\(bookmarks.count))") {
                    if isLoading {
                        ProgressView()
                    } else if bookmarks.isEmpty {
                        Text("Chưa có dấu trang nào cho truyện này.")
                            .font(.subheadline)
                            .foregroundStyle(palette.muted)
                    } else {
                        ForEach(bookmarks) { bookmark in
                            Button {
                                onSelectBookmark(bookmark)
                                dismiss()
                            } label: {
                                VStack(alignment: .leading, spacing: 5) {
                                    HStack {
                                        Text(bookmark.chapterTitle)
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(palette.accent)
                                        Spacer()
                                        Text("Đoạn \(bookmark.paragraphIndex + 1)")
                                            .font(.caption)
                                            .foregroundStyle(palette.muted)
                                    }

                                    if !bookmark.note.isEmpty {
                                        Text(bookmark.note)
                                            .font(.subheadline.weight(.medium))
                                            .foregroundStyle(palette.text)
                                    }

                                    if !bookmark.excerpt.isEmpty {
                                        Text(bookmark.excerpt)
                                            .font(.caption)
                                            .foregroundStyle(palette.muted)
                                            .lineLimit(2)
                                    }
                                }
                                .padding(.vertical, 3)
                            }
                        }
                        .onDelete(perform: deleteBookmarks)
                    }
                }
                .listRowBackground(palette.surface)
            }
            .scrollContentBackground(.hidden)
            .background(palette.bg)
            .navigationTitle("Dấu trang")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Đóng") { dismiss() }
                }
            }
            .task {
                await reloadBookmarks()
            }
        }
    }

    private func reloadBookmarks() async {
        isLoading = true
        defer { isLoading = false }
        bookmarks = (try? await libraryStore.fetchBookmarks(novelId: novelId)) ?? []
    }

    private func addCurrentBookmark(chapter: ChapterDTO) async {
        let safeIdx = min(max(currentParagraphIndex, 0), max(chapter.paragraphs.count - 1, 0))
        let excerpt = chapter.paragraphs.indices.contains(safeIdx)
            ? String(chapter.paragraphs[safeIdx].prefix(120))
            : ""
        let bookmark = BookmarkDTO(
            novelId: novelId,
            chapterIndex: chapter.index,
            chapterTitle: chapter.title,
            paragraphIndex: safeIdx,
            excerpt: excerpt,
            note: newNote.trimmingCharacters(in: .whitespacesAndNewlines)
        )
        try? await libraryStore.addBookmark(bookmark)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        newNote = ""
        onBookmarkChanged?()
        await reloadBookmarks()
    }

    private func deleteBookmarks(at offsets: IndexSet) {
        let targets = offsets.map { bookmarks[$0] }
        bookmarks.remove(atOffsets: offsets)
        Task {
            for item in targets {
                try? await libraryStore.deleteBookmark(id: item.id)
            }
            onBookmarkChanged?()
        }
    }
}
