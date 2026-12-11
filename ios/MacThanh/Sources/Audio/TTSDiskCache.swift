import CryptoKit
import Foundation

/// Actor-isolated LRU disk cache for synthesized TTS audio files stored in `Caches/TTSAudio/`.
public actor TTSDiskCache {
    public struct CacheEntryInfo: Sendable, Equatable {
        public let key: String
        public let url: URL
        public let sizeBytes: Int
        public let sequence: UInt64
    }

    public let maxBytes: Int
    public let directoryURL: URL

    private let fileManager = FileManager.default
    private var entries: [String: CacheEntryInfo] = [:]
    private var accessCounter: UInt64 = 0
    private var didLoadIndex = false

    public init(maxBytes: Int = 250 * 1024 * 1024, directoryURL: URL? = nil) {
        self.maxBytes = max(1, maxBytes)
        if let directoryURL {
            self.directoryURL = directoryURL
        } else {
            let cachesBase = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
                ?? FileManager.default.temporaryDirectory
            self.directoryURL = cachesBase.appendingPathComponent("TTSAudio", isDirectory: true)
        }
    }

    // MARK: - Deterministic Key Generation

    public static func cacheKey(
        text: String,
        voiceId: String,
        rate: Double,
        pitch: Double,
        style: NarrationStyleId?,
        engine: TTSVoiceEngine
    ) -> String {
        let rateStr = engine == .edge ? String(format: "%.2f", rate) : "1.00"
        let pitchStr = engine == .edge ? String(Int(pitch.rounded())) : "0"
        let styleStr = engine == .gemini ? (style?.rawValue ?? NarrationStyleId.natural.rawValue) : "none"
        let raw = "\(engine.rawValue)|\(voiceId)|\(rateStr)|\(pitchStr)|\(styleStr)|\(text)"
        let digest = SHA256.hash(data: Data(raw.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    // MARK: - Public Cache API

    public func totalBytes() -> Int {
        ensureIndexLoaded()
        return entries.values.reduce(0) { $0 + $1.sizeBytes }
    }

    public func entryCount() -> Int {
        ensureIndexLoaded()
        return entries.count
    }

    public func cachedFileURL(forKey key: String, format: TTSAudioFormat? = nil) -> URL? {
        ensureIndexLoaded()
        let sanitized = sanitizeKey(key)

        if let format {
            let composite = "\(sanitized).\(fileExtension(for: format))"
            if let existing = entries[composite], fileManager.fileExists(atPath: existing.url.path) {
                touchEntry(composite)
                return existing.url
            }
        }

        // Fallback lookup across supported extensions if format wasn't specified
        let extensions = ["mp3", "wav", "m4a"]
        for ext in extensions {
            let composite = "\(sanitized).\(ext)"
            if let existing = entries[composite], fileManager.fileExists(atPath: existing.url.path) {
                touchEntry(composite)
                return existing.url
            }
        }

        return nil
    }

    @discardableResult
    public func store(data: Data, forKey key: String, format: TTSAudioFormat) throws -> URL {
        ensureIndexLoaded()
        try ensureDirectoryExists()

        let sanitized = sanitizeKey(key)
        let ext = fileExtension(for: format)
        let composite = "\(sanitized).\(ext)"
        let targetURL = directoryURL.appendingPathComponent(composite, isDirectory: false)

        try data.write(to: targetURL, options: .atomic)
        let now = Date()
        try? fileManager.setAttributes([.modificationDate: now], ofItemAtPath: targetURL.path)

        accessCounter &+= 1
        entries[composite] = CacheEntryInfo(
            key: composite,
            url: targetURL,
            sizeBytes: data.count,
            sequence: accessCounter
        )

        evictIfNeeded(excludingKey: composite)
        return targetURL
    }

    public func clearAll() throws {
        ensureIndexLoaded()
        entries.removeAll()
        if fileManager.fileExists(atPath: directoryURL.path) {
            let contents = try fileManager.contentsOfDirectory(
                at: directoryURL,
                includingPropertiesForKeys: nil,
                options: [.skipsHiddenFiles]
            )
            for item in contents {
                try? fileManager.removeItem(at: item)
            }
        }
    }

    // MARK: - Private Index & LRU Eviction

    private func ensureDirectoryExists() throws {
        if !fileManager.fileExists(atPath: directoryURL.path) {
            try fileManager.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        }
    }

    private func ensureIndexLoaded() {
        guard !didLoadIndex else { return }
        didLoadIndex = true

        guard fileManager.fileExists(atPath: directoryURL.path) else { return }
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]
        guard let urls = try? fileManager.contentsOfDirectory(
            at: directoryURL,
            includingPropertiesForKeys: keys,
            options: [.skipsHiddenFiles]
        ) else {
            return
        }

        var diskItems: [(name: String, url: URL, size: Int, modified: Date)] = []
        for url in urls {
            guard let values = try? url.resourceValues(forKeys: Set(keys)),
                  values.isRegularFile == true else {
                continue
            }
            let size = values.fileSize ?? 0
            let mod = values.contentModificationDate ?? Date.distantPast
            diskItems.append((url.lastPathComponent, url, size, mod))
        }

        diskItems.sort { $0.modified < $1.modified }
        for item in diskItems {
            accessCounter &+= 1
            entries[item.name] = CacheEntryInfo(
                key: item.name,
                url: item.url,
                sizeBytes: item.size,
                sequence: accessCounter
            )
        }

        evictIfNeeded(excludingKey: nil)
    }

    private func touchEntry(_ compositeKey: String) {
        guard let current = entries[compositeKey] else { return }
        accessCounter &+= 1
        entries[compositeKey] = CacheEntryInfo(
            key: current.key,
            url: current.url,
            sizeBytes: current.sizeBytes,
            sequence: accessCounter
        )
        try? fileManager.setAttributes([.modificationDate: Date()], ofItemAtPath: current.url.path)
    }

    private func evictIfNeeded(excludingKey protectedKey: String?) {
        var currentBytes = entries.values.reduce(0) { $0 + $1.sizeBytes }
        guard currentBytes > maxBytes else { return }

        let sortedOldestFirst = entries.values
            .filter { $0.key != protectedKey }
            .sorted { $0.sequence < $1.sequence }

        for candidate in sortedOldestFirst {
            guard currentBytes > maxBytes else { break }
            try? fileManager.removeItem(at: candidate.url)
            entries.removeValue(forKey: candidate.key)
            currentBytes -= candidate.sizeBytes
        }

        // If a single newly stored entry by itself exceeded maxBytes and nothing else remains,
        // keep or evict? Keeping the just-written entry would leave currentBytes > maxBytes only if
        // one file > maxBytes; if protectedKey itself exceeds maxBytes, evict it only if needed:
        if currentBytes > maxBytes, let protectedKey, let protected = entries[protectedKey], entries.count == 1 {
            // Leave single oversized file only if <= maxBytes; otherwise evict to strictly honor maxBytes.
            try? fileManager.removeItem(at: protected.url)
            entries.removeValue(forKey: protectedKey)
        }
    }

    private func sanitizeKey(_ key: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let cleaned = key.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" }
        let result = String(cleaned)
        return result.isEmpty ? "empty" : result
    }

    private func fileExtension(for format: TTSAudioFormat) -> String {
        switch format {
        case .mp3: return "mp3"
        case .wav: return "wav"
        case .m4a: return "m4a"
        case .pcm: return "wav"
        }
    }
}
