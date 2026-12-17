package com.macthanh.android.data

import java.util.Locale

object TxtImporter {

    private val IGNORE = RegexOption.IGNORE_CASE

    private val SPAM_PATTERNS: List<Regex> = listOf(
        Regex("truyện\\s*(được\\s*)?(đăng(?:\\s*tải)?|cập\\s*nhật|tải|chia\\s*sẻ)\\s*tại", IGNORE),
        Regex("đọc\\s*(truyện\\s*)?(full|nhanh\\s*nhất|mới\\s*nhất)?\\s*tại", IGNORE),
        Regex("^nguồn\\s*[:：]", IGNORE),
        Regex("https?://\\S+", IGNORE),
        Regex("\\bwww\\.[a-z0-9-]+(\\.[a-z]{2,})+", IGNORE),
        Regex("(hãy\\s*)?(vote|bình\\s*chọn|đề\\s*cử|tặng\\s*hoa|nạp\\s*đậu|thả\\s*tim)", IGNORE),
        Regex("(like|theo\\s*dõi)\\s*(fanpage|page|kênh)", IGNORE),
        Regex("^[=\\-*~_#]{4,}$", IGNORE),
        Regex("^(chúc\\s*các\\s*bạn\\s*đọc\\s*truyện\\s*vui\\s*vẻ|cảm\\s*ơn\\s*đã\\s*đọc)", IGNORE),
        Regex("^(bạn\\s*đang\\s*đọc\\s*truyện\\s*tại|mời\\s*bạn\\s*đọc\\s*tiếp\\s*tại)", IGNORE)
    )

    private val CHAPTER_HEADING_REGEX = Regex(
        "^(?:(?:quyển|tập|phần)\\s*(?:thứ\\s*)?\\d+[\\s:：.\\-–—·]*)*(?:chương|hồi|tiết|chapter)\\s*(?:thứ\\s*)?\\d+(?:\\s*[:：.\\-–—·]\\s*.*)?$",
        IGNORE
    )

    private val BARE_CHAPTER_LABEL_REGEX = Regex(
        "^(?:(?:quyển|tập|phần)\\s*(?:thứ\\s*)?\\d+[\\s:：.\\-–—·]*)*(?:chương|hồi|tiết|chapter)\\s*(?:thứ\\s*)?\\d+[\\s:：.\\-–—·]*$",
        IGNORE
    )

    private val DIALOGUE_QUOTE_START_REGEX = Regex("^[“\"«'「『]")

    private val VOLUME_DIVIDER_REGEX = Regex(
        "^(?:quyển|tập|phần|bộ|volume|vol\\.?|book|part)\\s*(?:thứ\\s*)?(?:\\d+|[IVXLCDM]+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)(?:\\s*[:：.\\-–—·]\\s*.*)?$",
        IGNORE
    )

    private val TOC_ENTRY_LINE_REGEX = Regex(
        "^(?:(?:quyển|tập|phần|bộ)\\s*(?:thứ\\s*)?(?:\\d+|[IVXLCDM]+)|(?:chương|hồi|tiết|chapter)\\s*(?:thứ\\s*)?\\d+)(?:\\s*[:：.\\-–—·]|\\s|$)",
        IGNORE
    )

    private val METADATA_LINE_REGEX = Regex(
        "^(?:tác\\s*giả|thể\\s*loại|nguồn|ebook|convert|converter|dịch\\s*giả|nhóm\\s*dịch|biên\\s*tập|trạng\\s*thái|tình\\s*trạng|số\\s*chương|thực\\s*hiện|tên\\s*truyện|tác\\s*phẩm|bản\\s*quyền|nhà\\s*xuất\\s*bản|nxb|ngày\\s*(?:tạo|cập\\s*nhật|đăng)|editor|beta|uploader|poster|copyright|author|genre|source|status|publisher|translator|title)\\s*[:：\\-–—]",
        IGNORE
    )

