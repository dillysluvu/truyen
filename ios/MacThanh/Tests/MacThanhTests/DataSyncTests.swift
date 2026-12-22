import XCTest
import ZIPFoundation
@testable import MacThanh

final class DataSyncTests: XCTestCase {

    // MARK: - SyncCodeCodec Tests

    func testSyncCodePlainRoundTrip() throws {
        let codec = SyncCodeCodec()
        let settings = ReaderSettings(
            theme: .sepia,
            fontFamily: .lora,
            fontSize: 20,
            lineHeight: 1.9,
            paragraphSpacing: 1.2,
            pageMargin: 24,
            contentWidth: 880,
            blueLightFilter: 0.15,
            sidebarPinned: true,
            geminiApiKey: "secret-gemini-key",
            azureSpeechKey: "secret-azure-key",
            azureSpeechRegion: "eastasia",
            tts: TTSSettings(
                provider: .edgeTTS,
                voiceId: "tiktok-bv560",
                rate: 1.15,
                pitch: 2,
                narrationStyle: .wuxia,
                ambientMode: .rain,
                ambientVolume: 0.25,
                autoAdvanceChapter: true,
                autoScroll: true,
                keepAwake: true
            ),
            updatedAt: 1_765_300_123_456
        )

        let payload = SyncPayload(
            v: 1,
            exportedAt: 1_765_300_123_456,
            progress: [
                ReadingProgressDTO(
                    novelId: "muc-than-ky",
                    chapterIndex: 12,
                    paragraphIndex: 4,
                    scrollPercent: 42.5,
                    lastReadAt: 1_765_300_100_000
                )
            ],
            bookmarks: [
                BookmarkDTO(
                    id: "bm-1",
                    novelId: "muc-than-ky",
                    chapterIndex: 12,
                    chapterTitle: "Chương 12: Tàn Lão Thôn",
                    paragraphIndex: 4,
                    excerpt: "Ánh sáng xanh từ tượng đá lan ra.",
                    note: "Chi tiết quan trọng",
                    createdAt: 1_765_300_100_500
                )
            ],
            settings: codec.sanitizeSettings(settings)
        )

        let encoded = try codec.encode(payload: payload, preferGzip: false)
        XCTAssertTrue(encoded.hasPrefix(SyncCodeCodec.plainPrefix))
        XCTAssertFalse(encoded.contains("="))

        let decoded = try codec.decode(code: "  \(encoded)\n ")
        XCTAssertEqual(decoded.v, 1)
        XCTAssertEqual(decoded.exportedAt, 1_765_300_123_456)
        XCTAssertEqual(decoded.progress, payload.progress)
        XCTAssertEqual(decoded.bookmarks, payload.bookmarks)
        XCTAssertEqual(decoded.settings?.theme, .sepia)
        XCTAssertEqual(decoded.settings?.tts?.voiceId, "tiktok-bv560")
    }

    func testSyncCodeGzipRFC1952FramingAndRoundTrip() throws {
        // Standard IEEE 802.3 CRC32 test vector: "123456789" -> 0xCBF43926
        let vectorData = Data("123456789".utf8)
        XCTAssertEqual(SyncCodeCodec.ieeeCRC32(vectorData), 0xCBF4_3926)

        let codec = SyncCodeCodec()
        let repeatedProgress = (1...25).map { idx in
            ReadingProgressDTO(
                novelId: "novel-\(idx)",
                chapterIndex: idx * 3,
                paragraphIndex: idx,
                scrollPercent: 55.0,
                lastReadAt: 1_765_300_000_000 + Int64(idx * 1000)
            )
        }
        let repeatedBookmarks = (1...10).map { idx in
            BookmarkDTO(
                id: "bm-\(idx)",
                novelId: "novel-\(idx)",
                chapterIndex: idx,
                chapterTitle: "Chương \(idx): Trường đoạn mẫu lặp lại để nén gzip hiệu quả",
                paragraphIndex: 2,
                excerpt: "Đoạn trích mẫu dài để kiểm tra nén RFC 1952 gzip trên iOS và Web.",
                note: "Ghi chú \(idx)",
                createdAt: 1_765_300_000_000 + Int64(idx * 500)
            )
        }

        let payload = SyncPayload(
            v: 1,
            exportedAt: 1_765_300_500_000,
            progress: repeatedProgress,
            bookmarks: repeatedBookmarks,
            settings: ReaderSettings.default.sanitizedForSync()
        )

        let gzipCode = try codec.encode(payload: payload, preferGzip: true)
        XCTAssertTrue(gzipCode.hasPrefix(SyncCodeCodec.gzipPrefix))

        let body = String(gzipCode.dropFirst(SyncCodeCodec.gzipPrefix.count))
        let compressedBytes = try SyncCodeCodec.base64UrlDecode(body)
        XCTAssertGreaterThanOrEqual(compressedBytes.count, 18)
        // RFC 1952 10-byte header: 1F 8B 08 00 00 00 00 00 00 03
        XCTAssertEqual(
            [UInt8](compressedBytes.prefix(10)),
            [0x1F, 0x8B, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03]
        )

        let decoded = try codec.decode(code: gzipCode)
        XCTAssertEqual(decoded.progress, repeatedProgress)
        XCTAssertEqual(decoded.bookmarks, repeatedBookmarks)
        XCTAssertEqual(decoded.settings?.theme, .softDark)
    }

    func testSyncCodeStripsSecretsEvenFromTamperedPayload() throws {
        let codec = SyncCodeCodec()
        let tamperedJSON = """
        {
          "v": 1,
          "exportedAt": 1765300000000,
          "progress": [],
          "bookmarks": [],
          "settings": {
            "id": "tampered-id",
            "updatedAt": 9999999999,
            "theme": "matcha",
            "geminiApiKey": "AIzaSySecretLeak",
            "azureSpeechKey": "azure-secret-leak",
            "azureSpeechRegion": "southeastasia",
            "tts": {
              "provider": "edge-tts",
              "voiceId": "vi-VN-HoaiMyNeural",
              "rate": 1.1,
              "pitch": 0,
              "autoAdvanceChapter": true,
              "autoScroll": true,
              "keepAwake": true
            }
          }
        }
        """

        let tamperedCode = SyncCodeCodec.plainPrefix + SyncCodeCodec.base64UrlEncode(Data(tamperedJSON.utf8))
        let decoded = try codec.decode(code: tamperedCode)
        XCTAssertEqual(decoded.settings?.theme, .matcha)
        XCTAssertEqual(decoded.settings?.tts?.voiceId, "tiktok-huong")

        let reencoded = try codec.encode(payload: decoded, preferGzip: false)
        let reencodedBody = String(reencoded.dropFirst(SyncCodeCodec.plainPrefix.count))
        let reencodedJSON = String(decoding: try SyncCodeCodec.base64UrlDecode(reencodedBody), as: UTF8.self)

        XCTAssertFalse(reencodedJSON.contains("geminiApiKey"))
        XCTAssertFalse(reencodedJSON.contains("azureSpeechKey"))
        XCTAssertFalse(reencodedJSON.contains("azureSpeechRegion"))
        XCTAssertFalse(reencodedJSON.contains("AIzaSySecretLeak"))
        XCTAssertFalse(reencodedJSON.contains("tampered-id"))
    }

