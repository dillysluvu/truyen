import CryptoKit
import Foundation

public struct OfflineNovelStorageSummary: Sendable, Equatable, Identifiable {
    public var id: String { novelId }
    public let novelId: String
    public let bytes: Int64
    public let fileCount: Int

    public init(novelId: String, bytes: Int64, fileCount: Int) {
        self.novelId = novelId
        self.bytes = bytes
        self.fileCount = fileCount
    }
}

/// Permanent per-novel offline audio storage under `Application Support/OfflineAudio/<novelId>/`.
/// Completely isolated from `TTSDiskCache` so downloaded chapters are never evicted by LRU cache pressure.
public actor OfflineAudioVault {
    public let baseDirectoryURL: URL

    private let fileManager = FileManager.default
    private static let supportedExtensions = ["mp3", "wav", "m4a"]
    private static let metadataFileName = ".novel-meta.json"

    public init(baseDirectoryURL: URL? = nil) {
        if let baseDirectoryURL {
            self.baseDirectoryURL = baseDirectoryURL
        } else {
            let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? FileManager.default.temporaryDirectory
            self.baseDirectoryURL = appSupport.appendingPathComponent("OfflineAudio", isDirectory: true)
        }
    }

    // MARK: - Store & Lookup

    @discardableResult
    public func store(
        data: Data,
        novelId: String,
        chapterIndex: Int,
        sentenceIndex: Int,
        voiceId: String,
        fileExtension: String
    ) throws -> URL {
        let novelDir = novelDirectoryURL(for: novelId)
        if !fileManager.fileExists(atPath: novelDir.path) {
            try fileManager.createDirectory(at: novelDir, withIntermediateDirectories: true)
        }
        persistNovelMetadataIfNeeded(novelId: novelId, in: novelDir)

        let cleanExt = sanitizeExtension(fileExtension)
        let prefix = Self.filePrefix(chapterIndex: chapterIndex, sentenceIndex: sentenceIndex, voiceId: voiceId)
        let fileName = "\(prefix).\(cleanExt)"
        let targetURL = novelDir.appendingPathComponent(fileName, isDirectory: false)

        // Remove stale alternate extensions for the same sentence/voice slot
        for ext in Self.supportedExtensions where ext != cleanExt {
            let altURL = novelDir.appendingPathComponent("\(prefix).\(ext)", isDirectory: false)
            if fileManager.fileExists(atPath: altURL.path) {
                try? fileManager.removeItem(at: altURL)
            }
        }

        try data.write(to: targetURL, options: .atomic)
        return targetURL
    }

    public func cachedFileURL(
        novelId: String,
        chapterIndex: Int,
        sentenceIndex: Int,
        voiceId: String
    ) -> URL? {
        let novelDir = novelDirectoryURL(for: novelId)
        guard fileManager.fileExists(atPath: novelDir.path) else { return nil }

        let prefix = Self.filePrefix(chapterIndex: chapterIndex, sentenceIndex: sentenceIndex, voiceId: voiceId)
        for ext in Self.supportedExtensions {
            let candidate = novelDir.appendingPathComponent("\(prefix).\(ext)", isDirectory: false)
            if fileManager.fileExists(atPath: candidate.path) {
                return candidate
            }
        }
        return nil
    }

    // MARK: - Introspection & Storage Summaries

    public func downloadedChapterIndices(for novelId: String) -> Set<Int> {
        let novelDir = novelDirectoryURL(for: novelId)
        guard fileManager.fileExists(atPath: novelDir.path),
              let items = try? fileManager.contentsOfDirectory(
                  at: novelDir,
                  includingPropertiesForKeys: [.isRegularFileKey],
                  options: [.skipsHiddenFiles]
              ) else {
            return []
        }

        var indices = Set<Int>()
        for url in items {
            if let chapterIdx = Self.parseChapterIndex(fromFileName: url.lastPathComponent) {
                indices.insert(chapterIdx)
            }
        }
        return indices
    }

    public func totalBytes(for novelId: String) -> Int64 {
        let novelDir = novelDirectoryURL(for: novelId)
        return directoryStats(at: novelDir).bytes
    }

    public func storageSummaries() -> [(novelId: String, bytes: Int64, fileCount: Int)] {
        guard fileManager.fileExists(atPath: baseDirectoryURL.path),
              let subdirs = try? fileManager.contentsOfDirectory(
                  at: baseDirectoryURL,
                  includingPropertiesForKeys: [.isDirectoryKey],
                  options: [.skipsHiddenFiles]
              ) else {
            return []
        }

        var summaries: [(novelId: String, bytes: Int64, fileCount: Int)] = []
        for dir in subdirs {
            guard (try? dir.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true else {
                continue
            }
            let stats = directoryStats(at: dir)
            guard stats.fileCount > 0 || stats.bytes > 0 else { continue }
            let novelId = loadNovelId(in: dir) ?? dir.lastPathComponent
            summaries.append((novelId: novelId, bytes: stats.bytes, fileCount: stats.fileCount))
        }

        return summaries.sorted { $0.bytes > $1.bytes }
    }

    // MARK: - Deletion

    public func deleteOfflineAudio(for novelId: String) throws {
        let novelDir = novelDirectoryURL(for: novelId)
        if fileManager.fileExists(atPath: novelDir.path) {
            try fileManager.removeItem(at: novelDir)
        }
    }

    public func deleteAll() throws {
        if fileManager.fileExists(atPath: baseDirectoryURL.path) {
            try fileManager.removeItem(at: baseDirectoryURL)
        }
    }

    // MARK: - Helpers

    public nonisolated static func filePrefix(
        chapterIndex: Int,
        sentenceIndex: Int,
        voiceId: String
    ) -> String {
        "chapter_\(max(0, chapterIndex))_sent_\(max(0, sentenceIndex))_\(voiceHash(for: voiceId))"
    }

    public nonisolated static func voiceHash(for voiceId: String) -> String {
        let digest = SHA256.hash(data: Data(voiceId.utf8))
        return digest.prefix(6).map { String(format: "%02x", $0) }.joined()
    }

    private nonisolated static func parseChapterIndex(fromFileName fileName: String) -> Int? {
        guard fileName.hasPrefix("chapter_") else { return nil }
        let rest = fileName.dropFirst("chapter_".count)
        guard let sepIdx = rest.firstIndex(of: "_") else { return nil }
        return Int(rest[..<sepIdx])
    }

    private func novelDirectoryURL(for novelId: String) -> URL {
        let safeName = sanitizeDirectoryName(novelId)
        return baseDirectoryURL.appendingPathComponent(safeName, isDirectory: true)
    }

    private func sanitizeDirectoryName(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let cleaned = String(raw.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" })
        if cleaned.isEmpty || cleaned == "." || cleaned == ".." {
            return Self.voiceHash(for: raw)
        }
        return cleaned
    }

    private func sanitizeExtension(_ raw: String) -> String {
        let lowered = raw.trimmingCharacters(in: CharacterSet(charactersIn: ". \t\n")).lowercased()
        if Self.supportedExtensions.contains(lowered) {
            return lowered
        }
        return lowered == "pcm" ? "wav" : "mp3"
    }

    private func directoryStats(at url: URL) -> (bytes: Int64, fileCount: Int) {
        guard fileManager.fileExists(atPath: url.path) else { return (0, 0) }
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey]
        guard let files = try? fileManager.contentsOfDirectory(
            at: url,
            includingPropertiesForKeys: keys,
            options: [.skipsHiddenFiles]
        ) else {
            return (0, 0)
        }

        var totalBytes: Int64 = 0
        var count = 0
        for file in files {
            guard let values = try? file.resourceValues(forKeys: Set(keys)),
                  values.isRegularFile == true else {
                continue
            }
            totalBytes += Int64(values.fileSize ?? 0)
            count += 1
        }
        return (totalBytes, count)
    }

    private func persistNovelMetadataIfNeeded(novelId: String, in directory: URL) {
        let metaURL = directory.appendingPathComponent(Self.metadataFileName, isDirectory: false)
        guard !fileManager.fileExists(atPath: metaURL.path) else { return }
        if let data = try? JSONEncoder().encode(["novelId": novelId]) {
            try? data.write(to: metaURL, options: .atomic)
        }
    }

    private func loadNovelId(in directory: URL) -> String? {
        let metaURL = directory.appendingPathComponent(Self.metadataFileName, isDirectory: false)
        guard let data = try? Data(contentsOf: metaURL),
              let decoded = try? JSONDecoder().decode([String: String].self, from: data) else {
            return nil
        }
        return decoded["novelId"]
    }
}
