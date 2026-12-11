import Foundation
import MediaPlayer
import UIKit

/// Updates `MPNowPlayingInfoCenter` (including generated PNG hardcover artwork) and wires
/// `MPRemoteCommandCenter` lock-screen/Control Center callbacks with `[weak self]`.
@MainActor
public final class NowPlayingManager: NowPlayingUpdating {
    public var onPlay: (() -> Void)?
    public var onPause: (() -> Void)?
    public var onTogglePlayPause: (() -> Void)?
    public var onNextTrack: (() -> Void)?
    public var onPreviousTrack: (() -> Void)?
    public var onSkipForward: ((TimeInterval) -> Void)?
    public var onSkipBackward: ((TimeInterval) -> Void)?

    private let cleanupBag = RemoteCommandCleanupBag()
    private var artworkCache: [String: MPMediaItemArtwork] = [:]

    public init() {
        setupRemoteCommands()
    }

    deinit {
        cleanupBag.removeAll()
    }

    // MARK: - NowPlayingUpdating

    public func updateNowPlaying(
        novel: NovelDTO,
        chapter: ChapterDTO,
        sentenceIndex: Int,
        totalSentences: Int,
        isPlaying: Bool,
        playbackRate: Double,
        sleepTimerRemainingSeconds: Int?
    ) {
        let safeTotal = max(1, totalSentences)
        let clampedSentence = min(safeTotal - 1, max(0, sentenceIndex))
        let estimatedDuration = Double(safeTotal) * 6.0
        let estimatedElapsed = Double(clampedSentence) * 6.0

        var info: [String: Any] = [
            MPMediaItemPropertyTitle: chapter.title,
            MPMediaItemPropertyArtist: novel.author.isEmpty ? "Mặc Thanh" : novel.author,
            MPMediaItemPropertyAlbumTitle: novel.title,
            MPMediaItemPropertyPlaybackDuration: estimatedDuration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: estimatedElapsed,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? playbackRate : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: playbackRate,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyChapterNumber: chapter.index,
            MPNowPlayingInfoPropertyChapterCount: max(chapter.index, novel.chapterCount)
        ]

        if let sleepTimerRemainingSeconds {
            info["MacThanhSleepTimerRemaining"] = sleepTimerRemainingSeconds
        }

        if let artwork = artworkForNovel(novel) {
            info[MPMediaItemPropertyArtwork] = artwork
        }

        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    public func clearNowPlaying() {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    // MARK: - Remote Command Center

    private func setupRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.isEnabled = true
        let playToken = center.playCommand.addTarget { [weak self] _ in
            guard self != nil else { return .commandFailed }
            Task { @MainActor [weak self] in
                self?.onPlay?()
            }
            return .success
        }
        cleanupBag.add(command: center.playCommand, token: playToken)

        center.pauseCommand.isEnabled = true
        let pauseToken = center.pauseCommand.addTarget { [weak self] _ in
            guard self != nil else { return .commandFailed }
            Task { @MainActor [weak self] in
                self?.onPause?()
            }
            return .success
        }
        cleanupBag.add(command: center.pauseCommand, token: pauseToken)

        center.togglePlayPauseCommand.isEnabled = true
        let toggleToken = center.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard self != nil else { return .commandFailed }
            Task { @MainActor [weak self] in
                self?.onTogglePlayPause?()
            }
            return .success
        }
        cleanupBag.add(command: center.togglePlayPauseCommand, token: toggleToken)

        center.nextTrackCommand.isEnabled = true
        let nextToken = center.nextTrackCommand.addTarget { [weak self] _ in
            guard self != nil else { return .commandFailed }
            Task { @MainActor [weak self] in
                self?.onNextTrack?()
            }
            return .success
        }
        cleanupBag.add(command: center.nextTrackCommand, token: nextToken)

        center.previousTrackCommand.isEnabled = true
        let prevToken = center.previousTrackCommand.addTarget { [weak self] _ in
            guard self != nil else { return .commandFailed }
            Task { @MainActor [weak self] in
                self?.onPreviousTrack?()
            }
            return .success
        }
        cleanupBag.add(command: center.previousTrackCommand, token: prevToken)

        center.skipForwardCommand.isEnabled = true
        center.skipForwardCommand.preferredIntervals = [15]
        let forwardToken = center.skipForwardCommand.addTarget { [weak self] event in
            guard self != nil else { return .commandFailed }
            let interval = (event as? MPSkipIntervalCommandEvent)?.interval ?? 15
            Task { @MainActor [weak self] in
                self?.onSkipForward?(interval)
            }
            return .success
        }
        cleanupBag.add(command: center.skipForwardCommand, token: forwardToken)

        center.skipBackwardCommand.isEnabled = true
        center.skipBackwardCommand.preferredIntervals = [15]
        let backwardToken = center.skipBackwardCommand.addTarget { [weak self] event in
            guard self != nil else { return .commandFailed }
            let interval = (event as? MPSkipIntervalCommandEvent)?.interval ?? 15
            Task { @MainActor [weak self] in
                self?.onSkipBackward?(interval)
            }
            return .success
        }
        cleanupBag.add(command: center.skipBackwardCommand, token: backwardToken)
    }

