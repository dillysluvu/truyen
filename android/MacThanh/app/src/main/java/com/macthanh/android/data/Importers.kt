package com.macthanh.android.data

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.URLDecoder
import java.util.Locale
import java.util.zip.ZipInputStream

object EpubImporter {

    private data class ManifestItem(
        val id: String,
        val href: String,
        val mediaType: String,
        val properties: String,
        val resolvedPath: String
    )

    private val excludedTokenRegex = Regex(
        "(?:^|[-_/])(cover|bia|titlepage|title-page|title|toc|nav|mucluc|muc-luc|contents|table-of-contents|copyright|ban-quyen|colophon|info|bookinfo|thongtin|gioithieu|vanan|about|credits?|notice|dedication|preface|foreword|loi-noi-dau|loinoidau|loi-mo-dau|the-end|theend|end)(?:$|[-_/])",
        RegexOption.IGNORE_CASE
    )

    fun parse(bytes: ByteArray, fallbackTitle: String): ParsedBook {
        val entries = readZipEntries(bytes)
        val containerEntry = entries.entries.firstOrNull { it.key.equals("META-INF/container.xml", true) }
        val containerXml = containerEntry?.value?.toString(Charsets.UTF_8)
        val opfPathFromContainer = containerXml?.let { xml ->
            Regex("full-path\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
                .find(xml)?.groupValues?.getOrNull(1)
        }
        val opfEntry = opfPathFromContainer?.let { path ->
            entries.entries.firstOrNull { it.key.equals(path, true) }
        } ?: entries.entries.firstOrNull { it.key.endsWith(".opf", true) }
        if (opfEntry == null) {
            throw IllegalArgumentException("Tệp EPUB không có tệp OPF hợp lệ.")
        }

        val opfXml = opfEntry.value.toString(Charsets.UTF_8)
        val opfPath = opfEntry.key
        val opfDir = opfPath.substringBeforeLast('/', "")

        val metaTitle = extractTagText(opfXml, "dc:title")
        val metaCreator = extractTagText(opfXml, "dc:creator")
        val metaDescription = extractTagText(opfXml, "dc:description")?.let { stripHtml(it) }.orEmpty()

        val manifest = linkedMapOf<String, ManifestItem>()
        Regex("<item\\b[^>]*>", RegexOption.IGNORE_CASE).findAll(opfXml).forEach { match ->
            val tag = match.value
            val id = attrValue(tag, "id")
            val href = attrValue(tag, "href")
            if (!id.isNullOrBlank() && !href.isNullOrBlank()) {
                val mediaType = attrValue(tag, "media-type").orEmpty()
                val properties = attrValue(tag, "properties").orEmpty()
                manifest[id] = ManifestItem(id, href, mediaType, properties, resolveZipPath(opfDir, href))
            }
        }

        val spineIds = Regex("<itemref\\b[^>]*>", RegexOption.IGNORE_CASE)
            .findAll(opfXml)
            .mapNotNull { attrValue(it.value, "idref") }
            .toList()

        val tocLabels = buildTocLabels(entries, manifest)
        val chapters = mutableListOf<ParsedChapter>()

        fun addChapter(title: String, lines: List<String>) {
            val paragraphs = TxtImporter.stripLeadingHeading(title, lines)
            if (paragraphs.isEmpty()) return
            val words = countWords(paragraphs)
            if (words < 10 && chapters.isNotEmpty()) return
            chapters.add(ParsedChapter(title.trim().ifBlank { "Chương ${chapters.size + 1}" }, paragraphs, words))
        }

        for (idref in spineIds) {
            val item = manifest[idref] ?: continue
            val isHtml = item.mediaType.contains("html", true) || item.href.matches(Regex(".*\\.x?html?$", RegexOption.IGNORE_CASE))
            if (!isHtml) continue
            if (isExcludedItem(item)) continue
            val html = entries.entries.firstOrNull { it.key.equals(item.resolvedPath, true) }?.value?.toString(Charsets.UTF_8) ?: continue
            val page = htmlToPage(html)
            if (page.lines.isEmpty() || page.isTocLike) continue
            val label = tocLabels[item.resolvedPath.lowercase(Locale.ROOT)] ?: page.headingTitle ?: page.headTitle
            val headingIndices = page.lines.withIndex()
                .filter { (_, line) -> TxtImporter.isChapterHeading(line) }
                .map { it.index }
            if (headingIndices.isNotEmpty()) {
                for ((idx, start) in headingIndices.withIndex()) {
                    val end = headingIndices.getOrNull(idx + 1) ?: page.lines.size
                    val heading = page.lines[start]
                    val body = page.lines.subList(start + 1, end)
                    addChapter(heading, body)
                }
            } else {
                val heading = label?.trim()?.takeIf { it.isNotBlank() }
                    ?: "Chương ${chapters.size + 1}"
                addChapter(heading, page.lines)
            }
        }

        if (chapters.isEmpty()) {
            val allText = entries.values.filter { it.isNotEmpty() }.joinToString("\n") { it.toString(Charsets.UTF_8) }
            val cleaned = stripHtml(allText)
            return TxtImporter.parse(cleaned, metaTitle ?: fallbackTitle).copy(
                title = metaTitle?.ifBlank { fallbackTitle } ?: fallbackTitle,
                author = metaCreator.orEmpty(),
                description = metaDescription
            )
        }

        return ParsedBook(
            title = metaTitle?.trim()?.ifBlank { fallbackTitle } ?: fallbackTitle,
            author = metaCreator?.trim().orEmpty(),
            description = metaDescription.trim(),
            chapters = chapters
        )
    }

    private fun isExcludedItem(item: ManifestItem): Boolean {
        if (item.properties.split(' ').any { it.equals("nav", true) }) return true
        val stem = item.href.substringBefore('#').substringBefore('?').substringAfterLast('/').substringBeforeLast('.')
        if (Regex("^(ch|chap|chapter|chuong|hoi|tiet|c)[-_]?\\d+$", RegexOption.IGNORE_CASE).matches(stem)) return false
        if (excludedTokenRegex.containsMatchIn(stem)) return true
        return false
    }

    private fun buildTocLabels(entries: Map<String, ByteArray>, manifest: Map<String, ManifestItem>): Map<String, String> {
        val labels = mutableMapOf<String, String>()
        val navItem = manifest.values.firstOrNull { it.properties.split(' ').any { p -> p.equals("nav", true) } }
        if (navItem != null) {
            val navHtml = entries.entries.firstOrNull { it.key.equals(navItem.resolvedPath, true) }?.value?.toString(Charsets.UTF_8)
            if (navHtml != null) {
                val navDir = navItem.resolvedPath.substringBeforeLast('/', "")
                val scope = Regex("<nav\\b[^>]*>([\\s\\S]*?)</nav>", RegexOption.IGNORE_CASE).find(navHtml)?.groupValues?.getOrNull(1) ?: navHtml
                Regex("<a\\b[^>]*\\bhref\\s*=\\s*[\"']([^\"']+)[\"'][^>]*>([\\s\\S]*?)</a>", RegexOption.IGNORE_CASE).findAll(scope).forEach { m ->
                    val href = m.groupValues[1].trim()
                    if (href.startsWith("http", true) || href.startsWith("mailto:", true) || href.startsWith("#")) return@forEach
                    val label = cleanInlineText(m.groupValues[2])
                    if (label.isBlank()) return@forEach
                    val resolved = resolveZipPath(navDir, href)
                    labels[resolved.lowercase(Locale.ROOT)] = label
                }
            }
        }
        val ncxItem = manifest.values.firstOrNull { it.mediaType.equals("application/x-dtbncx+xml", true) || it.id.equals("ncx", true) }
        if (ncxItem != null) {
            val ncxXml = entries.entries.firstOrNull { it.key.equals(ncxItem.resolvedPath, true) }?.value?.toString(Charsets.UTF_8)
            if (ncxXml != null) {
                val ncxDir = ncxItem.resolvedPath.substringBeforeLast('/', "")
                val navPointRegex = Regex("<navPoint\\b[^>]*>[\\s\\S]*?<text\\b[^>]*>([\\s\\S]*?)</text>[\\s\\S]*?<content\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
                navPointRegex.findAll(ncxXml).forEach { m ->
                    val label = cleanInlineText(m.groupValues[1])
                    val src = m.groupValues[2].trim()
                    if (label.isNotBlank() && src.isNotBlank()) {
                        val resolved = resolveZipPath(ncxDir, src)
                        labels.putIfAbsent(resolved.lowercase(Locale.ROOT), label)
                    }
                }
            }
        }
        return labels
    }

    private data class HtmlPage(
        val headingTitle: String?,
        val headTitle: String?,
        val lines: List<String>,
        val isTocLike: Boolean
    )

    private fun htmlToPage(html: String): HtmlPage {
        val headTitle = Regex("<title[^>]*>([\\s\\S]*?)</title>", RegexOption.IGNORE_CASE)
            .find(html)?.groupValues?.getOrNull(1)?.let { cleanInlineText(it) }
        val bodyMatch = Regex("<body\\b[^>]*>([\\s\\S]*?)</body>", RegexOption.IGNORE_CASE).find(html)
        val bodyHtml = bodyMatch?.groupValues?.getOrNull(1) ?: html
        val isTocLike = Regex("<nav\\b[^>]*\\b(?:epub:)?type\\s*=\\s*[\"'][^\"']*toc[^\"']*[\"']", RegexOption.IGNORE_CASE).containsMatchIn(bodyHtml) ||
            Regex("<nav\\b[^>]*\\brole\\s*=\\s*[\"'][^\"']*doc-toc[^\"']*[\"']", RegexOption.IGNORE_CASE).containsMatchIn(bodyHtml) ||
            Regex("<a\\b", RegexOption.IGNORE_CASE).findAll(bodyHtml).take(16).count() >= 12

        val headings = mutableListOf<String>()
        Regex("<h([1-6])\\b[^>]*>([\\s\\S]*?)</h\\1>", RegexOption.IGNORE_CASE).findAll(bodyHtml).forEach { m ->
            if (headings.size < 2) {
                val text = cleanInlineText(m.groupValues[2])
                if (text.isNotBlank()) headings.add(text)
            }
        }
        var headingTitle: String? = headings.firstOrNull()
        if (headingTitle != null && headings.size > 1 && TxtImporter.isChapterHeading(headingTitle)) {
            val second = headings[1]
            if (second.length <= 120 && !TxtImporter.isChapterHeading(second)) {
                headingTitle = "${headingTitle.trimEnd(':', '：', '-', '–', '—', '·')}: $second"
            }
        }

        val cleaned = bodyHtml
            .replace(Regex("<script\\b[\\s\\S]*?</script>", RegexOption.IGNORE_CASE), "")
            .replace(Regex("<style\\b[\\s\\S]*?</style>", RegexOption.IGNORE_CASE), "")
            .replace(Regex("<(?:br|hr)\\b[^>]*>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("</(?:p|div|h[1-6]|li|blockquote|section|article|tr|td|th)>", RegexOption.IGNORE_CASE), "\n")
        val plain = decodeHtmlEntities(cleaned.replace(Regex("<[^>]+>"), " "))
        val lines = plain.split('\n')
            .map { it.replace(Regex("[\\u00A0\\s]+"), " ").trim() }
            .filter { it.isNotEmpty() }

        return HtmlPage(headingTitle, headTitle, lines, isTocLike)
    }

    private fun cleanInlineText(html: String): String {
        return decodeHtmlEntities(html.replace(Regex("<[^>]+>"), " "))
            .replace(Regex("[\\u00A0\\s]+"), " ")
            .trim()
    }

    private fun stripHtml(html: String): String {
        val withBreaks = html
            .replace(Regex("</(?:p|div|h[1-6]|li|br)>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("<[^>]+>"), " ")
        return decodeHtmlEntities(withBreaks)
            .split('\n')
            .map { it.replace(Regex("[\\u00A0\\s]+"), " ").trim() }
            .filter { it.isNotEmpty() }
            .joinToString("\n")
    }

    private fun extractTagText(xml: String, tagName: String): String? {
        val localName = Regex.escape(tagName.substringAfter(':'))
        val regex = Regex("<(?:[a-z0-9_-]+:)?$localName(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-z0-9_-]+:)?$localName>", RegexOption.IGNORE_CASE)
        val match = regex.find(xml) ?: return null
        return cleanInlineText(match.groupValues[1])
    }

    private fun attrValue(tag: String, attrName: String): String? {
        val regex = Regex("\\b${Regex.escape(attrName)}\\s*=\\s*[\"']([^\"']*)[\"']", RegexOption.IGNORE_CASE)
        return regex.find(tag)?.groupValues?.getOrNull(1)
    }

    private fun resolveZipPath(baseDir: String, href: String): String {
        val cleanHref = href.substringBefore('#').substringBefore('?').trim()
        val decoded = try {
            URLDecoder.decode(cleanHref.replace("+", "%2B"), "UTF-8")
        } catch (_: Exception) {
            cleanHref
        }
        val combined = if (decoded.startsWith("/")) decoded.removePrefix("/") else if (baseDir.isBlank()) decoded else "$baseDir/$decoded"
        val parts = ArrayDeque<String>()
        for (segment in combined.replace('\\', '/').split('/')) {
            when (segment) {
                "", "." -> Unit
                ".." -> if (parts.isNotEmpty()) parts.removeLast()
                else -> parts.addLast(segment)
            }
        }
        return parts.joinToString("/")
    }

    private fun readZipEntries(bytes: ByteArray): LinkedHashMap<String, ByteArray> {
        val result = linkedMapOf<String, ByteArray>()
        var total = 0L
        ZipInputStream(ByteArrayInputStream(bytes)).use { zis ->
            var entry = zis.nextEntry
            val buffer = ByteArray(16 * 1024)
            while (entry != null) {
                val name = entry.name.replace('\\', '/').removePrefix("./")
                if (!entry.isDirectory && name.isNotBlank()) {
                    val out = ByteArrayOutputStream()
                    var entryBytes = 0L
                    while (true) {
                        val read = zis.read(buffer)
                        if (read <= 0) break
                        entryBytes += read
                        total += read
                        if (entryBytes > 24L * 1024 * 1024 || total > 120L * 1024 * 1024) {
                            throw IllegalArgumentException("Tệp EPUB quá lớn để nhập.")
                        }
                        out.write(buffer, 0, read)
                    }
                    result[name] = out.toByteArray()
                }
                zis.closeEntry()
                entry = zis.nextEntry
            }
        }
        return result
    }

    fun decodeHtmlEntities(input: String): String {
        var text = input
            .replace("&nbsp;", " ", ignoreCase = true)
            .replace("&amp;", "&", ignoreCase = true)
            .replace("&lt;", "<", ignoreCase = true)
            .replace("&gt;", ">", ignoreCase = true)
            .replace("&quot;", "\"", ignoreCase = true)
            .replace("&apos;", "'", ignoreCase = true)
            .replace("&#39;", "'")
            .replace("&hellip;", "…", ignoreCase = true)
            .replace("&mdash;", "—", ignoreCase = true)
            .replace("&ndash;", "–", ignoreCase = true)
            .replace("&ldquo;", "“", ignoreCase = true)
            .replace("&rdquo;", "”", ignoreCase = true)
            .replace("&lsquo;", "‘", ignoreCase = true)
            .replace("&rsquo;", "’", ignoreCase = true)
            .replace("&laquo;", "«", ignoreCase = true)
            .replace("&raquo;", "»", ignoreCase = true)
            .replace("&bull;", "•", ignoreCase = true)
            .replace("&middot;", "·", ignoreCase = true)
        text = Regex("&#x([0-9a-fA-F]+);").replace(text) { match ->
            try {
                String(Character.toChars(match.groupValues[1].toInt(16)))
            } catch (_: Exception) {
                match.value
            }
        }
        text = Regex("&#(\\d+);").replace(text) { match ->
            try {
                String(Character.toChars(match.groupValues[1].toInt()))
            } catch (_: Exception) {
                match.value
            }
        }
        return text
    }
}

fun decodeTextBytes(bytes: ByteArray): String {
    if (bytes.size >= 3 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte() && bytes[2] == 0xBF.toByte()) {
        return String(bytes, 3, bytes.size - 3, Charsets.UTF_8)
    }
    if (bytes.size >= 2 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xFE.toByte()) {
        return String(bytes, 2, bytes.size - 2, Charsets.UTF_16LE)
    }
    if (bytes.size >= 2 && bytes[0] == 0xFE.toByte() && bytes[1] == 0xFF.toByte()) {
        return String(bytes, 2, bytes.size - 2, Charsets.UTF_16BE)
    }
    return bytes.toString(Charsets.UTF_8)
}

fun parseBookBytes(bytes: ByteArray, fileName: String): ParsedBook {
    val baseName = fileName.substringBeforeLast('.').ifBlank { "Truyện mới nhập" }
    val lower = fileName.lowercase(Locale.ROOT)
    val isZipMagic = bytes.size >= 4 && bytes[0] == 'P'.code.toByte() && bytes[1] == 'K'.code.toByte()
    val isEpub = lower.endsWith(".epub") || lower.endsWith(".epub.zip") || (isZipMagic && !lower.endsWith(".json"))
    return if (isEpub) {
        EpubImporter.parse(bytes, baseName)
    } else {
        TxtImporter.parse(decodeTextBytes(bytes), baseName)
    }
}

fun readLimitedBytes(input: InputStream, maxBytes: Int = 40 * 1024 * 1024): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(16 * 1024)
    var total = 0
    while (true) {
        val read = input.read(buffer)
        if (read <= 0) break
        total += read
        if (total > maxBytes) throw IllegalArgumentException("Tệp quá lớn để nhập.")
        out.write(buffer, 0, read)
    }
    return out.toByteArray()
}
