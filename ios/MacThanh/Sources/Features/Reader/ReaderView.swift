import SwiftUI
import UIKit

public struct ReaderView: View {
    public let novelId: String
    public let initialChapterIndex: Int?
    public let initialParagraphIndex: Int?

    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController
    @Environment(\.dismiss) private var dismiss

    @State private var novel: NovelDTO?
    @State private var chapters: [ChapterDTO] = []
    @State private var currentChapter: ChapterDTO?
    @State private var visibleParagraphIndex: Int = 0
    @State private var isLoading: Bool = true
    @State private var isChromeVisible: Bool = true

    @State private var showTocSheet: Bool = false
    @State private var showBookmarkSheet: Bool = false
    @State private var showSettingsSheet: Bool = false
    @State private var showAISheet: Bool = false
    @State private var aiPrefilledTerm: String?

    @State private var touchToListenEnabled: Bool = false
    @AppStorage("macthanh.reader.volumePageTurnEnabled") private var volumePageTurnEnabled: Bool = false
    @AppStorage("macthanh.reader.brightnessGestureEnabled") private var brightnessGestureEnabled: Bool = true
    @State private var brightnessHUDValue: CGFloat?
    @State private var dragStartBrightness: CGFloat?

    @State private var volumeObserver = VolumeButtonObserver()
    @State private var pagedCurlController = PageCurlController()
    @State private var chapterImageCache = ChapterImageCache()
    @State private var progressDebounceTask: Task<Void, Never>?
    @State private var autoScrollController = AutoScrollController()
    @State private var scrollProxyRef: ScrollViewProxy?
    @State private var isCheckingUpdates: Bool = false

    public init(
        novelId: String,
        initialChapterIndex: Int? = nil,
        initialParagraphIndex: Int? = nil
    ) {
        self.novelId = novelId
        self.initialChapterIndex = initialChapterIndex
        self.initialParagraphIndex = initialParagraphIndex
    }

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var settings: ReaderSettings {
        themeManager.settings
    }

    private var activeTTSParagraphIndex: Int? {
        guard ttsController.currentNovelId == novelId,
              let chapter = currentChapter,
              ttsController.currentChapterIndex == chapter.index else {
            return nil
        }
        return ttsController.currentSentence?.paragraphIndex
    }

    private var activeTTSSpannedParagraphs: Set<Int> {
        guard ttsController.currentNovelId == novelId,
              let chapter = currentChapter,
              ttsController.currentChapterIndex == chapter.index,
              let sentence = ttsController.currentSentence else {
            return []
        }
        var set: Set<Int> = [sentence.paragraphIndex]
        if let end = sentence.endParagraphIndex, end >= sentence.paragraphIndex {
            for idx in sentence.paragraphIndex...end {
                set.insert(idx)
            }
        }
        if let spans = sentence.paragraphSpans {
            for span in spans {
                set.insert(span.paragraphIndex)
            }
        }
        return set
    }

