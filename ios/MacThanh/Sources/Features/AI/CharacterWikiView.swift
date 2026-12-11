import SwiftUI

public struct CharacterWikiView: View {
    public let novel: NovelDTO
    public let currentChapterIndex: Int
    public let palette: ReaderThemePalette
    public let extractor: CharacterLoreExtractor
    public let store: LibraryStoring
    public let keychain: KeychainStoring?
    public let onOpenSettings: (() -> Void)?

    @State private var entries: [CharacterLoreDTO] = []
    @State private var searchText = ""
    @State private var selectedCategory: LoreCategory = .all
    @State private var hasConfiguredKey = true
    @State private var isLoading = false
    @State private var isExtracting = false
    @State private var errorMessage: String?
    @State private var statusMessage: String?

    public init(
        novel: NovelDTO,
        currentChapterIndex: Int,
        palette: ReaderThemePalette,
        extractor: CharacterLoreExtractor,
        store: LibraryStoring,
        keychain: KeychainStoring? = nil,
        onOpenSettings: (() -> Void)? = nil
    ) {
        self.novel = novel
        self.currentChapterIndex = currentChapterIndex
        self.palette = palette
        self.extractor = extractor
        self.store = store
        self.keychain = keychain
        self.onOpenSettings = onOpenSettings
    }

