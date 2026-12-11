import Foundation

public enum WebScraperError: LocalizedError, Sendable {
    case invalidURL
    case missingSourceURL
    case networkFailure(String)
    case httpStatus(Int)
    case emptyContent

    public var errorDescription: String? {
        switch self {
        case .invalidURL:
            return "Liên kết web không hợp lệ (chỉ hỗ trợ http/https)."
        case .missingSourceURL:
            return "Truyện này chưa có liên kết nguồn web để kiểm tra chương mới."
        case .networkFailure(let detail):
            return "Không thể tải trang web: \(detail)"
        case .httpStatus(let code):
            return "Máy chủ web trả về mã lỗi HTTP \(code)."
        case .emptyContent:
            return "Không trích xuất được nội dung truyện từ trang web này."
        }
    }
}

public final class WebNovelScraper: WebNovelScraping {
    private let urlSession: URLSession
    private let maxConcurrentRequests: Int
    private let maxTOCPagesToFetch: Int

    public init(
        urlSession: URLSession = .shared,
        maxConcurrentRequests: Int = 3,
        maxTOCPagesToFetch: Int = 30
    ) {
        self.urlSession = urlSession
        self.maxConcurrentRequests = max(1, maxConcurrentRequests)
        self.maxTOCPagesToFetch = max(1, maxTOCPagesToFetch)
    }

    public func previewNovel(from url: URL) async throws -> WebNovelPreview {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
            throw WebScraperError.invalidURL
        }

        let html = try await fetchHTML(from: url)
        let title = extractNovelTitle(from: html, url: url)
        let author = extractAuthor(from: html)
        let description = extractDescription(from: html)
        let coverURL = extractCoverURL(from: html, baseURL: url)

        var collectedLinks = extractChapterLinks(from: html, baseURL: url)
        let pageURLs = extractPaginationURLs(from: html, baseURL: url)

        if !collectedLinks.isEmpty && !pageURLs.isEmpty {
            let limitedPages = Array(pageURLs.prefix(maxTOCPagesToFetch - 1))
            var seenURLs = Set(collectedLinks.map(\.url))

            for pageURL in limitedPages {
                if let pageHTML = try? await fetchHTML(from: pageURL) {
                    let pageLinks = extractChapterLinks(from: pageHTML, baseURL: pageURL)
                    for link in pageLinks where seenURLs.insert(link.url).inserted {
                        collectedLinks.append(link)
                    }
                }
            }
        }

        if collectedLinks.count >= 2 {
            let indexed = collectedLinks.enumerated().map { offset, raw in
                WebChapterLink(
                    id: raw.url,
                    index: offset + 1,
                    title: raw.title,
                    url: raw.url
                )
            }
            return WebNovelPreview(
                sourceURL: url.absoluteString,
                title: title,
                author: author,
                description: description,
                coverURL: coverURL,
                chapters: indexed,
                isSingleChapter: false
            )
        }

