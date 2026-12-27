import CoreText
import SwiftUI
import UIKit

public struct PagedReaderView: View {
    public struct PageSlice: Identifiable, Equatable, Sendable {
        public let id: String
        public let paragraphIndex: Int
        public let text: String
        public let imageKey: String?
        public let imageRole: ChapterImageRole?
        public let imageAlt: String?
        public let imageLayout: String?
        public let imageHeight: CGFloat
        /// First paragraph of the chapter → drop cap, no indent.
        public let isOpeningParagraph: Bool
        /// Continuation of a paragraph split across pages → no indent.
        public let isContinuation: Bool

        public init(
            id: String,
            paragraphIndex: Int,
            text: String,
            imageKey: String? = nil,
            imageRole: ChapterImageRole? = nil,
            imageAlt: String? = nil,
            imageLayout: String? = nil,
            imageHeight: CGFloat = 0,
            isOpeningParagraph: Bool = false,
            isContinuation: Bool = false
        ) {
            self.id = id
            self.paragraphIndex = paragraphIndex
            self.text = text
            self.imageKey = imageKey
            self.imageRole = imageRole
            self.imageAlt = imageAlt
            self.imageLayout = imageLayout
            self.imageHeight = imageHeight
            self.isOpeningParagraph = isOpeningParagraph
            self.isContinuation = isContinuation
        }

        public var isImage: Bool { imageKey != nil }
    }

    public struct ReaderPage: Identifiable, Equatable, Sendable {
        public let id: Int
        public let isTitlePage: Bool
        public let slices: [PageSlice]
        public let openingArt: ChapterImageMarker?
        public let openingFlourish: ChapterImageMarker?
    }

    public let novelTitle: String
    public let chapter: ChapterDTO
    public let settings: ReaderSettings
    public let palette: ReaderThemePalette
    public let images: [String: String]?
    public let imageCache: ChapterImageCache
    public let previousChapter: ChapterDTO?
    public let nextChapter: ChapterDTO?
    public let curlController: PageCurlController
    public let initialParagraphIndex: Int?
    public let activeTTSParagraphIndex: Int?
    public let activeTTSSpannedParagraphs: Set<Int>
    public let onToggleChrome: () -> Void
    public let onSpeakParagraph: (Int) -> Void
    public let onBookmarkParagraph: (Int) -> Void
    public let onAskAIParagraph: (String) -> Void
    public let onVisibleParagraphChanged: (Int) -> Void
    public let onRequestPreviousChapter: () -> Void
    public let onRequestNextChapter: () -> Void

    @State private var currentPageIndex: Int = 0
    @State private var pages: [ReaderPage] = []
    @State private var lastLayoutKey: String = ""
    @State private var paginationGate = PaginationGate()

    public init(
        novelTitle: String,
        chapter: ChapterDTO,
        settings: ReaderSettings,
        palette: ReaderThemePalette,
        images: [String: String]? = nil,
        imageCache: ChapterImageCache = ChapterImageCache(),
        previousChapter: ChapterDTO? = nil,
        nextChapter: ChapterDTO? = nil,
        curlController: PageCurlController = PageCurlController(),
        initialParagraphIndex: Int? = nil,
        activeTTSParagraphIndex: Int? = nil,
        activeTTSSpannedParagraphs: Set<Int> = [],
        onToggleChrome: @escaping () -> Void,
        onSpeakParagraph: @escaping (Int) -> Void,
        onBookmarkParagraph: @escaping (Int) -> Void,
        onAskAIParagraph: @escaping (String) -> Void,
        onVisibleParagraphChanged: @escaping (Int) -> Void,
        onRequestPreviousChapter: @escaping () -> Void,
        onRequestNextChapter: @escaping () -> Void
    ) {
        self.novelTitle = novelTitle
        self.chapter = chapter
        self.settings = settings
        self.palette = palette
        self.images = images
        self.imageCache = imageCache
        self.previousChapter = previousChapter
        self.nextChapter = nextChapter
        self.curlController = curlController
        self.initialParagraphIndex = initialParagraphIndex
        self.activeTTSParagraphIndex = activeTTSParagraphIndex
        self.activeTTSSpannedParagraphs = activeTTSSpannedParagraphs
        self.onToggleChrome = onToggleChrome
        self.onSpeakParagraph = onSpeakParagraph
        self.onBookmarkParagraph = onBookmarkParagraph
        self.onAskAIParagraph = onAskAIParagraph
        self.onVisibleParagraphChanged = onVisibleParagraphChanged
        self.onRequestPreviousChapter = onRequestPreviousChapter
        self.onRequestNextChapter = onRequestNextChapter
    }

