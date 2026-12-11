import CoreText
import SwiftUI
import UIKit

public struct PagedReaderView: View {
    public struct PageSlice: Identifiable, Equatable {
        public let id: String
        public let paragraphIndex: Int
        public let text: String
    }

    public struct ReaderPage: Identifiable, Equatable {
        public let id: Int
        public let isTitlePage: Bool
        public let slices: [PageSlice]
    }

    public let novelTitle: String
    public let chapter: ChapterDTO
    public let settings: ReaderSettings
    public let palette: ReaderThemePalette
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

    public init(
        novelTitle: String,
        chapter: ChapterDTO,
        settings: ReaderSettings,
        palette: ReaderThemePalette,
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
            let layoutKey = "\(chapter.id)|\(Int(safeSize.width))x\(Int(safeSize.height))|\(settings.fontFamily.rawValue)|\(settings.fontSize)|\(settings.lineHeight)|\(settings.paragraphSpacing)|\(settings.pageMargin)"

            ZStack(alignment: .bottom) {
                if pages.isEmpty {
                    ProgressView()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    TabView(selection: $currentPageIndex) {
                        ForEach(pages) { page in
                            pageContentView(page, containerWidth: proxy.size.width)
                                .tag(page.id)
                        }
                    }
                    .tabViewStyle(.page(indexDisplayMode: .never))
                    .overlay(tapZonesOverlay(width: proxy.size.width))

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
                    Divider().overlay(palette.border)
                }
                .padding(.bottom, 4)
            }

            ForEach(page.slices) { slice in
                let isHighlighted = activeTTSSpannedParagraphs.contains(slice.paragraphIndex)
                Text(slice.text)
                    .font(FontRegistrar.font(for: settings.fontFamily, size: CGFloat(settings.fontSize)))
                    .foregroundStyle(palette.text)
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

            Spacer(minLength: 0)
        }
        .padding(.horizontal, CGFloat(settings.pageMargin))
        .padding(.top, 70)
        .padding(.bottom, 54)
        .frame(maxWidth: min(containerWidth, CGFloat(settings.contentWidth)), maxHeight: .infinity, alignment: .topLeading)
        .frame(maxWidth: .infinity)
    }

    private func tapZonesOverlay(width: CGFloat) -> some View {
        HStack(spacing: 0) {
            Color.clear
                .frame(width: width * 0.25)
                .contentShape(Rectangle())
                .onTapGesture {
                    goToPreviousPageOrChapter()
                }

            Color.clear
                .frame(width: width * 0.50)
                .contentShape(Rectangle())
                .onTapGesture {
                    onToggleChrome()
                }

            Color.clear
                .frame(width: width * 0.25)
                .contentShape(Rectangle())
                .onTapGesture {
                    goToNextPageOrChapter()
                }
        }
        .padding(.top, 64)
        .padding(.bottom, 48)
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

    private func goToPreviousPageOrChapter() {
        if currentPageIndex > 0 {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            withAnimation(.easeInOut(duration: 0.2)) {
                currentPageIndex -= 1
            }
        } else {
            onRequestPreviousChapter()
        }
    }

    private func goToNextPageOrChapter() {
        if currentPageIndex + 1 < pages.count {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            withAnimation(.easeInOut(duration: 0.2)) {
                currentPageIndex += 1
            }
        } else {
            onRequestNextChapter()
        }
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
            paragraphSpacing: paragraphSpacingPoints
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
        paragraphSpacing: CGFloat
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

        func flushPage() {
            guard !currentSlices.isEmpty || isFirstPage else { return }
            builtPages.append(
                ReaderPage(
                    id: builtPages.count,
                    isTitlePage: isFirstPage,
                    slices: currentSlices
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
            let trimmed = rawParagraph.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }

            var remaining = trimmed
            var partCounter = 0

            while !remaining.isEmpty {
                let remainingHeight = availableHeightForCurrentPage() - usedHeight - (currentSlices.isEmpty ? 0 : paragraphSpacing)
                if remainingHeight < uiFont.lineHeight * 1.4 && !currentSlices.isEmpty {
                    flushPage()
                    continue
                }

                let maxHeight = max(uiFont.lineHeight * 1.5, availableHeightForCurrentPage() - usedHeight - (currentSlices.isEmpty ? 0 : paragraphSpacing))
                let fullMeasure = measureHeight(remaining, width: textWidth, font: uiFont, paragraphStyle: paragraphStyle)

                if fullMeasure <= maxHeight {
                    currentSlices.append(
                        PageSlice(id: "\(pIdx)-\(partCounter)", paragraphIndex: pIdx, text: remaining)
                    )
                    usedHeight += fullMeasure + (currentSlices.count > 1 ? paragraphSpacing : 0)
                    remaining = ""
                } else {
                    let splitIndex = findFittingPrefixIndex(
                        in: remaining,
                        width: textWidth,
                        maxHeight: maxHeight,
                        font: uiFont,
                        paragraphStyle: paragraphStyle
                    )
                    let chunk = String(remaining[..<splitIndex]).trimmingCharacters(in: .whitespacesAndNewlines)
                    let tail = String(remaining[splitIndex...]).trimmingCharacters(in: .whitespacesAndNewlines)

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
                            PageSlice(id: "\(pIdx)-\(partCounter)", paragraphIndex: pIdx, text: chunk)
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
