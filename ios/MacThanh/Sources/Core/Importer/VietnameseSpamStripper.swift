import Foundation

public enum VietnameseSpamStripper {
    public struct SpamStripResult: Sendable, Equatable {
        public let cleaned: [String]
        public let removedCount: Int

        public init(cleaned: [String], removedCount: Int) {
            self.cleaned = cleaned
            self.removedCount = removedCount
        }
    }

    public static let minEPUBChapterWords = 25

    // MARK: - Compiled Regex Patterns (matching src/lib/db/importer.ts)

    private static let spamPatternStrings: [String] = [
        #"truyện\s*(được\s*)?(đăng(?:\s*tải)?|cập\s*nhật|tải|chia\s*sẻ)\s*tại"#,
        #"đọc\s*(truyện\s*)?(full|nhanh\s*nhất|mới\s*nhất)?\s*tại"#,
        #"^nguồn\s*[:：]"#,
        #"https?:\/\/\S+"#,
        #"\bwww\.[a-z0-9-]+(\.[a-z]{2,})+"#,
        #"(hãy\s*)?(vote|bình\s*chọn|đề\s*cử|tặng\s*hoa|nạp\s*đậu|thả\s*tim)"#,
        #"(like|theo\s*dõi)\s*(fanpage|page|kênh)"#,
        #"^[=\-*~_#]{4,}$"#,
        #"^(chúc\s*các\s*bạn\s*đọc\s*truyện\s*vui\s*vẻ|cảm\s*ơn\s*đã\s*đọc)"#,
        #"^(bạn\s*đang\s*đọc\s*truyện\s*tại|mời\s*bạn\s*đọc\s*tiếp\s*tại)"#,
    ]

    private static let combinedSpamRegex: NSRegularExpression = compile(
        spamPatternStrings.map { "(?:\($0))" }.joined(separator: "|")
    )

    public static let chapterHeadingRegex = compile(
        #"^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+(?:\s*[:：.\-–—·]\s*.*)?$"#
    )

    public static let bareChapterLabelRegex = compile(
        #"^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*$"#
    )

