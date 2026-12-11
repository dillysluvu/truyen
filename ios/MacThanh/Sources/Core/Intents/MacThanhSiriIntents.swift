import AppIntents
import Foundation

// Compiled ONLY into the main MacThanh target (excluded from MacThanhWidgets).

public extension Notification.Name {
    static let macThanhSiriResumeReading = Notification.Name("com.macthanh.app.siri.resumeReading")
    static let macThanhSiriPausePlayback = Notification.Name("com.macthanh.app.siri.pausePlayback")
    static let macThanhSiriStartSleepTimer = Notification.Name("com.macthanh.app.siri.startSleepTimer")
}

public enum MacThanhSiriCommandKeys: Sendable {
    public static let sleepTimerMinutesKey = "macthanh.siri.sleepTimerMinutes.v1"
}

public struct ResumeReadingIntent: AppIntent, AudioPlaybackIntent {
    public static var title: LocalizedStringResource = "Đọc tiếp Mặc Thanh"
    public static var description = IntentDescription(
        "Tiếp tục đọc và phát âm thanh từ chương đang đọc dở trong Mặc Thanh."
    )
    public static var openAppWhenRun: Bool = false

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let snapshot = SharedAppGroup.loadSnapshot()
        let deepLink = MacThanhDeepLink.url(for: snapshot)

        if let defaults = SharedAppGroup.sharedDefaults {
            defaults.set("play", forKey: SharedAppGroup.pendingWidgetCommandKey)
            defaults.set(deepLink.absoluteString, forKey: MacThanhDeepLink.pendingDeepLinkKey)
            defaults.set(Date().timeIntervalSince1970, forKey: MacThanhDeepLink.pendingCommandTimestampKey)
        }

        MacThanhDarwinNotifier.post(MacThanhDarwinNotification.togglePlayback)
        await MainActor.run {
            NotificationCenter.default.post(
                name: .macThanhSiriResumeReading,
                object: nil,
                userInfo: snapshot.map { ["novelId": $0.novelId, "chapterIndex": $0.chapterIndex] }
            )
        }

        if let snapshot {
            return .result(dialog: IntentDialog("Đang đọc tiếp \(snapshot.novelTitle), \(snapshot.chapterTitle)."))
        }
        return .result(dialog: IntentDialog("Đang tiếp tục phát truyện trong Mặc Thanh."))
    }
}

public struct PausePlaybackIntent: AppIntent, AudioPlaybackIntent {
    public static var title: LocalizedStringResource = "Tạm dừng Mặc Thanh"
    public static var description = IntentDescription(
        "Tạm dừng trình phát đọc truyện bằng giọng nói của Mặc Thanh."
    )
    public static var openAppWhenRun: Bool = false

    public init() {}

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        if let defaults = SharedAppGroup.sharedDefaults {
            defaults.set("pause", forKey: SharedAppGroup.pendingWidgetCommandKey)
            defaults.set(Date().timeIntervalSince1970, forKey: MacThanhDeepLink.pendingCommandTimestampKey)
        }

        MacThanhDarwinNotifier.post(MacThanhDarwinNotification.togglePlayback)
        await MainActor.run {
            NotificationCenter.default.post(name: .macThanhSiriPausePlayback, object: nil)
        }

        return .result(dialog: IntentDialog("Đã tạm dừng phát âm thanh Mặc Thanh."))
    }
}

public struct StartSleepTimerIntent: AppIntent {
    public static var title: LocalizedStringResource = "Hẹn giờ ngủ Mặc Thanh"
    public static var description = IntentDescription(
        "Hẹn giờ tự động giảm dần âm lượng và tắt phát âm thanh sau số phút đã chọn."
    )
    public static var openAppWhenRun: Bool = false

    @Parameter(title: "Số phút", default: 30)
    public var minutes: Int

    public static var parameterSummary: some ParameterSummary {
        Summary("Hẹn giờ ngủ Mặc Thanh sau \(\.$minutes) phút")
    }

    public init() {}

    public init(minutes: Int) {
        self.minutes = minutes
    }

    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let clampedMinutes = max(1, min(240, minutes))

        if let defaults = SharedAppGroup.sharedDefaults {
            defaults.set("sleepTimer:\(clampedMinutes)", forKey: SharedAppGroup.pendingWidgetCommandKey)
            defaults.set(clampedMinutes, forKey: MacThanhSiriCommandKeys.sleepTimerMinutesKey)
            defaults.set(Date().timeIntervalSince1970, forKey: MacThanhDeepLink.pendingCommandTimestampKey)
        }

        MacThanhDarwinNotifier.post(MacThanhDarwinNotification.sleepTimerRequested)
        await MainActor.run {
            NotificationCenter.default.post(
                name: .macThanhSiriStartSleepTimer,
                object: nil,
                userInfo: ["minutes": clampedMinutes]
            )
        }

        return .result(dialog: IntentDialog("Đã hẹn giờ ngủ Mặc Thanh sau \(clampedMinutes) phút."))
    }
}

public struct MacThanhShortcuts: AppShortcutsProvider {
    public static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: ResumeReadingIntent(),
            phrases: [
                "Đọc tiếp \(.applicationName)",
                "Nghe tiếp \(.applicationName)",
                "Đọc tiếp Mặc Thanh với \(.applicationName)"
            ],
            shortTitle: "Đọc tiếp Mặc Thanh",
            systemImageName: "play.fill"
        )
        AppShortcut(
            intent: PausePlaybackIntent(),
            phrases: [
                "Tạm dừng \(.applicationName)",
                "Ngừng đọc \(.applicationName)",
                "Tạm dừng Mặc Thanh với \(.applicationName)"
            ],
            shortTitle: "Tạm dừng Mặc Thanh",
            systemImageName: "pause.fill"
        )
        AppShortcut(
            intent: StartSleepTimerIntent(),
            phrases: [
                "Hẹn giờ ngủ \(.applicationName)",
                "Hẹn giờ tắt \(.applicationName)",
                "Hẹn giờ ngủ Mặc Thanh với \(.applicationName)"
            ],
            shortTitle: "Hẹn giờ ngủ Mặc Thanh",
            systemImageName: "moon.zzz.fill"
        )
    }
}