        // Single-chapter page fallback
        let chapterTitle = extractChapterHeading(from: html) ?? title
        return WebNovelPreview(
            sourceURL: url.absoluteString,
            title: title,
            author: author,
            description: description,
            coverURL: coverURL,
            chapters: [
                WebChapterLink(
                    id: url.absoluteString,
                    index: 1,
                    title: chapterTitle,
                    url: url.absoluteString
                )
            ],
            isSingleChapter: true
        )
    }

    public func fetchChapters(
        from preview: WebNovelPreview,
        range: ClosedRange<Int>? = nil,
        onProgress: (@Sendable (Int, Int) -> Void)? = nil
    ) async throws -> ParsedImportResult {
        let selectedLinks: [WebChapterLink]
        if let range {
            selectedLinks = preview.chapters.filter { range.contains($0.index) }
        } else {
            selectedLinks = preview.chapters
        }

        guard !selectedLinks.isEmpty else {
            throw WebScraperError.emptyContent
        }

        let total = selectedLinks.count
        var resultsByOffset: [Int: (chapter: ParsedChapterInput, removedSpam: Int)] = [:]
        var completed = 0

        let concurrency = maxConcurrentRequests
        let session = urlSession

        try await withThrowingTaskGroup(of: (Int, ParsedChapterInput?, Int).self) { group in
            var nextIndex = 0

            func enqueueNext() {
                guard nextIndex < selectedLinks.count else { return }
                let offset = nextIndex
                let link = selectedLinks[offset]
                nextIndex += 1
                group.addTask {
                    guard let chapterURL = URL(string: link.url) else {
                        return (offset, nil, 0)
                    }
                    let html = try await Self.fetchHTML(from: chapterURL, using: session)
                    let extracted = Self.parseChapterHTML(
                        html,
                        fallbackTitle: link.title,
                        index: offset + 1
                    )
                    return (offset, extracted.chapter, extracted.removedSpam)
                }
            }

            for _ in 0..<min(concurrency, selectedLinks.count) {
                enqueueNext()
            }

            while let (offset, chapter, removedSpam) = try await group.next() {
                completed += 1
                onProgress?(completed, total)
                if let chapter {
                    resultsByOffset[offset] = (chapter, removedSpam)
                }
                enqueueNext()
            }
        }

        var orderedChapters: [ParsedChapterInput] = []
        var totalRemovedSpam = 0
        for offset in 0..<selectedLinks.count {
            if let entry = resultsByOffset[offset] {
                var chapter = entry.chapter
                chapter.index = orderedChapters.count + 1
                orderedChapters.append(chapter)
                totalRemovedSpam += entry.removedSpam
            }
        }

        guard !orderedChapters.isEmpty else {
            throw WebScraperError.emptyContent
        }

        return ParsedImportResult(
            suggestedTitle: preview.title.isEmpty ? "Truyện Web" : preview.title,
            suggestedAuthor: preview.author.isEmpty ? nil : preview.author,
            suggestedDescription: preview.description.isEmpty ? nil : preview.description,
            suggestedCoverUrl: preview.coverURL,
            chapters: orderedChapters,
            removedSpamLines: totalRemovedSpam,
            sourceType: .txt
        )
    }

    public func checkNewChapters(
        for novel: NovelDTO,
        existingChapterCount: Int
    ) async throws -> [ParsedChapterInput] {
        guard let rawSource = novel.sourceURL?.trimmingCharacters(in: .whitespacesAndNewlines),
              !rawSource.isEmpty,
              let url = URL(string: rawSource) else {
            throw WebScraperError.missingSourceURL
        }

        let preview = try await previewNovel(from: url)
        let newLinks = preview.chapters.filter { $0.index > existingChapterCount }
        guard !newLinks.isEmpty else {
            return []
        }

        let newPreview = WebNovelPreview(
            sourceURL: preview.sourceURL,
            title: preview.title,
            author: preview.author,
            description: preview.description,
            coverURL: preview.coverURL,
            chapters: newLinks,
            isSingleChapter: false
        )

        let parsed = try await fetchChapters(from: newPreview, range: nil, onProgress: nil)
        return parsed.chapters.enumerated().map { offset, ch in
            ParsedChapterInput(
                index: existingChapterCount + offset + 1,
                title: ch.title,
                paragraphs: ch.paragraphs,
                wordCount: ch.wordCount
            )
        }
    }

    // MARK: - Networking

    private func fetchHTML(from url: URL) async throws -> String {
        try await Self.fetchHTML(from: url, using: urlSession)
    }

    private static func fetchHTML(from url: URL, using session: URLSession) async throws -> String {
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
            forHTTPHeaderField: "User-Agent"
        )
        request.setValue("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", forHTTPHeaderField: "Accept")
        request.setValue("vi-VN,vi;q=0.9,en;q=0.8", forHTTPHeaderField: "Accept-Language")

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw WebScraperError.networkFailure(error.localizedDescription)
        }

        if let httpResponse = response as? HTTPURLResponse,
           !(200...299).contains(httpResponse.statusCode) {
            throw WebScraperError.httpStatus(httpResponse.statusCode)
        }

        return try TXTNovelImporter().decodeTextData(data)
    }

    // MARK: - Metadata Extraction

    private func extractNovelTitle(from html: String, url: URL) -> String {
        let candidates = [
            firstCapture(#"<h1\b[^>]*>([\s\S]*?)<\/h1>"#, in: html),
            firstCapture(#"<h3\b[^>]*class=["'][^"']*\btitle\b[^"']*["'][^>]*>([\s\S]*?)<\/h3>"#, in: html),
            extractMetaContent(html, attr: "property", value: "og:title"),
            firstCapture(#"<title[^>]*>([\s\S]*?)<\/title>"#, in: html),
        ]

        for raw in candidates.compactMap({ $0 }) {
            let cleaned = collapseWhitespace(stripTagsAndDecodeEntities(raw))
                .replacingOccurrences(of: #"\s*[-|–—]\s*(?:Truyện Full|Mê Truyện Chữ|Tàng Thư Viện|Wikidich|Đọc Truyện).*$"#, with: "", options: [.regularExpression, .caseInsensitive])
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleaned.isEmpty {
                return cleaned
            }
        }

        return url.host ?? "Truyện Web"
    }

    private func extractAuthor(from html: String) -> String {
        let patterns = [
            #"<a\b[^>]*itemprop=["']author["'][^>]*>([\s\S]*?)<\/a>"#,
            #"<(?:span|div|a|p)\b[^>]*class=["'][^"']*\bauthor\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div|a|p)>"#,
            #"Tác\s*giả\s*[:：]\s*(?:<[^>]+>)*([^<\n]+)"#,
        ]
        for pattern in patterns {
            if let match = firstCapture(pattern, in: html) {
                let cleaned = collapseWhitespace(stripTagsAndDecodeEntities(match))
                if !cleaned.isEmpty && cleaned.count <= 80 {
                    return cleaned
                }
            }
        }
        return ""
    }

    private func extractDescription(from html: String) -> String {
        let candidates = [
            firstCapture(#"<div\b[^>]*class=["'][^"']*\bdesc-text\b[^"']*["'][^>]*>([\s\S]*?)<\/div>"#, in: html),
            firstCapture(#"<div\b[^>]*itemprop=["']description["'][^>]*>([\s\S]*?)<\/div>"#, in: html),
            extractMetaContent(html, attr: "property", value: "og:description"),
            extractMetaContent(html, attr: "name", value: "description"),
        ]
        for raw in candidates.compactMap({ $0 }) {
            let cleaned = collapseWhitespace(stripTagsAndDecodeEntities(raw))
            if cleaned.count >= 20 {
                return cleaned
            }
        }
        return ""
    }

    private func extractCoverURL(from html: String, baseURL: URL) -> String? {
        let candidates = [
            firstCapture(#"<div\b[^>]*class=["'][^"']*\bbook\b[^"']*["'][^>]*>[\s\S]*?<img\b[^>]*\bsrc=["']([^"']+)["']"#, in: html),
            extractMetaContent(html, attr: "property", value: "og:image"),
            firstCapture(#"<img\b[^>]*itemprop=["']image["'][^>]*\bsrc=["']([^"']+)["']"#, in: html),
        ]
        for raw in candidates.compactMap({ $0 }) {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if let resolved = URL(string: trimmed, relativeTo: baseURL)?.absoluteString,
               resolved.lowercased().hasPrefix("http") {
                return resolved
            }
        }
        return nil
    }

    private func extractChapterHeading(from html: String) -> String? {
        let patterns = [
            #"<a\b[^>]*class=["'][^"']*\bchapter-title\b[^"']*["'][^>]*>([\s\S]*?)<\/a>"#,
            #"<h[12]\b[^>]*class=["'][^"']*\b(?:chapter-title|nh-read__title)\b[^"']*["'][^>]*>([\s\S]*?)<\/h[12]>"#,
            #"<h1\b[^>]*>([\s\S]*?)<\/h1>"#,
            #"<h2\b[^>]*>([\s\S]*?)<\/h2>"#,
        ]
        for pattern in patterns {
            if let match = firstCapture(pattern, in: html) {
                let cleaned = collapseWhitespace(stripTagsAndDecodeEntities(match))
                if !cleaned.isEmpty {
                    return cleaned
                }
            }
        }
        return nil
    }

    // MARK: - TOC & Pagination Extraction

    private struct RawLink {
        let title: String
        let url: String
    }

    private func extractChapterLinks(from html: String, baseURL: URL) -> [RawLink] {
        // Prefer dedicated TOC container when present (TruyenFull / TangThuVien / Wikidich / Metruyenchu)
        let tocContainers = [
            #"<ul\b[^>]*class=["'][^"']*\blist-chapter\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>"#,
            #"<div\b[^>]*id=["']list-chapter["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>"#,
            #"<div\b[^>]*class=["'][^"']*\b(?:chapter-list|list-chap|chapters)\b[^"']*["'][^>]*>([\s\S]*?)<\/div>"#,
        ]

        var scopeHTML = html
        for pattern in tocContainers {
            let matches = allCaptures(pattern, in: html)
            if !matches.isEmpty {
                scopeHTML = matches.joined(separator: "\n")
                break
            }
        }

        let usingDedicatedContainer = (scopeHTML.count != html.count)
        let anchorPattern = #"<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>"#
        guard let regex = try? NSRegularExpression(pattern: anchorPattern, options: [.caseInsensitive]) else {
            return []
        }

        let range = NSRange(scopeHTML.startIndex..<scopeHTML.endIndex, in: scopeHTML)
        var seen = Set<String>()
        var links: [RawLink] = []

        for match in regex.matches(in: scopeHTML, options: [], range: range) {
            guard let hrefRange = Range(match.range(at: 1), in: scopeHTML),
                  let textRange = Range(match.range(at: 2), in: scopeHTML) else { continue }

            let rawHref = decodeEntities(String(scopeHTML[hrefRange])).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !rawHref.isEmpty,
                  !rawHref.hasPrefix("#"),
                  !rawHref.lowercased().hasPrefix("javascript:") else { continue }

            guard let resolvedURL = URL(string: rawHref, relativeTo: baseURL)?.absoluteURL else { continue }
            guard resolvedURL.host == baseURL.host else { continue }

            let absString = resolvedURL.absoluteString
            if absString == baseURL.absoluteString { continue }

            let title = collapseWhitespace(stripTagsAndDecodeEntities(String(scopeHTML[textRange])))
            guard !title.isEmpty, title.count <= 160 else { continue }

            let lowerPath = resolvedURL.path.lowercased()
            let looksLikeChapterURL =
                lowerPath.contains("chuong-") ||
                lowerPath.contains("chapter-") ||
                lowerPath.contains("/chuong/") ||
                lowerPath.contains("/doc-truyen/")
            let looksLikeChapterTitle = VietnameseSpamStripper.matches(
                VietnameseSpamStripper.chapterHeadingRegex,
                in: title
            )

            if usingDedicatedContainer || looksLikeChapterURL || looksLikeChapterTitle {
                if seen.insert(absString).inserted {
                    links.append(RawLink(title: title, url: absString))
                }
            }
        }

        return links
    }

    private func extractPaginationURLs(from html: String, baseURL: URL) -> [URL] {
        guard let paginationBlock = firstCapture(
            #"<ul\b[^>]*class=["'][^"']*\bpagination\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>"#,
            in: html
        ) else {
            return []
        }

        guard let regex = try? NSRegularExpression(
            pattern: #"<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>"#,
            options: [.caseInsensitive]
        ) else {
            return []
        }

        var seen = Set<String>([baseURL.absoluteString])
        var pages: [URL] = []
        let range = NSRange(paginationBlock.startIndex..<paginationBlock.endIndex, in: paginationBlock)
        for match in regex.matches(in: paginationBlock, options: [], range: range) {
            guard let hrefRange = Range(match.range(at: 1), in: paginationBlock) else { continue }
            let rawHref = decodeEntities(String(paginationBlock[hrefRange])).trimmingCharacters(in: .whitespacesAndNewlines)
            guard let resolved = URL(string: rawHref, relativeTo: baseURL)?.absoluteURL,
                  resolved.host == baseURL.host else { continue }
            let abs = resolved.absoluteString
            if seen.insert(abs).inserted {
                pages.append(resolved)
            }
        }
        return pages
    }

    // MARK: - Chapter Body Extraction

    public static func parseChapterHTML(
        _ html: String,
        fallbackTitle: String,
        index: Int
    ) -> (chapter: ParsedChapterInput?, removedSpam: Int) {
        let bodyHTML = extractBestContentBlock(from: html)

        let headingTitle = firstCaptureStatic(#"<h[12]\b[^>]*>([\s\S]*?)<\/h[12]>"#, in: html)
            .map { collapseWhitespaceStatic(stripTagsAndDecodeEntitiesStatic($0)) }
            .flatMap { $0.isEmpty ? nil : $0 }

        let resolvedTitle = fallbackTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? (headingTitle ?? "Chương \(index)")
            : fallbackTitle.trimmingCharacters(in: .whitespacesAndNewlines)

        let sanitizedHTML = bodyHTML
            .replacingOccurrences(of: #"<script[\s\S]*?<\/script>"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"<style[\s\S]*?<\/style>"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"<noscript[\s\S]*?<\/noscript>"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"<(?:br|hr)\s*\/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(
                of: #"<\/(?:p|div|h[1-6]|li|blockquote|section|article)>"#,
                with: "\n",
                options: [.regularExpression, .caseInsensitive]
            )

        let plainText = decodeEntitiesStatic(
            sanitizedHTML.replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
        )

        let rawLines = plainText
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { collapseWhitespaceStatic(String($0)) }

        let stripResult = VietnameseSpamStripper.stripSpamLines(rawLines)
        let rawParagraphs = VietnameseSpamStripper.splitParagraphs(stripResult.cleaned)
        let paragraphs = VietnameseSpamStripper.stripDuplicateChapterTitle(
            resolvedTitle,
            paragraphs: rawParagraphs
        )

        guard !paragraphs.isEmpty else {
            return (nil, stripResult.removedCount)
        }

        let chapter = ParsedChapterInput(
            index: index,
            title: resolvedTitle,
            paragraphs: paragraphs,
            wordCount: VietnameseSpamStripper.countWords(paragraphs)
        )
        return (chapter, stripResult.removedCount)
    }

    private static func extractBestContentBlock(from html: String) -> String {
        let selectors = [
            #"<div\b[^>]*id=["']chapter-c["'][^>]*>([\s\S]*?)<\/div>"#,
            #"<div\b[^>]*class=["'][^"']*\bchapter-c\b[^"']*["'][^>]*>([\s\S]*?)<\/div>"#,
            #"<div\b[^>]*id=["']chapter-content["'][^>]*>([\s\S]*?)<\/div>"#,
            #"<div\b[^>]*class=["'][^"']*\bchapter-content\b[^"']*["'][^>]*>([\s\S]*?)<\/div>"#,
            #"<div\b[^>]*class=["'][^"']*\bnh-read__content\b[^"']*["'][^>]*>([\s\S]*?)<\/div>"#,
            #"<div\b[^>]*class=["'][^"']*\bbox-chap\b[^"']*["'][^>]*>([\s\S]*?)<\/div>"#,
            #"<div\b[^>]*id=["']bookContentBody["'][^>]*>([\s\S]*?)<\/div>"#,
            #"<article\b[^>]*>([\s\S]*?)<\/article>"#,
            #"<main\b[^>]*>([\s\S]*?)<\/main>"#,
            #"<body\b[^>]*>([\s\S]*?)<\/body>"#,
        ]

        var bestBlock: String?
        var bestScore = 0

        for pattern in selectors {
            for candidate in allCapturesStatic(pattern, in: html) {
                let text = stripTagsAndDecodeEntitiesStatic(candidate)
                let score = text.count
                if score > bestScore && score >= 40 {
                    bestScore = score
                    bestBlock = candidate
                }
            }
            if bestScore >= 120 {
                break
            }
        }

        return bestBlock ?? html
    }

    // MARK: - String & Regex Helpers

    private func extractMetaContent(_ html: String, attr: String, value: String) -> String? {
        let p1 = "<meta\\b[^>]*\\b\(attr)=[\"']\(value)[\"'][^>]*\\bcontent=[\"']([^\"']+)[\"']"
        let p2 = "<meta\\b[^>]*\\bcontent=[\"']([^\"']+)[\"'][^>]*\\b\(attr)=[\"']\(value)[\"']"
        return firstCapture(p1, in: html) ?? firstCapture(p2, in: html)
    }

    private func firstCapture(_ pattern: String, in text: String) -> String? {
        Self.firstCaptureStatic(pattern, in: text)
    }

    private func allCaptures(_ pattern: String, in text: String) -> [String] {
        Self.allCapturesStatic(pattern, in: text)
    }

    private func stripTagsAndDecodeEntities(_ text: String) -> String {
        Self.stripTagsAndDecodeEntitiesStatic(text)
    }

    private func decodeEntities(_ text: String) -> String {
        Self.decodeEntitiesStatic(text)
    }

    private func collapseWhitespace(_ text: String) -> String {
        Self.collapseWhitespaceStatic(text)
    }

    private static func firstCaptureStatic(_ pattern: String, in text: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return nil
        }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        guard let match = regex.firstMatch(in: text, options: [], range: range),
              let captureRange = Range(match.range(at: 1), in: text) else {
            return nil
        }
        return String(text[captureRange])
    }

    private static func allCapturesStatic(_ pattern: String, in text: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return []
        }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return regex.matches(in: text, options: [], range: range).compactMap { match in
            guard let r = Range(match.range(at: 1), in: text) else { return nil }
            return String(text[r])
        }
    }

    private static func stripTagsAndDecodeEntitiesStatic(_ text: String) -> String {
        decodeEntitiesStatic(
            text.replacingOccurrences(of: #"<[^>]+>"#, with: " ", options: .regularExpression)
        )
    }

    private static func collapseWhitespaceStatic(_ text: String) -> String {
        text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func decodeEntitiesStatic(_ text: String) -> String {
        var output = text
            .replacingOccurrences(of: "&nbsp;", with: " ", options: .caseInsensitive)
            .replacingOccurrences(of: "&amp;", with: "&", options: .caseInsensitive)
            .replacingOccurrences(of: "&lt;", with: "<", options: .caseInsensitive)
            .replacingOccurrences(of: "&gt;", with: ">", options: .caseInsensitive)
            .replacingOccurrences(of: "&quot;", with: "\"", options: .caseInsensitive)
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&apos;", with: "'", options: .caseInsensitive)
            .replacingOccurrences(of: "&mdash;", with: "—", options: .caseInsensitive)
            .replacingOccurrences(of: "&ndash;", with: "–", options: .caseInsensitive)
            .replacingOccurrences(of: "&ldquo;", with: "“", options: .caseInsensitive)
            .replacingOccurrences(of: "&rdquo;", with: "”", options: .caseInsensitive)
            .replacingOccurrences(of: "&lsquo;", with: "‘", options: .caseInsensitive)
            .replacingOccurrences(of: "&rsquo;", with: "’", options: .caseInsensitive)
            .replacingOccurrences(of: "&hellip;", with: "…", options: .caseInsensitive)

        if let decRegex = try? NSRegularExpression(pattern: #"&#(\d+);"#) {
            let matches = decRegex.matches(
                in: output,
                options: [],
                range: NSRange(output.startIndex..<output.endIndex, in: output)
            ).reversed()
            for match in matches {
                guard let fullRange = Range(match.range(at: 0), in: output),
                      let numRange = Range(match.range(at: 1), in: output),
                      let code = UInt32(output[numRange]),
                      let scalar = UnicodeScalar(code) else { continue }
                output.replaceSubrange(fullRange, with: String(scalar))
            }
        }

        if let hexRegex = try? NSRegularExpression(pattern: #"&#x([0-9a-f]+);"#, options: [.caseInsensitive]) {
            let matches = hexRegex.matches(
                in: output,
                options: [],
                range: NSRange(output.startIndex..<output.endIndex, in: output)
            ).reversed()
            for match in matches {
                guard let fullRange = Range(match.range(at: 0), in: output),
                      let hexRange = Range(match.range(at: 1), in: output),
                      let code = UInt32(output[hexRange], radix: 16),
                      let scalar = UnicodeScalar(code) else { continue }
                output.replaceSubrange(fullRange, with: String(scalar))
            }
        }

        return output
    }
}