    public var body: some View {
        ZStack {
            palette.bg.ignoresSafeArea()

            if isLoading {
                ProgressView("Đang mở chương...")
                    .foregroundStyle(palette.muted)
            } else if let chapter = currentChapter {
                readingSurface(chapter: chapter)
            } else {
                emptyChapterState
            }

            leftEdgeBrightnessGestureStrip

            if let brightnessHUDValue {
                brightnessHUD(brightnessHUDValue)
                    .transition(.opacity)
            }

            if settings.readingMode == .scroll && autoScrollController.isScrolling {
                autoScrollFloatingPill
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            if isChromeVisible {
                chromeOverlay
                    .transition(.opacity)
            } else if settings.readingMode == .scroll, let chapter = currentChapter {
                minimalReadingFooter(chapter: chapter)
                    .transition(.opacity)
            }
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
        .toolbar(.hidden, for: .tabBar)
        .statusBarHidden(!isChromeVisible)
        .task(id: novelId) {
            await loadInitialContent()
        }
        .onAppear {
            environment.isReaderFocused = true
            autoScrollController.updateSpeed(settings.autoScrollSpeed)
            syncKeepAwake()
            syncVolumeObserver()
        }
        .onDisappear {
            environment.isReaderFocused = false
            UIApplication.shared.isIdleTimerDisabled = false
            volumeObserver.stop()
            autoScrollController.pause()
            progressDebounceTask?.cancel()
            progressDebounceTask = nil
            Task {
                await persistProgress()
                await environment.syncWidgetSnapshot()
            }
        }
        .onChange(of: settings.tts.keepAwake) { _, _ in
            syncKeepAwake()
        }
        .onChange(of: settings.autoScrollSpeed) { _, newSpeed in
            autoScrollController.updateSpeed(newSpeed)
        }
        .onChange(of: settings.readingMode) { _, newMode in
            if newMode == .paged {
                autoScrollController.pause()
            } else if let chapter = currentChapter {
                preloadChapterImages(chapter)
            }
        }
        .onChange(of: volumePageTurnEnabled) { _, _ in
            syncVolumeObserver()
        }
        .onChange(of: ttsController.playbackState) { _, newState in
            syncVolumeObserver()
            if newState == .playing || newState == .loading {
                autoScrollController.pause()
            }
        }
        .onChange(of: ttsController.currentChapterIndex) { _, newChapterIndex in
            guard ttsController.currentNovelId == novelId,
                  let newChapterIndex,
                  currentChapter?.index != newChapterIndex else {
                return
            }
            Task {
                await openChapter(index: newChapterIndex, scrollToParagraph: 0)
            }
        }
        .sheet(isPresented: $showTocSheet) {
            TocDrawerSheet(
                novelTitle: novel?.title ?? "Mục lục",
                chapters: chapters,
                currentChapterIndex: currentChapter?.index ?? 1,
                palette: palette
            ) { selectedIndex in
                Task { await openChapter(index: selectedIndex, scrollToParagraph: 0) }
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showBookmarkSheet) {
            BookmarkSheet(
                novelId: novelId,
                currentChapter: currentChapter,
                currentParagraphIndex: activeTTSParagraphIndex ?? visibleParagraphIndex,
                palette: palette,
                libraryStore: environment.libraryStore,
                onSelectBookmark: { bookmark in
                    Task {
                        await openChapter(
                            index: bookmark.chapterIndex,
                            scrollToParagraph: bookmark.paragraphIndex
                        )
                    }
                },
                onBookmarkChanged: {
                    environment.cloudSyncManager.scheduleDebouncedAutoSync()
                }
            )
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showSettingsSheet) {
            ReaderSettingsSheet(
                touchToListenEnabled: $touchToListenEnabled,
                volumePageTurnEnabled: $volumePageTurnEnabled,
                brightnessGestureEnabled: $brightnessGestureEnabled
            )
            .environment(environment)
            .environment(themeManager)
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showAISheet) {
            if let novel, let chapter = currentChapter {
                let previous = chapters.first(where: { $0.index == chapter.index - 1 })
                AIAssistSheet(
                    novel: novel,
                    currentChapter: chapter,
                    previousChapter: previous,
                    initialMode: aiPrefilledTerm == nil ? .summary : .explainTerm,
                    initialTerm: aiPrefilledTerm ?? "",
                    palette: palette,
                    aiService: environment.aiClient,
                    store: environment.libraryStore,
                    keychain: environment.keychain,
                    onChapterSaved: { updatedChapter in
                        currentChapter = updatedChapter
                        if let idx = chapters.firstIndex(where: { $0.index == updatedChapter.index }) {
                            chapters[idx] = updatedChapter
                        }
                    }
                )
            }
        }
    }

    @ViewBuilder
    private func readingSurface(chapter: ChapterDTO) -> some View {
        if settings.readingMode == .paged {
            let previousChapter = chapters.first(where: { $0.index == chapter.index - 1 })
            let nextChapter = chapters.first(where: { $0.index == chapter.index + 1 })
            PagedReaderView(
                novelTitle: novel?.title ?? "",
                chapter: chapter,
                settings: settings,
                palette: palette,
                images: novel?.images,
                imageCache: chapterImageCache,
                previousChapter: previousChapter,
                nextChapter: nextChapter,
                curlController: pagedCurlController,
                initialParagraphIndex: visibleParagraphIndex,
                activeTTSParagraphIndex: activeTTSParagraphIndex,
                activeTTSSpannedParagraphs: activeTTSSpannedParagraphs,
                onToggleChrome: {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        isChromeVisible.toggle()
                    }
                },
                onSpeakParagraph: { paragraphIdx in
                    Task { await playFromParagraph(paragraphIdx, in: chapter) }
                },
                onBookmarkParagraph: { paragraphIdx in
                    Task { await addQuickBookmark(chapter: chapter, paragraphIndex: paragraphIdx) }
                },
                onAskAIParagraph: { term in
                    aiPrefilledTerm = term
                    showAISheet = true
                },
                onVisibleParagraphChanged: { paragraphIdx in
                    guard paragraphIdx != visibleParagraphIndex else { return }
                    visibleParagraphIndex = paragraphIdx
                    UIImpactFeedbackGenerator(style: .soft).impactOccurred()
                    schedulePersistProgress()
                },
                onRequestPreviousChapter: {
                    if chapter.index > 1 {
                        Task { await openChapter(index: chapter.index - 1, scrollToParagraph: 0) }
                    }
                },
                onRequestNextChapter: {
                    let total = max(chapters.count, novel?.chapterCount ?? 0)
                    if chapter.index < total {
                        Task { await openChapter(index: chapter.index + 1, scrollToParagraph: 0) }
                    }
                }
            )
        } else {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: paragraphSpacingPoints) {
                        chapterHeader(chapter)

                        ForEach(Array(chapter.paragraphs.enumerated()), id: \.offset) { index, paragraph in
                            let isHighlighted = activeTTSSpannedParagraphs.contains(index)

                            if let marker = ChapterImageMarker.parse(paragraph) {
                                chapterImageRow(marker: marker)
                                    .id(index)
                                    .onAppear {
                                        guard visibleParagraphIndex != index else { return }
                                        visibleParagraphIndex = index
                                        schedulePersistProgress()
                                    }
                            } else {
                                paragraphRow(
                                    index: index,
                                    text: paragraph,
                                    isHighlighted: isHighlighted,
                                    chapter: chapter,
                                    isOpening: index == firstBodyParagraphIndex(chapter)
                                )
                                .id(index)
                                .onAppear {
                                    guard visibleParagraphIndex != index else { return }
                                    visibleParagraphIndex = index
                                    schedulePersistProgress()
                                }
                            }
                        }

                        chapterFooterNavigation(chapter)
                    }
                    .padding(.horizontal, CGFloat(settings.pageMargin))
                    .padding(.top, 74)
                    .padding(.bottom, 110)
                    .frame(maxWidth: CGFloat(settings.contentWidth), alignment: .leading)
                    .frame(maxWidth: .infinity)
                    .background(ScrollViewAutoScrollBridge(controller: autoScrollController))
                }
                .contentShape(Rectangle())
                .onTapGesture {
                    if !touchToListenEnabled {
                        withAnimation(.easeInOut(duration: 0.2)) {
                            isChromeVisible.toggle()
                        }
                    }
                }
                .onAppear {
                    scrollProxyRef = proxy
                    if let target = initialParagraphIndex, target > 0 {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
                            proxy.scrollTo(target, anchor: .top)
                        }
                    }
                }
                .onChange(of: activeTTSParagraphIndex) { _, newParagraphIndex in
                    guard settings.tts.autoScroll,
                          let newParagraphIndex else {
                        return
                    }
                    withAnimation(.easeInOut(duration: 0.32)) {
                        proxy.scrollTo(newParagraphIndex, anchor: .center)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func chapterImageRow(marker: ChapterImageMarker) -> some View {
        if let image = chapterImageCache.image(for: marker.key, in: novel?.images) {
            let maxWidth = PagedReaderView.imageWidth(
                for: marker.role,
                settings: settings,
                layout: marker.layout
            )
            VStack(spacing: 4) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: maxWidth)
                if let alt = marker.alt, !alt.isEmpty, marker.role == .figure {
                    Text(alt)
                        .font(.caption2)
                        .italic()
                        .foregroundStyle(palette.muted)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, marker.role == .flourish ? 2 : 6)
        }
    }

    /// Index of the first prose paragraph (skipping leading illustration markers).
    private func firstBodyParagraphIndex(_ chapter: ChapterDTO) -> Int {
        for (idx, raw) in chapter.paragraphs.enumerated() {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { continue }
            if let marker = ChapterImageMarker.parse(trimmed) {
                if marker.role == .scene || marker.role == .ending || marker.role == .figure { return idx }
                continue
            }
            return idx
        }
        return 0
    }

    private func chapterHeader(_ chapter: ChapterDTO) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(novel?.title ?? "")
                .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                .foregroundStyle(palette.accent)
                .textCase(.uppercase)

            Text(chapter.title)
                .font(FontRegistrar.font(
                    for: settings.fontFamily,
                    size: CGFloat(settings.fontSize + 5),
                    weight: .bold
                ))
                .foregroundStyle(palette.text)

            Text("Chương \(chapter.index) · \(chapter.wordCount) chữ")
                .font(FontRegistrar.font(for: .beVietnamPro, size: 12))
                .foregroundStyle(palette.muted)

            Divider()
                .overlay(palette.border)
                .padding(.top, 4)
        }
        .padding(.bottom, 8)
    }