    private var filteredEntries: [CharacterLoreDTO] {
        let antiSpoilerSafe = CharacterLoreExtractor.filterAntiSpoiler(
            entries,
            upToChapterIndex: currentChapterIndex
        )

        return antiSpoilerSafe.filter { entry in
            let matchesCategory = selectedCategory == .all ||
                LoreCategory.from(role: entry.role) == selectedCategory

            guard matchesCategory else { return false }

            let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !query.isEmpty else { return true }

            if entry.name.localizedCaseInsensitiveContains(query) { return true }
            if entry.role.localizedCaseInsensitiveContains(query) { return true }
            if entry.realmOrTitle.localizedCaseInsensitiveContains(query) { return true }
            if entry.summary.localizedCaseInsensitiveContains(query) { return true }
            if entry.aliases.contains(where: { $0.localizedCaseInsensitiveContains(query) }) { return true }
            return false
        }
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if !hasConfiguredKey, let keychain {
                    MissingGeminiKeyCard(
                        palette: palette,
                        keychain: keychain,
                        featureDescription: "Thêm Gemini API Key để tự động trích xuất nhân vật, cảnh giới và thế lực từ các chương đã đọc.",
                        onOpenSettings: onOpenSettings
                    ) {
                        hasConfiguredKey = true
                        errorMessage = nil
                    }
                }

                antiSpoilerHeaderCard
                searchBar
                categoryFilterRow

                if let errorMessage {
                    AIFeedbackBanner(text: errorMessage, isError: true, palette: palette)
                }

                if let statusMessage {
                    AIFeedbackBanner(text: statusMessage, isError: false, palette: palette)
                }

                if isExtracting {
                    AILoadingCard(
                        title: "Đang trích xuất Wiki đến Chương \(currentChapterIndex)...",
                        subtitle: "Chỉ phân tích đến Chương \(currentChapterIndex), tuyệt đối không đọc chương sau.",
                        palette: palette
                    )
                }

                if isLoading && entries.isEmpty {
                    AILoadingCard(
                        title: "Đang tải dữ liệu Wiki...",
                        subtitle: "Đọc hồ sơ đã lưu cho \(novel.title).",
                        palette: palette
                    )
                } else if filteredEntries.isEmpty {
                    emptyStateView
                } else {
                    LazyVStack(spacing: 10) {
                        ForEach(filteredEntries) { entry in
                            loreCard(entry)
                        }
                    }
                }
            }
            .padding(16)
        }
        .background(palette.bg)
        .task(id: "\(novel.id)::\(currentChapterIndex)") {
            refreshKeyStatus()
            await loadVisibleLore()
        }
    }

    // MARK: - Subviews

    private var antiSpoilerHeaderCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "shield.checkered")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.accent)
                    .frame(width: 30, height: 30)
                    .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))

                VStack(alignment: .leading, spacing: 1) {
                    Text("Wiki Chống Spoil · Tối đa Chương \(currentChapterIndex)")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.text)
                    Text("Ẩn hoàn toàn nhân vật và tình tiết từ Chương \(currentChapterIndex + 1) trở đi.")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                }
                Spacer()
            }

            Button {
                Task { await updateLoreToCurrentChapter() }
            } label: {
                HStack(spacing: 8) {
                    if isExtracting {
                        ProgressView()
                            .tint(palette.bg)
                    } else {
                        Image(systemName: "sparkles.rectangle.stack")
                    }
                    Text(isExtracting ? "Đang cập nhật tới Chương \(currentChapterIndex)..." : "Cập nhật tới chương này")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 11)
                .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .foregroundStyle(palette.bg)
            }
            .disabled(isExtracting)
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    private var searchBar: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(palette.muted)
            TextField("Tìm nhân vật, cảnh giới, tông môn...", text: $searchText)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .foregroundStyle(palette.text)
            if !searchText.isEmpty {
                Button {
                    searchText = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(palette.muted)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    private var categoryFilterRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(LoreCategory.allCases) { category in
                    let count = countForCategory(category)
                    let isSelected = selectedCategory == category
                    Button {
                        withAnimation(.snappy(duration: 0.2)) {
                            selectedCategory = category
                        }
                    } label: {
                        Text("\(category.displayName) (\(count))")
                            .font(.caption.weight(.semibold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(
                                isSelected ? palette.accent : palette.surface,
                                in: Capsule()
                            )
                            .overlay(
                                Capsule()
                                    .stroke(isSelected ? palette.accent : palette.border, lineWidth: 1)
                            )
                            .foregroundStyle(isSelected ? palette.bg : palette.text)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func loreCard(_ entry: CharacterLoreDTO) -> some View {
        let category = LoreCategory.from(role: entry.role)

        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(entry.name)
                        .font(.headline)
                        .foregroundStyle(palette.text)

                    HStack(spacing: 6) {
                        Text(entry.role.isEmpty ? category.displayName : entry.role)
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(palette.accentSoft, in: Capsule())
                            .foregroundStyle(palette.accent)

                        if let firstSeen = entry.firstSeenChapterIndex {
                            Text("Từ Chương \(firstSeen)")
                                .font(.caption2)
                                .foregroundStyle(palette.muted)
                        }
                    }
                }

                Spacer()

                Menu {
                    Button(role: .destructive) {
                        Task { await deleteEntry(entry) }
                    } label: {
                        Label("Xóa mục này", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .foregroundStyle(palette.muted)
                        .padding(4)
                }
            }

            if !entry.realmOrTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Label(entry.realmOrTitle, systemImage: "sparkles")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(palette.accent)
            }

            if !entry.aliases.isEmpty {
                Text("Biệt danh: \(entry.aliases.joined(separator: ", "))")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            }

            if !entry.summary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text(entry.summary)
                    .font(.subheadline)
                    .foregroundStyle(palette.text)
                    .lineSpacing(4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    private var emptyStateView: some View {
        VStack(spacing: 10) {
            Image(systemName: "person.text.rectangle")
                .font(.largeTitle)
                .foregroundStyle(palette.muted)
            Text(
                entries.isEmpty
                    ? "Chưa có dữ liệu Wiki đến Chương \(currentChapterIndex)."
                    : "Không tìm thấy mục nào khớp bộ lọc."
            )
            .font(.subheadline.weight(.medium))
            .foregroundStyle(palette.text)
            Text("Nhấn \"Cập nhật tới chương này\" để AI tổng hợp nhân vật, cảnh giới và thế lực từ các chương đã đọc.")
                .font(.caption)
                .multilineTextAlignment(.center)
                .foregroundStyle(palette.muted)
        }
        .frame(maxWidth: .infinity)
        .padding(24)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    // MARK: - Data Operations

    private func refreshKeyStatus() {
        if let keychain {
            hasConfiguredKey = AIAssistKeychainHelper.hasGeminiAPIKey(in: keychain)
        } else {
            hasConfiguredKey = true
        }
    }

    private func countForCategory(_ category: LoreCategory) -> Int {
        let safeEntries = CharacterLoreExtractor.filterAntiSpoiler(
            entries,
            upToChapterIndex: currentChapterIndex
        )
        if category == .all {
            return safeEntries.count
        }
        return safeEntries.filter { LoreCategory.from(role: $0.role) == category }.count
    }

    private func loadVisibleLore() async {
        isLoading = true
        defer { isLoading = false }
        do {
            entries = try await extractor.loadVisibleLore(
                novelId: novel.id,
                upToChapterIndex: currentChapterIndex
            )
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func updateLoreToCurrentChapter() async {
        errorMessage = nil
        statusMessage = nil
        refreshKeyStatus()

        if !hasConfiguredKey {
            errorMessage = CharacterLoreError.missingAPIKey.localizedDescription
            return
        }

        isExtracting = true
        defer { isExtracting = false }

        do {
            let updated = try await extractor.extractLore(
                novelId: novel.id,
                upToChapterIndex: currentChapterIndex,
                forceRefresh: true
            )
            entries = updated
            statusMessage = "Đã cập nhật \(updated.count) mục Wiki tính đến Chương \(currentChapterIndex)."
        } catch {
            if let loreErr = error as? CharacterLoreError, loreErr == .missingAPIKey {
                hasConfiguredKey = false
            }
            errorMessage = error.localizedDescription
        }
    }

    private func deleteEntry(_ entry: CharacterLoreDTO) async {
        do {
            try await store.deleteCharacterLore(id: entry.id)
            entries.removeAll { $0.id == entry.id }
        } catch {
            errorMessage = "Không thể xóa mục: \(error.localizedDescription)"
        }
    }
}