    // MARK: - Cover PNG Artwork Rendering

    private func artworkForNovel(_ novel: NovelDTO) -> MPMediaItemArtwork? {
        let cacheKey = "\(novel.id)|\(novel.coverAccent)|\(novel.coverUrl)"
        if let cached = artworkCache[cacheKey] {
            return cached
        }

        if artworkCache.count >= 24 {
            artworkCache.removeAll(keepingCapacity: true)
        }

        if let dataImage = decodeCoverDataImage(novel.coverUrl),
           let pngData = dataImage.pngData(),
           let pngImage = UIImage(data: pngData) {
            let artwork = MPMediaItemArtwork(boundsSize: pngImage.size) { _ in pngImage }
            artworkCache[cacheKey] = artwork
            return artwork
        }

        guard let generated = renderCoverPNG(title: novel.title, accentHex: novel.coverAccent) else {
            return nil
        }
        let artwork = MPMediaItemArtwork(boundsSize: generated.size) { _ in generated }
        artworkCache[cacheKey] = artwork
        return artwork
    }

    private func decodeCoverDataImage(_ coverUrl: String) -> UIImage? {
        guard !coverUrl.isEmpty else { return nil }
        if coverUrl.hasPrefix("data:image/"),
           let commaRange = coverUrl.range(of: ",") {
            let base64 = String(coverUrl[commaRange.upperBound...])
            if let data = Data(base64Encoded: base64) {
                return UIImage(data: data)
            }
        }
        if let url = URL(string: coverUrl), url.isFileURL,
           let data = try? Data(contentsOf: url) {
            return UIImage(data: data)
        }
        return nil
    }

    private func renderCoverPNG(title: String, accentHex: String) -> UIImage? {
        let size = CGSize(width: 512, height: 512)
        let renderer = UIGraphicsImageRenderer(size: size)
        let accent = uiColor(fromHex: accentHex) ?? UIColor(red: 0.81, green: 0.63, blue: 0.37, alpha: 1.0)
        let background = UIColor(red: 0.09, green: 0.09, blue: 0.11, alpha: 1.0)

        let pngData = renderer.pngData { context in
            let cg = context.cgContext
            background.setFill()
            cg.fill(CGRect(origin: .zero, size: size))

            // Subtle hardcover spine accent
            accent.withAlphaComponent(0.24).setFill()
            cg.fill(CGRect(x: 0, y: 0, width: 32, height: size.height))

            accent.setFill()
            cg.fill(CGRect(x: 32, y: 0, width: 6, height: size.height))

            let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
            let displayTitle = trimmedTitle.isEmpty ? "Mặc Thanh" : trimmedTitle
            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = .center
            paragraph.lineBreakMode = .byWordWrapping

            let attrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 44, weight: .semibold),
                .foregroundColor: UIColor(white: 0.94, alpha: 1.0),
                .paragraphStyle: paragraph
            ]
            let textRect = CGRect(x: 68, y: 170, width: 396, height: 180)
            (displayTitle as NSString).draw(in: textRect, withAttributes: attrs)

            let brandAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 20, weight: .medium),
                .foregroundColor: accent,
                .paragraphStyle: paragraph
            ]
            ("MẶC THANH" as NSString).draw(
                in: CGRect(x: 68, y: 420, width: 396, height: 32),
                withAttributes: brandAttrs
            )
        }

        return UIImage(data: pngData)
    }

    private func uiColor(fromHex hex: String) -> UIColor? {
        let cleaned = hex.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        guard cleaned.count == 6, let value = UInt64(cleaned, radix: 16) else {
            return nil
        }
        let r = CGFloat((value >> 16) & 0xFF) / 255.0
        let g = CGFloat((value >> 8) & 0xFF) / 255.0
        let b = CGFloat(value & 0xFF) / 255.0
        return UIColor(red: r, green: g, blue: b, alpha: 1.0)
    }
}

private final class RemoteCommandCleanupBag: @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: [(command: MPRemoteCommand, token: Any)] = []

    func add(command: MPRemoteCommand, token: Any) {
        lock.lock()
        tokens.append((command, token))
        lock.unlock()
    }

    func removeAll() {
        lock.lock()
        let items = tokens
        tokens.removeAll()
        lock.unlock()

        for item in items {
            item.command.removeTarget(item.token)
        }
    }
}