    func testSyncMergeConflictResolutionAndDeduplication() async throws {
        let container = try MacThanhModelContainer.create(inMemory: true)
        let store = SwiftDataLibraryStore(modelContainer: container)
        let codec = SyncCodeCodec()

        // Existing newer progress for novel-a, older progress for novel-b
        try await store.saveProgress(
            ReadingProgressDTO(
                novelId: "novel-a",
                chapterIndex: 20,
                paragraphIndex: 5,
                scrollPercent: 80,
                lastReadAt: 2_000_000
            )
        )
        try await store.saveProgress(
            ReadingProgressDTO(
                novelId: "novel-b",
                chapterIndex: 3,
                paragraphIndex: 1,
                scrollPercent: 10,
                lastReadAt: 1_000_000
            )
        )

        // Existing bookmarks
        try await store.addBookmark(
            BookmarkDTO(
                id: "bm-existing",
                novelId: "novel-a",
                chapterIndex: 5,
                chapterTitle: "Chương 5",
                paragraphIndex: 2,
                excerpt: "Trích đoạn A",
                note: "Ghi chú A",
                createdAt: 1_000_000
            )
        )

        let incomingPayload = SyncPayload(
            v: 1,
            exportedAt: 3_000_000,
            progress: [
                // Older -> should be skipped
                ReadingProgressDTO(
                    novelId: "novel-a",
                    chapterIndex: 10,
                    paragraphIndex: 0,
                    scrollPercent: 0,
                    lastReadAt: 1_500_000
                ),
                // Newer -> should be merged
                ReadingProgressDTO(
                    novelId: "novel-b",
                    chapterIndex: 8,
                    paragraphIndex: 4,
                    scrollPercent: 60,
                    lastReadAt: 2_500_000
                ),
            ],
            bookmarks: [
                // Duplicate by ID
                BookmarkDTO(
                    id: "bm-existing",
                    novelId: "novel-a",
                    chapterIndex: 99,
                    chapterTitle: "Chương 99",
                    paragraphIndex: 0,
                    excerpt: "Khác",
                    note: "Khác",
                    createdAt: 1_500_000
                ),
                // Duplicate by composite key (trimmed + lowercased note)
                BookmarkDTO(
                    id: "bm-dup-composite",
                    novelId: "novel-a",
                    chapterIndex: 5,
                    chapterTitle: "Chương 5",
                    paragraphIndex: 2,
                    excerpt: "Trích đoạn A",
                    note: "  ghi chú a  ",
                    createdAt: 1_600_000
                ),
                // Unique -> should be added
                BookmarkDTO(
                    id: "bm-new",
                    novelId: "novel-b",
                    chapterIndex: 8,
                    chapterTitle: "Chương 8",
                    paragraphIndex: 4,
                    excerpt: "Trích đoạn mới",
                    note: "Đánh dấu mới",
                    createdAt: 2_500_000
                ),
            ],
            settings: SyncSettingsDTO(theme: .oledBlack, fontSize: 22)
        )

        let result = try await codec.merge(payload: incomingPayload, into: store)
        XCTAssertEqual(result.progressMerged, 1)
        XCTAssertEqual(result.progressSkippedOlder, 1)
        XCTAssertEqual(result.bookmarksAdded, 1)
        XCTAssertEqual(result.bookmarksSkippedDuplicate, 2)
        XCTAssertTrue(result.settingsUpdated)

        let progressA = try await store.fetchProgress(novelId: "novel-a")
        XCTAssertEqual(progressA?.chapterIndex, 20)
        let progressB = try await store.fetchProgress(novelId: "novel-b")
        XCTAssertEqual(progressB?.chapterIndex, 8)

        let bookmarks = try await store.fetchBookmarks(novelId: nil)
        XCTAssertEqual(bookmarks.count, 2)

        let mergedSettings = try await store.loadReaderSettings()
        XCTAssertEqual(mergedSettings.theme, .oledBlack)
        XCTAssertEqual(mergedSettings.fontSize, 22)
    }

    // MARK: - TXTNovelImporter & VietnameseSpamStripper Tests

    func testVietnameseSpamStripperAndTXTChapterSplitting() throws {
        let sampleTXT = """
        Tác giả: Trạch Trư
        Nguồn: https://truyenfull.vn
        Chương 1: Khởi đầu tại Đại Khư
        Chương 1: Khởi đầu tại Đại Khư
        Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm.
        Truyện được đăng tải tại webtruyen.com miễn phí.
        ====
        Hãy vote và tặng hoa cho tác giả nhé!
        Tần Mục ngồi trên bậc đá trước cửa nhà Tư bà bà.

        Chương 2: Đèn lồng xanh
        Đèn lồng xanh
        Sáng sớm ở Đại Khư, tia nắng đầu tiên xé toạc màn sương.
        Cảm ơn đã đọc truyện!
        """

        let importer = TXTNovelImporter()
        let result = try importer.parse(
            data: Data(sampleTXT.utf8),
            fileName: "Muc Than Ky.txt"
        )

        XCTAssertEqual(result.sourceType, .txt)
        XCTAssertEqual(result.suggestedTitle, "Muc Than Ky")
        XCTAssertEqual(result.removedSpamLines, 5)
        XCTAssertEqual(result.chapters.count, 2)

        XCTAssertEqual(result.chapters[0].index, 1)
        XCTAssertEqual(result.chapters[0].title, "Chương 1: Khởi đầu tại Đại Khư")
        XCTAssertEqual(
            result.chapters[0].paragraphs,
            [
                "Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm.",
                "Tần Mục ngồi trên bậc đá trước cửa nhà Tư bà bà.",
            ]
        )

        XCTAssertEqual(result.chapters[1].index, 2)
        XCTAssertEqual(result.chapters[1].title, "Chương 2: Đèn lồng xanh")
        XCTAssertEqual(
            result.chapters[1].paragraphs,
            ["Sáng sớm ở Đại Khư, tia nắng đầu tiên xé toạc màn sương."]
        )
    }

    func testTXTImporterUTF16AutoDetection() throws {
        let content = "Chương 1: Kiếm Khí\nTrần Bình An bước đi trên con ngõ nhỏ đầy sương sớm."
        var utf16LEWithBOM = Data([0xFF, 0xFE])
        utf16LEWithBOM.append(content.data(using: .utf16LittleEndian)!)

        var utf16BEWithBOM = Data([0xFE, 0xFF])
        utf16BEWithBOM.append(content.data(using: .utf16BigEndian)!)

        let importer = TXTNovelImporter()
        let resLE = try importer.parse(data: utf16LEWithBOM, fileName: "Kiem Lai.txt")
        let resBE = try importer.parse(data: utf16BEWithBOM, fileName: "Kiem Lai.txt")

        XCTAssertEqual(resLE.chapters.first?.title, "Chương 1: Kiếm Khí")
        XCTAssertEqual(
            resLE.chapters.first?.paragraphs,
            ["Trần Bình An bước đi trên con ngõ nhỏ đầy sương sớm."]
        )
        XCTAssertEqual(resBE.chapters, resLE.chapters)
    }

