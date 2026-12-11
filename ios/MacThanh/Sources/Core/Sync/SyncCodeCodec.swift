import Compression
import Foundation

public enum SyncCodeError: LocalizedError, Sendable, Equatable {
    case emptyCode
    case invalidPrefix
    case emptyBody
    case invalidBase64Url
    case corruptedGzipData
    case invalidJSON
    case unsupportedVersion(Int)
    case invalidPayloadStructure

    public var errorDescription: String? {
        switch self {
        case .emptyCode:
            return "Vui lòng dán mã đồng bộ trước khi nhập."
        case .invalidPrefix:
            return "Mã đồng bộ không hợp lệ. Mã đúng phải bắt đầu bằng TRUYENAM1: hoặc TRUYENAM1Z:."
        case .emptyBody:
            return "Mã đồng bộ không có nội dung."
        case .invalidBase64Url:
            return "Mã đồng bộ chứa ký tự không hợp lệ."
        case .corruptedGzipData:
            return "Mã đồng bộ bị hỏng hoặc không thể giải nén."
        case .invalidJSON:
            return "Mã đồng bộ bị hỏng hoặc không đúng định dạng JSON."
        case .unsupportedVersion:
            return "Phiên bản mã đồng bộ không được hỗ trợ."
        case .invalidPayloadStructure:
            return "Cấu trúc mã đồng bộ không hợp lệ."
        }
    }
}

public struct SyncCodeCodec: SyncCodeCoding {
    public static let plainPrefix = "TRUYENAM1:"
    public static let gzipPrefix = "TRUYENAM1Z:"

    public init() {}

    public func encode(payload: SyncPayload, preferGzip: Bool = true) throws -> String {
        let cleanSettings: SyncSettingsDTO? = payload.settings.flatMap { raw in
            let sanitized = sanitizeSyncSettings(raw)
            return hasAnyField(sanitized) ? sanitized : nil
        }
        let sanitizedPayload = SyncPayload(
            v: 1,
            exportedAt: payload.exportedAt > 0 ? payload.exportedAt : EpochMillis.now(),
            progress: sanitizeProgressList(payload.progress),
            bookmarks: sanitizeBookmarkList(payload.bookmarks),
            settings: cleanSettings
        )

        let encoder = JSONEncoder()
        let rawData = try encoder.encode(sanitizedPayload)

        if preferGzip,
           let compressed = Self.gzipCompress(rawData),
           compressed.count < rawData.count {
            return "\(Self.gzipPrefix)\(Self.base64UrlEncode(compressed))"
        }

        return "\(Self.plainPrefix)\(Self.base64UrlEncode(rawData))"
    }

    public func decode(code: String) throws -> SyncPayload {
        let trimmed = code
            .replacingOccurrences(of: "[\u{200B}-\u{200D}\u{FEFF}]", with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "\"'“”‘’`"))
        guard !trimmed.isEmpty else {
            throw SyncCodeError.emptyCode
        }

        let isGzip: Bool
        let encodedBody: String
        if trimmed.hasPrefix(Self.gzipPrefix) {
            isGzip = true
            encodedBody = String(trimmed.dropFirst(Self.gzipPrefix.count))
        } else if trimmed.hasPrefix(Self.plainPrefix) {
            isGzip = false
            encodedBody = String(trimmed.dropFirst(Self.plainPrefix.count))
        } else {
            throw SyncCodeError.invalidPrefix
        }

        guard !encodedBody.isEmpty else {
            throw SyncCodeError.emptyBody
        }

        let rawBytes = try Self.base64UrlDecode(encodedBody)
        let payloadBytes = isGzip ? try Self.gzipDecompress(rawBytes) : rawBytes

        guard let jsonObject = try? JSONSerialization.jsonObject(with: payloadBytes, options: []),
              let dict = jsonObject as? [String: Any] else {
            throw SyncCodeError.invalidJSON
        }

        guard let versionNumber = dict["v"] as? Int else {
            if let doubleVersion = dict["v"] as? Double {
                throw SyncCodeError.unsupportedVersion(Int(doubleVersion))
            }
            throw SyncCodeError.unsupportedVersion(-1)
        }
        guard versionNumber == 1 else {
            throw SyncCodeError.unsupportedVersion(versionNumber)
        }

        let decoder = JSONDecoder()
        let decoded: SyncPayload
        do {
            decoded = try decoder.decode(SyncPayload.self, from: payloadBytes)
        } catch {
            throw SyncCodeError.invalidPayloadStructure
        }

