import SwiftUI
import UIKit

public struct LibraryView: View {
    private enum LibraryFilter: String, CaseIterable, Identifiable {
        case all = "Tất cả"
        case reading = "Đang đọc"
        case completed = "Hoàn thành"
        var id: String { rawValue }
    }

    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController

    @State private var searchText: String = ""
    @State private var selectedFilter: LibraryFilter = .all
    @State private var showAddSheet: Bool = false
    @State private var showSyncSheet: Bool = false
    @State private var showBackupSheet: Bool = false
    @State private var checkingUpdatesNovelId: String?
    @State private var exportedNovelShareURL: URL?
    @State private var novelPendingDeletion: NovelDTO?
    @State private var importError: String?

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var filteredNovels: [NovelDTO] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        return environment.novels.filter { novel in
            let matchesFilter: Bool
            switch selectedFilter {
            case .all:
                matchesFilter = true
            case .reading:
                matchesFilter = environment.progressByNovelId[novel.id] != nil
            case .completed:
                matchesFilter = novel.status == .completed
            }

            guard matchesFilter else { return false }
            guard !query.isEmpty else { return true }

            return novel.title.localizedCaseInsensitiveContains(query)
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

    private let gridColumns = [
        GridItem(.adaptive(minimum: 152, maximum: 200), spacing: 16, alignment: .top)
    ]

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                editorialHeaderCard

                if searchText.isEmpty && selectedFilter == .all, let heroNovel = continueReadingNovel {
                    continueReadingCard(for: heroNovel)
                }

                filterBar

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
            .padding(.top, 10)
            .padding(.bottom, ttsController.currentNovelId != nil ? 120 : 28)
        }
        .background(palette.bg.ignoresSafeArea())
        .navigationTitle("Tủ Sách")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $searchText, prompt: "Tìm tên truyện, tác giả, thể loại...")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    Task { await environment.cycleTheme() }
                } label: {
                    HStack(spacing: 5) {
                        Circle()
                            .fill(palette.accent)
                            .frame(width: 8, height: 8)
                        Text(palette.label)
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                            .foregroundStyle(palette.text)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(palette.surfaceElevated, in: Capsule())
                    .overlay(Capsule().strokeBorder(palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Đổi bảng màu đọc")
            }

            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    showAddSheet = true
                } label: {
                    Label("Thêm", systemImage: "plus.circle.fill")
                        .font(.title3)
                        .foregroundStyle(palette.accent)
                }
                .accessibilityLabel("Thêm truyện mới")

                Menu {
                    Button {
                        showAddSheet = true
                    } label: {
                        Label("Thêm / Dán truyện", systemImage: "doc.badge.plus")
                    }

                    Button {
                        DocumentPickerPresenter.present(
                            contentTypes: MacThanhDocumentTypes.novelImportTypes,
                            onPick: { localURL in
                                Task {
                                    defer { try? FileManager.default.removeItem(at: localURL) }
                                    await environment.handleIncomingURL(localURL)
                                }
                            },
                            onError: { error in
                                importError = error.localizedDescription
                            }
                        )
                    } label: {
                        Label("Nhập nhanh từ Tệp (.epub, .txt)", systemImage: "folder.badge.plus")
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
                        Label("Sao lưu & Khôi phục JSON", systemImage: "externaldrive.badge.icloud")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.title3)
                        .foregroundStyle(palette.text)
                }
                .accessibilityLabel("Tùy chọn thư viện")
            }
        }
        .refreshable {
            await environment.drainPendingShareImports()
            await environment.refreshLibrary()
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
        .sheet(isPresented: Binding(
            get: { exportedNovelShareURL != nil },
            set: { if !$0 { exportedNovelShareURL = nil } }
        )) {
            if let shareURL = exportedNovelShareURL {
                NovelExportShareSheet(fileURL: shareURL, palette: palette)
                    .presentationDetents([.medium])
            }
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
                    novelPendingDeletion = nil
                    Task { await environment.deleteNovel(target) }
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

    private var editorialHeaderCard: some View {
        HStack(spacing: 12) {
            MacThanhLogoView(size: 46)

            VStack(alignment: .leading, spacing: 2) {
                Text("Mặc Thanh")
                    .font(FontRegistrar.font(for: .literata, size: 19, weight: .bold))
                    .foregroundStyle(palette.text)
                Text("Thư Các Hiện Đại · \(environment.novels.count) tác phẩm")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .medium))
                    .foregroundStyle(palette.muted)
            }

            Spacer()

            Button {
                showAddSheet = true
            } label: {
                Label("Thêm truyện", systemImage: "plus")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(palette.accent, in: Capsule())
                    .foregroundStyle(palette.isDark ? Color.black : Color.white)
            }
            .buttonStyle(.plain)
        }
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(palette.surfaceElevated)
                .shadow(color: Color.black.opacity(palette.isDark ? 0.22 : 0.06), radius: 10, x: 0, y: 4)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    private func continueReadingCard(for novel: NovelDTO) -> some View {
        let progress = environment.progressByNovelId[novel.id]
        let chapterIndex = progress?.chapterIndex ?? 1
        let percent = chapterPercent(novel: novel, progress: progress)

        return VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                BookCoverView(
                    title: novel.title,
                    author: novel.author,
                    coverUrl: novel.coverUrl,
                    coverAccent: novel.coverAccent,
                    cornerRadius: 10
                )
                .frame(width: 86)

                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("ĐANG ĐỌC TIẾP")
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 10, weight: .bold))
                            .foregroundStyle(palette.accent)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(palette.accentSoft, in: Capsule())
                        Spacer()
                        Text("\(Int(percent.rounded()))%")
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .bold))
                            .foregroundStyle(palette.accent)
                    }

                    Text(novel.title)
                        .font(FontRegistrar.font(for: .literata, size: 18, weight: .bold))
                        .foregroundStyle(palette.text)
                        .lineLimit(2)

                    Text(novel.author)
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 13))
                        .foregroundStyle(palette.muted)
                        .lineLimit(1)

                    Text("Chương \(chapterIndex)/\(max(novel.chapterCount, 1))")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .medium))
                        .foregroundStyle(palette.text)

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
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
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
                        .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .foregroundStyle(palette.accent)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(palette.surfaceElevated)
                .shadow(color: Color.black.opacity(palette.isDark ? 0.24 : 0.07), radius: 12, x: 0, y: 5)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    private var filterBar: some View {
        HStack(spacing: 8) {
            ForEach(LibraryFilter.allCases) { filter in
                let isSelected = selectedFilter == filter
                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        selectedFilter = filter
                    }
                } label: {
                    Text(filter.rawValue)
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(
                            isSelected ? palette.accent : palette.surface,
                            in: Capsule()
                        )
                        .foregroundStyle(
                            isSelected ? (palette.isDark ? Color.black : Color.white) : palette.text
                        )
                        .overlay(
                            Capsule()
                                .strokeBorder(isSelected ? Color.clear : palette.border, lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
            }
            Spacer()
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
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 11, weight: .semibold))
                    .foregroundStyle(palette.accent)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(palette.surfaceElevated)
                    .shadow(color: Color.black.opacity(palette.isDark ? 0.18 : 0.04), radius: 6, x: 0, y: 2)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(palette.border, lineWidth: 1)
            )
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
                Label("Đọc tiếp", systemImage: "book")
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
                Label("Nghe ngay", systemImage: "headphones")
            }

            if novel.sourceURL != nil {
                Button {
                    checkingUpdatesNovelId = novel.id
                    Task {
                        _ = await environment.checkNewChapters(for: novel)
                        checkingUpdatesNovelId = nil
                    }
                } label: {
                    Label("Kiểm tra chương mới", systemImage: "arrow.triangle.2.circlepath")
                }
            }

            Button {
                Task {
                    exportedNovelShareURL = await environment.exportNovelAsJSONFile(novel)
                }
            } label: {
                Label("Xuất JSON", systemImage: "square.and.arrow.up")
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
            MacThanhLogoView(size: 62)
            Text(searchText.isEmpty ? "Chưa có truyện trong mục này" : "Không tìm thấy truyện phù hợp")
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
                    .padding(.horizontal, 18)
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

private struct NovelExportShareSheet: View {
    let fileURL: URL
    let palette: ReaderThemePalette
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                Image(systemName: "doc.text.fill")
                    .font(.system(size: 44))
                    .foregroundStyle(palette.accent)
                Text(fileURL.lastPathComponent)
                    .font(.headline)
                    .foregroundStyle(palette.text)
                Text("Tệp JSON tương thích 100% với Mặc Thanh Web.")
                    .font(.subheadline)
                    .foregroundStyle(palette.muted)
                ShareLink(item: fileURL) {
                    Label("Chia sẻ / Lưu tệp JSON", systemImage: "square.and.arrow.up")
                        .fontWeight(.semibold)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .foregroundStyle(palette.isDark ? Color.black : Color.white)
                }
                .padding(.horizontal, 24)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(palette.bg)
            .navigationTitle("Xuất truyện JSON")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Đóng") { dismiss() }
                }
            }
        }
    }
}
