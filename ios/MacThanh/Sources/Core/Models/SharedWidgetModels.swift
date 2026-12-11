import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

// Strictly extension-safe: shared between MacThanh, MacThanhWidgets, and MacThanhShareExtension.
// Must NOT import SwiftData, AVFoundation, or reference UIApplication.shared.

public enum SharedAppGroup: Sendable {
    public static let id = "group.com.macthanh.app"

    public static let widgetSnapshotKey = "macthanh.widget.snapshot.v1"
    public static let pendingShareImportsKey = "macthanh.share.pendingImports.v1"
    public static let pendingWidgetCommandKey = "macthanh.widget.pendingCommand.v1"
    public static let pendingImportsDirectoryName = "PendingImports"

    public static var containerURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id)
    }

    public static var sharedDefaults: UserDefaults? {
        UserDefaults(suiteName: id)
    }

    public static var pendingImportsDirectoryURL: URL? {
        guard let base = containerURL else { return nil }
        let dir = base.appendingPathComponent(pendingImportsDirectoryName, isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    public static func saveSnapshot(_ snapshot: WidgetReadingSnapshot) {
        guard let defaults = sharedDefaults,
              let data = try? JSONEncoder().encode(snapshot) else {
            return
        }
        defaults.set(data, forKey: widgetSnapshotKey)
    }

    public static func loadSnapshot() -> WidgetReadingSnapshot? {
        guard let defaults = sharedDefaults,
              let data = defaults.data(forKey: widgetSnapshotKey) else {
            return nil
        }
        return try? JSONDecoder().decode(WidgetReadingSnapshot.self, from: data)
    }

    public static func loadPendingShareImports() -> [PendingShareImport] {
        guard let defaults = sharedDefaults,
              let data = defaults.data(forKey: pendingShareImportsKey) else {
            return []
        }
        return (try? JSONDecoder().decode([PendingShareImport].self, from: data)) ?? []
    }

    public static func savePendingShareImports(_ items: [PendingShareImport]) {
        guard let defaults = sharedDefaults,
              let data = try? JSONEncoder().encode(items) else {
            return
        }
        defaults.set(data, forKey: pendingShareImportsKey)
    }

    public static func enqueuePendingShareImport(_ item: PendingShareImport) {
        var existing = loadPendingShareImports()
        existing.removeAll { $0.id == item.id }
        existing.append(item)
        savePendingShareImports(existing)
    }

    public static func removePendingShareImport(id: String) {
        var existing = loadPendingShareImports()
        existing.removeAll { $0.id == id }
        savePendingShareImports(existing)
    }
}

public struct WidgetReadingSnapshot: Codable, Sendable, Equatable {
    public var novelId: String
    public var novelTitle: String
    public var author: String
    public var coverAccentHex: String
    public var chapterIndex: Int
    public var chapterTitle: String
    public var totalChapters: Int
    public var paragraphIndex: Int
    public var scrollPercent: Double
    public var isPlaying: Bool
    public var voiceName: String
    public var themeId: String
    public var updatedAt: Int64

    public init(
        novelId: String,
        novelTitle: String,
        author: String,
        coverAccentHex: String = "#CFA25F",
        chapterIndex: Int,
        chapterTitle: String,
        totalChapters: Int,
        paragraphIndex: Int = 0,
        scrollPercent: Double = 0,
        isPlaying: Bool = false,
        voiceName: String = "Nữ Bắc · Trầm Ấm",
        themeId: String = "soft-dark",
        updatedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) {
        self.novelId = novelId
        self.novelTitle = novelTitle
        self.author = author
        self.coverAccentHex = coverAccentHex
        self.chapterIndex = chapterIndex
        self.chapterTitle = chapterTitle
        self.totalChapters = totalChapters
        self.paragraphIndex = paragraphIndex
        self.scrollPercent = scrollPercent
        self.isPlaying = isPlaying
        self.voiceName = voiceName
        self.themeId = themeId
        self.updatedAt = updatedAt
    }
}

public struct PendingShareImport: Identifiable, Codable, Sendable, Equatable {
    public var id: String
    public var fileName: String
    public var relativeFilePath: String
    public var sourceType: String
    public var suggestedTitle: String?
    public var createdAt: Int64

    public init(
        id: String = UUID().uuidString,
        fileName: String,
        relativeFilePath: String,
        sourceType: String,
        suggestedTitle: String? = nil,
        createdAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) {
        self.id = id
        self.fileName = fileName
        self.relativeFilePath = relativeFilePath
        self.sourceType = sourceType
        self.suggestedTitle = suggestedTitle
        self.createdAt = createdAt
    }

    public func resolvedFileURL() -> URL? {
        SharedAppGroup.containerURL?.appendingPathComponent(relativeFilePath)
    }
}

#if canImport(ActivityKit)
public struct MacThanhLiveActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable, Sendable {
        public var chapterIndex: Int
        public var chapterTitle: String
        public var sentenceIndex: Int
        public var totalSentences: Int
        public var progressRatio: Double
        public var isPlaying: Bool
        public var voiceName: String
        public var playbackRate: Double
        public var sleepTimerRemainingSeconds: Int?

        public init(
            chapterIndex: Int,
            chapterTitle: String,
            sentenceIndex: Int,
            totalSentences: Int,
            progressRatio: Double,
            isPlaying: Bool,
            voiceName: String,
            playbackRate: Double,
            sleepTimerRemainingSeconds: Int? = nil
        ) {
            self.chapterIndex = chapterIndex
            self.chapterTitle = chapterTitle
            self.sentenceIndex = sentenceIndex
            self.totalSentences = totalSentences
            self.progressRatio = progressRatio
            self.isPlaying = isPlaying
            self.voiceName = voiceName
            self.playbackRate = playbackRate
            self.sleepTimerRemainingSeconds = sleepTimerRemainingSeconds
        }
    }

    public var novelId: String
    public var novelTitle: String
    public var author: String
    public var coverAccentHex: String

    public init(
        novelId: String,
        novelTitle: String,
        author: String,
        coverAccentHex: String = "#CFA25F"
    ) {
        self.novelId = novelId
        self.novelTitle = novelTitle
        self.author = author
        self.coverAccentHex = coverAccentHex
    }
}
#endif