    private val NON_CHAPTER_HEADING_REGEX = Regex(
        "^(?:mục\\s*lục|table\\s*of\\s*contents|contents|bìa(?:\\s*sách|\\s*truyện)?|trang\\s*bìa|cover(?:\\s*page)?|title\\s*page|thông\\s*tin(?:\\s*(?:truyện|sách|ebook|tác\\s*phẩm))?|book\\s*info(?:rmation)?|giới\\s*thiệu(?:\\s*(?:truyện|sách|tác\\s*phẩm|tác\\s*giả))?|văn\\s*án|tóm\\s*tắt(?:\\s*(?:truyện|nội\\s*dung))?|synopsis|summary|lời\\s*(?:mở\\s*đầu|nói\\s*đầu|tựa|tác\\s*giả|dịch\\s*giả|người\\s*dịch|kết|cảm\\s*ơn)|bản\\s*quyền|copyright(?:\\s*(?:page|notice))?|colophon|credits?|cảm\\s*ơn|acknowledgm?ents?|dedication|preface|foreword|introduction|about(?:\\s*(?:the\\s*)?(?:book|author))?|ghi\\s*chú|chú\\s*thích|lưu\\s*ý|hết|kết\\s*thúc|toàn\\s*văn\\s*hoàn|the\\s*end)$",
        IGNORE
    )

    private data class ChapterTitleParts(
        val full: String,
        val volumePrefix: String,
        val chapterLabel: String,
        val volumeAndChapter: String,
        val withoutVolume: String,
        val subtitle: String
    )

    fun isChapterHeading(line: String): Boolean {
        val trimmed = line.trim()
        return trimmed.isNotEmpty() && CHAPTER_HEADING_REGEX.matches(trimmed)
    }

    fun isNonChapterHeading(line: String): Boolean {
        val cleaned = cleanHeadingForMatch(line)
        return cleaned.isNotEmpty() && NON_CHAPTER_HEADING_REGEX.matches(cleaned)
    }

    fun isVolumeDivider(line: String): Boolean {
        val trimmed = line.trim()
        return trimmed.isNotEmpty() && VOLUME_DIVIDER_REGEX.matches(trimmed)
    }

    fun isTocEntryLine(line: String): Boolean {
        val trimmed = line.trim()
        return trimmed.isNotEmpty() && TOC_ENTRY_LINE_REGEX.containsMatchIn(trimmed)
    }

    fun isMetadataLine(line: String): Boolean {
        return METADATA_LINE_REGEX.containsMatchIn(line.trim())
    }

    fun isSpamLine(rawLine: String): Boolean {
        val trimmed = rawLine.trim()
        if (trimmed.isEmpty()) return false
        return SPAM_PATTERNS.any { it.containsMatchIn(trimmed) }
    }

