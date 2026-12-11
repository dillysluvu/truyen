import Foundation
import SwiftData

public enum MacThanhModelContainer {
    public static let schema = Schema([
        NovelEntity.self,
        ChapterEntity.self,
        ReadingProgressEntity.self,
        BookmarkEntity.self,
        PronunciationRuleEntity.self,
        CharacterLoreEntity.self,
        AICacheEntity.self,
    ])

    public static func create(inMemory: Bool = false) throws -> ModelContainer {
        if inMemory {
            let configuration = ModelConfiguration(
                schema: schema,
                isStoredInMemoryOnly: true
            )
            return try ModelContainer(for: schema, configurations: [configuration])
        }

        if let appGroupURL = persistentStoreURL(in: SharedAppGroup.containerURL) {
            do {
                let configuration = ModelConfiguration(
                    "MacThanhStore",
                    schema: schema,
                    url: appGroupURL
                )
                return try ModelContainer(for: schema, configurations: [configuration])
            } catch {
                // Fall through to Application Support fallback for test/simulator environments
                // where the App Group entitlement is unavailable or read-only.
            }
        }

        if let appSupportBase = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        ).first,
           let fallbackURL = persistentStoreURL(in: appSupportBase) {
            do {
                let configuration = ModelConfiguration(
                    "MacThanhStoreFallback",
                    schema: schema,
                    url: fallbackURL
                )
                return try ModelContainer(for: schema, configurations: [configuration])
            } catch {
                // Fall through to Caches / default container if Application Support is restricted.
            }
        }

        if let cachesBase = FileManager.default.urls(
            for: .cachesDirectory,
            in: .userDomainMask
        ).first,
           let cachesURL = persistentStoreURL(in: cachesBase) {
            do {
                let configuration = ModelConfiguration(
                    "MacThanhStoreCaches",
                    schema: schema,
                    url: cachesURL
                )
                return try ModelContainer(for: schema, configurations: [configuration])
            } catch {
                // Fall through to default ModelConfiguration
            }
        }

        let defaultConfiguration = ModelConfiguration(schema: schema, isStoredInMemoryOnly: false)
        return try ModelContainer(for: schema, configurations: [defaultConfiguration])
    }

    public static func resolvedPersistentDirectoryURL() -> URL? {
        if let groupURL = SharedAppGroup.containerURL,
           let storeURL = persistentStoreURL(in: groupURL) {
            return storeURL.deletingLastPathComponent()
        }
        if let appSupport = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        ).first,
           let storeURL = persistentStoreURL(in: appSupport) {
            return storeURL.deletingLastPathComponent()
        }
        return nil
    }

    private static func persistentStoreURL(in baseDirectory: URL?) -> URL? {
        guard let baseDirectory else { return nil }
        let directory = baseDirectory.appendingPathComponent("MacThanhData", isDirectory: true)
        do {
            if !FileManager.default.fileExists(atPath: directory.path) {
                try FileManager.default.createDirectory(
                    at: directory,
                    withIntermediateDirectories: true
                )
            }
            return directory.appendingPathComponent("macthanh.store")
        } catch {
            return nil
        }
    }
}
