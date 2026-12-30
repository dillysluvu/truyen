import SwiftUI
import UIKit

public struct FullPlayerSheet: View {
    @Environment(AppEnvironment.self) private var environment
    @Environment(ThemeManager.self) private var themeManager
    @Environment(TTSPlaybackController.self) private var ttsController
    @Environment(\.dismiss) private var dismiss

    @State private var customSleepMinutes: Int = 25
    @State private var showCustomSleepSheet: Bool = false
    @State private var draftRate: Double?
    @State private var draftPitch: Double?
    @State private var draftAmbientVolume: Double?
    @State private var ttsUpdateTask: Task<Void, Never>?

    public init() {}

    private var palette: ReaderThemePalette {
        themeManager.activePalette
    }

    private var ttsSettings: TTSSettings {
        themeManager.settings.tts
    }

    private var isPlayingOrLoading: Bool {
        ttsController.playbackState == .playing || ttsController.playbackState == .loading
    }

    private var isBatchDownloading: Bool {
        if let progress = ttsController.batchDownloadProgress, !progress.isFinished {
            return true
        }
        return false
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    artworkAndTitleSection
                    statusNoticeSection
                    progressAndSentenceSection
                    transportControlsSection
                    VoicePickerContent()
                    rateAndPitchSection
                    ambientSoundSection
                    sleepTimerSection
                    permanentOfflineVaultSection
                    batchPrefetchSection
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 32)
            }
            .background(palette.bg.ignoresSafeArea())
            .navigationTitle("Trình phát sách nói")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if let novel = ttsController.activeNovel {
                        Button("Mở trang đọc") {
                            let chapterIndex = ttsController.currentChapterIndex ?? 1
                            let paragraphIndex = ttsController.currentSentence?.paragraphIndex
                            dismiss()
                            environment.openNovel(
                                novel.id,
                                chapterIndex: chapterIndex,
                                paragraphIndex: paragraphIndex
                            )
                        }
                        .foregroundStyle(palette.accent)
                    }
                }

                ToolbarItem(placement: .confirmationAction) {
                    Button("Đóng") { dismiss() }
                }
            }
            .sheet(isPresented: $showCustomSleepSheet) {
                customSleepMinutesSheet
                    .presentationDetents([.height(240)])
            }
            .onDisappear {
                ttsController.stopVoicePreview()
            }
        }
    }

    private var artworkAndTitleSection: some View {
        VStack(spacing: 12) {
            if let novel = ttsController.activeNovel {
                ZStack {
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [Color(hex: novel.coverAccent).opacity(0.28), Color.clear],
                                center: .center,
                                startRadius: 10,
                                endRadius: 130
                            )
                        )
                        .frame(width: 240, height: 210)

                    BookCoverView(
                        title: novel.title,
                        author: novel.author,
                        coverUrl: novel.coverUrl,
                        coverAccent: novel.coverAccent,
                        cornerRadius: 14
                    )
                    .frame(width: 136)
                }

                Text(novel.title)
                    .font(FontRegistrar.font(for: .literata, size: 21, weight: .bold))
                    .foregroundStyle(palette.text)
                    .multilineTextAlignment(.center)

                Text(ttsController.activeChapter?.title ?? "Chưa chọn chương")
                    .font(FontRegistrar.font(for: .beVietnamPro, size: 14, weight: .semibold))
                    .foregroundStyle(palette.accent)
                    .multilineTextAlignment(.center)
            } else {
                Text("Chưa có truyện nào đang phát")
                    .font(FontRegistrar.font(for: .literata, size: 17, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .padding(.vertical, 24)
            }
        }
    }

    @ViewBuilder
    private var statusNoticeSection: some View {
        if let notice = ttsController.fallbackNotice, !notice.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: "info.circle.fill")
                    .foregroundStyle(palette.accent)
                Text(notice)
                    .font(.caption)
                    .foregroundStyle(palette.text)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }

        if let error = ttsController.errorMessage, !error.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(.red)
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    private var progressAndSentenceSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let sentence = ttsController.currentSentence {
                Text(sentence.text)
                    .font(FontRegistrar.font(for: .literata, size: 15))
                    .foregroundStyle(palette.text)
                    .lineLimit(3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(palette.border, lineWidth: 1)
                    )
            }

            ProgressView(value: min(max(ttsController.progressFraction, 0), 1))
                .tint(palette.accent)

            HStack {
                Text("Câu \(ttsController.currentSentenceIndex + 1)/\(max(ttsController.sentences.count, 1))")
                Spacer()
                Text("\(Int((ttsController.progressFraction * 100).rounded()))%")
                    .fontWeight(.semibold)
                    .foregroundStyle(palette.accent)
            }
            .font(.caption)
            .foregroundStyle(palette.muted)
        }
    }

    private var transportControlsSection: some View {
        HStack(spacing: 24) {
            Button {
                jumpChapter(delta: -1)
            } label: {
                Image(systemName: "backward.end.fill")
                    .font(.title3)
            }
            .disabled((ttsController.currentChapterIndex ?? 1) <= 1)

            Button {
                Task { await ttsController.previousSentence() }
            } label: {
                Image(systemName: "backward.fill")
                    .font(.title2)
            }

            Button {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                Task { await environment.toggleGlobalPlayback() }
            } label: {
                ZStack {
                    Circle()
                        .fill(palette.accent)
                        .frame(width: 68, height: 68)
                        .shadow(color: palette.accent.opacity(0.35), radius: 12, x: 0, y: 6)
                    if ttsController.playbackState == .loading {
                        ProgressView()
                            .tint(palette.isDark ? .black : .white)
                    } else {
                        Image(systemName: isPlayingOrLoading ? "pause.fill" : "play.fill")
                            .font(.title2.weight(.bold))
                            .foregroundStyle(palette.isDark ? .black : .white)
                    }
                }
            }
            .buttonStyle(.plain)

            Button {
                Task { await ttsController.nextSentence() }
            } label: {
                Image(systemName: "forward.fill")
                    .font(.title2)
            }

            Button {
                jumpChapter(delta: 1)
            } label: {
                Image(systemName: "forward.end.fill")
                    .font(.title3)
            }
            .disabled(
                (ttsController.currentChapterIndex ?? 1) >= (ttsController.activeNovel?.chapterCount ?? 1)
            )
        }
        .foregroundStyle(palette.text)
        .padding(.vertical, 6)
    }

    private var rateAndPitchSection: some View {
        let displayedRate = draftRate ?? ttsSettings.rate
        let displayedPitch = draftPitch ?? ttsSettings.pitch

        return sectionCard(title: "Tốc độ, Cao độ & Phòng thu (EQ)") {
            VStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("Tốc độ đọc")
                            .font(.subheadline.weight(.medium))
                        Spacer()
                        Text(String(format: "%.2fx", displayedRate))
                            .font(.subheadline.monospacedDigit())
                            .foregroundStyle(palette.accent)
                    }
                    Slider(
                        value: Binding(
                            get: { displayedRate },
                            set: { newValue in
                                draftRate = newValue
                                ttsController.previewLiveAudioTuning(
                                    rate: newValue,
                                    pitch: displayedPitch
                                )
                            }
                        ),
                        in: 0.75...2.5,
                        step: 0.05,
                        onEditingChanged: { editing in
                            if !editing, let committed = draftRate {
                                draftRate = nil
                                updateTTSSettings { $0.rate = committed }
                            }
                        }
                    )
                    .tint(palette.accent)
                }

                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text("Cao độ (Pitch)")
                            .font(.subheadline.weight(.medium))
                        Spacer()
                        Text("\(Int(displayedPitch))")
                            .font(.subheadline.monospacedDigit())
                            .foregroundStyle(palette.accent)
                    }
                    Slider(
                        value: Binding(
                            get: { displayedPitch },
                            set: { newValue in
                                draftPitch = newValue
                                ttsController.previewLiveAudioTuning(
                                    rate: displayedRate,
                                    pitch: newValue
                                )
                            }
                        ),
                        in: -10...10,
                        step: 1,
                        onEditingChanged: { editing in
                            if !editing, let committed = draftPitch {
                                draftPitch = nil
                                updateTTSSettings { $0.pitch = committed }
                            }
                        }
                    )
                    .tint(palette.accent)
                }

                Divider().overlay(palette.border)

                Toggle(isOn: Binding(
                    get: { ttsController.isStudioEQEnabled },
                    set: { enabled in
                        UIImpactFeedbackGenerator(style: .light).impactOccurred()
                        ttsController.setStudioEQEnabled(enabled)
                    }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Âm thanh Phòng thu (EQ)")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(palette.text)
                        Text("Lọc trầm 85Hz, tăng độ ấm giọng Việt và giảm chói âm sibilance")
                            .font(.caption2)
                            .foregroundStyle(palette.muted)
                    }
                }
                .tint(palette.accent)
            }
        }
    }

    private var ambientSoundSection: some View {
        sectionCard(title: "Âm thanh nền thư giãn") {
            VStack(spacing: 12) {
                HStack(spacing: 8) {
                    ForEach(AmbientSoundMode.allCases) { mode in
                        let selected = (ttsSettings.ambientMode ?? .off) == mode
                        Button {
                            updateTTSSettings { $0.ambientMode = mode }
                        } label: {
                            Text(mode.displayName)
                                .font(.caption.weight(.semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                                .background(
                                    selected ? palette.accent : palette.surfaceElevated,
                                    in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                                )
                                .foregroundStyle(
                                    selected ? (palette.isDark ? Color.black : Color.white) : palette.text
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }

                if (ttsSettings.ambientMode ?? .off) != .off {
                    let displayedAmbientVolume = draftAmbientVolume ?? (ttsSettings.ambientVolume ?? 0.15)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text("Âm lượng nền")
                                .font(.subheadline)
                            Spacer()
                            Text("\(Int((displayedAmbientVolume * 100).rounded()))%")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(palette.accent)
                        }
                        Slider(
                            value: Binding(
                                get: { displayedAmbientVolume },
                                set: { newValue in
                                    draftAmbientVolume = newValue
                                    environment.ambientEngine.configure(
                                        mode: ttsSettings.ambientMode ?? .off,
                                        volume: newValue
                                    )
                                }
                            ),
                            in: 0.05...0.35,
                            step: 0.01,
                            onEditingChanged: { editing in
                                if !editing, let committed = draftAmbientVolume {
                                    draftAmbientVolume = nil
                                    updateTTSSettings { $0.ambientVolume = committed }
                                }
                            }
                        )
                        .tint(palette.accent)
                    }
                }
            }
        }
    }

    private var sleepTimerSection: some View {
        sectionCard(title: "Hẹn giờ ngủ (Sleep Timer)") {
            VStack(alignment: .leading, spacing: 10) {
                if ttsController.sleepTimer.mode != .off {
                    HStack {
                        Image(systemName: "moon.zzz.fill")
                            .foregroundStyle(palette.accent)
                        if ttsController.sleepTimer.mode == .endOfChapter {
                            Text("Tắt sau khi đọc hết chương này")
                                .font(.subheadline.weight(.medium))
                        } else {
                            Text("Còn lại: \(formattedCountdown(ttsController.sleepTimer.remainingSeconds))")
                                .font(.subheadline.monospacedDigit().weight(.medium))
                        }
                        Spacer()
                        if ttsController.sleepTimer.isFadingOut {
                            Text("Đang giảm âm (\(Int((ttsController.sleepTimer.volumeFactor * 100).rounded()))%)")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.accent)
                        }
                    }
                    .padding(10)
                    .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                let columns = [GridItem(.adaptive(minimum: 88), spacing: 8)]
                LazyVGrid(columns: columns, spacing: 8) {
                    ForEach([15, 30, 45, 60], id: \.self) { mins in
                        sleepTimerChip("\(mins) phút") {
                            ttsController.setSleepTimerDuration(minutes: mins)
                        }
                    }
                    sleepTimerChip("Hết chương") {
                        ttsController.setSleepTimerEndOfChapter()
                    }
                    sleepTimerChip("Tùy chỉnh") {
                        showCustomSleepSheet = true
                    }
                    if ttsController.sleepTimer.mode != .off {
                        sleepTimerChip("Tắt hẹn giờ", isDestructive: true) {
                            ttsController.cancelSleepTimer()
                        }
                    }
                }
            }
        }
    }

    private var permanentOfflineVaultSection: some View {
        sectionCard(title: "Tải nghe Offline vĩnh viễn (Không tự xóa)") {
            VStack(alignment: .leading, spacing: 10) {
                if ttsController.isDownloadingOffline || ttsController.offlineDownloadStatusText != nil {
                    VStack(alignment: .leading, spacing: 6) {
                        if ttsController.isDownloadingOffline {
                            ProgressView(value: ttsController.offlineDownloadProgress)
                                .tint(palette.accent)
                        }
                        HStack {
                            Text(ttsController.offlineDownloadStatusText ?? "Đang tải ngoại tuyến...")
                                .font(.caption)
                                .foregroundStyle(palette.muted)
                            Spacer()
                            if ttsController.isDownloadingOffline {
                                Button("Hủy") {
                                    ttsController.cancelOfflineDownload()
                                }
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.red)
                            }
                        }
                    }
                }

                HStack(spacing: 8) {
                    ForEach([10, 30, 50], id: \.self) { count in
                        Button {
                            guard let novel = ttsController.activeNovel else { return }
                            let start = ttsController.currentChapterIndex ?? 1
                            Task {
                                await ttsController.downloadChaptersToOfflineVault(
                                    novel: novel,
                                    startChapterIndex: start,
                                    count: count
                                )
                            }
                        } label: {
                            Text("\(count) chương")
                                .font(.caption.weight(.semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 10)
                                .background(palette.accent, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .foregroundStyle(palette.isDark ? Color.black : Color.white)
                        }
                        .buttonStyle(.plain)
                        .disabled(ttsController.activeNovel == nil || ttsController.isDownloadingOffline)
                    }
                }

                if !ttsController.downloadedChapters.isEmpty {
                    Text("Đã lưu vĩnh viễn \(ttsController.downloadedChapters.count) chương cho truyện này.")
                        .font(.caption2)
                        .foregroundStyle(palette.accent)
                }
            }
        }
    }

    private var batchPrefetchSection: some View {
        sectionCard(title: "Bộ nhớ đệm nghe nhanh (LRU 250 MB)") {
            VStack(alignment: .leading, spacing: 10) {
                if let progress = ttsController.batchDownloadProgress {
                    VStack(alignment: .leading, spacing: 6) {
                        ProgressView(value: progress.fractionCompleted)
                            .tint(palette.accent)
                        HStack {
                            if progress.isCancelled {
                                Text("Đã hủy tải sẵn (\(progress.completedChapters)/\(progress.totalChapters) chương)")
                            } else if progress.isFinished {
                                Text("Hoàn tất tải \(progress.completedChapters)/\(progress.totalChapters) chương")
                            } else {
                                Text("Đang tải \(progress.completedChapters)/\(progress.totalChapters) chương · \(Int((progress.fractionCompleted * 100).rounded()))%")
                            }
                            Spacer()
                            if !progress.isFinished {
                                Button("Hủy") {
                                    ttsController.cancelBatchDownload()
                                }
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.red)
                            }
                        }
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                    }
                }

                HStack(spacing: 8) {
                    ForEach([5, 10, 20], id: \.self) { count in
                        Button {
                            ttsController.startBatchDownload(nextChapterCount: count)
                        } label: {
                            Text("Tải sẵn \(count) chương")
                                .font(.caption.weight(.semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 10)
                                .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .foregroundStyle(palette.accent)
                        }
                        .buttonStyle(.plain)
                        .disabled(ttsController.currentNovelId == nil || isBatchDownloading)
                    }
                }
            }
        }
    }

    private var customSleepMinutesSheet: some View {
        NavigationStack {
            Form {
                Stepper("Thời gian: \(customSleepMinutes) phút", value: $customSleepMinutes, in: 5...240, step: 5)
            }
            .navigationTitle("Hẹn giờ tùy chỉnh")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Hủy") { showCustomSleepSheet = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Bắt đầu") {
                        ttsController.setSleepTimerDuration(minutes: customSleepMinutes)
                        showCustomSleepSheet = false
                    }
                }
            }
        }
    }

    private func sleepTimerChip(
        _ title: String,
        isDestructive: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .font(.caption.weight(.semibold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 9)
                .background(
                    isDestructive ? Color.red.opacity(0.14) : palette.surfaceElevated,
                    in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                )
                .foregroundStyle(isDestructive ? .red : palette.text)
        }
        .buttonStyle(.plain)
    }

    private func sectionCard<Content: View>(
        title: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(FontRegistrar.font(for: .beVietnamPro, size: 13, weight: .semibold))
                .foregroundStyle(palette.muted)
            content()
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(palette.border, lineWidth: 1)
        )
    }

    private func updateTTSSettings(_ mutate: (inout TTSSettings) -> Void) {
        themeManager.update(persistTo: environment.libraryStore) { settings in
            mutate(&settings.tts)
        }
        let snapshot = themeManager.settings.tts
        ttsUpdateTask?.cancel()
        ttsUpdateTask = Task {
            await environment.ttsController.updateSettings(snapshot)
            guard !Task.isCancelled else { return }
            await environment.syncWidgetSnapshot()
        }
    }

    private func jumpChapter(delta: Int) {
        guard let novelId = ttsController.currentNovelId else { return }
        let current = ttsController.currentChapterIndex ?? 1
        let target = max(1, current + delta)
        Task {
            await environment.resumeOrStartPlayback(
                novelId: novelId,
                chapterIndex: target,
                paragraphIndex: 0
            )
        }
    }

    private func formattedCountdown(_ totalSeconds: Int) -> String {
        let clamped = max(0, totalSeconds)
        let mins = clamped / 60
        let secs = clamped % 60
        return String(format: "%02d:%02d", mins, secs)
    }
}
