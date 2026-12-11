import Foundation
#if canImport(WidgetKit)
import WidgetKit
#endif

public enum WidgetPlaybackCommand: String, Codable, Sendable {
    case play
    case pause
    case toggle
}

public final class AppGroupSnapshotStore: Sendable {
    public static let shared = AppGroupSnapshotStore()

    private static let snapshotFileName = "widget-snapshot.json"
    private static let commandFileName = "pending-widget-command.json"
    private static let shareQueueFileName = "pending-share-imports.json"

    private let suiteName: String
    private let overrideContainerURL: URL?
    private let lock = NSLock()

    public init(
        suiteName: String = SharedAppGroup.id,
        containerURL: URL? = nil
    ) {
        self.suiteName = suiteName
        self.overrideContainerURL = containerURL
    }

    private var activeContainerURL: URL? {
        if let overrideContainerURL {
            return overrideContainerURL
        }
        if let groupURL = SharedAppGroup.containerURL {
            return groupURL
        }
        // Fallback for SideStore / AltStore builds where App Group entitlements are stripped
        return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
            .first?
            .appendingPathComponent("MacThanhSharedFallback", isDirectory: true)
    }

    private var activeDefaults: UserDefaults? {
        if overrideContainerURL != nil {
            return nil
        }
        return UserDefaults(suiteName: suiteName) ?? .standard
    }

    // MARK: - Widget Reading Snapshot

    public func saveSnapshot(_ snapshot: WidgetReadingSnapshot) {
        lock.lock()
        defer { lock.unlock() }

        guard let data = try? JSONEncoder().encode(snapshot) else { return }

        if let defaults = activeDefaults {
            defaults.set(data, forKey: SharedAppGroup.widgetSnapshotKey)
        }

        if let fileURL = fileURL(named: Self.snapshotFileName) {
            try? writeAtomically(data, to: fileURL)
        }

        #if canImport(WidgetKit)
        if overrideContainerURL == nil {
            WidgetCenter.shared.reloadAllTimelines()
        }
        #endif
    }

    public func loadSnapshot() -> WidgetReadingSnapshot? {
        lock.lock()
        defer { lock.unlock() }

        if let fileURL = fileURL(named: Self.snapshotFileName),
           let data = try? Data(contentsOf: fileURL),
           let decoded = try? JSONDecoder().decode(WidgetReadingSnapshot.self, from: data) {
            return decoded
        }

        if let defaults = activeDefaults,
           let data = defaults.data(forKey: SharedAppGroup.widgetSnapshotKey),
           let decoded = try? JSONDecoder().decode(WidgetReadingSnapshot.self, from: data) {
            return decoded
        }

        return nil
    }

    public func clearSnapshot() {
        lock.lock()
        defer { lock.unlock() }

        activeDefaults?.removeObject(forKey: SharedAppGroup.widgetSnapshotKey)
        if let fileURL = fileURL(named: Self.snapshotFileName) {
            try? FileManager.default.removeItem(at: fileURL)
        }
    }

    // MARK: - Pending Widget Playback Command

    public func setPendingWidgetCommand(_ command: WidgetPlaybackCommand?) {
        lock.lock()
        defer { lock.unlock() }

        if let command {
            if let defaults = activeDefaults {
                defaults.set(command.rawValue, forKey: SharedAppGroup.pendingWidgetCommandKey)
            }
            if let fileURL = fileURL(named: Self.commandFileName),
               let data = try? JSONEncoder().encode(command) {
                try? writeAtomically(data, to: fileURL)
            }
        } else {
            activeDefaults?.removeObject(forKey: SharedAppGroup.pendingWidgetCommandKey)
            if let fileURL = fileURL(named: Self.commandFileName) {
                try? FileManager.default.removeItem(at: fileURL)
            }
        }
    }

    public func peekPendingWidgetCommand() -> WidgetPlaybackCommand? {
        lock.lock()
        defer { lock.unlock() }
        return readPendingWidgetCommandLocked()
    }

    public func consumePendingWidgetCommand() -> WidgetPlaybackCommand? {
        lock.lock()
        defer { lock.unlock() }

        let command = readPendingWidgetCommandLocked()
        activeDefaults?.removeObject(forKey: SharedAppGroup.pendingWidgetCommandKey)
        if let fileURL = fileURL(named: Self.commandFileName) {
            try? FileManager.default.removeItem(at: fileURL)
        }
        return command
    }

    private func readPendingWidgetCommandLocked() -> WidgetPlaybackCommand? {
        if let defaults = activeDefaults,
           let raw = defaults.string(forKey: SharedAppGroup.pendingWidgetCommandKey),
           let command = WidgetPlaybackCommand(rawValue: raw) {
            return command
        }

        if let fileURL = fileURL(named: Self.commandFileName),
           let data = try? Data(contentsOf: fileURL),
           let command = try? JSONDecoder().decode(WidgetPlaybackCommand.self, from: data) {
            return command
        }

        return nil
    }