    // MARK: - BackupPayload v1 & SwiftData Round-Trip Tests

    func testBackupPayloadV1RoundTripThroughCompositeImporterAndSwiftData() async throws {
        let sourceContainer = try MacThanhModelContainer.create(inMemory: true)
        let sourceStore = SwiftDataLibraryStore(modelContainer: sourceContainer)

        try await SeedNovelLoader.ensureSeeded(into: sourceStore)
        // Ensure idempotency
        let seededCountBefore = try await sourceStore.fetchNovels().count
        try await SeedNovelLoader.ensureSeeded(into: sourceStore)
        let seededCountAfter = try await sourceStore.fetchNovels().count
        XCTAssertEqual(seededCountBefore, 2)
        XCTAssertEqual(seededCountAfter, 2)

        try await sourceStore.saveProgress(
            ReadingProgressDTO(
                novelId: "muc-than-ky",
                chapterIndex: 2,
                paragraphIndex: 3,
                scrollPercent: 35,
                lastReadAt: 1_765_300_222_000
            )
        )
        try await sourceStore.addBookmark(
            BookmarkDTO(
                id: "bm-backup-1",
                novelId: "muc-than-ky",
                chapterIndex: 1,
                chapterTitle: "Chương 1: Trời tối đừng ra ngoài",
                paragraphIndex: 0,
                excerpt: "Bóng tối ở vùng Đại Khư...",
                note: "Mở đầu ấn tượng",
                createdAt: 1_765_300_222_500
            )
        )
        var customSettings = ReaderSettings.default
        customSettings.theme = .matcha
        customSettings.fontFamily = .merriweather
        customSettings.geminiApiKey = "must-not-leak-in-backup"
        try await sourceStore.saveReaderSettings(customSettings)

        let exported = try await sourceStore.exportBackup()
        let encodedJSON = try JSONEncoder().encode(exported)

        let jsonText = String(decoding: encodedJSON, as: UTF8.self)
        XCTAssertFalse(jsonText.contains("must-not-leak-in-backup"))

        let importer = CompositeNovelImporter()
        let outcome = try await importer.parseBackupOrJSON(
            data: encodedJSON,
            fileName: "macthanh-backup.json"
        )

        guard case .backup(let decodedBackup) = outcome else {
            return XCTFail("Expected .backup outcome")
        }

        let targetContainer = try MacThanhModelContainer.create(inMemory: true)
        let targetStore = SwiftDataLibraryStore(modelContainer: targetContainer)
        try await targetStore.restoreBackup(decodedBackup)

        let restoredNovels = try await targetStore.fetchNovels()
        XCTAssertEqual(restoredNovels.count, 2)

        let restoredChapters = try await targetStore.fetchChapters(novelId: "muc-than-ky")
        XCTAssertEqual(restoredChapters.count, 2)

        let restoredProgress = try await targetStore.fetchProgress(novelId: "muc-than-ky")
        XCTAssertEqual(restoredProgress?.chapterIndex, 2)
        XCTAssertEqual(restoredProgress?.paragraphIndex, 3)

        let restoredBookmarks = try await targetStore.fetchBookmarks(novelId: "muc-than-ky")
        XCTAssertEqual(restoredBookmarks.count, 1)
        XCTAssertEqual(restoredBookmarks.first?.id, "bm-backup-1")

        let restoredSettings = try await targetStore.loadReaderSettings()
        XCTAssertEqual(restoredSettings.theme, .matcha)
        XCTAssertEqual(restoredSettings.fontFamily, .merriweather)
        XCTAssertNil(restoredSettings.geminiApiKey)
    }

    // MARK: - PronunciationProcessor Tests

    func testPronunciationProcessorPlainRegexAndSafety() {
        let processor = PronunciationProcessor()
        let rules: [PronunciationRuleDTO] = [
            // Disabled rule should be ignored
            PronunciationRuleDTO(
                id: "r-disabled",
                novelId: nil,
                pattern: "Đại Khư",
                replacement: "IGNORED",
                isRegex: false,
                isCaseSensitive: false,
                isEnabled: false
            ),
            // Invalid regex must not crash
            PronunciationRuleDTO(
                id: "r-bad-regex",
                novelId: nil,
                pattern: "[unclosed(",
                replacement: "BOOM",
                isRegex: true,
                isCaseSensitive: false,
                isEnabled: true
            ),
            // Global plain rule
            PronunciationRuleDTO(
                id: "r-global-plain",
                novelId: nil,
                pattern: "HP",
                replacement: "sinh lực",
                isRegex: false,
                isCaseSensitive: true,
                isEnabled: true
            ),
            // Novel-specific rule runs before global rules
            PronunciationRuleDTO(
                id: "r-novel-specific",
                novelId: "muc-than-ky",
                pattern: "Tần Mục",
                replacement: "Tần Mục thiếu niên",
                isRegex: false,
                isCaseSensitive: false,
                isEnabled: true
            ),
            // Regex capture group replacement
            PronunciationRuleDTO(
                id: "r-regex-chapter",
                novelId: nil,
                pattern: #"Ch\.\s*(\d+)"#,
                replacement: "Chương $1",
                isRegex: true,
                isCaseSensitive: false,
                isEnabled: true
            ),
            // Other novel rule should be ignored when filtering for muc-than-ky
            PronunciationRuleDTO(
                id: "r-other-novel",
                novelId: "kiem-lai",
                pattern: "Đại Khư",
                replacement: "SAI",
                isRegex: false,
                isCaseSensitive: false,
                isEnabled: true
            ),
        ]

        let input = "Ch. 12: tần mục ở Đại Khư có 100 HP."
        let output = processor.applyRules(rules, novelId: "muc-than-ky", to: input)
        XCTAssertEqual(output, "Chương 12: Tần Mục thiếu niên ở Đại Khư có 100 sinh lực.")
    }

    // MARK: - AppGroupSnapshotStore Tests

    func testAppGroupSnapshotStoreWithTemporaryContainer() throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MacThanhAppGroupTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let store = AppGroupSnapshotStore(containerURL: tempDir)

        let snapshot = WidgetReadingSnapshot(
            novelId: "muc-than-ky",
            novelTitle: "Mục Thần Ký",
            author: "Trạch Trư",
            chapterIndex: 1,
            chapterTitle: "Chương 1: Trời tối đừng ra ngoài",
            totalChapters: 2,
            paragraphIndex: 4,
            scrollPercent: 40,
            isPlaying: true
        )
        store.saveSnapshot(snapshot)
        XCTAssertEqual(store.loadSnapshot(), snapshot)

        store.setPendingWidgetCommand(.pause)
        XCTAssertEqual(store.peekPendingWidgetCommand(), .pause)
        XCTAssertEqual(store.consumePendingWidgetCommand(), .pause)
        XCTAssertNil(store.peekPendingWidgetCommand())