    public var body: some View {
        GeometryReader { proxy in
            let safeSize = CGSize(
                width: max(220, min(proxy.size.width, CGFloat(settings.contentWidth))),
                height: max(260, proxy.size.height)
            )
            let layoutKey = Self.makeLayoutKey(
                chapterId: chapter.id,
                viewportSize: safeSize,
                settings: settings,
                imageCount: images?.count ?? 0
            )
            let ttsKey = activeTTSSpannedParagraphs.sorted().map(String.init).joined(separator: ",")
            let pageContentKey = "\(layoutKey)|\(palette.id)"

            ZStack(alignment: .bottom) {
                palette.bg.ignoresSafeArea()

                if pages.isEmpty {
                    ProgressView()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    PageCurlView(
                        pageCount: pages.count,
                        contentKey: pageContentKey,
                        highlightKey: ttsKey,
                        currentPage: $currentPageIndex,
                        controller: curlController,
                        onReachStart: onRequestPreviousChapter,
                        onReachEnd: onRequestNextChapter
                    ) { index in
                        pageContentView(pages[safe: index] ?? pages[0], containerWidth: proxy.size.width)
                    }
                    .ignoresSafeArea()

                    pageFooterBar
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onAppear {
                rebuildPagesIfNeeded(layoutKey: layoutKey, viewportSize: safeSize, jumpToInitial: true)
            }
            .onChange(of: layoutKey) { _, newKey in
                rebuildPagesIfNeeded(layoutKey: newKey, viewportSize: safeSize, jumpToInitial: false)
            }
            .onChange(of: chapter.id) { _, _ in
                rebuildPagesIfNeeded(layoutKey: layoutKey, viewportSize: safeSize, jumpToInitial: true)
            }
            .onChange(of: currentPageIndex) { _, newPage in
                if let firstParagraph = pages.indices.contains(newPage)
                    ? pages[newPage].slices.first?.paragraphIndex
                    : nil {
                    onVisibleParagraphChanged(firstParagraph)
                }
            }
            .onChange(of: activeTTSParagraphIndex) { _, newParagraph in
                guard settings.tts.autoScroll, let newParagraph else { return }
                if let targetPage = pageIndex(containing: newParagraph), targetPage != currentPageIndex {
                    curlController.goToPage(targetPage)
                }
            }
        }
    }

    @ViewBuilder
    private func titleArtView(_ art: ChapterImageMarker) -> some View {
        if let image = resolveImage(key: art.key) {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: Self.imageWidth(for: art.role, settings: settings, layout: art.layout))
        }
    }

    @ViewBuilder
    private func titleFlourishView(_ flourish: ChapterImageMarker) -> some View {
        if let image = resolveImage(key: flourish.key) {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: Self.imageWidth(for: .flourish, settings: settings))
        }
    }

    @ViewBuilder
    private func titleHeadingViews(centered: Bool) -> some View {
        Text(novelTitle)
            .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
            .foregroundStyle(palette.accent)
            .textCase(.uppercase)
        Text(chapter.title)
            .font(FontRegistrar.font(
                for: settings.fontFamily,
                size: CGFloat(settings.fontSize + 4),
                weight: .bold
            ))
            .foregroundStyle(palette.text)
            .multilineTextAlignment(centered ? .center : .leading)
    }

