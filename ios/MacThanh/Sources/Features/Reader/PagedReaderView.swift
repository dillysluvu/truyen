import CoreText
import SwiftUI
import UIKit

public struct PagedReaderView: View {
    public struct PageSlice: Identifiable, Equatable {
        public let id: String
        public let paragraphIndex: Int
        public let text: String
        public let imageKey: String?
        public let imageRole: ChapterImageRole?
        public let imageAlt: String?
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
            self.imageHeight = imageHeight
            self.isOpeningParagraph = isOpeningParagraph
            self.isContinuation = isContinuation
        }

        public var isImage: Bool { imageKey != nil }
    }

    public struct ReaderPage: Identifiable, Equatable {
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
    @State private var imageCache: [String: UIImage] = [:]

    public init(
        novelTitle: String,
        chapter: ChapterDTO,
        settings: ReaderSettings,
        palette: ReaderThemePalette,
        images: [String: String]? = nil,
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
            let layoutKey = "\(chapter.id)|\(Int(safeSize.width))x\(Int(safeSize.height))|\(settings.fontFamily.rawValue)|\(settings.fontSize)|\(settings.lineHeight)|\(settings.paragraphSpacing)|\(settings.pageMargin)|\(images?.count ?? 0)"

            ZStack(alignment: .bottom) {
                palette.bg.ignoresSafeArea()

                if pages.isEmpty {
                    ProgressView()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    PageCurlView(
                        pageCount: pages.count,
                        contentKey: layoutKey,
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
                    withAnimation(.easeInOut(duration: 0.28)) {
                        currentPageIndex = targetPage
                    }
                }
            }
        }
    }

    private func pageContentView(_ page: ReaderPage, containerWidth: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: paragraphSpacingPoints) {
            if page.isTitlePage {
                VStack(alignment: .leading, spacing: 6) {
                    if let art = page.openingArt, let image = resolveImage(key: art.key) {
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: 208)
                            .frame(maxWidth: .infinity, alignment: .center)
                    }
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
                    if let flourish = page.openingFlourish, let image = resolveImage(key: flourish.key) {
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: 115)
                            .frame(maxWidth: .infinity, alignment: .center)
                    }
                    Divider().overlay(palette.border)
                }
                .padding(.bottom, 4)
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
            let isInk = role != .figure
            VStack(spacing: 4) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: imageWidth(for: role, containerWidth: nil), maxHeight: max(slice.imageHeight, 40))
                    .opacity(isInk ? 0.92 : 1)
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
        if let cached = imageCache[key] { return cached }
        guard let dataUrl = images?[key],
              let commaIndex = dataUrl.firstIndex(of: ",") else {
            return nil
        }
        let base64 = String(dataUrl[dataUrl.index(after: commaIndex)...])
        guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters),
              let image = UIImage(data: data) else {
            return nil
        }
        imageCache[key] = image
        return image
    }

    private func imageWidth(for role: ChapterImageRole, containerWidth: CGFloat?) -> CGFloat {
        let base = CGFloat(settings.contentWidth) - CGFloat(settings.pageMargin * 2)
        switch role {
        case .art: return min(base * 0.5, 208)
        case .flourish: return min(base * 0.38, 115)
        case .scene: return min(max(base * 0.16, 58), 144)
        case .ending: return min(base * 0.34, 176)
        case .crest: return min(base * 0.48, 192)
        case .figure: return min(base, 560)
        }
    }

    private func rebuildPagesIfNeeded(layoutKey: String, viewportSize: CGSize, jumpToInitial: Bool) {
        if lastLayoutKey == layoutKey && !jumpToInitial {
            return
        }
        let previousParagraph = pages.indices.contains(currentPageIndex)
            ? pages[currentPageIndex].slices.first?.paragraphIndex
            : nil

        lastLayoutKey = layoutKey
        let computed = Self.paginate(
            chapter: chapter,
            settings: settings,
            viewportSize: viewportSize,
            lineSpacing: lineSpacingPoints,
            paragraphSpacing: paragraphSpacingPoints,
            imageHeightProvider: { marker in
                guard let image = resolveImage(key: marker.key) else { return nil }
                let width = imageWidth(for: marker.role, containerWidth: nil)
                let aspect = image.size.width > 0 ? image.size.height / image.size.width : 1
                let rawHeight = width * aspect
                let maxHeight = max(120, (viewportSize.height - 140) * 0.62)
                return min(rawHeight, maxHeight)
            }
        )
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

    // MARK: - CoreText / NSAttributedString Pagination

    private static func paginate(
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

    private static func resolveUIFont(fontId: ReaderFontId, size: CGFloat) -> UIFont {
        FontRegistrar.uiFont(for: fontId, size: size)
    }

    private static func measureHeight(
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

    private static func findFittingPrefixIndex(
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

private extension Array {
    subscript(safe index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}
