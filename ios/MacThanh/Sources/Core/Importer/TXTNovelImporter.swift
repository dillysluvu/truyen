import Foundation

public enum NovelImportError: LocalizedError, Sendable {
    case unreadableTextEncoding
    case invalidEPUBArchive(String)
    case invalidJSONFormat(String)
    case emptyContent

    public var errorDescription: String? {
        switch self {
        case .unreadableTextEncoding:
            return "Không thể nhận diện bảng mã văn bản (hỗ trợ UTF-8 và UTF-16)."
        case .invalidEPUBArchive(let detail):
            return "File EPUB không hợp lệ: \(detail)"
        case .invalidJSONFormat(let detail):
            return detail
        case .emptyContent:
            return "Không tìm thấy nội dung chương hợp lệ trong tệp."
        }
    }
}

public struct TXTNovelImporter: Sendable {
    public init() {}

    public func decodeTextData(_ data: Data) throws -> String {
        guard !data.isEmpty else { return "" }

        let bytes = [UInt8](data.prefix(4))

        // 1. UTF-8 BOM
        if bytes.count >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF {
            let stripped = data.dropFirst(3)
            if let text = String(data: stripped, encoding: .utf8) {
                return text
            }
        }

        // 2. UTF-32 BOM (check before UTF-16 LE since FF FE 00 00 starts with FF FE)
        if bytes.count >= 4 {
            if bytes[0] == 0xFF && bytes[1] == 0xFE && bytes[2] == 0x00 && bytes[3] == 0x00,
               let text = String(data: data.dropFirst(4), encoding: .utf32LittleEndian) {
                return text
            }
            if bytes[0] == 0x00 && bytes[1] == 0x00 && bytes[2] == 0xFE && bytes[3] == 0xFF,
               let text = String(data: data.dropFirst(4), encoding: .utf32BigEndian) {
                return text
            }
        }

        // 3. UTF-16 LE / BE BOM
        if bytes.count >= 2 {
            if bytes[0] == 0xFF && bytes[1] == 0xFE,
               let text = String(data: data.dropFirst(2), encoding: .utf16LittleEndian) {
                return text
            }
            if bytes[0] == 0xFE && bytes[1] == 0xFF,
               let text = String(data: data.dropFirst(2), encoding: .utf16BigEndian) {
                return text
            }
        }

        // 4. BOM-less UTF-8
        if let utf8 = String(data: data, encoding: .utf8) {
            return utf8
        }

        // 5. BOM-less UTF-16 heuristic (null-byte alternation)
        if data.count >= 4 && data.count % 2 == 0 {
            let sampleCount = min(data.count, 512)
            var evenZeros = 0
            var oddZeros = 0
            for idx in stride(from: 0, to: sampleCount - 1, by: 2) {
                if data[data.startIndex + idx] == 0 { evenZeros += 1 }
                if data[data.startIndex + idx + 1] == 0 { oddZeros += 1 }
            }
            let pairs = sampleCount / 2
            if oddZeros > evenZeros && oddZeros >= pairs / 3,
               let utf16LE = String(data: data, encoding: .utf16LittleEndian) {
                return utf16LE
            }
            if evenZeros > oddZeros && evenZeros >= pairs / 3,
               let utf16BE = String(data: data, encoding: .utf16BigEndian) {
                return utf16BE
            }
        }

        // 6. Legacy single-byte fallback (Windows-1258 Vietnamese first, then CP1252 / Latin1)
        let winVietnameseCF = CFStringEncoding(CFStringEncodings.windowsVietnamese.rawValue)
        let winVietnameseEncoding = String.Encoding(
            rawValue: CFStringConvertEncodingToNSStringEncoding(winVietnameseCF)
        )
        if let cp1258 = String(data: data, encoding: winVietnameseEncoding) {
            return cp1258
        }
        if let cp1252 = String(data: data, encoding: .windowsCP1252) {
            return cp1252
        }
        if let latin1 = String(data: data, encoding: .isoLatin1) {
            return latin1
        }

        throw NovelImportError.unreadableTextEncoding
    }

    public func parse(data: Data, fileName: String = "Truyện mới nhập.txt") throws -> ParsedImportResult {
        let rawText = try decodeTextData(data)
        let result = parse(rawText: rawText, fallbackTitle: fileName)
        guard !result.chapters.isEmpty else {
            throw NovelImportError.emptyContent
        }
        return result
    }