    private func pageContentView(_ page: ReaderPage, containerWidth: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: paragraphSpacingPoints) {
            if page.isTitlePage {
                let headLayout = page.openingArt?.layout ?? page.openingFlourish?.layout
                let isLeft = headLayout == "left"
                let isRight = headLayout == "right"
                if isLeft || isRight {
                    HStack(alignment: .top, spacing: 12) {
                        if isLeft, let art = page.openingArt {
                            titleArtView(art)
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            titleHeadingViews(centered: false)
                            if let flourish = page.openingFlourish {
                                titleFlourishView(flourish)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        if isRight, let art = page.openingArt {
                            titleArtView(art)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, 4)
                    Divider().overlay(palette.border)
                } else {
                    VStack(alignment: .center, spacing: 6) {
                        if let art = page.openingArt {
                            titleArtView(art)
                                .frame(maxWidth: .infinity, alignment: .center)
                        }
                        titleHeadingViews(centered: true)
                        if let flourish = page.openingFlourish {
                            titleFlourishView(flourish)
                                .frame(maxWidth: .infinity, alignment: .center)
                        }
                        Divider().overlay(palette.border)
                    }
                    .frame(maxWidth: .infinity, alignment: .center)
                    .padding(.bottom, 4)
                }
            }

            ForEach(page.slices) { slice in
                if slice.isImage {
                    imageSliceView(slice)
                } else {
                    textSliceView(slice)
                }
            }

            Spacer(minLength: 0)
        }
        .padding(.horizontal, CGFloat(settings.pageMargin))
        .padding(.top, 70)
        .padding(.bottom, 54)
        .frame(maxWidth: min(containerWidth, CGFloat(settings.contentWidth)), maxHeight: .infinity, alignment: .topLeading)
        .frame(maxWidth: .infinity)
        .background(palette.bg)
        .contentShape(Rectangle())
        // Tap zones are a simultaneous gesture on the page itself (not an
        // overlay), so long-press selection, context menus and the page-curl
        // pan gesture all keep working.
        .simultaneousGesture(
            SpatialTapGesture()
                .onEnded { value in
                    let x = value.location.x
                    let width = max(containerWidth, 1)
                    if x < width * 0.28 {
                        curlController.previousPage()
                    } else if x > width * 0.72 {
                        curlController.nextPage()
                    } else {
                        onToggleChrome()
                    }
                }
        )
    }

    /// Applies book typography: drop cap on the chapter's first paragraph,
    /// first-line indent on subsequent paragraphs, justified alignment.
    private func formattedParagraph(_ slice: PageSlice) -> Text {
        let baseFont = FontRegistrar.font(for: settings.fontFamily, size: CGFloat(settings.fontSize))
        if slice.isOpeningParagraph, let first = slice.text.first {
            let rest = String(slice.text.dropFirst())
            let cap = Text(String(first))
                .font(FontRegistrar.font(for: settings.fontFamily, size: CGFloat(settings.fontSize) * 2.1, weight: .semibold))
                .foregroundStyle(palette.accent)
            return cap + Text(rest).font(baseFont).foregroundStyle(palette.text)
        }
        let indent = slice.isContinuation ? "" : "\u{2003}\u{2003}"
        return Text(indent + slice.text).font(baseFont).foregroundStyle(palette.text)
    }

    @ViewBuilder
    private func textSliceView(_ slice: PageSlice) -> some View {
        let isHighlighted = activeTTSSpannedParagraphs.contains(slice.paragraphIndex)
        formattedParagraph(slice)
            .lineSpacing(lineSpacingPoints)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, isHighlighted ? 6 : 0)
            .padding(.horizontal, isHighlighted ? 10 : 0)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(isHighlighted ? palette.highlightBg : Color.clear)
            )
            .overlay(alignment: .leading) {
                if isHighlighted {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(palette.accent)
                        .frame(width: 3)
                        .padding(.vertical, 4)
                }
            }
            .contextMenu {
                Button {
                    onSpeakParagraph(slice.paragraphIndex)
                } label: {
                    Label("Nghe từ đoạn này", systemImage: "headphones")
                }
                Button {
                    onBookmarkParagraph(slice.paragraphIndex)
                } label: {
                    Label("Đánh dấu đoạn này", systemImage: "bookmark")
                }
                Button {
                    onAskAIParagraph(String(slice.text.prefix(120)))
                } label: {
                    Label("Hỏi Trợ lý AI", systemImage: "sparkles")
                }
                Button {
                    UIPasteboard.general.string = slice.text
                } label: {
                    Label("Sao chép đoạn", systemImage: "doc.on.doc")
                }
            }
    }

