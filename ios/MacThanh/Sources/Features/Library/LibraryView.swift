import SwiftUI
import UniformTypeIdentifiers

public struct LibraryView: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController

    @State private var searchText: String = ""
    @State private var showFileImporter: Bool = false
    @State private var showAddSheet: Bool = false
    @State private var showSyncSheet: Bool = false
    @State private var showBackupSheet: Bool = false
    @State private var novelPendingDeletion: NovelDTO?
    @State private var importError: String?

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var filteredNovels: [NovelDTO] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return environment.novels }
        return environment.novels.filter { novel in
            novel.title.localizedCaseInsensitiveContains(query)
                || novel.author.localizedCaseInsensitiveContains(query)
                || novel.genres.contains(where: { $0.localizedCaseInsensitiveContains(query) })
        }
    }

    private var continueReadingNovel: NovelDTO? {
        if let activeId = ttsController.currentNovelId,
           let active = environment.novels.first(where: { $0.id == activeId }) {
            return active
        }
        return environment.novels.first(where: { environment.progressByNovelId[$0.id] != nil })
            ?? environment.novels.first
    }

    private var allowedImportTypes: [UTType] {
        var types: [UTType] = [.plainText, .json]
        if let epub = UTType(filenameExtension: "epub") {
            types.insert(epub, at: 0)
        }
        return types
    }

    private let gridColumns = [
        GridItem(.adaptive(minimum: 148, maximum: 190), spacing: 16, alignment: .top)
    ]

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                headerBanner

                if searchText.isEmpty, let heroNovel = continueReadingNovel {
                    continueReadingCard(for: heroNovel)
                }

                librarySectionHeader

                if filteredNovels.isEmpty {
                    emptyStateView
                } else {
                    LazyVGrid(columns: gridColumns, spacing: 18) {
                        ForEach(filteredNovels) { novel in
                            novelGridItem(novel)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, ttsController.currentNovelId != nil ? 110 : 28)
        }
        .background(palette.bg.ignoresSafeArea())
        .navigationTitle("Tủ Sách")
        .navigationBarTitleDisplayMode(.large)
        .searchable(text: $searchText, prompt: "Tìm tên truyện, tác giả, thể loại...")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Menu {
                    Button {
                        showAddSheet = true
                    } label: {
                        Label("Thêm / Dán truyện", systemImage: "doc.badge.plus")
                    }

                    Button {
                        showFileImporter = true
                    } label: {
                        Label("Nhập tệp (.epub, .txt, .json)", systemImage: "folder.badge.plus")
                    }

                    Divider()

                    Button {
                        showSyncSheet = true
                    } label: {
                        Label("Mã đồng bộ & QR", systemImage: "qrcode")
                    }

                    Button {
                        showBackupSheet = true
                    } label: {
                        Label("Sao lưu & Khôi phục", systemImage: "externaldrive.badge.icloud")
                    }
                } label: {
                    Image(systemName: "plus.circle.fill")
                        .font(.title3)
                        .foregroundStyle(palette.accent)
                }
                .accessibilityLabel("Thêm truyện hoặc đồng bộ")
            }
        }
        .refreshable {
            await environment.drainPendingShareImports()
            await environment.refreshLibrary()
        }
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: allowedImportTypes,
            allowsMultipleSelection: false
        ) { result in
            Task {
                switch result {
                case .success(let urls):
                    guard let url = urls.first else { return }
                    await environment.handleIncomingURL(url)
                case .failure(let error):
                    importError = error.localizedDescription
                }
            }
        }
        .sheet(isPresented: $showAddSheet) {
            AddNovelSheet()
                .environment(environment)
                .environment(themeManager)
        }
        .sheet(isPresented: $showSyncSheet) {
            SyncCodeSheet()
                .environment(environment)
                .environment(themeManager)
        }
        .sheet(isPresented: $showBackupSheet) {
            BackupSheet()
                .environment(environment)
                .environment(themeManager)
        }
        .confirmationDialog(
            "Xóa truyện khỏi tủ sách?",
            isPresented: Binding(
                get: { novelPendingDeletion != nil },
                set: { if !$0 { novelPendingDeletion = nil } }
            ),
            titleVisibility: .visible
        ) {
            if let target = novelPendingDeletion {
                Button("Xóa \"\(target.title)\"", role: .destructive) {
                    Task {
                        try? await environment.libraryStore.deleteNovel(id: target.id)
                        await environment.refreshLibrary()
                        await environment.syncWidgetSnapshot()
                        novelPendingDeletion = nil
                    }
                }
            }
            Button("Hủy", role: .cancel) {
                novelPendingDeletion = nil
            }
        } message: {
            Text("Toàn bộ chương, tiến độ đọc và dấu trang của truyện này sẽ bị xóa.")
        }
        .alert("Không thể nhập tệp", isPresented: Binding(
            get: { importError != nil },
            set: { if !$0 { importError = nil } }
        )) {
            Button("Đóng", role: .cancel) { importError = nil }
        } message: {
            Text(importError ?? "")
        }
    }

    private var headerBanner: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Thư Các Hiện Đại")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                    .foregroundStyle(palette.accent)
                    .textCase(.uppercase)
                Text("Đọc sâu & nghe truyện giọng Việt")
                    .font(FontRegistrar.font(for: .literata, size: 15, weight: .medium))
                    .foregroundStyle(palette.muted)
            }
            Spacer()
            Button {
                showSyncSheet = true
            } label: {
                Image(systemName: "qrcode.viewfinder")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(palette.accent)
                    .padding(9)
                    .background(palette.accentSoft, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Quét hoặc tạo mã đồng bộ")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(palette.surface)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    private func continueReadingCard(for novel: NovelDTO) -> some View {
        let progress = environment.progressByNovelId[novel.id]
        let chapterIndex = progress?.chapterIndex ?? 1
        let percent = chapterPercent(novel: novel, progress: progress)

        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 14) {
                BookCoverView(
                    title: novel.title,
                    author: novel.author,
                    coverUrl: novel.coverUrl,
                    coverAccent: novel.coverAccent,
                    cornerRadius: 10
                )
                .frame(width: 84)

                VStack(alignment: .leading, spacing: 6) {
                    Text("ĐANG ĐỌC GẦN ĐÂY")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 11, weight: .semibold))
                        .foregroundStyle(palette.accent)

                    Text(novel.title)
                        .font(FontRegistrar.font(for: .literata, size: 18, weight: .bold))
                        .foregroundStyle(palette.text)
                        .lineLimit(2)

                    Text(novel.author)
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 13))
                        .foregroundStyle(palette.muted)
                        .lineLimit(1)

                    HStack(spacing: 8) {
                        Text("Chương \(chapterIndex)/\(max(novel.chapterCount, 1))")
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .medium))
                            .foregroundStyle(palette.text)
                        Text("·")
                            .foregroundStyle(palette.muted)
                        Text("\(Int(percent.rounded()))%")
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                            .foregroundStyle(palette.accent)
                    }

                    ProgressView(value: percent, total: 100)
                        .tint(palette.accent)
                }
            }

            HStack(spacing: 10) {
                Button {
                    environment.openNovel(novel.id, chapterIndex: chapterIndex, paragraphIndex: progress?.paragraphIndex)
                } label: {
                    Label("Đọc tiếp", systemImage: "book.fill")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .foregroundStyle(palette.isDark ? Color.black : Color.white)
                }
                .buttonStyle(.plain)

                Button {
                    Task {
                        await environment.resumeOrStartPlayback(
                            novelId: novel.id,
                            chapterIndex: chapterIndex,
                            paragraphIndex: progress?.paragraphIndex ?? 0
                        )
                    }
                } label: {
                    Label("Nghe ngay", systemImage: "headphones")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .foregroundStyle(palette.accent)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(palette.surfaceElevated)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    private var librarySectionHeader: some View {
        HStack {
            Text("Tất cả truyện (\(filteredNovels.count))")
                .font(FontRegistrar.font(for: .beVietnamPro, size: 15, weight: .semibold))
                .foregroundStyle(palette.text)

            Spacer()

            Button {
                showAddSheet = true
            } label: {
                Label("Thêm truyện", systemImage: "plus")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .medium))
                    .foregroundStyle(palette.accent)
            }
            .buttonStyle(.plain)
        }
    }

    private func novelGridItem(_ novel: NovelDTO) -> some View {
        let progress = environment.progressByNovelId[novel.id]
        let percent = chapterPercent(novel: novel, progress: progress)

        return Button {
            environment.openNovel(
                novel.id,
                chapterIndex: progress?.chapterIndex,
                paragraphIndex: progress?.paragraphIndex
            )
        } label: {
            VStack(alignment: .leading, spacing: 8) {
                ZStack(alignment: .bottomTrailing) {
                    BookCoverView(
                        title: novel.title,
                        author: novel.author,
                        coverUrl: novel.coverUrl,
                        coverAccent: novel.coverAccent,
                        cornerRadius: 10
                    )

                    if progress != nil {
                        Text("\(Int(percent.rounded()))%")
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 10, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(.black.opacity(0.68), in: Capsule())
                            .padding(8)
                    }
                }

                Text(novel.title)
                    .font(FontRegistrar.font(for: .literata, size: 15, weight: .semibold))
                    .foregroundStyle(palette.text)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)

                Text(novel.author)
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 12))
                    .foregroundStyle(palette.muted)
                    .lineLimit(1)

                Text("\(novel.chapterCount) chương")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 11, weight: .medium))
                    .foregroundStyle(palette.accent)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button {
                environment.openNovel(
                    novel.id,
                    chapterIndex: progress?.chapterIndex,
                    paragraphIndex: progress?.paragraphIndex
                )
            } label: {
                Label("Đọc truyện", systemImage: "book")
            }

            Button {
                Task {
                    await environment.resumeOrStartPlayback(
                        novelId: novel.id,
                        chapterIndex: progress?.chapterIndex,
                        paragraphIndex: progress?.paragraphIndex ?? 0
                    )
                }
            } label: {
                Label("Nghe bằng TTS", systemImage: "headphones")
            }

            Divider()

            Button(role: .destructive) {
                novelPendingDeletion = novel
            } label: {
                Label("Xóa truyện", systemImage: "trash")
            }
        }
    }

    private var emptyStateView: some View {
        VStack(spacing: 12) {
            Image(systemName: "books.vertical")
                .font(.system(size: 38))
                .foregroundStyle(palette.muted)
            Text(searchText.isEmpty ? "Tủ sách chưa có truyện" : "Không tìm thấy truyện phù hợp")
                .font(FontRegistrar.font(for: .literata, size: 17, weight: .semibold))
                .foregroundStyle(palette.text)
            Text("Nhập tệp EPUB, TXT hoặc dán nội dung truyện để bắt đầu đọc và nghe.")
                .font(FontRegistrar.font(for: .beVietnamPro, size: 13))
                .foregroundStyle(palette.muted)
                .multilineTextAlignment(.center)
            Button {
                showAddSheet = true
            } label: {
                Label("Thêm truyện ngay", systemImage: "plus.circle.fill")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(palette.accent, in: Capsule())
                    .foregroundStyle(palette.isDark ? Color.black : Color.white)
            }
            .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 42)
    }

    private func chapterPercent(novel: NovelDTO, progress: ReadingProgressDTO?) -> Double {
        guard let progress, novel.chapterCount > 0 else { return 0 }
        let completedChapters = Double(max(progress.chapterIndex - 1, 0))
        let inChapter = min(max(progress.scrollPercent / 100.0, 0), 1)
        let ratio = (completedChapters + inChapter) / Double(novel.chapterCount)
        return min(max(ratio * 100.0, 0), 100)
    }
}