    public func parse(rawText: String, fallbackTitle: String = "Truyện mới nhập") -> ParsedImportResult {
        let normalized = rawText
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")

        let rawLines = normalized.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let stripResult = VietnameseSpamStripper.stripSpamLines(rawLines)

        var chapters: [ParsedChapterInput] = []
        var currentTitle = ""
        var currentLines: [String] = []
        var preambleLines: [String] = []
        var hasFoundHeading = false

        for line in stripResult.cleaned {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty &&
                VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: trimmed) {
                if !hasFoundHeading {
                    hasFoundHeading = true
                    let nonEmptyPreambleCount = preambleLines.filter { !$0.isEmpty }.count
                    if nonEmptyPreambleCount > 12 {
                        let preTitle = "Mở đầu"
                        let preParagraphs = VietnameseSpamStripper.stripDuplicateChapterTitle(
                            preTitle,
                            paragraphs: VietnameseSpamStripper.splitParagraphs(preambleLines)
                        )
                        if !preParagraphs.isEmpty {
                            chapters.append(
                                ParsedChapterInput(
                                    index: chapters.count + 1,
                                    title: preTitle,
                                    paragraphs: preParagraphs,
                                    wordCount: VietnameseSpamStripper.countWords(preParagraphs)
                                )
                            )
                        }
                    }
                    preambleLines.removeAll(keepingCapacity: false)
                } else {
                    let chapterTitle = currentTitle.isEmpty ? "Chương \(chapters.count + 1)" : currentTitle
                    let paragraphs = VietnameseSpamStripper.stripDuplicateChapterTitle(
                        chapterTitle,
                        paragraphs: VietnameseSpamStripper.splitParagraphs(currentLines)
                    )
                    if !paragraphs.isEmpty {
                        chapters.append(
                            ParsedChapterInput(
                                index: chapters.count + 1,
                                title: chapterTitle,
                                paragraphs: paragraphs,
                                wordCount: VietnameseSpamStripper.countWords(paragraphs)
                            )
                        )
                    }
                }
                currentTitle = trimmed
                currentLines.removeAll(keepingCapacity: true)
            } else if !hasFoundHeading {
                preambleLines.append(trimmed)
            } else {
                currentLines.append(trimmed)
            }
        }

        if hasFoundHeading {
            let chapterTitle = currentTitle.isEmpty ? "Chương \(chapters.count + 1)" : currentTitle
            let paragraphs = VietnameseSpamStripper.stripDuplicateChapterTitle(
                chapterTitle,
                paragraphs: VietnameseSpamStripper.splitParagraphs(currentLines)
            )
            if !paragraphs.isEmpty {
                chapters.append(
                    ParsedChapterInput(
                        index: chapters.count + 1,
                        title: chapterTitle,
                        paragraphs: paragraphs,
                        wordCount: VietnameseSpamStripper.countWords(paragraphs)
                    )
                )
            }
        } else {
            let allParagraphs = VietnameseSpamStripper.stripDuplicateChapterTitle(
                "Chương 1",
                paragraphs: VietnameseSpamStripper.splitParagraphs(preambleLines)
            )
            if !allParagraphs.isEmpty {
                let totalWords = VietnameseSpamStripper.countWords(allParagraphs)
                if allParagraphs.count >= 12 && totalWords > 4500 {
                    // Split long unheaded plain text into ~2,500-word readable sections
                    let targetWordsPerSection = 2500
                    var bucket: [String] = []
                    var bucketWords = 0
                    for paragraph in allParagraphs {
                        let pWords = VietnameseSpamStripper.countWords([paragraph])
                        if !bucket.isEmpty && bucketWords + pWords > targetWordsPerSection {
                            chapters.append(
                                ParsedChapterInput(
                                    index: chapters.count + 1,
                                    title: "Phần \(chapters.count + 1)",
                                    paragraphs: bucket,
                                    wordCount: bucketWords
                                )
                            )
                            bucket = []
                            bucketWords = 0
                        }
                        bucket.append(paragraph)
                        bucketWords += pWords
                    }
                    if !bucket.isEmpty {
                        chapters.append(
                            ParsedChapterInput(
                                index: chapters.count + 1,
                                title: "Phần \(chapters.count + 1)",
                                paragraphs: bucket,
                                wordCount: bucketWords
                            )
                        )
                    }
                } else {
                    chapters.append(
                        ParsedChapterInput(
                            index: 1,
                            title: "Chương 1",
                            paragraphs: allParagraphs,
                            wordCount: totalWords
                        )
                    )
                }
            }
        }

        let cleanBaseName = fallbackTitle
            .replacingOccurrences(of: #"\.(txt|epub|json)$"#, with: "", options: [.regularExpression, .caseInsensitive])
            .trimmingCharacters(in: .whitespacesAndNewlines)

        return ParsedImportResult(
            suggestedTitle: cleanBaseName.isEmpty ? "Truyện mới nhập" : cleanBaseName,
            chapters: chapters,
            removedSpamLines: stripResult.removedCount,
            sourceType: .txt
        )
    }
}