        let queued = try store.enqueueShareData(
            Data("Chương 1: Thử nghiệm".utf8),
            fileName: "test.txt",
            sourceType: "txt",
            suggestedTitle: "Thử nghiệm"
        )
        let items = store.loadPendingShareImports()
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items.first?.id, queued.id)
        if let resolved = store.resolvedURL(for: queued) {
            XCTAssertTrue(FileManager.default.fileExists(atPath: resolved.path))
        } else {
            XCTFail("Expected resolved file URL in temp container")
        }

        store.removePendingShareImport(id: queued.id, deleteFile: true)
        XCTAssertTrue(store.loadPendingShareImports().isEmpty)
    }

    // MARK: - Real-Device Import & Storage Edge-Case Tests

    func testPlainTXTWithoutChapterHeadingsAndLongTextSplitting() throws {
        let importer = TXTNovelImporter()

        // 1. Short plain text without "Chương X" headings -> single Chương 1
        let shortText = """
        Trời chiều buông xuống trên con sông vắng.
        Người thiếu niên lặng lẽ bước đi trên con đường mòn.
        """
        let shortResult = try importer.parse(
            data: Data(shortText.utf8),
            fileName: "Truyen Ngan.TXT"
        )
        XCTAssertEqual(shortResult.suggestedTitle, "Truyen Ngan")
        XCTAssertEqual(shortResult.chapters.count, 1)
        XCTAssertEqual(shortResult.chapters[0].title, "Chương 1")
        XCTAssertEqual(shortResult.chapters[0].paragraphs.count, 2)

        // 2. Very long unheaded plain text (>4500 words, >=12 paragraphs) -> auto-split into Phần 1..N
        let paragraphSample = Array(repeating: "Phong vân biến ảo giữa chốn giang hồ rộng lớn vô biên", count: 50)
            .joined(separator: " ")
        let longText = Array(repeating: paragraphSample, count: 14).joined(separator: "\n")
        let longResult = try importer.parse(
            data: Data(longText.utf8),
            fileName: "Truyen Dai.txt"
        )
        XCTAssertGreaterThan(longResult.chapters.count, 1)
        XCTAssertEqual(longResult.chapters[0].title, "Phần 1")
        XCTAssertEqual(longResult.chapters[1].title, "Phần 2")

        // 3. Empty/spam-only TXT throws emptyContent cleanly
        XCTAssertThrowsError(
            try importer.parse(data: Data("Nguồn: https://example.com\n====".utf8), fileName: "empty.txt")
        )
    }

    func testEPUBPercentEncodedPathsAndEntities() async throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MacThanhEPUBTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let metaInfDir = tempDir.appendingPathComponent("META-INF", isDirectory: true)
        let oebpsDir = tempDir.appendingPathComponent("OEBPS", isDirectory: true)
        let textDir = oebpsDir.appendingPathComponent("Text", isDirectory: true)
        try FileManager.default.createDirectory(at: metaInfDir, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: textDir, withIntermediateDirectories: true)

        let containerXML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
          </rootfiles>
        </container>
        """
        let opfXML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>Kiếm Ca Hành</dc:title>
            <dc:creator>Cổ Phong</dc:creator>
          </metadata>
          <manifest>
            <item id="ch1" href="Text/Chapter%201.xhtml" media-type="application/xhtml+xml"/>
          </manifest>
          <spine>
            <itemref idref="ch1"/>
          </spine>
        </package>
        """
        let chapterXHTML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <html xmlns="http://www.w3.org/1999/xhtml">
          <head><title>Chương 1</title></head>
          <body>
            <h1>Chương 1: Gió Đêm</h1>
            <p>&ldquo;Ai đó?&rdquo; &mdash; tiếng quát vang lên giữa rừng trúc tĩnh mịch &amp; lạnh lẽo.</p>
          </body>
        </html>
        """

        try Data(containerXML.utf8).write(to: metaInfDir.appendingPathComponent("container.xml"))
        try Data(opfXML.utf8).write(to: oebpsDir.appendingPathComponent("content.opf"))
        try Data(chapterXHTML.utf8).write(to: textDir.appendingPathComponent("Chapter 1.xhtml"))

        let epubURL = tempDir.appendingPathComponent("KiemCaHanh.EPUB")
        let archive = try Archive(url: epubURL, accessMode: .create)
        try archive.addEntry(with: "META-INF/container.xml", relativeTo: tempDir)
        try archive.addEntry(with: "OEBPS/content.opf", relativeTo: tempDir)
        try archive.addEntry(with: "OEBPS/Text/Chapter 1.xhtml", relativeTo: tempDir)

        let importer = CompositeNovelImporter()
        let outcome = try await importer.parseFile(at: epubURL)
        guard case .novel(let parsed) = outcome else {
            return XCTFail("Expected .novel outcome from EPUB")
        }

        XCTAssertEqual(parsed.suggestedTitle, "Kiếm Ca Hành")
        XCTAssertEqual(parsed.suggestedAuthor, "Cổ Phong")
        XCTAssertEqual(parsed.chapters.count, 1)
        XCTAssertEqual(parsed.chapters[0].title, "Chương 1: Gió Đêm")
        XCTAssertEqual(
            parsed.chapters[0].paragraphs,
            ["“Ai đó?” — tiếng quát vang lên giữa rừng trúc tĩnh mịch & lạnh lẽo."]
        )
    }

    func testEPUBExtractsIllustrationsAsMarkers() async throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MacThanhEPUBImageTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let metaInfDir = tempDir.appendingPathComponent("META-INF", isDirectory: true)
        let oebpsDir = tempDir.appendingPathComponent("OEBPS", isDirectory: true)
        try FileManager.default.createDirectory(at: metaInfDir, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: oebpsDir, withIntermediateDirectories: true)

        let containerXML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
          </rootfiles>
        </container>
        """
        let opfXML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>Truyện Có Hình</dc:title>
            <dc:creator>Tác Giả</dc:creator>
          </metadata>
          <manifest>
            <item id="ch1" href="c0001.xhtml" media-type="application/xhtml+xml"/>
            <item id="art" href="mountain.png" media-type="image/png"/>
          </manifest>
          <spine>
            <itemref idref="ch1"/>
          </spine>
        </package>
        """
        let chapterXHTML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <html xmlns="http://www.w3.org/1999/xhtml">
          <head><title>Chương 1: Mở Đầu</title></head>
          <body>
            <div class="head high"><img class="art" src="mountain.png" alt=""/><div class="label">Chương 1</div><h1>Mở Đầu</h1><img class="flourish-inline" src="title-flourish.png" alt=""/></div>
            <p>Trời hôm ấy mưa rất lớn, nước chảy thành từng dòng trên mái ngói cũ kỹ của ngôi nhà.</p>
            <div class="scene-break" aria-hidden="true"><img class="scene-ornament" src="scene-break.png" alt=""/></div>
            <p>Trần Bình An ngồi trên bậc thềm, nhìn ra con ngõ nhỏ vắng lặng dưới cơn mưa chiều.</p>
          </body>
        </html>
        """

        try Data(containerXML.utf8).write(to: metaInfDir.appendingPathComponent("container.xml"))
        try Data(opfXML.utf8).write(to: oebpsDir.appendingPathComponent("content.opf"))
        try Data(chapterXHTML.utf8).write(to: oebpsDir.appendingPathComponent("c0001.xhtml"))

        // Minimal 1x1 PNG bytes
        let pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
        let pngData = Data(base64Encoded: pngBase64)!
        try pngData.write(to: oebpsDir.appendingPathComponent("mountain.png"))
        try pngData.write(to: oebpsDir.appendingPathComponent("title-flourish.png"))
        try pngData.write(to: oebpsDir.appendingPathComponent("scene-break.png"))

        let epubURL = tempDir.appendingPathComponent("CoHinh.epub")
        let archive = try Archive(url: epubURL, accessMode: .create)
        try archive.addEntry(with: "META-INF/container.xml", relativeTo: tempDir)
        try archive.addEntry(with: "OEBPS/content.opf", relativeTo: tempDir)
        try archive.addEntry(with: "OEBPS/c0001.xhtml", relativeTo: tempDir)
        try archive.addEntry(with: "OEBPS/mountain.png", relativeTo: tempDir)
        try archive.addEntry(with: "OEBPS/title-flourish.png", relativeTo: tempDir)
        try archive.addEntry(with: "OEBPS/scene-break.png", relativeTo: tempDir)

        let parsed = try EPUBNovelImporter().parse(fileURL: epubURL, fileName: "CoHinh.epub")
        XCTAssertEqual(parsed.chapters.count, 1)

        let images = parsed.images ?? [:]
        XCTAssertNotNil(images["oebps/mountain.png"])
        XCTAssertNotNil(images["oebps/scene-break.png"])
        XCTAssertTrue(images["oebps/mountain.png"]?.hasPrefix("data:image/png;base64,") == true)

        let paragraphs = parsed.chapters[0].paragraphs
        let markers = paragraphs.compactMap { ChapterImageMarker.parse($0) }
        XCTAssertTrue(markers.contains { $0.role == .art && $0.key == "oebps/mountain.png" })
        XCTAssertTrue(markers.contains { $0.role == .scene && $0.key == "oebps/scene-break.png" })
        // Markers must be standalone paragraphs, never glued to prose.
        XCTAssertFalse(paragraphs.contains { $0.contains("[[img:") && !ChapterImageMarker.isMarker($0) })
        XCTAssertTrue(paragraphs.contains { $0.contains("Trần Bình An ngồi trên bậc thềm") })
    }

    func testSwiftDataUniqueSlugAndAppendChaptersAndFallbackContainer() async throws {
        // Persistent fallback container should open cleanly even without App Group entitlement
        let persistentContainer = try MacThanhModelContainer.create(inMemory: false)
        XCTAssertFalse(persistentContainer.configurations.isEmpty)

        let memContainer = try MacThanhModelContainer.create(inMemory: true)
        let store = SwiftDataLibraryStore(modelContainer: memContainer)

        let slug1 = try await store.makeUniqueNovelId(from: "Kiếm Lai")
        XCTAssertEqual(slug1, "kiem-lai")
        try await store.upsertNovel(NovelDTO(id: slug1, title: "Kiếm Lai", author: "A", chapterCount: 1))

        let slug2 = try await store.makeUniqueNovelId(from: "Kiếm Lai")
        XCTAssertEqual(slug2, "kiem-lai-2")

        // Duplicate IDs inside a single upsertChapters batch must not crash SwiftData @Attribute(.unique)
        try await store.upsertChapters([
            ChapterDTO(novelId: slug1, index: 1, title: "Chương 1 cũ", paragraphs: ["Cũ"], wordCount: 1),
            ChapterDTO(novelId: slug1, index: 1, title: "Chương 1 mới", paragraphs: ["Mới"], wordCount: 1),
        ])
        let fetched = try await store.fetchChapters(novelId: slug1)
        XCTAssertEqual(fetched.count, 1)
        XCTAssertEqual(fetched.first?.title, "Chương 1 mới")

        let appended = try await store.appendChapters(
            [ParsedChapterInput(index: 1, title: "Chương 2", paragraphs: ["Nội dung 2"], wordCount: 2)],
            toNovelId: slug1
        )
        XCTAssertEqual(appended, 1)
        let afterAppend = try await store.fetchChapters(novelId: slug1)
        XCTAssertEqual(afterAppend.count, 2)
        XCTAssertEqual(afterAppend.last?.index, 2)
    }

    func testSyncCodeDecodeIgnoresWhitespaceZeroWidthAndSurroundingQuotes() throws {
        let codec = SyncCodeCodec()
        let payload = SyncPayload(
            v: 1,
            exportedAt: 1_765_300_999_000,
            progress: [ReadingProgressDTO(novelId: "kiem-lai", chapterIndex: 4, paragraphIndex: 1, scrollPercent: 25, lastReadAt: 1_765_300_999_000)],
            bookmarks: []
        )
        let rawCode = try codec.encode(payload: payload, preferGzip: false)
        let messyPasted = "  “\(rawCode.prefix(12))\u{200B}\n\t\(rawCode.dropFirst(12))\u{FEFF}”  "
        let decoded = try codec.decode(code: messyPasted)
        XCTAssertEqual(decoded.progress.first?.chapterIndex, 4)
    }

    // MARK: - Phase 2 EPUB Directory Package, Malformed OPF & DRM Tests

    func testDirectoryPackageEPUBAndMalformedOPFAmpersandRecovery() async throws {
        let packageDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("DirectoryBook-\(UUID().uuidString).epub", isDirectory: true)
        try FileManager.default.createDirectory(at: packageDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: packageDir) }

        let metaInfDir = packageDir.appendingPathComponent("META-INF", isDirectory: true)
        let oebpsDir = packageDir.appendingPathComponent("OEBPS", isDirectory: true)
        try FileManager.default.createDirectory(at: metaInfDir, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: oebpsDir, withIntermediateDirectories: true)

        let containerXML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
          </rootfiles>
        </container>
        """
        // Intentionally unescaped '&' inside title & description
        let malformedOPF = """
        <?xml version="1.0" encoding="UTF-8"?>
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>Thiên & Địa Ký</dc:title>
            <dc:creator>Lão Bút</dc:creator>
            <dc:description>Truyện kiếm hiệp & huyền huyễn đặc sắc.</dc:description>
          </metadata>
          <manifest>
            <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
          </manifest>
          <spine>
            <itemref idref="ch1"/>
          </spine>
        </package>
        """
        let chapterHTML = """
        <html xmlns="http://www.w3.org/1999/xhtml">
          <body>
            <h1>Chương 1: Khởi Hành</h1>
            <p>Đường lên núi mây mù che phủ, gió thổi rì rào qua rặng thông xanh.</p>
          </body>
        </html>
        """

        try Data(containerXML.utf8).write(to: metaInfDir.appendingPathComponent("container.xml"))
        try Data(malformedOPF.utf8).write(to: oebpsDir.appendingPathComponent("content.opf"))
        try Data(chapterHTML.utf8).write(to: oebpsDir.appendingPathComponent("ch1.xhtml"))

        let importer = CompositeNovelImporter()
        let outcome = try await importer.parseFile(at: packageDir)
        guard case .novel(let parsed) = outcome else {
            return XCTFail("Expected .novel outcome for directory-package EPUB")
        }
        XCTAssertEqual(parsed.suggestedTitle, "Thiên & Địa Ký")
        XCTAssertEqual(parsed.suggestedAuthor, "Lão Bút")
        XCTAssertEqual(parsed.chapters.count, 1)
        XCTAssertEqual(parsed.chapters.first?.title, "Chương 1: Khởi Hành")
    }

    func testEPUBDetectsDRMAndThrowsFriendlyError() async throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("DRMEPUBTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let metaInfDir = tempDir.appendingPathComponent("META-INF", isDirectory: true)
        try FileManager.default.createDirectory(at: metaInfDir, withIntermediateDirectories: true)

        let encryptionXML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">
            <EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
            <CipherData><CipherReference URI="OEBPS/ch1.xhtml"/></CipherData>
          </EncryptedData>
        </encryption>
        """
        try Data(encryptionXML.utf8).write(to: metaInfDir.appendingPathComponent("encryption.xml"))

        let epubURL = tempDir.appendingPathComponent("Protected.epub")
        let archive = try Archive(url: epubURL, accessMode: .create)
        try archive.addEntry(with: "META-INF/encryption.xml", relativeTo: tempDir)

        let importer = EPUBNovelImporter()
        XCTAssertThrowsError(try importer.parse(fileURL: epubURL, fileName: "Protected.epub")) { error in
            XCTAssertTrue(error.localizedDescription.contains("DRM"))
        }
    }

    // MARK: - Phase 2 WebNovelScraper Tests

    func testWebNovelScraperPreviewFetchAndCheckNewChapters() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [DataSyncMockURLProtocol.self]
        let session = URLSession(configuration: config)

        let tocHTML = """
        <html>
          <head><title>Truyện Mẫu Web - Truyện Full</title></head>
          <body>
            <h1>Truyện Mẫu Web</h1>
            <a itemprop="author">Tác Giả A</a>
            <div class="desc-text">Một bộ tiên hiệp kinh điển đầy kịch tính giữa chốn giang hồ.</div>
            <ul class="list-chapter">
              <li><a href="/truyen-mau/chuong-1/">Chương 1: Nhập Môn</a></li>
              <li><a href="/truyen-mau/chuong-2/">Chương 2: Luyện Khí</a></li>
            </ul>
            <ul class="pagination">
              <li><a href="/truyen-mau/trang-2/">2</a></li>
            </ul>
          </body>
        </html>
        """
        let tocPage2HTML = """
        <html><body>
          <ul class="list-chapter">
            <li><a href="/truyen-mau/chuong-3/">Chương 3: Trúc Cơ</a></li>
          </ul>
        </body></html>
        """
        let ch1HTML = """
        <html><body>
          <div id="chapter-c">
            Chương 1: Nhập Môn<br/>
            Sương sớm giăng kín đỉnh núi Thanh Vân.<br/>
            Nguồn: https://truyenfull.vn
          </div>
        </body></html>
        """
        let ch2HTML = """
        <html><body>
          <div id="chapter-c"><p>Linh khí thiên địa hội tụ về đan điền.</p></div>
        </body></html>
        """
        let ch3HTML = """
        <html><body>
          <div id="chapter-c"><p>Ánh kiếm rạch ngang bầu trời đêm.</p></div>
        </body></html>
        """

        DataSyncMockURLProtocol.setHandler { request, _ in
            let url = request.url!.absoluteString
            let body: String
            switch url {
            case "https://example.com/truyen-mau/": body = tocHTML
            case "https://example.com/truyen-mau/trang-2/": body = tocPage2HTML
            case "https://example.com/truyen-mau/chuong-1/": body = ch1HTML
            case "https://example.com/truyen-mau/chuong-2/": body = ch2HTML
            case "https://example.com/truyen-mau/chuong-3/": body = ch3HTML
            default:
                return (HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
            }
            return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }

        let scraper = WebNovelScraper(urlSession: session, maxConcurrentRequests: 2)
        let preview = try await scraper.previewNovel(from: URL(string: "https://example.com/truyen-mau/")!)
        XCTAssertEqual(preview.title, "Truyện Mẫu Web")
        XCTAssertEqual(preview.author, "Tác Giả A")
        XCTAssertEqual(preview.chapters.count, 3)
        XCTAssertFalse(preview.isSingleChapter)

        let parsedFirstTwo = try await scraper.fetchChapters(from: preview, range: 1...2, onProgress: nil)
        XCTAssertEqual(parsedFirstTwo.chapters.count, 2)
        XCTAssertEqual(parsedFirstTwo.removedSpamLines, 1)
        XCTAssertEqual(parsedFirstTwo.chapters[0].paragraphs, ["Sương sớm giăng kín đỉnh núi Thanh Vân."])

        let novel = NovelDTO(
            id: "truyen-mau-web",
            title: preview.title,
            author: preview.author,
            chapterCount: 2,
            sourceURL: preview.sourceURL
        )
        let newChapters = try await scraper.checkNewChapters(for: novel, existingChapterCount: 2)
        XCTAssertEqual(newChapters.count, 1)
        XCTAssertEqual(newChapters.first?.index, 3)
        XCTAssertEqual(newChapters.first?.title, "Chương 3: Trúc Cơ")
    }

    // MARK: - Phase 2 Cloud Sync Clients & CloudAutoSyncManager Tests

    func testWebDAVGitHubGistAndWebServerSyncClients() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [DataSyncMockURLProtocol.self]
        let session = URLSession(configuration: config)

        let state = MockSyncServerState()
        DataSyncMockURLProtocol.setHandler { request, bodyData in
            let url = request.url!
            let method = request.httpMethod ?? "GET"

            if url.host == "dav.example.com" {
                if method == "PROPFIND" {
                    return (HTTPURLResponse(url: url, statusCode: 207, httpVersion: nil, headerFields: nil)!, Data())
                }
                if method == "PUT" {
                    state.webdavStored = bodyData
                    return (HTTPURLResponse(url: url, statusCode: 201, httpVersion: nil, headerFields: nil)!, Data())
                }
                if method == "GET" {
                    if let stored = state.webdavStored {
                        return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, stored)
                    }
                    return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
                }
            }

            if url.host == "api.github.com" {
                if method == "GET" && url.path == "/gists" {
                    return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data("[]".utf8))
                }
                if method == "POST" && url.path == "/gists" {
                    if let bodyData,
                       let obj = try? JSONSerialization.jsonObject(with: bodyData) as? [String: Any],
                       let files = obj["files"] as? [String: [String: String]],
                       let content = files["macthanh-sync.json"]?["content"] {
                        state.gistContent = content
                    }
                    let respJSON = #"{"id":"gist-created-123"}"#
                    return (HTTPURLResponse(url: url, statusCode: 201, httpVersion: nil, headerFields: nil)!, Data(respJSON.utf8))
                }
                if method == "GET" && url.path == "/gists/gist-created-123" {
                    let respObj: [String: Any] = [
                        "id": "gist-created-123",
                        "files": [
                            "macthanh-sync.json": [
                                "content": state.gistContent ?? "",
                                "truncated": false,
                            ]
                        ],
                    ]
                    let respData = (try? JSONSerialization.data(withJSONObject: respObj)) ?? Data()
                    return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, respData)
                }
            }

            if url.host == "192.168.1.50" {
                if method == "POST" {
                    state.lanStored = bodyData
                    return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"ok":true}"#.utf8))
                }
                if method == "GET" {
                    if let stored = state.lanStored,
                       let storedStr = String(data: stored, encoding: .utf8) {
                        let envelope = #"{"ok":true,"payload":\#(storedStr)}"#
                        return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(envelope.utf8))
                    }
                    return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"ok":true,"payload":null}"#.utf8))
                }
            }

            return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let samplePayload = SyncPayload(
            v: 1,
            exportedAt: 1_765_400_000_000,
            progress: [ReadingProgressDTO(novelId: "muc-than-ky", chapterIndex: 9, paragraphIndex: 2, scrollPercent: 50, lastReadAt: 1_765_400_000_000)],
            bookmarks: []
        )

        // 1. WebDAV
        let webdav = WebDAVSyncClient(
            endpointURL: URL(string: "https://dav.example.com/macthanh")!,
            username: "uy",
            password: "pw",
            urlSession: session
        )
        let davTest = try await webdav.testConnection()
        XCTAssertTrue(davTest.contains("207"))
        let initialDavPull = try await webdav.pull()
        XCTAssertNil(initialDavPull)
        try await webdav.push(payload: samplePayload)
        let pulledDav = try await webdav.pull()
        XCTAssertEqual(pulledDav?.progress.first?.chapterIndex, 9)

        // 2. GitHub Gist (auto-create then pull)
        let gist = GitHubGistSyncClient(
            token: "ghp_testtoken",
            gistId: "",
            urlSession: session,
            onGistIdResolved: { state.resolvedGistId = $0 }
        )
        try await gist.push(payload: samplePayload)
        XCTAssertEqual(state.resolvedGistId, "gist-created-123")

        let gistPuller = GitHubGistSyncClient(
            token: "ghp_testtoken",
            gistId: "gist-created-123",
            urlSession: session
        )
        let pulledGist = try await gistPuller.pull()
        XCTAssertEqual(pulledGist?.progress.first?.chapterIndex, 9)

        // 3. LAN Web Server
        let lan = WebServerSyncClient(
            baseURL: URL(string: "http://192.168.1.50:3000")!,
            token: "lan-secret",
            urlSession: session
        )
        let initialLanPull = try await lan.pull()
        XCTAssertNil(initialLanPull)
        try await lan.push(payload: samplePayload)
        let pulledLan = try await lan.pull()
        XCTAssertEqual(pulledLan?.progress.first?.chapterIndex, 9)
    }

    @MainActor
    func testCloudAutoSyncManagerMergesAndNeverLeaksSecrets() async throws {
        let container = try MacThanhModelContainer.create(inMemory: true)
        let store = SwiftDataLibraryStore(modelContainer: container)
        let keychain = InMemoryKeychainStore()
        try keychain.saveSecret("AIzaSecretGeminiKey", forKey: KeychainKeys.geminiApiKey)

        // Local progress is older for novel-a, newer for novel-b
        try await store.saveProgress(
            ReadingProgressDTO(novelId: "novel-a", chapterIndex: 2, paragraphIndex: 0, scrollPercent: 10, lastReadAt: 1_000)
        )
        try await store.saveProgress(
            ReadingProgressDTO(novelId: "novel-b", chapterIndex: 15, paragraphIndex: 4, scrollPercent: 60, lastReadAt: 5_000)
        )

        let remotePayload = SyncPayload(
            v: 1,
            exportedAt: 4_000,
            progress: [
                ReadingProgressDTO(novelId: "novel-a", chapterIndex: 8, paragraphIndex: 3, scrollPercent: 45, lastReadAt: 4_000),
                ReadingProgressDTO(novelId: "novel-b", chapterIndex: 1, paragraphIndex: 0, scrollPercent: 0, lastReadAt: 1_000),
            ],
            bookmarks: [
                BookmarkDTO(id: "bm-remote-1", novelId: "novel-a", chapterIndex: 8, chapterTitle: "Chương 8", paragraphIndex: 3, excerpt: "Đoạn hay", note: "Note", createdAt: 4_000),
            ]
        )
        let state = MockSyncServerState()
        state.lanStored = try JSONEncoder().encode(remotePayload)

        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [DataSyncMockURLProtocol.self]
        let session = URLSession(configuration: config)

        DataSyncMockURLProtocol.setHandler { request, bodyData in
            let url = request.url!
            if request.httpMethod == "GET" {
                let rawStr = String(data: state.lanStored ?? Data(), encoding: .utf8) ?? "null"
                let env = #"{"ok":true,"payload":\#(rawStr)}"#
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(env.utf8))
            }
            if request.httpMethod == "POST" {
                state.lanStored = bodyData
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"ok":true}"#.utf8))
            }
            return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let suiteName = "CloudAutoSyncTest-\(UUID().uuidString)"
        let manager = CloudAutoSyncManager(
            store: store,
            keychain: keychain,
            urlSession: session,
            defaultsSuiteName: suiteName
        )
        defer { UserDefaults(suiteName: suiteName)?.removePersistentDomain(forName: suiteName) }

        try manager.saveSecret("my-lan-token-secret", for: .lanWebServer)
        manager.updateConfig(
            CloudSyncConfig(
                provider: .lanWebServer,
                autoSyncEnabled: true,
                endpointURL: "http://192.168.1.99:3000"
            )
        )

        await manager.syncNow()
        XCTAssertNil(manager.lastSyncError)

        // Local store received newer novel-a (8) and kept newer novel-b (15)
        let mergedA = try await store.fetchProgress(novelId: "novel-a")
        let mergedB = try await store.fetchProgress(novelId: "novel-b")
        XCTAssertEqual(mergedA?.chapterIndex, 8)
        XCTAssertEqual(mergedB?.chapterIndex, 15)

        // Remote received merged payload and zero secrets leaked
        let pushedText = String(data: state.lanStored ?? Data(), encoding: .utf8) ?? ""
        XCTAssertFalse(pushedText.contains("AIzaSecretGeminiKey"))
        XCTAssertFalse(pushedText.contains("my-lan-token-secret"))
        XCTAssertFalse(pushedText.contains("geminiApiKey"))
        XCTAssertTrue(pushedText.contains("bm-remote-1"))
    }

    // MARK: - Large EPUB Performance, Progress & BundledPersonalSecrets Tests

    func testLarge250ChapterEPUBImportProgressAndSwiftDataBatchUpsert() async throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("LargeEPUB-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let metaInfDir = tempDir.appendingPathComponent("META-INF", isDirectory: true)
        let oebpsDir = tempDir.appendingPathComponent("OEBPS", isDirectory: true)
        try FileManager.default.createDirectory(at: metaInfDir, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: oebpsDir, withIntermediateDirectories: true)

        let containerXML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
          </rootfiles>
        </container>
        """
        try Data(containerXML.utf8).write(to: metaInfDir.appendingPathComponent("container.xml"))

        let chapterCount = 250
        var manifestItems = ""
        var spineRefs = ""
        for idx in 1...chapterCount {
            manifestItems += "<item id=\"c\(idx)\" href=\"c\(idx).xhtml\" media-type=\"application/xhtml+xml\"/>\n"
            spineRefs += "<itemref idref=\"c\(idx)\"/>\n"

            let html = """
            <?xml version="1.0" encoding="UTF-8"?>
            <html xmlns="http://www.w3.org/1999/xhtml">
              <body>
                <h1>Chương \(idx): Hành Trình Tập \(idx)</h1>
                <p>Đoạn mở đầu của chương \(idx) kể về thiếu niên bước đi trong màn sương sớm nơi núi rừng Đại Khư hùng vĩ, mang theo thanh kiếm cũ và ý chí kiên cường không lùi bước trước gian nan thử thách.</p>
                <p>Ánh nắng ban mai xuyên qua tán lá xanh thẳm, soi rọi con đường đá quanh co dẫn tới đỉnh núi mây phủ mờ sương.</p>
              </body>
            </html>
            """
            try Data(html.utf8).write(to: oebpsDir.appendingPathComponent("c\(idx).xhtml"))
        }

        let opfXML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>Trường Thiên Tiểu Thuyết</dc:title>
            <dc:creator>Mặc Khách</dc:creator>
          </metadata>
          <manifest>\(manifestItems)</manifest>
          <spine>\(spineRefs)</spine>
        </package>
        """
        try Data(opfXML.utf8).write(to: oebpsDir.appendingPathComponent("content.opf"))

        let epubURL = tempDir.appendingPathComponent("Large250.epub")
        let archive = try Archive(url: epubURL, accessMode: .create)
        try archive.addEntry(with: "META-INF/container.xml", relativeTo: tempDir)
        try archive.addEntry(with: "OEBPS/content.opf", relativeTo: tempDir)
        for idx in 1...chapterCount {
            try archive.addEntry(with: "OEBPS/c\(idx).xhtml", relativeTo: tempDir)
        }

        final class ProgressRecorder: @unchecked Sendable {
            private let lock = NSLock()
            private var _events: [(Int, Int)] = []
            func record(_ done: Int, _ total: Int) {
                lock.lock()
                _events.append((done, total))
                lock.unlock()
            }
            var events: [(Int, Int)] {
                lock.lock()
                defer { lock.unlock() }
                return _events
            }
        }

        let recorder = ProgressRecorder()
        let importer = CompositeNovelImporter()
        let startTime = Date()
        let outcome = try await importer.parseFile(at: epubURL) { done, total in
            recorder.record(done, total)
        }
        let elapsed = Date().timeIntervalSince(startTime)

        guard case .novel(let parsed) = outcome else {
            return XCTFail("Expected .novel outcome for 250-chapter EPUB")
        }

        XCTAssertEqual(parsed.suggestedTitle, "Trường Thiên Tiểu Thuyết")
        XCTAssertEqual(parsed.chapters.count, chapterCount)
        XCTAssertEqual(parsed.chapters.first?.title, "Chương 1: Hành Trình Tập 1")
        XCTAssertEqual(parsed.chapters.last?.title, "Chương 250: Hành Trình Tập 250")
        XCTAssertLessThan(elapsed, 15.0)

        let events = recorder.events
        XCTAssertFalse(events.isEmpty)
        XCTAssertEqual(events.last?.0, chapterCount)
        XCTAssertEqual(events.last?.1, chapterCount)

        // Verify chunked SwiftData batch upsert stores all 250 chapters cleanly
        let container = try MacThanhModelContainer.create(inMemory: true)
        let store = SwiftDataLibraryStore(modelContainer: container)
        let novelId = "truong-thien-250"
        try await store.upsertNovel(
            NovelDTO(id: novelId, title: parsed.suggestedTitle, author: "Mặc Khách", chapterCount: chapterCount)
        )
        let dtos = parsed.chapters.map {
            ChapterDTO(novelId: novelId, index: $0.index, title: $0.title, paragraphs: $0.paragraphs, wordCount: $0.wordCount)
        }
        try await store.upsertChapters(dtos)
        let stored = try await store.fetchChapters(novelId: novelId)
        XCTAssertEqual(stored.count, chapterCount)
        XCTAssertEqual(stored.last?.index, chapterCount)
    }

    func testBundledPersonalSecretsDecodeObfuscated() {
        let mask: UInt8 = 0x5A
        let sample = "AIzaSy-Test-Key-123"
        let encoded = Array(sample.utf8).map { $0 ^ mask }
        XCTAssertEqual(BundledPersonalSecrets.decodeObfuscated(encoded, mask: mask), sample)
        XCTAssertEqual(BundledPersonalSecrets.decodeObfuscated([], mask: mask), "")
        // Committed repo defaults must remain empty
        XCTAssertEqual(BundledPersonalSecrets.geminiApiKey, "")
        XCTAssertEqual(BundledPersonalSecrets.azureSpeechKey, "")
        XCTAssertEqual(BundledPersonalSecrets.azureSpeechRegion, "")
    }
}

