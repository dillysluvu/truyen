import AppIntents
import Foundation

// Strictly extension-safe: compiled into BOTH MacThanh and MacThanhWidgets.
// Must ONLY import Foundation and AppIntents. NEVER reference UIApplication.shared, SwiftData, or AVFoundation.

public enum MacThanhDarwinNotification: Sendable {
    public static let togglePlayback = "com.macthanh.app.darwin.togglePlayback"
    public static let openCurrentNovel = "com.macthanh.app.darwin.openCurrentNovel"
    public static let sleepTimerRequested = "com.macthanh.app.darwin.sleepTimerRequested"
    public static let shareInboxUpdated = "com.macthanh.app.darwin.shareInboxUpdated"
}

public enum MacThanhDarwinNotifier: Sendable {
    public static func post(_ name: String) {
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        CFNotificationCenterPostNotification(
            center,
            CFNotificationName(name as CFString),
            nil,
            nil,
            true
        )
    }
}

public enum MacThanhDeepLink: Sendable {
    public static let pendingDeepLinkKey = "macthanh.widget.pendingDeepLink.v1"
    public static let pendingCommandTimestampKey = "macthanh.widget.pendingCommandTimestamp.v1"

    public static func url(for snapshot: WidgetReadingSnapshot?) -> URL {
        if let snapshot, !snapshot.novelId.isEmpty {
            let chapter = max(1, snapshot.chapterIndex)
            if let url = URL(string: "macthanh://read/\(snapshot.novelId)/\(chapter)") {
                return url
            }
        }
        return URL(string: "macthanh://play")!
    }

    public static func url(novelId: String?, chapterIndex: Int?) -> URL {
        if let novelId, !novelId.isEmpty {
            let chapter = max(1, chapterIndex ?? 1)
            if let url = URL(string: "macthanh://read/\(novelId)/\(chapter)") {
                return url
            }
        }
        return URL(string: "macthanh://play")!
    }
}

public struct TogglePlaybackWidgetIntent: AppIntent, AudioPlaybackIntent {
    public static var title: LocalizedStringResource = "Phát hoặc tạm dừng Mặc Thanh"
    public static var description = IntentDescription(
        "Chuyển đổi trạng thái phát hoặc tạm dừng đọc truyện bằng giọng nói từ Widget hoặc Live Activity."
    )
    public static var openAppWhenRun: Bool = false

    public init() {}

    public func perform() async throws -> some IntentResult {
        let snapshot = SharedAppGroup.loadSnapshot()
        let command: String
        if let snapshot {
            command = snapshot.isPlaying ? "pause" : "play"
        } else {
            command = "toggle"
        }

        if let defaults = SharedAppGroup.sharedDefaults {
            defaults.set(command, forKey: SharedAppGroup.pendingWidgetCommandKey)
            defaults.set(Date().timeIntervalSince1970, forKey: MacThanhDeepLink.pendingCommandTimestampKey)
        }

        MacThanhDarwinNotifier.post(MacThanhDarwinNotification.togglePlayback)
        return .result()
    }
}

public struct OpenCurrentNovelIntent: AppIntent {
    public static var title: LocalizedStringResource = "Mở truyện đang đọc"
    public static var description = IntentDescription(
        "Mở ứng dụng Mặc Thanh tại chương đang đọc gần nhất."
    )
    public static var openAppWhenRun: Bool = true

    @Parameter(title: "Mã truyện")
    public var novelId: String?

    @Parameter(title: "Số chương")
    public var chapterIndex: Int?

    public init() {}

    public init(novelId: String?, chapterIndex: Int? = nil) {
        self.novelId = novelId
        self.chapterIndex = chapterIndex
    }

    public func perform() async throws -> some IntentResult {
        let snapshot = SharedAppGroup.loadSnapshot()
        let resolvedNovelId = (novelId?.isEmpty == false) ? novelId : snapshot?.novelId
        let resolvedChapter = chapterIndex ?? snapshot?.chapterIndex ?? 1
        let targetURL = MacThanhDeepLink.url(novelId: resolvedNovelId, chapterIndex: resolvedChapter)

        if let defaults = SharedAppGroup.sharedDefaults {
            defaults.set(targetURL.absoluteString, forKey: MacThanhDeepLink.pendingDeepLinkKey)
            defaults.set(targetURL.absoluteString, forKey: SharedAppGroup.pendingWidgetCommandKey)
            defaults.set(Date().timeIntervalSince1970, forKey: MacThanhDeepLink.pendingCommandTimestampKey)
        }

        MacThanhDarwinNotifier.post(MacThanhDarwinNotification.openCurrentNovel)
        return .result()
    }
}