    fun cleanHeadingForMatch(text: String): String {
        return text
            .replace(Regex("[\\u200B-\\u200D\\uFEFF]"), "")
            .lowercase(Locale.ROOT)
            .replace(Regex("^[\\s:：\\-–—·•.,;!?()\\[\\]{}«»\"'“”‘’*#~_=]+"), "")
            .replace(Regex("[\\s:：\\-–—·•.,;!?()\\[\\]{}«»\"'“”‘’*#~_=]+$"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    fun normalizeTitleForCompare(text: String): String {
        return text
            .replace(Regex("[\\u200B-\\u200D\\uFEFF]"), "")
            .lowercase(Locale.ROOT)
            .replace(Regex("[:：\\-–—·•.,;!?()\\[\\]{}«»\"'“”‘’/\\\\|_~*]+"), " ")
            .replace(Regex("\\b0+(\\d+)\\b"), "\$1")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private fun parseChapterTitleParts(rawTitle: String): ChapterTitleParts {
        val full = normalizeTitleForCompare(rawTitle)
        if (full.isEmpty()) {
            return ChapterTitleParts("", "", "", "", "", "")
        }
        val match = Regex(
            "^(?:((?:quyển|tập|phần)\\s*(?:thứ\\s*)?\\d+)\\s+)?((?:chương|hồi|tiết|chapter)\\s*(?:thứ\\s*)?\\d+)(?:\\s+(.*))?$",
            IGNORE
        ).find(full)
        if (match == null) {
            return ChapterTitleParts(full, "", "", "", full, "")
        }
        val volumePrefix = match.groupValues[1].trim()
        val chapterLabel = match.groupValues[2].trim()
        val subtitle = match.groupValues[3].trim()
        val volumeAndChapter = if (volumePrefix.isNotEmpty()) "$volumePrefix $chapterLabel" else chapterLabel
        val withoutVolume = if (subtitle.isNotEmpty()) "$chapterLabel $subtitle" else chapterLabel
        return ChapterTitleParts(
            full = full,
            volumePrefix = volumePrefix,
            chapterLabel = chapterLabel,
            volumeAndChapter = volumeAndChapter,
            withoutVolume = withoutVolume,
            subtitle = subtitle
        )
    }

    fun stripDuplicateChapterTitle(title: String, paragraphs: List<String>): List<String> {
        if (paragraphs.isEmpty()) return emptyList()
        val parts = parseChapterTitleParts(title)
        if (parts.full.isEmpty()) return paragraphs.toList()

        var startIndex = 0

        fun isFullOrPrefixDuplicate(line: String): Boolean {
            val trimmed = line.trim()
            if (trimmed.isEmpty() || trimmed.length > 200) return false
            val norm = normalizeTitleForCompare(trimmed)
            if (norm.isEmpty()) return false

            if (norm == parts.full || (parts.withoutVolume.isNotEmpty() && norm == parts.withoutVolume)) {
                return true
            }
            if (parts.chapterLabel.isNotEmpty() &&
                (norm == parts.chapterLabel || norm == parts.volumeAndChapter)
            ) {
                return true
            }
            if (parts.chapterLabel.isEmpty() && CHAPTER_HEADING_REGEX.matches(trimmed)) {
                val lineParts = parseChapterTitleParts(trimmed)
                if (lineParts.subtitle.isNotEmpty() && lineParts.subtitle == parts.full) {
                    return true
                }
            }
            return false
        }

        fun isSubtitleDuplicate(line: String): Boolean {
            if (parts.subtitle.isEmpty()) return false
            val trimmed = line.trim()
            if (trimmed.isEmpty() || trimmed.length > 180) return false
            if (DIALOGUE_QUOTE_START_REGEX.containsMatchIn(trimmed)) return false
            return normalizeTitleForCompare(trimmed) == parts.subtitle
        }

        if (paragraphs.size >= 2) {
            val p0 = paragraphs[0].trim()
            val p1 = paragraphs[1].trim()
            if (p0.isNotEmpty() && p1.isNotEmpty() &&
                p0.length <= 160 && p1.length <= 180 &&
                !DIALOGUE_QUOTE_START_REGEX.containsMatchIn(p0) &&
                !DIALOGUE_QUOTE_START_REGEX.containsMatchIn(p1)
            ) {
                val combinedNorm = normalizeTitleForCompare("$p0 $p1")
                if (combinedNorm == parts.full ||
                    (parts.withoutVolume.isNotEmpty() && combinedNorm == parts.withoutVolume)
                ) {
                    startIndex = 2
                }
            }
        }

        if (startIndex == 0) {
            var strippedPrefix = false
            var iterations = 0
            while (startIndex < paragraphs.size && iterations < 2) {
                val current = paragraphs[startIndex]
                if (isFullOrPrefixDuplicate(current)) {
                    val norm = normalizeTitleForCompare(current)
                    if (parts.chapterLabel.isNotEmpty() &&
                        (norm == parts.chapterLabel || norm == parts.volumeAndChapter)
                    ) {
                        strippedPrefix = true
                    }
                    startIndex += 1
                    iterations += 1
                    continue
                }
                if (isSubtitleDuplicate(current) && (startIndex == 0 || strippedPrefix)) {
                    startIndex += 1
                    iterations += 1
                    continue
                }
                break
            }
        }

        if (startIndex > 0 && startIndex < paragraphs.size &&
            isFullOrPrefixDuplicate(paragraphs[startIndex])
        ) {
            startIndex += 1
        }

        return paragraphs.drop(startIndex)
    }

    /** Used by the EPUB importer to remove a duplicated leading chapter heading. */
    fun stripLeadingHeading(title: String, lines: List<String>): List<String> {
        return stripDuplicateChapterTitle(title, splitParagraphs(stripSpamLines(lines)))
    }

    fun stripSpamLines(lines: List<String>): List<String> {
        val cleaned = ArrayList<String>(lines.size)
        for (rawLine in lines) {
            val trimmed = rawLine.trim()
            if (trimmed.isEmpty()) {
                cleaned.add("")
                continue
            }
            if (SPAM_PATTERNS.any { it.containsMatchIn(trimmed) }) continue
            cleaned.add(trimmed)
        }
        return cleaned
    }

    fun splitParagraphs(lines: List<String>): List<String> {
        return lines.map { it.trim() }.filter { it.isNotEmpty() }
    }

    fun parse(rawText: String, fallbackTitle: String = "Truyện mới nhập"): ParsedBook {
        val normalized = rawText.replace("\r\n", "\n").replace('\r', '\n')
        val rawLines = normalized.split('\n')
        val cleaned = stripSpamLines(rawLines)

        val chapters = mutableListOf<ParsedChapter>()
        var currentTitle = ""
        var currentLines = mutableListOf<String>()
        var preambleLines = mutableListOf<String>()
        var hasFoundHeading = false

        fun flushChapter(title: String, lines: List<String>) {
            val paragraphs = stripDuplicateChapterTitle(title, splitParagraphs(lines))
            if (paragraphs.isNotEmpty()) {
                chapters.add(ParsedChapter(title, paragraphs, countWords(paragraphs)))
            }
        }

        for (line in cleaned) {
            val trimmed = line.trim()
            if (trimmed.isNotEmpty() && CHAPTER_HEADING_REGEX.matches(trimmed)) {
                if (!hasFoundHeading) {
                    hasFoundHeading = true
                    if (preambleLines.count { it.isNotBlank() } > 12) {
                        val preTitle = "Mở đầu"
                        val preParagraphs = stripDuplicateChapterTitle(preTitle, splitParagraphs(preambleLines))
                        if (preParagraphs.isNotEmpty()) {
                            chapters.add(ParsedChapter(preTitle, preParagraphs, countWords(preParagraphs)))
                        }
                    }
                    preambleLines = mutableListOf()
                } else {
                    val chapterTitle = currentTitle.ifBlank { "Chương ${chapters.size + 1}" }
                    flushChapter(chapterTitle, currentLines)
                }
                currentTitle = trimmed
                currentLines = mutableListOf()
            } else if (!hasFoundHeading) {
                preambleLines.add(trimmed)
            } else {
                currentLines.add(trimmed)
            }
        }

        if (hasFoundHeading) {
            val chapterTitle = currentTitle.ifBlank { "Chương ${chapters.size + 1}" }
            flushChapter(chapterTitle, currentLines)
        } else {
            val fallbackChapterTitle = "Chương 1"
            val allParagraphs = stripDuplicateChapterTitle(fallbackChapterTitle, splitParagraphs(preambleLines))
            if (allParagraphs.isNotEmpty()) {
                chapters.add(ParsedChapter(fallbackChapterTitle, allParagraphs, countWords(allParagraphs)))
            }
        }

        val cleanBaseName = fallbackTitle
            .replace(Regex("\\.(txt|epub|json)$", IGNORE), "")
            .trim()
        return ParsedBook(
            title = cleanBaseName.ifBlank { "Truyện mới nhập" },
            author = "",
            description = "",
            chapters = chapters
        )
    }
}