    /// Book-style paragraph text: drop cap on the chapter's first body
    /// paragraph, first-line indent on the rest, justified alignment.
    private func formattedScrollParagraph(text: String, isOpening: Bool) -> Text {
        let baseFont = FontRegistrar.font(for: settings.fontFamily, size: CGFloat(settings.fontSize))
        if isOpening, let first = text.first {
            let rest = String(text.dropFirst())
            return Text(String(first))
                .font(FontRegistrar.font(for: settings.fontFamily, size: CGFloat(settings.fontSize) * 2.1, weight: .semibold))
                .foregroundStyle(palette.accent)
                + Text(rest).font(baseFont).foregroundStyle(palette.text)
        }
        return Text("\u{2003}\u{2003}" + text)
            .font(baseFont)
            .foregroundStyle(palette.text)
    }

    private func paragraphRow(
        index: Int,
        text: String,
        isHighlighted: Bool,
        chapter: ChapterDTO,
        isOpening: Bool = false
    ) -> some View {
        formattedScrollParagraph(text: text, isOpening: isOpening)
            .lineSpacing(lineSpacingPoints)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, isHighlighted ? 8 : 2)
            .padding(.horizontal, isHighlighted ? 12 : 0)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(isHighlighted ? palette.highlightBg : Color.clear)
            )
            .overlay(alignment: .leading) {
                if isHighlighted {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(palette.accent)
                        .frame(width: 3)
                        .padding(.vertical, 6)
                }
            }
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(isHighlighted ? palette.highlightBorder : Color.clear, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .onTapGesture {
                if touchToListenEnabled {
                    Task { await playFromParagraph(index, in: chapter) }
                } else {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        isChromeVisible.toggle()
                    }
                }
            }
            .contextMenu {
                Button {
                    Task { await playFromParagraph(index, in: chapter) }
                } label: {
                    Label("Nghe từ đoạn này", systemImage: "headphones")
                }

                Button {
                    Task { await addQuickBookmark(chapter: chapter, paragraphIndex: index) }
                } label: {
                    Label("Đánh dấu đoạn này", systemImage: "bookmark")
                }

                Button {
                    aiPrefilledTerm = String(text.prefix(120))
                    showAISheet = true
                } label: {
                    Label("Hỏi Trợ lý AI", systemImage: "sparkles")
                }

                Button {
                    UIPasteboard.general.string = text
                    environment.showToast("Đã sao chép đoạn văn")
                } label: {
                    Label("Sao chép đoạn", systemImage: "doc.on.doc")
                }
            }
    }

    private func chapterFooterNavigation(_ chapter: ChapterDTO) -> some View {
        let hasPrev = chapter.index > 1
        let hasNext = chapter.index < max(chapters.count, novel?.chapterCount ?? 0)

        return VStack(spacing: 12) {
            Divider().overlay(palette.border)

            HStack(spacing: 12) {
                Button {
                    Task { await openChapter(index: chapter.index - 1, scrollToParagraph: 0) }
                } label: {
                    Label("Chương trước", systemImage: "chevron.left")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .foregroundStyle(hasPrev ? palette.text : palette.muted.opacity(0.45))
                }
                .buttonStyle(.plain)
                .disabled(!hasPrev)

                Button {
                    Task { await openChapter(index: chapter.index + 1, scrollToParagraph: 0) }
                } label: {
                    HStack {
                        Text("Chương tiếp")
                        Image(systemName: "chevron.right")
                    }
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .background(
                        hasNext ? palette.accent : palette.surface,
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                    )
                    .foregroundStyle(
                        hasNext
                            ? (palette.isDark ? Color.black : Color.white)
                            : palette.muted.opacity(0.45)
                    )
                }
                .buttonStyle(.plain)
                .disabled(!hasNext)
            }
        }
        .padding(.top, 20)
    }

    private var chromeOverlay: some View {
        VStack(spacing: 0) {
            // Top bar
            HStack(spacing: 12) {
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .frame(width: 36, height: 36)
                        .background(palette.surfaceElevated.opacity(0.92), in: Circle())
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(novel?.title ?? "")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .semibold))
                        .foregroundStyle(palette.text)
                        .lineLimit(1)
                    if let chapter = currentChapter {
                        Text(chapter.title)
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 11))
                            .foregroundStyle(palette.muted)
                            .lineLimit(1)
                    }
                }

                Spacer()

                if let activeNovel = novel, activeNovel.sourceURL != nil {
                    Button {
                        Task { await refreshChaptersFromWeb(activeNovel) }
                    } label: {
                        Group {
                            if isCheckingUpdates {
                                ProgressView().controlSize(.small)
                            } else {
                                Image(systemName: "arrow.triangle.2.circlepath")
                                    .font(.system(size: 14, weight: .semibold))
                            }
                        }
                        .foregroundStyle(palette.accent)
                        .frame(width: 36, height: 36)
                        .background(palette.surfaceElevated.opacity(0.92), in: Circle())
                    }
                    .disabled(isCheckingUpdates)
                    .accessibilityLabel("Kiểm tra chương mới")
                }

                if settings.readingMode == .scroll {
                    Button {
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        autoScrollController.toggle(speed: settings.autoScrollSpeed)
                    } label: {
                        Image(systemName: autoScrollController.isScrolling ? "pause.rectangle.fill" : "arrow.down.circle")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(autoScrollController.isScrolling ? palette.accent : palette.text)
                            .frame(width: 36, height: 36)
                            .background(
                                (autoScrollController.isScrolling ? palette.accentSoft : palette.surfaceElevated.opacity(0.92)),
                                in: Circle()
                            )
                    }
                    .accessibilityLabel("Tự cuộn rảnh tay")
                }

                Button {
                    touchToListenEnabled.toggle()
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    environment.showToast(
                        touchToListenEnabled
                            ? "Đã bật Chạm đoạn để nghe"
                            : "Đã tắt Chạm đoạn để nghe"
                    )
                } label: {
                    Image(systemName: touchToListenEnabled ? "hand.tap.fill" : "hand.tap")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(touchToListenEnabled ? palette.accent : palette.text)
                        .frame(width: 36, height: 36)
                        .background(
                            (touchToListenEnabled ? palette.accentSoft : palette.surfaceElevated.opacity(0.92)),
                            in: Circle()
                        )
                }
                .accessibilityLabel("Chạm đoạn để nghe")

                Button {
                    aiPrefilledTerm = nil
                    showAISheet = true
                } label: {
                    Image(systemName: "sparkles")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.accent)
                        .frame(width: 36, height: 36)
                        .background(palette.surfaceElevated.opacity(0.92), in: Circle())
                }
                .accessibilityLabel("Trợ lý AI")
            }
            .foregroundStyle(palette.text)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(palette.surface.opacity(0.94))
            .overlay(alignment: .bottom) {
                Divider().overlay(palette.border)
            }

            Spacer()

            // Bottom bar
            HStack(spacing: 0) {
                chromeActionButton(icon: "list.bullet", label: "Mục lục") {
                    showTocSheet = true
                }

                chromeActionButton(icon: "bookmark", label: "Dấu trang") {
                    showBookmarkSheet = true
                }

                chromeActionButton(
                    icon: isPlayingCurrentNovel ? "pause.circle.fill" : "play.circle.fill",
                    label: isPlayingCurrentNovel ? "Tạm dừng" : "Nghe",
                    highlighted: true
                ) {
                    Task { await toggleReaderPlayback() }
                }

                if ttsController.currentNovelId != nil {
                    chromeActionButton(icon: "waveform", label: "Trình phát") {
                        environment.showFullPlayer = true
                    }
                }

                chromeActionButton(icon: "textformat.size", label: "Hiển thị") {
                    showSettingsSheet = true
                }
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 6)
            .background(palette.surface.opacity(0.96))
            .overlay(alignment: .top) {
                Divider().overlay(palette.border)
            }
        }
    }

    private func chromeActionButton(
        icon: String,
        label: String,
        highlighted: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(spacing: 4) {
                Image(systemName: icon)
                    .font(.system(size: highlighted ? 22 : 17, weight: .semibold))
                Text(label)
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 10, weight: .medium))
            }
            .foregroundStyle(highlighted ? palette.accent : palette.text)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 4)
        }
        .buttonStyle(.plain)
    }

    private var leftEdgeBrightnessGestureStrip: some View {
        Group {
            if brightnessGestureEnabled {
                HStack {
                    Color.clear
                        .frame(width: 24)
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture(minimumDistance: 12)
                                .onChanged { value in
                                    let dy = abs(value.translation.height)
                                    let dx = abs(value.translation.width)
                                    guard dy > dx * 1.5 else { return }
                                    guard let screen = currentWindowSceneScreen else { return }
                                    if dragStartBrightness == nil {
                                        dragStartBrightness = screen.brightness
                                    }
                                    let baseline = dragStartBrightness ?? screen.brightness
                                    let delta = -value.translation.height / 280.0
                                    let updated = min(max(baseline + delta, 0.05), 1.0)
                                    screen.brightness = updated
                                    brightnessHUDValue = updated
                                }
                                .onEnded { _ in
                                    dragStartBrightness = nil
                                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
                                        withAnimation(.easeOut(duration: 0.25)) {
                                            brightnessHUDValue = nil
                                        }
                                    }
                                }
                        )
                    Spacer()
                }
                .ignoresSafeArea()
            }
        }
    }

    private func minimalReadingFooter(chapter: ChapterDTO) -> some View {
        let totalChapters = max(chapters.count, novel?.chapterCount ?? 1)
        let totalParagraphs = max(chapter.paragraphs.count, 1)
        let activeIdx = activeTTSParagraphIndex ?? visibleParagraphIndex
        let percent = Int((Double(min(max(activeIdx + 1, 1), totalParagraphs)) / Double(totalParagraphs) * 100.0).rounded())

        return VStack {
            Spacer()
            HStack {
                Text("Chương \(chapter.index)/\(totalChapters)")
                Spacer()
                Text("\(percent)%")
            }
            .font(FontRegistrar.font(for: .beVietnamPro, size: 11, weight: .medium))
            .foregroundStyle(palette.muted.opacity(0.8))
            .padding(.horizontal, 18)
            .padding(.bottom, 6)
        }
        .allowsHitTesting(false)
    }

    private var autoScrollFloatingPill: some View {
        VStack {
            Spacer()
            HStack(spacing: 12) {
                Button {
                    autoScrollController.pause()
                } label: {
                    Image(systemName: "pause.fill")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(palette.isDark ? Color.black : Color.white)
                        .frame(width: 28, height: 28)
                        .background(palette.accent, in: Circle())
                }
                .buttonStyle(.plain)

                Text("Tự cuộn \(String(format: "%.1fx", settings.autoScrollSpeed))")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                    .foregroundStyle(palette.text)

                Button {
                    let steps = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0]
                    let current = settings.autoScrollSpeed
                    let next = steps.first(where: { $0 > current + 0.05 }) ?? steps[0]
                    themeManager.update(persistTo: environment.libraryStore) {
                        $0.autoScrollSpeed = next
                    }
                    autoScrollController.updateSpeed(next)
                } label: {
                    Text("Đổi tốc độ")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(palette.accent)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(palette.accentSoft, in: Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(
                Capsule()
                    .fill(palette.surfaceElevated.opacity(0.96))
                    .shadow(color: .black.opacity(0.22), radius: 10, x: 0, y: 4)
            )
            .overlay(Capsule().strokeBorder(palette.border, lineWidth: 1))
            .padding(.bottom, isChromeVisible ? 78 : 28)
        }
    }

    private func brightnessHUD(_ value: CGFloat) -> some View {
        VStack(spacing: 8) {
            Image(systemName: value > 0.5 ? "sun.max.fill" : "sun.min.fill")
                .font(.title2)
                .foregroundStyle(palette.accent)
            Text("Độ sáng \(Int((value * 100).rounded()))%")
                .font(FontRegistrar.font(for: .beVietnamPro, size: 12, weight: .semibold))
                .foregroundStyle(palette.text)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
        .background(palette.surfaceElevated.opacity(0.94), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    private var emptyChapterState: some View {
        VStack(spacing: 12) {
            Text("Không tìm thấy nội dung chương")
                .font(FontRegistrar.font(for: .literata, size: 17, weight: .semibold))
                .foregroundStyle(palette.text)
            Button("Quay lại Tủ Sách") { dismiss() }
                .buttonStyle(.borderedProminent)
                .tint(palette.accent)
        }
    }

    private var currentWindowSceneScreen: UIScreen? {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first(where: { $0.activationState == .foregroundActive })?
            .screen
    }

    private var isPlayingCurrentNovel: Bool {
        ttsController.currentNovelId == novelId &&
            (ttsController.playbackState == .playing || ttsController.playbackState == .loading)
    }

    private var paragraphSpacingPoints: CGFloat {
        CGFloat(settings.fontSize * settings.paragraphSpacing * 0.85)
    }

    private var lineSpacingPoints: CGFloat {
        CGFloat(max(settings.fontSize * (settings.lineHeight - 1.2), 4))
    }

    // MARK: - Actions & Data

    private func loadInitialContent() async {
        isLoading = true
        defer { isLoading = false }

        novel = try? await environment.libraryStore.fetchNovel(id: novelId)
        chapters = (try? await environment.libraryStore.fetchChapters(novelId: novelId)) ?? []

        let progress = try? await environment.libraryStore.fetchProgress(novelId: novelId)
        let targetIndex = initialChapterIndex ?? progress?.chapterIndex ?? chapters.first?.index ?? 1
        visibleParagraphIndex = initialParagraphIndex ?? progress?.paragraphIndex ?? 0

        await openChapter(index: targetIndex, scrollToParagraph: visibleParagraphIndex, persistCurrent: false)
    }

    private func openChapter(
        index: Int,
        scrollToParagraph: Int? = nil,
        persistCurrent: Bool = true
    ) async {
        progressDebounceTask?.cancel()
        progressDebounceTask = nil
        let previousChapter = persistCurrent ? currentChapter : nil
        let previousParagraph = activeTTSParagraphIndex ?? visibleParagraphIndex

        var target = chapters.first(where: { $0.index == index })
        if target == nil {
            target = try? await environment.libraryStore.fetchChapter(novelId: novelId, index: index)
        }
        if target == nil {
            target = chapters.first
        }

        guard let target else { return }
        currentChapter = target
        visibleParagraphIndex = scrollToParagraph ?? 0
        if settings.readingMode == .scroll {
            preloadChapterImages(target)
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()

        if let scrollTarget = scrollToParagraph {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
                scrollProxyRef?.scrollTo(scrollTarget, anchor: .top)
            }
        }

        let newParagraph = activeTTSParagraphIndex ?? scrollToParagraph ?? 0
        Task { @MainActor in
            if let previousChapter {
                await saveProgress(chapter: previousChapter, paragraphIndex: previousParagraph)
            }
            await saveProgress(chapter: target, paragraphIndex: newParagraph)
            await environment.refreshLibrary()
            await environment.syncWidgetSnapshot()
        }
    }

    private func schedulePersistProgress() {
        progressDebounceTask?.cancel()
        progressDebounceTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 800_000_000)
            guard !Task.isCancelled else { return }
            await persistProgress()
        }
    }

    private func preloadChapterImages(_ chapter: ChapterDTO) {
        guard let allImages = novel?.images, !allImages.isEmpty else { return }
        var keys = Set<String>()
        for raw in chapter.paragraphs {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if let marker = ChapterImageMarker.parse(trimmed) {
                keys.insert(marker.key)
            }
        }
        guard !keys.isEmpty else { return }
        let subset = allImages.filter { keys.contains($0.key) }
        let cache = chapterImageCache
        Task.detached(priority: .utility) { cache.preload(subset) }
    }

    private func persistProgress() async {
        guard let chapter = currentChapter else { return }
        let paragraphIndex = activeTTSParagraphIndex ?? visibleParagraphIndex
        await saveProgress(chapter: chapter, paragraphIndex: paragraphIndex)
    }

    private func saveProgress(chapter: ChapterDTO, paragraphIndex: Int) async {
        let totalParagraphs = max(chapter.paragraphs.count, 1)
        let clampedIdx = min(max(paragraphIndex, 0), totalParagraphs - 1)
        let percent = Double(clampedIdx + 1) / Double(totalParagraphs) * 100.0

        let progress = ReadingProgressDTO(
            novelId: novelId,
            chapterIndex: chapter.index,
            paragraphIndex: clampedIdx,
            scrollPercent: min(max(percent, 0), 100),
            lastReadAt: EpochMillis.now()
        )
        try? await environment.libraryStore.saveProgress(progress)
        environment.cloudSyncManager.scheduleDebouncedAutoSync()
    }

    private func refreshChaptersFromWeb(_ activeNovel: NovelDTO) async {
        isCheckingUpdates = true
        defer { isCheckingUpdates = false }
        let added = await environment.checkNewChapters(for: activeNovel)
        if added > 0 {
            novel = try? await environment.libraryStore.fetchNovel(id: novelId)
            chapters = (try? await environment.libraryStore.fetchChapters(novelId: novelId)) ?? []
        }
    }

    private func playFromParagraph(_ paragraphIndex: Int, in chapter: ChapterDTO) async {
        autoScrollController.pause()
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        await environment.resumeOrStartPlayback(
            novelId: novelId,
            chapterIndex: chapter.index,
            paragraphIndex: paragraphIndex
        )
    }

    private func toggleReaderPlayback() async {
        guard let chapter = currentChapter else { return }
        if ttsController.currentNovelId == novelId && ttsController.currentChapterIndex == chapter.index {
            await environment.toggleGlobalPlayback()
        } else {
            await playFromParagraph(visibleParagraphIndex, in: chapter)
        }
    }

    private func addQuickBookmark(chapter: ChapterDTO, paragraphIndex: Int) async {
        let rawExcerpt = chapter.paragraphs.indices.contains(paragraphIndex)
            ? String(chapter.paragraphs[paragraphIndex].prefix(120))
            : ""
        let excerpt = ChapterImageMarker.isMarker(rawExcerpt) ? "" : rawExcerpt
        let bookmark = BookmarkDTO(
            novelId: novelId,
            chapterIndex: chapter.index,
            chapterTitle: chapter.title,
            paragraphIndex: paragraphIndex,
            excerpt: excerpt
        )
        try? await environment.libraryStore.addBookmark(bookmark)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        environment.cloudSyncManager.scheduleDebouncedAutoSync()
        environment.showToast("Đã lưu dấu trang tại Đoạn \(paragraphIndex + 1)")
    }

    private func syncKeepAwake() {
        UIApplication.shared.isIdleTimerDisabled = settings.tts.keepAwake
    }

    private func syncVolumeObserver() {
        let shouldObserve = volumePageTurnEnabled
            && ttsController.playbackState != .playing
            && ttsController.playbackState != .loading
        if shouldObserve {
            volumeObserver.onVolumeDown = { [self] in
                guard let chapter = currentChapter else { return }
                if settings.readingMode == .paged {
                    pagedCurlController.nextPage()
                    return
                }
                let nextParagraph = min(visibleParagraphIndex + 3, max(chapter.paragraphs.count - 1, 0))
                if nextParagraph == visibleParagraphIndex, chapter.index < chapters.count {
                    Task { await openChapter(index: chapter.index + 1, scrollToParagraph: 0) }
                } else {
                    visibleParagraphIndex = nextParagraph
                    withAnimation(.easeInOut(duration: 0.2)) {
                        scrollProxyRef?.scrollTo(nextParagraph, anchor: .top)
                    }
                }
            }
            volumeObserver.onVolumeUp = { [self] in
                guard let chapter = currentChapter else { return }
                if settings.readingMode == .paged {
                    pagedCurlController.previousPage()
                    return
                }
                let prevParagraph = max(visibleParagraphIndex - 3, 0)
                if visibleParagraphIndex == 0, chapter.index > 1 {
                    Task { await openChapter(index: chapter.index - 1, scrollToParagraph: 0) }
                } else {
                    visibleParagraphIndex = prevParagraph
                    withAnimation(.easeInOut(duration: 0.2)) {
                        scrollProxyRef?.scrollTo(prevParagraph, anchor: .top)
                    }
                }
            }
            volumeObserver.start()
        } else {
            volumeObserver.stop()
        }
    }
}