    @ViewBuilder
    private func imageSliceView(_ slice: PageSlice) -> some View {
        if let key = slice.imageKey,
           let image = resolveImage(key: key) {
            let role = slice.imageRole ?? .figure
            VStack(spacing: 4) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: Self.imageWidth(for: role, settings: settings, layout: slice.imageLayout), maxHeight: max(slice.imageHeight, 40))
                    .frame(maxWidth: .infinity, alignment: .center)
                if let alt = slice.imageAlt, !alt.isEmpty, role == .figure {
                    Text(alt)
                        .font(.caption2)
                        .italic()
                        .foregroundStyle(palette.muted)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, role == .flourish ? 2 : 6)
        }
    }

    private var pageFooterBar: some View {
        let total = max(pages.count, 1)
        let current = min(currentPageIndex + 1, total)
        let ratio = Double(current) / Double(total)

        return VStack(spacing: 4) {
            ProgressView(value: ratio)
                .tint(palette.accent.opacity(0.75))
            HStack {
                Text(chapter.title)
                    .lineLimit(1)
                Spacer()
                Text("Trang \(current) / \(total)")
                    .monospacedDigit()
            }
            .font(FontRegistrar.font(for: .beVietnamPro, size: 11, weight: .medium))
            .foregroundStyle(palette.muted)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 10)
        .allowsHitTesting(false)
    }

    private var paragraphSpacingPoints: CGFloat {
        CGFloat(settings.fontSize * settings.paragraphSpacing * 0.85)
    }

    private var lineSpacingPoints: CGFloat {
        CGFloat(max(settings.fontSize * (settings.lineHeight - 1.2), 4))
    }

    private func pageIndex(containing paragraphIndex: Int) -> Int? {
        pages.firstIndex { page in
            page.slices.contains { $0.paragraphIndex == paragraphIndex }
        }
    }

    private func resolveImage(key: String) -> UIImage? {
        imageCache.image(for: key, in: images)
    }

    /// Matches the source EPUB's responsive ornament proportions (art 50%,
    /// flourish 7.2em, scene 16%, ending 34%, crest 38%) at full opacity.
    nonisolated static func imageWidth(
        for role: ChapterImageRole,
        settings: ReaderSettings,
        layout: String? = nil
    ) -> CGFloat {
        let textWidth = max(160, CGFloat(settings.contentWidth) - CGFloat(settings.pageMargin * 2) - 8)
        let fontSize = CGFloat(settings.fontSize)
        switch role {
        case .art:
            let ratio: CGFloat
            switch layout {
            case "left": ratio = 0.27
            case "right": ratio = 0.32
            case "middle", "low": ratio = 0.4
            default: ratio = 0.5
            }
            return min(textWidth * ratio, fontSize * 13)
        case .flourish: return min(textWidth * 0.38, fontSize * 7.2)
        case .scene: return textWidth * 0.16
        case .ending: return min(textWidth * 0.34, fontSize * 11)
        case .crest: return textWidth * 0.38
        case .figure: return textWidth
        }
    }

    private static func makeLayoutKey(
        chapterId: String,
        viewportSize: CGSize,
        settings: ReaderSettings,
        imageCount: Int
    ) -> String {
        "\(chapterId)|\(Int(viewportSize.width))x\(Int(viewportSize.height))|\(settings.fontFamily.rawValue)|\(settings.fontSize)|\(settings.lineHeight)|\(settings.paragraphSpacing)|\(settings.pageMargin)|\(settings.contentWidth)|\(imageCount)"
    }

    private func rebuildPagesIfNeeded(layoutKey: String, viewportSize: CGSize, jumpToInitial: Bool) {
        if lastLayoutKey == layoutKey && !jumpToInitial {
            return
        }
        let previousParagraph = pages.indices.contains(currentPageIndex)
            ? pages[currentPageIndex].slices.first?.paragraphIndex
            : nil

        lastLayoutKey = layoutKey
        if jumpToInitial {
            pages = []
        }

        let requestID = UUID()
        paginationGate.id = requestID

        if let cached = PaginationCache.shared.pages(for: layoutKey) {
            applyPages(cached, jumpToInitial: jumpToInitial, previousParagraph: previousParagraph)
            prewarmAdjacentChapters(layoutKey: layoutKey, viewportSize: viewportSize)
            return
        }

        let chapter = self.chapter
        let settings = self.settings
        let images = self.images
        let imageCache = self.imageCache
        let lineSpacing = lineSpacingPoints
        let paragraphSpacing = paragraphSpacingPoints
        let initialParagraph = initialParagraphIndex
        let gate = paginationGate

        Task { @MainActor in
            let computed = await Task.detached(priority: .userInitiated) {
                Self.computePages(
                    chapter: chapter,
                    settings: settings,
                    viewportSize: viewportSize,
                    lineSpacing: lineSpacing,
                    paragraphSpacing: paragraphSpacing,
                    images: images,
                    imageCache: imageCache
                )
            }.value
            guard gate.id == requestID else { return }
            PaginationCache.shared.store(computed, for: layoutKey)
            pages = computed
            if jumpToInitial, let targetParagraph = initialParagraph,
               let matchedPage = computed.firstIndex(where: { $0.slices.contains(where: { $0.paragraphIndex == targetParagraph }) }) {
                currentPageIndex = matchedPage
            } else if let prev = previousParagraph,
                      let matchedPage = computed.firstIndex(where: { $0.slices.contains(where: { $0.paragraphIndex == prev }) }) {
                currentPageIndex = matchedPage
            } else {
                currentPageIndex = 0
            }
            prewarmAdjacentChapters(layoutKey: layoutKey, viewportSize: viewportSize)
        }
    }

    private func applyPages(_ computed: [ReaderPage], jumpToInitial: Bool, previousParagraph: Int?) {
        pages = computed
        if jumpToInitial, let targetParagraph = initialParagraphIndex,
           let matchedPage = computed.firstIndex(where: { $0.slices.contains(where: { $0.paragraphIndex == targetParagraph }) }) {
            currentPageIndex = matchedPage
        } else if let prev = previousParagraph,
                  let matchedPage = computed.firstIndex(where: { $0.slices.contains(where: { $0.paragraphIndex == prev }) }) {
            currentPageIndex = matchedPage
        } else {
            currentPageIndex = 0
        }
    }

    nonisolated private static func computePages(
        chapter: ChapterDTO,
        settings: ReaderSettings,
        viewportSize: CGSize,
        lineSpacing: CGFloat,
        paragraphSpacing: CGFloat,
        images: [String: String]?,
        imageCache: ChapterImageCache
    ) -> [ReaderPage] {
        // Decode only this chapter's illustrations off the main thread so page
        // turns and chapter heads never hitch on base64/image decoding.
        var chapterImageKeys = Set<String>()
        for raw in chapter.paragraphs {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if let marker = ChapterImageMarker.parse(trimmed) {
                chapterImageKeys.insert(marker.key)
            }
        }
        if !chapterImageKeys.isEmpty {
            imageCache.preload(images?.filter { chapterImageKeys.contains($0.key) })
        }
        return paginate(
            chapter: chapter,
            settings: settings,
            viewportSize: viewportSize,
            lineSpacing: lineSpacing,
            paragraphSpacing: paragraphSpacing,
            imageHeightProvider: { marker in
                guard let image = imageCache.image(for: marker.key, in: images) else { return nil }
                let width = imageWidth(for: marker.role, settings: settings, layout: marker.layout)
                let aspect = image.size.width > 0 ? image.size.height / image.size.width : 1
                let rawHeight = width * aspect
                let maxHeight = max(120, (viewportSize.height - 140) * 0.62)
                return min(rawHeight, maxHeight)
            }
        )
    }

    private func prewarmAdjacentChapters(layoutKey: String, viewportSize: CGSize) {
        let chapters = [previousChapter, nextChapter].compactMap { $0 }
        guard !chapters.isEmpty else { return }

        let settings = self.settings
        let images = self.images
        let imageCache = self.imageCache
        let lineSpacing = lineSpacingPoints
        let paragraphSpacing = paragraphSpacingPoints
        let imageCount = images?.count ?? 0

        for neighbor in chapters {
            let key = Self.makeLayoutKey(
                chapterId: neighbor.id,
                viewportSize: viewportSize,
                settings: settings,
                imageCount: imageCount
            )
            guard PaginationCache.shared.pages(for: key) == nil else { continue }
            Task.detached(priority: .utility) {
                let computed = Self.computePages(
                    chapter: neighbor,
                    settings: settings,
                    viewportSize: viewportSize,
                    lineSpacing: lineSpacing,
                    paragraphSpacing: paragraphSpacing,
                    images: images,
                    imageCache: imageCache
                )
                PaginationCache.shared.store(computed, for: key)
            }
        }
    }

    // MARK: - CoreText / NSAttributedString Pagination

    nonisolated private static func paginate(
        chapter: ChapterDTO,
        settings: ReaderSettings,
        viewportSize: CGSize,
        lineSpacing: CGFloat,
        paragraphSpacing: CGFloat,
        imageHeightProvider: (ChapterImageMarker) -> CGFloat?
    ) -> [ReaderPage] {
        let textWidth = max(160, viewportSize.width - CGFloat(settings.pageMargin * 2) - 8)
        let firstPageHeaderReserve: CGFloat = CGFloat(settings.fontSize + 4) * 2.8 + 44
        let baseContentHeight = max(140, viewportSize.height - 70 - 54 - 16)

        let uiFont = resolveUIFont(fontId: settings.fontFamily, size: CGFloat(settings.fontSize))
        let paragraphStyle = NSMutableParagraphStyle()
        paragraphStyle.lineSpacing = lineSpacing

        var builtPages: [ReaderPage] = []
        var currentSlices: [PageSlice] = []
        var usedHeight: CGFloat = 0
        var isFirstPage = true

        // Leading art / flourish markers belong to the chapter heading, as in the EPUB.
        var openingMarkers: [ChapterImageMarker] = []
        var openingCount = 0
        for raw in chapter.paragraphs {
            guard let marker = ChapterImageMarker.parse(raw.trimmingCharacters(in: .whitespacesAndNewlines)) else { break }
            if marker.role == .scene || marker.role == .ending || marker.role == .figure { break }
            openingMarkers.append(marker)
            openingCount += 1
        }
        let openingArt = openingMarkers.first { $0.role == .art || $0.role == .crest }
        let openingFlourish = openingMarkers.first { $0.role == .flourish }

        func flushPage() {
            guard !currentSlices.isEmpty || isFirstPage else { return }
            builtPages.append(
                ReaderPage(
                    id: builtPages.count,
                    isTitlePage: isFirstPage,
                    slices: currentSlices,
                    openingArt: isFirstPage ? openingArt : nil,
                    openingFlourish: isFirstPage ? openingFlourish : nil
                )
            )
            currentSlices = []
            usedHeight = 0
            isFirstPage = false
        }

        func availableHeightForCurrentPage() -> CGFloat {
            isFirstPage ? max(100, baseContentHeight - firstPageHeaderReserve) : baseContentHeight
        }

        for (pIdx, rawParagraph) in chapter.paragraphs.enumerated() {
            if pIdx < openingCount { continue }
            let trimmed = rawParagraph.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }

            // Illustration marker → image slice sized from the real bitmap.
            if let marker = ChapterImageMarker.parse(trimmed) {
                let imageHeight = imageHeightProvider(marker) ?? 0
                guard imageHeight > 0 else { continue }
                let needed = imageHeight + (currentSlices.isEmpty ? 0 : paragraphSpacing)
                if availableHeightForCurrentPage() - usedHeight < needed && !currentSlices.isEmpty {
                    flushPage()
                }
                currentSlices.append(
                    PageSlice(
                        id: "\(pIdx)-img",
                        paragraphIndex: pIdx,
                        text: "",
                        imageKey: marker.key,
                        imageRole: marker.role,
                        imageAlt: marker.alt,
                        imageLayout: marker.layout,
                        imageHeight: imageHeight
                    )
                )
                usedHeight += imageHeight + (currentSlices.count > 1 ? paragraphSpacing : 0)
                continue
            }

            var remaining = trimmed
            var partCounter = 0

            while !remaining.isEmpty {
                let remainingHeight = availableHeightForCurrentPage() - usedHeight - (currentSlices.isEmpty ? 0 : paragraphSpacing)
                if remainingHeight < uiFont.lineHeight * 1.4 && !currentSlices.isEmpty {
                    flushPage()
                    continue
                }

                let maxHeight = max(uiFont.lineHeight * 1.5, availableHeightForCurrentPage() - usedHeight - (currentSlices.isEmpty ? 0 : paragraphSpacing))

                let isFirstParagraph = pIdx == openingCount
                // First chunk of a body paragraph carries a two-em first-line
                // indent, so measure with it to avoid a line overflowing the page.
                let indentPrefix = (partCounter == 0 && !isFirstParagraph) ? "\u{2003}\u{2003}" : ""
                let fullMeasure = measureHeight(indentPrefix + remaining, width: textWidth, font: uiFont, paragraphStyle: paragraphStyle)
                if fullMeasure <= maxHeight {
                    currentSlices.append(
                        PageSlice(
                            id: "\(pIdx)-\(partCounter)",
                            paragraphIndex: pIdx,
                            text: remaining,
                            isOpeningParagraph: isFirstParagraph && partCounter == 0,
                            isContinuation: partCounter > 0
                        )
                    )
                    usedHeight += fullMeasure + (currentSlices.count > 1 ? paragraphSpacing : 0)
                    remaining = ""
                } else {
                    let measured = indentPrefix + remaining
                    let splitIndex = findFittingPrefixIndex(
                        in: measured,
                        width: textWidth,
                        maxHeight: maxHeight,
                        font: uiFont,
                        paragraphStyle: paragraphStyle
                    )
                    let measuredChunk = String(measured[..<splitIndex])
                    let chunk = measuredChunk
                        .dropFirst(indentPrefix.count)
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    let consumed = measuredChunk.count - indentPrefix.count
                    let tail = String(remaining.dropFirst(max(0, consumed)))
                        .trimmingCharacters(in: .whitespacesAndNewlines)

                    if chunk.isEmpty {
                        if !currentSlices.isEmpty {
                            flushPage()
                        } else {
                            // Force progress on extraordinarily narrow viewports
                            currentSlices.append(
                                PageSlice(id: "\(pIdx)-\(partCounter)", paragraphIndex: pIdx, text: remaining)
                            )
                            remaining = ""
                        }
                    } else {
                        currentSlices.append(
                            PageSlice(
                                id: "\(pIdx)-\(partCounter)",
                                paragraphIndex: pIdx,
                                text: chunk,
                                isOpeningParagraph: isFirstParagraph && partCounter == 0,
                                isContinuation: partCounter > 0
                            )
                        )
                        partCounter += 1
                        remaining = tail
                        flushPage()
                    }
                }
            }
        }

        if !currentSlices.isEmpty || builtPages.isEmpty {
            flushPage()
        }

        return builtPages
    }

    nonisolated private static func resolveUIFont(fontId: ReaderFontId, size: CGFloat) -> UIFont {
        FontRegistrar.uiFont(for: fontId, size: size)
    }

    nonisolated private static func measureHeight(
        _ text: String,
        width: CGFloat,
        font: UIFont,
        paragraphStyle: NSParagraphStyle
    ) -> CGFloat {
        let attr = NSAttributedString(
            string: text,
            attributes: [.font: font, .paragraphStyle: paragraphStyle]
        )
        let rect = attr.boundingRect(
            with: CGSize(width: width, height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            context: nil
        )
        return ceil(rect.height)
    }

    nonisolated private static func findFittingPrefixIndex(
        in text: String,
        width: CGFloat,
        maxHeight: CGFloat,
        font: UIFont,
        paragraphStyle: NSParagraphStyle
    ) -> String.Index {
        let chars = Array(text)
        guard chars.count > 1 else { return text.endIndex }

        var low = 1
        var high = chars.count
        var best = 1

        while low <= high {
            let mid = (low + high) / 2
            let candidate = String(chars[0..<mid])
            let h = measureHeight(candidate, width: width, font: font, paragraphStyle: paragraphStyle)
            if h <= maxHeight {
                best = mid
                low = mid + 1
            } else {
                high = mid - 1
            }
        }

        // Snap back to word boundary if possible
        var adjusted = best
        if adjusted < chars.count {
            while adjusted > 1 && !chars[adjusted].isWhitespace && !chars[adjusted - 1].isWhitespace {
                adjusted -= 1
            }
            if adjusted <= 1 {
                adjusted = best
            }
        }

        return text.index(text.startIndex, offsetBy: adjusted)
    }
}

private final class PaginationGate {
    var id = UUID()
}

private final class PaginationCache: @unchecked Sendable {
    static let shared = PaginationCache()

    private let lock = NSLock()
    private var entries: [String: [PagedReaderView.ReaderPage]] = [:]
    private var order: [String] = []
    private let limit = 10

    func pages(for key: String) -> [PagedReaderView.ReaderPage]? {
        lock.lock()
        defer { lock.unlock() }
        return entries[key]
    }

    func store(_ pages: [PagedReaderView.ReaderPage], for key: String) {
        lock.lock()
        defer { lock.unlock() }
        if entries[key] == nil {
            order.append(key)
        }
        entries[key] = pages
        while order.count > limit {
            let oldest = order.removeFirst()
            entries.removeValue(forKey: oldest)
        }
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}