        let exportedAt = decoded.exportedAt > 0 ? decoded.exportedAt : EpochMillis.now()
        return SyncPayload(
            v: 1,
            exportedAt: exportedAt,
            progress: sanitizeProgressList(decoded.progress),
            bookmarks: sanitizeBookmarkList(decoded.bookmarks),
            settings: decoded.settings.map(sanitizeSyncSettings)
        )
    }

    public func sanitizeSettings(_ settings: ReaderSettings) -> SyncSettingsDTO {
        sanitizeSyncSettings(settings.sanitizedForSync())
    }

    public func merge(payload: SyncPayload, into store: LibraryStoring) async throws -> SyncMergeResult {
        var progressMerged = 0
        var progressSkippedOlder = 0
        var bookmarksAdded = 0
        var bookmarksSkippedDuplicate = 0
        var settingsUpdated = false

        for incoming in sanitizeProgressList(payload.progress) {
            let existing = try await store.fetchProgress(novelId: incoming.novelId)
            if existing == nil || incoming.lastReadAt > (existing?.lastReadAt ?? -1) {
                try await store.saveProgress(incoming)
                progressMerged += 1
            } else {
                progressSkippedOlder += 1
            }
        }

        let existingBookmarks = try await store.fetchBookmarks(novelId: nil)
        var seenIds = Set(existingBookmarks.map(\.id).filter { !$0.isEmpty })
        var seenKeys = Set(existingBookmarks.map(Self.bookmarkDedupeKey))

        for bm in sanitizeBookmarkList(payload.bookmarks) {
            let dedupeKey = Self.bookmarkDedupeKey(bm)
            if (!bm.id.isEmpty && seenIds.contains(bm.id)) || seenKeys.contains(dedupeKey) {
                bookmarksSkippedDuplicate += 1
                continue
            }

            let resolvedId = bm.id.isEmpty ? UUID().uuidString : bm.id
            let saved = BookmarkDTO(
                id: resolvedId,
                novelId: bm.novelId,
                chapterIndex: bm.chapterIndex,
                chapterTitle: bm.chapterTitle,
                paragraphIndex: bm.paragraphIndex,
                excerpt: bm.excerpt,
                note: bm.note,
                createdAt: bm.createdAt > 0 ? bm.createdAt : EpochMillis.now()
            )
            try await store.addBookmark(saved)
            seenIds.insert(resolvedId)
            seenKeys.insert(dedupeKey)
            bookmarksAdded += 1
        }

        if let incomingSettings = payload.settings {
            let sanitized = sanitizeSyncSettings(incomingSettings)
            if hasAnyField(sanitized) {
                var current = try await store.loadReaderSettings()
                current.applySyncSettings(sanitized)
                try await store.saveReaderSettings(current)
                settingsUpdated = true
            }
        }

        return SyncMergeResult(
            progressMerged: progressMerged,
            progressSkippedOlder: progressSkippedOlder,
            bookmarksAdded: bookmarksAdded,
            bookmarksSkippedDuplicate: bookmarksSkippedDuplicate,
            settingsUpdated: settingsUpdated
        )
    }

    // MARK: - Sanitization Helpers

    private func sanitizeProgressList(_ list: [ReadingProgressDTO]) -> [ReadingProgressDTO] {
        list.compactMap { item in
            let novelId = item.novelId.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !novelId.isEmpty, item.chapterIndex >= 1 else { return nil }
            let clampedScroll = min(100.0, max(0.0, item.scrollPercent.isFinite ? item.scrollPercent : 0.0))
            return ReadingProgressDTO(
                novelId: novelId,
                chapterIndex: item.chapterIndex,
                paragraphIndex: max(0, item.paragraphIndex),
                scrollPercent: clampedScroll,
                lastReadAt: max(0, item.lastReadAt)
            )
        }
    }

    private func sanitizeBookmarkList(_ list: [BookmarkDTO]) -> [BookmarkDTO] {
        list.compactMap { item in
            let novelId = item.novelId.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !novelId.isEmpty, item.chapterIndex >= 1 else { return nil }
            let cleanId = item.id.trimmingCharacters(in: .whitespacesAndNewlines)
            let title = item.chapterTitle.isEmpty ? "Chương \(item.chapterIndex)" : item.chapterTitle
            return BookmarkDTO(
                id: cleanId,
                novelId: novelId,
                chapterIndex: item.chapterIndex,
                chapterTitle: title,
                paragraphIndex: max(0, item.paragraphIndex),
                excerpt: item.excerpt,
                note: item.note,
                createdAt: item.createdAt > 0 ? item.createdAt : EpochMillis.now()
            )
        }
    }

    private func sanitizeSyncSettings(_ settings: SyncSettingsDTO) -> SyncSettingsDTO {
        var clean = settings
        if var tts = clean.tts {
            tts.voiceId = VietnameseNeuralVoices.resolveSupportedVoiceId(tts.voiceId)
            clean.tts = tts
        }
        return clean
    }

    private func hasAnyField(_ settings: SyncSettingsDTO) -> Bool {
        settings.theme != nil ||
            settings.fontFamily != nil ||
            settings.fontSize != nil ||
            settings.lineHeight != nil ||
            settings.paragraphSpacing != nil ||
            settings.pageMargin != nil ||
            settings.contentWidth != nil ||
            settings.blueLightFilter != nil ||
            settings.sidebarPinned != nil ||
            settings.tts != nil
    }

    private static func bookmarkDedupeKey(_ bm: BookmarkDTO) -> String {
        let normalizedNote = bm.note.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return "\(bm.novelId)::\(bm.chapterIndex)::\(bm.paragraphIndex)::\(normalizedNote)"
    }

    // MARK: - Base64URL

    public static func base64UrlEncode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    public static func base64UrlDecode(_ string: String) throws -> Data {
        guard !string.isEmpty else {
            throw SyncCodeError.invalidBase64Url
        }
        let allowed = CharacterSet(
            charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
        )
        guard string.unicodeScalars.allSatisfy({ allowed.contains($0) }) else {
            throw SyncCodeError.invalidBase64Url
        }

        var base64 = string
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let remainder = base64.count % 4
        if remainder != 0 {
            base64.append(String(repeating: "=", count: 4 - remainder))
        }

        guard let data = Data(base64Encoded: base64) else {
            throw SyncCodeError.invalidBase64Url
        }
        return data
    }

    // MARK: - RFC 1952 Gzip Framing over Apple Compression (Raw DEFLATE)

    /// Compresses `data` into a standard RFC 1952 gzip payload:
    /// 10-byte header (`1F 8B 08 00 00 00 00 00 00 03`) + raw DEFLATE + 8-byte LE CRC32 & ISIZE trailer.
    public static func gzipCompress(_ data: Data) -> Data? {
        let rawDeflate: Data
        if data.isEmpty {
            // Valid empty raw DEFLATE block (BFINAL=1, BTYPE=00, LEN=0, NLEN=0xFFFF)
            rawDeflate = Data([0x01, 0x00, 0x00, 0xFF, 0xFF])
        } else {
            let dstCapacity = data.count + max(128, data.count / 4)
            var dstBuffer = [UInt8](repeating: 0, count: dstCapacity)
            let compressedSize = data.withUnsafeBytes { srcRawBuffer -> Int in
                guard let srcBase = srcRawBuffer.bindMemory(to: UInt8.self).baseAddress else {
                    return 0
                }
                return compression_encode_buffer(
                    &dstBuffer,
                    dstCapacity,
                    srcBase,
                    data.count,
                    nil,
                    COMPRESSION_ZLIB
                )
            }
            guard compressedSize > 0 else { return nil }
            rawDeflate = Data(dstBuffer.prefix(compressedSize))
        }

        let crc = ieeeCRC32(data)
        let isize = UInt32(truncatingIfNeeded: data.count)

        var gzip = Data(capacity: 10 + rawDeflate.count + 8)
        // RFC 1952 header: ID1, ID2, CM=8 (deflate), FLG=0, MTIME=0 (4 bytes), XFL=0, OS=3 (Unix)
        gzip.append(contentsOf: [0x1F, 0x8B, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03])
        gzip.append(rawDeflate)
        appendLittleEndian(crc, to: &gzip)
        appendLittleEndian(isize, to: &gzip)
        return gzip
    }

    /// Decompresses an RFC 1952 gzip payload and verifies CRC32 and ISIZE trailer.
    public static func gzipDecompress(_ data: Data) throws -> Data {
        let bytes = [UInt8](data)
        // Minimum valid gzip size: 10-byte header + 2-byte empty deflate + 8-byte trailer = 20 (or >= 18)
        guard bytes.count >= 18,
              bytes[0] == 0x1F,
              bytes[1] == 0x8B,
              bytes[2] == 0x08 else {
            throw SyncCodeError.corruptedGzipData
        }

        let flags = bytes[3]
        // Reserved bits 5..7 must be 0 per RFC 1952
        guard (flags & 0xE0) == 0 else {
            throw SyncCodeError.corruptedGzipData
        }

        var offset = 10
        let trailerStart = bytes.count - 8

        // FEXTRA (0x04)
        if (flags & 0x04) != 0 {
            guard offset + 2 <= trailerStart else { throw SyncCodeError.corruptedGzipData }
            let xlen = Int(bytes[offset]) | (Int(bytes[offset + 1]) << 8)
            offset += 2 + xlen
            guard offset <= trailerStart else { throw SyncCodeError.corruptedGzipData }
        }

        // FNAME (0x08)
        if (flags & 0x08) != 0 {
            guard offset < trailerStart,
                  let end = bytes[offset..<trailerStart].firstIndex(of: 0) else {
                throw SyncCodeError.corruptedGzipData
            }
            offset = end + 1
        }

        // FCOMMENT (0x10)
        if (flags & 0x10) != 0 {
            guard offset < trailerStart,
                  let end = bytes[offset..<trailerStart].firstIndex(of: 0) else {
                throw SyncCodeError.corruptedGzipData
            }
            offset = end + 1
        }

        // FHCRC (0x02)
        if (flags & 0x02) != 0 {
            offset += 2
        }

        guard offset < trailerStart else {
            throw SyncCodeError.corruptedGzipData
        }

        let deflateData = Data(bytes[offset..<trailerStart])
        let decompressed = try inflateRawDeflate(deflateData)

        let expectedCRC = readLittleEndianUInt32(bytes, at: trailerStart)
        let expectedISize = readLittleEndianUInt32(bytes, at: trailerStart + 4)

        let actualCRC = ieeeCRC32(decompressed)
        let actualISize = UInt32(truncatingIfNeeded: decompressed.count)

        guard actualCRC == expectedCRC && actualISize == expectedISize else {
            throw SyncCodeError.corruptedGzipData
        }

        return decompressed
    }

    private static func inflateRawDeflate(_ deflateData: Data) throws -> Data {
        let dummyPtr = UnsafeMutablePointer<UInt8>.allocate(capacity: 1)
        defer { dummyPtr.deallocate() }

        var stream = compression_stream(
            dst_ptr: dummyPtr,
            dst_size: 0,
            src_ptr: dummyPtr,
            src_size: 0,
            state: nil
        )
        let initStatus = compression_stream_init(&stream, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB)
        guard initStatus == COMPRESSION_STATUS_OK else {
            throw SyncCodeError.corruptedGzipData
        }
        defer { compression_stream_destroy(&stream) }

        let chunkSize = 16 * 1024
        var output = Data()
        var dstBuffer = [UInt8](repeating: 0, count: chunkSize)

        return try deflateData.withUnsafeBytes { rawInput -> Data in
            let srcBase = rawInput.bindMemory(to: UInt8.self).baseAddress ?? UnsafePointer(dummyPtr)
            stream.src_ptr = srcBase
            stream.src_size = deflateData.count

            while true {
                let status: compression_status = dstBuffer.withUnsafeMutableBufferPointer { dstPtr in
                    stream.dst_ptr = dstPtr.baseAddress!
                    stream.dst_size = chunkSize
                    return compression_stream_process(&stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
                }

                let produced = chunkSize - stream.dst_size
                if produced > 0 {
                    output.append(dstBuffer, count: produced)
                }

                switch status {
                case COMPRESSION_STATUS_OK:
                    continue
                case COMPRESSION_STATUS_END:
                    return output
                default:
                    throw SyncCodeError.corruptedGzipData
                }
            }
        }
    }

    // MARK: - IEEE 802.3 CRC32

    private static let crc32Table: [UInt32] = {
        (0..<256).map { index -> UInt32 in
            var c = UInt32(index)
            for _ in 0..<8 {
                if (c & 1) != 0 {
                    c = 0xEDB8_8320 ^ (c >> 1)
                } else {
                    c >>= 1
                }
            }
            return c
        }
    }()

    public static func ieeeCRC32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        for byte in data {
            let tableIndex = Int((crc ^ UInt32(byte)) & 0xFF)
            crc = crc32Table[tableIndex] ^ (crc >> 8)
        }
        return crc ^ 0xFFFF_FFFF
    }

    private static func appendLittleEndian(_ value: UInt32, to data: inout Data) {
        var le = value.littleEndian
        withUnsafeBytes(of: &le) { bytes in
            data.append(contentsOf: bytes)
        }
    }

    private static func readLittleEndianUInt32(_ bytes: [UInt8], at offset: Int) -> UInt32 {
        UInt32(bytes[offset]) |
            (UInt32(bytes[offset + 1]) << 8) |
            (UInt32(bytes[offset + 2]) << 16) |
            (UInt32(bytes[offset + 3]) << 24)
    }
}