    // MARK: - Pending Share Import Queue

    public func loadPendingShareImports() -> [PendingShareImport] {
        lock.lock()
        defer { lock.unlock() }
        return loadPendingShareImportsLocked()
    }

    public func enqueuePendingShareImport(_ item: PendingShareImport) {
        lock.lock()
        defer { lock.unlock() }

        var items = loadPendingShareImportsLocked()
        items.removeAll { $0.id == item.id }
        items.append(item)
        savePendingShareImportsLocked(items)
    }

    public func enqueueShareData(
        _ data: Data,
        fileName: String,
        sourceType: String,
        suggestedTitle: String? = nil
    ) throws -> PendingShareImport {
        lock.lock()
        defer { lock.unlock() }

        guard let baseURL = activeContainerURL else {
            throw CocoaError(.fileNoSuchFile)
        }

        let dir = baseURL.appendingPathComponent(
            SharedAppGroup.pendingImportsDirectoryName,
            isDirectory: true
        )
        if !FileManager.default.fileExists(atPath: dir.path) {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }

        let itemId = UUID().uuidString
        let sanitizedName = fileName
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "\\", with: "_")
        let storedFileName = "\(itemId)-\(sanitizedName)"
        let relativePath = "\(SharedAppGroup.pendingImportsDirectoryName)/\(storedFileName)"
        let destinationURL = baseURL.appendingPathComponent(relativePath)

        try writeAtomically(data, to: destinationURL)

        let item = PendingShareImport(
            id: itemId,
            fileName: fileName,
            relativeFilePath: relativePath,
            sourceType: sourceType,
            suggestedTitle: suggestedTitle
        )
        var items = loadPendingShareImportsLocked()
        items.append(item)
        savePendingShareImportsLocked(items)
        return item
    }

    public func resolvedURL(for item: PendingShareImport) -> URL? {
        activeContainerURL?.appendingPathComponent(item.relativeFilePath)
    }

    public func removePendingShareImport(id: String, deleteFile: Bool = true) {
        lock.lock()
        defer { lock.unlock() }

        var items = loadPendingShareImportsLocked()
        if deleteFile, let removed = items.first(where: { $0.id == id }),
           let fileURL = activeContainerURL?.appendingPathComponent(removed.relativeFilePath) {
            try? FileManager.default.removeItem(at: fileURL)
        }
        items.removeAll { $0.id == id }
        savePendingShareImportsLocked(items)
    }

    public func clearPendingShareImports(deleteFiles: Bool = true) {
        lock.lock()
        defer { lock.unlock() }

        if deleteFiles {
            let items = loadPendingShareImportsLocked()
            for item in items {
                if let fileURL = activeContainerURL?.appendingPathComponent(item.relativeFilePath) {
                    try? FileManager.default.removeItem(at: fileURL)
                }
            }
        }
        savePendingShareImportsLocked([])
    }

    // MARK: - File Helpers

    private func loadPendingShareImportsLocked() -> [PendingShareImport] {
        var merged: [PendingShareImport] = []
        var seenIds = Set<String>()

        if let fileURL = fileURL(named: Self.shareQueueFileName),
           let data = try? Data(contentsOf: fileURL),
           let decoded = try? JSONDecoder().decode([PendingShareImport].self, from: data) {
            for item in decoded where seenIds.insert(item.id).inserted {
                merged.append(item)
            }
        }

        if let defaults = activeDefaults,
           let data = defaults.data(forKey: SharedAppGroup.pendingShareImportsKey),
           let decoded = try? JSONDecoder().decode([PendingShareImport].self, from: data) {
            for item in decoded where seenIds.insert(item.id).inserted {
                merged.append(item)
            }
        }

        return merged.sorted { $0.createdAt < $1.createdAt }
    }

    private func savePendingShareImportsLocked(_ items: [PendingShareImport]) {
        guard let data = try? JSONEncoder().encode(items) else { return }

        if let defaults = activeDefaults {
            defaults.set(data, forKey: SharedAppGroup.pendingShareImportsKey)
        }

        if let fileURL = fileURL(named: Self.shareQueueFileName) {
            try? writeAtomically(data, to: fileURL)
        }
    }

    private func fileURL(named fileName: String) -> URL? {
        activeContainerURL?.appendingPathComponent(fileName)
    }

    private func writeAtomically(_ data: Data, to url: URL) throws {
        let directory = url.deletingLastPathComponent()
        if !FileManager.default.fileExists(atPath: directory.path) {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        }
        try data.write(to: url, options: [.atomic])
    }
}