// MARK: - Test Doubles

private final class InMemoryKeychainStore: KeychainStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [String: String] = [:]

    func saveSecret(_ value: String, forKey key: String) throws {
        lock.lock()
        storage[key] = value
        lock.unlock()
    }

    func loadSecret(forKey key: String) throws -> String? {
        lock.lock()
        defer { lock.unlock() }
        return storage[key]
    }

    func deleteSecret(forKey key: String) throws {
        lock.lock()
        storage.removeValue(forKey: key)
        lock.unlock()
    }
}

private final class MockSyncServerState: @unchecked Sendable {
    private let lock = NSLock()
    private var _webdavStored: Data?
    private var _gistContent: String?
    private var _lanStored: Data?
    private var _resolvedGistId: String?

    var webdavStored: Data? {
        get { lock.lock(); defer { lock.unlock() }; return _webdavStored }
        set { lock.lock(); _webdavStored = newValue; lock.unlock() }
    }

    var gistContent: String? {
        get { lock.lock(); defer { lock.unlock() }; return _gistContent }
        set { lock.lock(); _gistContent = newValue; lock.unlock() }
    }

    var lanStored: Data? {
        get { lock.lock(); defer { lock.unlock() }; return _lanStored }
        set { lock.lock(); _lanStored = newValue; lock.unlock() }
    }

    var resolvedGistId: String? {
        get { lock.lock(); defer { lock.unlock() }; return _resolvedGistId }
        set { lock.lock(); _resolvedGistId = newValue; lock.unlock() }
    }
}

private final class DataSyncMockURLProtocol: URLProtocol {
    private final class HandlerBox: @unchecked Sendable {
        let lock = NSLock()
        var handler: (@Sendable (URLRequest, Data?) -> (HTTPURLResponse, Data))?
    }

    private static let box = HandlerBox()

    static func setHandler(_ handler: (@Sendable (URLRequest, Data?) -> (HTTPURLResponse, Data))?) {
        box.lock.lock()
        box.handler = handler
        box.lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let bodyData = request.httpBody ?? readStream(request.httpBodyStream)
        Self.box.lock.lock()
        let handler = Self.box.handler
        Self.box.lock.unlock()

        guard let handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        let (response, data) = handler(request, bodyData)
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private func readStream(_ stream: InputStream?) -> Data? {
        guard let stream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count > 0 {
                data.append(buffer, count: count)
            } else {
                break
            }
        }
        return data
    }
}