    public static let dialogueQuoteStartRegex = compile(#"^[“"«'「『]"#, caseInsensitive: false)

    public static let volumeDividerRegex = compile(
        #"^(?:quyển|tập|phần|bộ|volume|vol\.?|book|part)\s*(?:thứ\s*)?(?:\d+|[IVXLCDM]+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)(?:\s*[:：.\-–—·]\s*.*)?$"#
    )

    public static let tocEntryLineRegex = compile(
        #"^(?:(?:quyển|tập|phần|bộ)\s*(?:thứ\s*)?(?:\d+|[IVXLCDM]+)|(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+)(?:\s*[:：.\-–—·]|\s|$)"#
    )

    public static let metadataLineRegex = compile(
        #"^(?:tác\s*giả|thể\s*loại|nguồn|ebook|convert|converter|dịch\s*giả|nhóm\s*dịch|biên\s*tập|trạng\s*thái|tình\s*trạng|số\s*chương|thực\s*hiện|tên\s*truyện|tác\s*phẩm|bản\s*quyền|nhà\s*xuất\s*bản|nxb|ngày\s*(?:tạo|cập\s*nhật|đăng)|editor|beta|uploader|poster|copyright|author|genre|source|status|publisher|translator|title)\s*[:：\-–—]"#
    )

    public static let nonChapterHeadingRegex = compile(
        #"^(?:mục\s*lục|table\s*of\s*contents|contents|bìa(?:\s*sách|\s*truyện)?|trang\s*bìa|cover(?:\s*page)?|title\s*page|thông\s*tin(?:\s*(?:truyện|sách|ebook|tác\s*phẩm))?|book\s*info(?:rmation)?|giới\s*thiệu(?:\s*(?:truyện|sách|tác\s*phẩm|tác\s*giả))?|văn\s*án|tóm\s*tắt(?:\s*(?:truyện|nội\s*dung))?|synopsis|summary|lời\s*(?:mở\s*đầu|nói\s*đầu|tựa|tác\s*giả|dịch\s*giả|người\s*dịch|kết|cảm\s*ơn)|bản\s*quyền|copyright(?:\s*(?:page|notice))?|colophon|credits?|cảm\s*ơn|acknowledgm?ents?|dedication|preface|foreword|introduction|about(?:\s*(?:the\s*)?(?:book|author))?|ghi\s*chú|chú\s*thích|lưu\s*ý|hết|kết\s*thúc|toàn\s*văn\s*hoàn|the\s*end)$"#
    )

    private static let chapterPartsRegex = compile(
        #"^(?:((?:quyển|tập|phần)\s*(?:thứ\s*)?\d+)\s+)?((?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+)(?:\s+(.*))?$"#
    )

    private static let titlePunctuationRegex = compile(
        #"[:：\-–—·•.,;!?()\[\]{}«»"'“”‘’/\\|_~*]+"#,
        caseInsensitive: false
    )

    private static let leadingZeroNumberRegex = compile(#"\b0+(\d+)\b"#, caseInsensitive: false)
    private static let zeroWidthCharsRegex = compile("[\u{200B}-\u{200D}\u{FEFF}]", caseInsensitive: false)
    private static let whitespaceRunRegex = compile(#"\s+"#, caseInsensitive: false)

    // MARK: - Public API

    public static func stripSpamLines(_ lines: [String]) -> SpamStripResult {
        var cleaned: [String] = []
        cleaned.reserveCapacity(lines.count)
        var removedCount = 0

        let chunkSize = 500
        var index = 0
        while index < lines.count {
            let end = min(index + chunkSize, lines.count)
            autoreleasepool {
                for i in index..<end {
                    let trimmed = lines[i].trimmingCharacters(in: .whitespacesAndNewlines)
                    if trimmed.isEmpty {
                        cleaned.append("")
                        continue
                    }

                    if isSpamLine(trimmed) {
                        removedCount += 1
                        continue
                    }

                    cleaned.append(trimmed)
                }
            }
            index = end
        }

        return SpamStripResult(cleaned: cleaned, removedCount: removedCount)
    }

    public static func isSpamLine(_ line: String) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 260 else { return false }
        return matches(combinedSpamRegex, in: trimmed)
    }

    public static func collapseWhitespace(_ text: String) -> String {
        text.split(whereSeparator: { $0.isWhitespace || $0.isNewline })
            .joined(separator: " ")
    }

    public static func splitParagraphs(_ lines: [String]) -> [String] {
        lines.compactMap { line in
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }
    }

    public static func countWords(_ paragraphs: [String]) -> Int {
        paragraphs.reduce(0) { sum, paragraph in
            if ChapterImageMarker.isMarker(paragraph) { return sum }
            return sum + paragraph.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).count
        }
    }

    public static func stripVietnameseDiacritics(_ text: String) -> String {
        let decomposed = text.decomposedStringWithCanonicalMapping
        var result = ""
        result.reserveCapacity(decomposed.count)
        for scalar in decomposed.unicodeScalars {
            if scalar.value >= 0x0300 && scalar.value <= 0x036F {
                continue
            }
            if scalar == "đ" {
                result.append("d")
            } else if scalar == "Đ" {
                result.append("D")
            } else {
                result.unicodeScalars.append(scalar)
            }
        }
        return result
    }

    public static func normalizeTitleForCompare(_ text: String) -> String {
        var normalized = text.precomposedStringWithCanonicalMapping
        normalized = replacingMatches(zeroWidthCharsRegex, in: normalized, with: "")
        normalized = normalized.lowercased()
        normalized = replacingMatches(titlePunctuationRegex, in: normalized, with: " ")
        normalized = replacingMatches(leadingZeroNumberRegex, in: normalized, with: "$1")
        normalized = replacingMatches(whitespaceRunRegex, in: normalized, with: " ")
        return normalized.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func stripDuplicateChapterTitle(
        _ title: String,
        paragraphs: [String]
    ) -> [String] {
        guard !paragraphs.isEmpty else { return [] }
        let parts = parseChapterTitleParts(title)
        guard !parts.full.isEmpty else { return paragraphs }

        var startIndex = 0

        func isFullOrPrefixDuplicate(_ line: String) -> Bool {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, trimmed.count <= 200 else { return false }
            let norm = normalizeTitleForCompare(trimmed)
            guard !norm.isEmpty else { return false }

            if norm == parts.full || (!parts.withoutVolume.isEmpty && norm == parts.withoutVolume) {
                return true
            }

            if !parts.chapterLabel.isEmpty &&
                (norm == parts.chapterLabel || norm == parts.volumeAndChapter) {
                return true
            }

            if parts.chapterLabel.isEmpty && matches(chapterHeadingRegex, in: trimmed) {
                let lineParts = parseChapterTitleParts(trimmed)
                if !lineParts.subtitle.isEmpty && lineParts.subtitle == parts.full {
                    return true
                }
            }

            return false
        }

        func isSubtitleDuplicate(_ line: String) -> Bool {
            guard !parts.subtitle.isEmpty else { return false }
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, trimmed.count <= 180 else { return false }
            if matches(dialogueQuoteStartRegex, in: trimmed) {
                return false
            }
            return normalizeTitleForCompare(trimmed) == parts.subtitle
        }

        // Handle 2-line split headers (e.g. ["Chương 1", "Trời Tối Đừng Đi Ra Ngoài"])
        if paragraphs.count >= 2 {
            let p0 = paragraphs[0].trimmingCharacters(in: .whitespacesAndNewlines)
            let p1 = paragraphs[1].trimmingCharacters(in: .whitespacesAndNewlines)
            if !p0.isEmpty && !p1.isEmpty &&
                p0.count <= 160 && p1.count <= 180 &&
                !matches(dialogueQuoteStartRegex, in: p0) &&
                !matches(dialogueQuoteStartRegex, in: p1) {
                let combinedNorm = normalizeTitleForCompare("\(p0) \(p1)")
                if combinedNorm == parts.full ||
                    (!parts.withoutVolume.isEmpty && combinedNorm == parts.withoutVolume) {
                    startIndex = 2
                }
            }
        }

        // Strip up to 2 redundant leading title/prefix/subtitle lines
        if startIndex == 0 {
            var strippedPrefix = false
            var iterations = 0
            while startIndex < paragraphs.count && iterations < 2 {
                let current = paragraphs[startIndex]
                if isFullOrPrefixDuplicate(current) {
                    let norm = normalizeTitleForCompare(current)
                    if !parts.chapterLabel.isEmpty &&
                        (norm == parts.chapterLabel || norm == parts.volumeAndChapter) {
                        strippedPrefix = true
                    }
                    startIndex += 1
                    iterations += 1
                    continue
                }
                if isSubtitleDuplicate(current) && (startIndex == 0 || strippedPrefix) {
                    startIndex += 1
                    iterations += 1
                    continue
                }
                break
            }
        }

        // If a 2-line split header was followed by a repeated full heading, strip it too
        if startIndex > 0 && startIndex < paragraphs.count &&
            isFullOrPrefixDuplicate(paragraphs[startIndex]) {
            startIndex += 1
        }

        return Array(paragraphs.dropFirst(startIndex))
    }

    // MARK: - Regex Helpers

    public static func matches(_ regex: NSRegularExpression, in text: String) -> Bool {
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return regex.firstMatch(in: text, options: [], range: range) != nil
    }

    public static func replacingMatches(
        _ regex: NSRegularExpression,
        in text: String,
        with template: String
    ) -> String {
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return regex.stringByReplacingMatches(in: text, options: [], range: range, withTemplate: template)
    }

    private struct ChapterTitleParts {
        let full: String
        let volumePrefix: String
        let chapterLabel: String
        let volumeAndChapter: String
        let withoutVolume: String
        let subtitle: String
    }

    private static func parseChapterTitleParts(_ rawTitle: String) -> ChapterTitleParts {
        let full = normalizeTitleForCompare(rawTitle)
        guard !full.isEmpty else {
            return ChapterTitleParts(
                full: "",
                volumePrefix: "",
                chapterLabel: "",
                volumeAndChapter: "",
                withoutVolume: "",
                subtitle: ""
            )
        }

        let range = NSRange(full.startIndex..<full.endIndex, in: full)
        guard let match = chapterPartsRegex.firstMatch(in: full, options: [], range: range) else {
            return ChapterTitleParts(
                full: full,
                volumePrefix: "",
                chapterLabel: "",
                volumeAndChapter: "",
                withoutVolume: full,
                subtitle: ""
            )
        }

        func captureGroup(_ index: Int) -> String {
            let groupRange = match.range(at: index)
            guard groupRange.location != NSNotFound,
                  let swiftRange = Range(groupRange, in: full) else {
                return ""
            }
            return full[swiftRange].trimmingCharacters(in: .whitespacesAndNewlines)
        }

        let volumePrefix = captureGroup(1)
        let chapterLabel = captureGroup(2)
        let subtitle = captureGroup(3)
        let volumeAndChapter = volumePrefix.isEmpty ? chapterLabel : "\(volumePrefix) \(chapterLabel)"
        let withoutVolume = subtitle.isEmpty ? chapterLabel : "\(chapterLabel) \(subtitle)"

        return ChapterTitleParts(
            full: full,
            volumePrefix: volumePrefix,
            chapterLabel: chapterLabel,
            volumeAndChapter: volumeAndChapter,
            withoutVolume: withoutVolume,
            subtitle: subtitle
        )
    }

    private static func compile(_ pattern: String, caseInsensitive: Bool = true) -> NSRegularExpression {
        let options: NSRegularExpression.Options = caseInsensitive ? [.caseInsensitive] : []
        do {
            return try NSRegularExpression(pattern: pattern, options: options)
        } catch {
            preconditionFailure("Invalid built-in regex pattern: \(pattern) -> \(error)")
        }
    }

    private static func compileAll(_ patterns: [String], caseInsensitive: Bool) -> [NSRegularExpression] {
        patterns.map { compile($0, caseInsensitive: caseInsensitive) }
    }
}
