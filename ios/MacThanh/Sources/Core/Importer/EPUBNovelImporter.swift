import Foundation
import ZIPFoundation

public struct EPUBNovelImporter: Sendable {
    private static let excludedGuideTypes: Set<String> = [
        "cover",
        "toc",
        "title-page",
        "titlepage",
        "copyright-page",
        "copyright",
        "colophon",
        "dedication",
        "acknowledgements",
        "acknowledgments",
        "preface",
        "foreword",
        "bibliography",
        "index",
        "glossary",
        "loi",
        "lot",
        "epigraph",
        "notes",
    ]

    private static let explicitChapterStemRegex = compile(
        #"(?:^|-)(?:ch|chap|chapter|chuong|hoi|tiet|c)-?\d+(?:$|-)"#
    )

    private static let excludedFilenameTokenRegex = compile(
        #"(?:^|[-0-9])(cover|bia|titlepage|title-page|title|toc|nav|mucluc|muc-luc|contents|table-of-contents|copyright|ban-quyen|banquyen|colophon|info|bookinfo|book-info|thongtin|thong-tin|gioithieu|gioi-thieu|vanan|van-an|about|credits?|notice|dedication|preface|foreword|loi-noi-dau|loinoidau|loi-mo-dau|loimodau|cam-on|camon|the-end|theend|end)(?:$|[-0-9])"#
    )

    private static let imageExtensionRegex = compile(#"\.(jpe?g|png|webp|gif|svg)$"#)
    private static let htmlExtensionRegex = compile(#"\.(x?html?|htm)$"#)
    private static let coverHintRegex = compile(#"(?:^|[\/_-])(cover|bia)(?:[._-]|$)"#)
    private static let semanticExcludedBodyTypeRegex = compile(
        #"\b(?:cover|titlepage|halftitlepage|toc|copyright-page|colophon|dedication|acknowledgm?ents?|preface|foreword|imprint|landmarks|glossary|bibliography|index)\b"#
    )

    public init() {}

    public func parse(data: Data, fileName: String = "Truyện EPUB.epub") throws -> ParsedImportResult {
        let archive: Archive
        do {
            archive = try Archive(data: data, accessMode: .read)
        } catch {
            throw NovelImportError.invalidEPUBArchive("Không thể giải nén tệp ZIP/EPUB.")
        }

        let entriesByPath = buildEntryIndex(from: archive)
        var opfPath: String?

        if let containerEntry = findEntry(in: entriesByPath, path: "META-INF/container.xml"),
           let containerData = try? extractData(from: archive, entry: containerEntry) {
            opfPath = parseContainerXML(containerData)
        }

        if opfPath == nil {
            opfPath = entriesByPath.values
                .first(where: { $0.path.lowercased().hasSuffix(".opf") })?
                .path
        }

        var suggestedTitle = fileName
            .replacingOccurrences(of: #"\.epub$"#, with: "", options: [.regularExpression, .caseInsensitive])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if suggestedTitle.isEmpty {
            suggestedTitle = "Truyện EPUB"
        }
        var suggestedAuthor: String?
        var suggestedDescription: String?
        var suggestedCoverUrl: String?

        struct SpineCandidate {
            let id: String
            let href: String
            let path: String
            let properties: String
        }

        var orderedSpineItems: [SpineCandidate] = []
        var excludedPaths = Set<String>()
        var tocLabelByPath: [String: String] = [:]
        var coverCandidate: (entry: Entry, path: String, mediaType: String?)?

        if let opfPath,
           let opfEntry = findEntry(in: entriesByPath, path: opfPath),
           let opfData = try? extractData(from: archive, entry: opfEntry),
           let opf = parseOPFXML(opfData) {
            let opfDir = parentDirectory(of: opfPath)

            if let title = opf.title, !title.isEmpty {
                suggestedTitle = title
            }
            if let author = opf.author, !author.isEmpty {
                suggestedAuthor = author
            }
            if let description = opf.description, !description.isEmpty {
                suggestedDescription = description
            }

            let manifestById = Dictionary(uniqueKeysWithValues: opf.manifest.map { ($0.id, $0) })

            var ncxPath: String?
            for item in opf.manifest {
                let resolved = resolveZipPath(baseDir: opfDir, href: item.href)
                if item.properties.lowercased().split(separator: " ").contains("nav") {
                    excludedPaths.insert(resolved.lowercased())
                    if let navEntry = findEntry(in: entriesByPath, path: resolved),
                       let navData = try? extractData(from: archive, entry: navEntry),
                       let navHtml = decodeHTMLString(navData) {
                        let navDir = parentDirectory(of: resolved)
                        for (path, label) in parseNavTocLabels(navHtml: navHtml, navDir: navDir) {
                            setTocLabelIfBetter(&tocLabelByPath, resolvedPath: path, label: label)
                        }
                    }
                }
                if ncxPath == nil &&
                    (item.id == opf.spineTocId ||
                     item.mediaType.lowercased() == "application/x-dtbncx+xml" ||
                     item.href.lowercased().hasSuffix(".ncx")) {
                    ncxPath = resolved
                }
            }

            if let ncxPath {
                excludedPaths.insert(ncxPath.lowercased())
                if let ncxEntry = findEntry(in: entriesByPath, path: ncxPath),
                   let ncxData = try? extractData(from: archive, entry: ncxEntry) {
                    let ncxDir = parentDirectory(of: ncxPath)
                    for (path, label) in parseNCXTocLabels(ncxData: ncxData, ncxDir: ncxDir) {
                        setTocLabelIfBetter(&tocLabelByPath, resolvedPath: path, label: label)
                    }
                }
            }

            var coverGuidePath: String?
            for ref in opf.guideReferences {
                let guideType = ref.type.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                let resolved = resolveZipPath(baseDir: opfDir, href: ref.href)
                if Self.excludedGuideTypes.contains(guideType) {
                    excludedPaths.insert(resolved.lowercased())
                }
                if guideType == "cover" && coverGuidePath == nil {
                    coverGuidePath = resolved
                }
            }

            // 1) EPUB 3 cover-image property
            for item in opf.manifest where item.properties.lowercased().split(separator: " ").contains("cover-image") {
                let resolved = resolveZipPath(baseDir: opfDir, href: item.href)
                if let entry = findEntry(in: entriesByPath, path: resolved) {
                    coverCandidate = (entry, resolved, item.mediaType)
                    break
                }
            }

            // 2) EPUB 2 <meta name="cover" content="..." />
            if coverCandidate == nil, let coverMeta = opf.coverMetaContent {
                if let item = manifestById[coverMeta] {
                    let resolved = resolveZipPath(baseDir: opfDir, href: item.href)
                    if isImagePathOrType(href: item.href, mediaType: item.mediaType) {
                        if let entry = findEntry(in: entriesByPath, path: resolved) {
                            coverCandidate = (entry, resolved, item.mediaType)
                        }
                    } else if let found = extractImageFromCoverHTML(
                        archive: archive,
                        entriesByPath: entriesByPath,
                        htmlPath: resolved
                    ) {
                        coverCandidate = (found.entry, found.path, nil)
                    }
                } else {
                    let resolved = resolveZipPath(baseDir: opfDir, href: coverMeta)
                    if isImagePathOrType(href: resolved, mediaType: nil),
                       let entry = findEntry(in: entriesByPath, path: resolved) {
                        coverCandidate = (entry, resolved, nil)
                    }
                }
            }

            // 3) Manifest image item mentioning cover/bia
            if coverCandidate == nil {
                for item in opf.manifest {
                    if isImagePathOrType(href: item.href, mediaType: item.mediaType) &&
                        VietnameseSpamStripper.matches(Self.coverHintRegex, in: "\(item.id) \(item.href)") {
                        let resolved = resolveZipPath(baseDir: opfDir, href: item.href)
                        if let entry = findEntry(in: entriesByPath, path: resolved) {
                            coverCandidate = (entry, resolved, item.mediaType)
                            break
                        }
                    }
                }
            }

            // 4) Guide <reference type="cover" ... />
            if coverCandidate == nil, let coverGuidePath,
               let found = extractImageFromCoverHTML(
                   archive: archive,
                   entriesByPath: entriesByPath,
                   htmlPath: coverGuidePath
               ) {
                coverCandidate = (found.entry, found.path, nil)
            }

            // Spine items
            for idref in opf.spineItemRefs {
                guard let item = manifestById[idref] else { continue }
                if item.mediaType.lowercased().contains("html") ||
                    VietnameseSpamStripper.matches(Self.htmlExtensionRegex, in: item.href) {
                    orderedSpineItems.append(
                        SpineCandidate(
                            id: item.id,
                            href: item.href,
                            path: resolveZipPath(baseDir: opfDir, href: item.href),
                            properties: item.properties
                        )
                    )
                }
            }

            // 5) First spine page if named cover/title/bia
            if coverCandidate == nil, let firstPath = orderedSpineItems.first?.path {
                let lower = firstPath.lowercased()
                if lower.contains("cover") || lower.contains("title") || lower.contains("bia"),
                   let found = extractImageFromCoverHTML(
                       archive: archive,
                       entriesByPath: entriesByPath,
                       htmlPath: firstPath
                   ) {
                    coverCandidate = (found.entry, found.path, nil)
                }
            }
        }

        // 6) Fallback scan of ZIP image entries
        if coverCandidate == nil {
            let imageEntries = entriesByPath.values
                .filter { entry in
                    let lower = entry.path.lowercased()
                    return lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") ||
                        lower.hasSuffix(".png") || lower.hasSuffix(".webp") || lower.hasSuffix(".gif")
                }
                .sorted { $0.path.localizedStandardCompare($1.path) == .orderedAscending }

            let preferred = imageEntries.first { entry in
                let lower = entry.path.lowercased()
                return lower.contains("cover") || lower.contains("bia")
            } ?? (imageEntries.count == 1 ? imageEntries.first : nil)

            if let preferred {
                coverCandidate = (preferred, preferred.path, nil)
            }
        }

        if let coverCandidate,
           let coverData = try? extractData(from: archive, entry: coverCandidate.entry),
           !coverData.isEmpty {
            let mime = inferImageMimeType(path: coverCandidate.path, declaredMediaType: coverCandidate.mediaType)
            suggestedCoverUrl = "data:\(mime);base64,\(coverData.base64EncodedString())"
        }

        if orderedSpineItems.isEmpty {
            let fallbackEntries = entriesByPath.values
                .filter { entry in
                    VietnameseSpamStripper.matches(Self.htmlExtensionRegex, in: entry.path) &&
                        !isExcludedFilenameOrId(hrefOrPath: entry.path)
                }
                .sorted { $0.path.localizedStandardCompare($1.path) == .orderedAscending }

            orderedSpineItems = fallbackEntries.map {
                SpineCandidate(id: "", href: $0.path, path: $0.path, properties: "")
            }
        }

        var chapters: [ParsedChapterInput] = []
        var totalRemovedSpam = 0

        func extractChapters(minWords: Int) {
            chapters.removeAll(keepingCapacity: true)
            totalRemovedSpam = 0

            for spineItem in orderedSpineItems {
                let lowerPath = spineItem.path.lowercased()
                if excludedPaths.contains(lowerPath) { continue }
                if spineItem.properties.lowercased().split(separator: " ").contains("nav") { continue }
                if isExcludedFilenameOrId(hrefOrPath: spineItem.href, itemId: spineItem.id) { continue }

                guard let entry = findEntry(in: entriesByPath, path: spineItem.path),
                      let htmlData = try? extractData(from: archive, entry: entry),
                      let html = decodeHTMLString(htmlData) else {
                    continue
                }

                let parsedPage = parseXHTMLPage(data: htmlData, html: html)
                let stripResult = VietnameseSpamStripper.stripSpamLines(parsedPage.lines)
                let rawParagraphs = VietnameseSpamStripper.splitParagraphs(stripResult.cleaned)
                let tocLabel = tocLabelByPath[lowerPath]

                if isNonChapterEpubPage(
                    parsed: parsedPage,
                    tocLabel: tocLabel,
                    cleanedParagraphs: rawParagraphs,
                    suggestedTitle: suggestedTitle,
                    suggestedAuthor: suggestedAuthor
                ) {
                    continue
                }

                let chapterIndex = chapters.count + 1
                let resolvedTitle = resolveEpubChapterTitle(
                    chapterIndex: chapterIndex,
                    headingTitle: parsedPage.headingTitle,
                    headTitle: parsedPage.headTitle,
                    tocLabel: tocLabel,
                    firstParagraph: rawParagraphs.first,
                    suggestedTitle: suggestedTitle
                )

                let paragraphs = VietnameseSpamStripper.stripDuplicateChapterTitle(
                    resolvedTitle,
                    paragraphs: rawParagraphs
                )
                let wordCount = VietnameseSpamStripper.countWords(paragraphs)
                if paragraphs.isEmpty || wordCount < minWords {
                    continue
                }

                totalRemovedSpam += stripResult.removedCount
                chapters.append(
                    ParsedChapterInput(
                        index: chapterIndex,
                        title: resolvedTitle,
                        paragraphs: paragraphs,
                        wordCount: wordCount
                    )
                )
            }
        }

        extractChapters(minWords: VietnameseSpamStripper.minEPUBChapterWords)
        if chapters.isEmpty {
            extractChapters(minWords: 1)
        }

        guard !chapters.isEmpty else {
            throw NovelImportError.emptyContent
        }

        return ParsedImportResult(
            suggestedTitle: suggestedTitle,
            suggestedAuthor: suggestedAuthor,
            suggestedDescription: suggestedDescription,
            suggestedCoverUrl: suggestedCoverUrl,
            chapters: chapters,
            removedSpamLines: totalRemovedSpam,
            sourceType: .epub
        )
    }

    // MARK: - ZIP Helpers

    private func buildEntryIndex(from archive: Archive) -> [String: Entry] {
        var index: [String: Entry] = [:]
        for entry in archive where entry.type == .file {
            let normalized = normalizeLookupPath(entry.path)
            index[normalized] = entry
            if let decoded = normalized.removingPercentEncoding, decoded != normalized {
                index[decoded] = entry
            }
        }
        return index
    }

    private func findEntry(in entriesByPath: [String: Entry], path: String) -> Entry? {
        let normalized = normalizeLookupPath(path)
        if let direct = entriesByPath[normalized] {
            return direct
        }
        if let decoded = normalized.removingPercentEncoding {
            return entriesByPath[decoded]
        }
        return nil
    }

    private func normalizeLookupPath(_ path: String) -> String {
        path.replacingOccurrences(of: "\\", with: "/")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            .lowercased()
    }

    private func extractData(from archive: Archive, entry: Entry) throws -> Data {
        var data = Data()
        data.reserveCapacity(Int(entry.uncompressedSize))
        _ = try archive.extract(entry, bufferSize: 32 * 1024) { chunk in
            data.append(chunk)
        }
        return data
    }

    private func decodeHTMLString(_ data: Data) -> String? {
        try? TXTNovelImporter().decodeTextData(data)
    }

    private func parentDirectory(of path: String) -> String {
        guard let slashIndex = path.lastIndex(of: "/") else { return "" }
        return String(path[..<slashIndex])
    }

    private func resolveZipPath(baseDir: String, href: String) -> String {
        let withoutFragment = href.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? href
        let withoutQuery = withoutFragment.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? withoutFragment
        let decoded = (withoutQuery.removingPercentEncoding ?? withoutQuery)
            .replacingOccurrences(of: "\\", with: "/")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let combined = baseDir.isEmpty ? decoded : "\(baseDir)/\(decoded)"

        var resolved: [String] = []
        for part in combined.split(separator: "/") {
            if part.isEmpty || part == "." { continue }
            if part == ".." {
                _ = resolved.popLast()
            } else {
                resolved.append(String(part))
            }
        }
        return resolved.joined(separator: "/")
    }

    // MARK: - XML Parsing (container.xml & OPF & NCX)

    private func parseContainerXML(_ data: Data) -> String? {
        let delegate = ContainerXMLParserDelegate()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        if parser.parse(), let path = delegate.rootFilePath, !path.isEmpty {
            return path
        }
        if let xml = decodeHTMLString(data),
           let fallbackPath = firstCapture(pattern: #"full-path=["']([^"']+)["']"#, in: xml),
           !fallbackPath.isEmpty {
            return fallbackPath
        }
        return nil
    }

    private struct OPFManifestItem {
        let id: String
        let href: String
        let mediaType: String
        let properties: String
    }

    private struct OPFGuideReference {
        let type: String
        let href: String
    }

    private struct OPFDocument {
        let title: String?
        let author: String?
        let description: String?
        let coverMetaContent: String?
        let spineTocId: String?
        let manifest: [OPFManifestItem]
        let spineItemRefs: [String]
        let guideReferences: [OPFGuideReference]
    }

    private func parseOPFXML(_ data: Data) -> OPFDocument? {
        let delegate = OPFXMLParserDelegate()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        guard parser.parse() else { return nil }
        return delegate.buildDocument()
    }

    private func parseNCXTocLabels(ncxData: Data, ncxDir: String) -> [String: String] {
        let delegate = NCXXMLParserDelegate()
        let parser = XMLParser(data: ncxData)
        parser.delegate = delegate
        var labels: [String: String] = [:]
        if parser.parse() {
            for point in delegate.navPoints {
                let resolved = resolveZipPath(baseDir: ncxDir, href: point.src)
                setTocLabelIfBetter(&labels, resolvedPath: resolved, label: point.label)
            }
        }
        return labels
    }

    private func parseNavTocLabels(navHtml: String, navDir: String) -> [String: String] {
        var labels: [String: String] = [:]
        let navRegex = try? NSRegularExpression(
            pattern: #"<nav\b[^>]*\b(?:epub:)?type=["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>"#,
            options: [.caseInsensitive]
        )
        let fallbackNavRegex = try? NSRegularExpression(
            pattern: #"<nav\b[^>]*>([\s\S]*?)<\/nav>"#,
            options: [.caseInsensitive]
        )

        var scope = navHtml
        let fullRange = NSRange(navHtml.startIndex..<navHtml.endIndex, in: navHtml)
        if let match = navRegex?.firstMatch(in: navHtml, options: [], range: fullRange) ??
            fallbackNavRegex?.firstMatch(in: navHtml, options: [], range: fullRange),
           let groupRange = Range(match.range(at: 1), in: navHtml) {
            scope = String(navHtml[groupRange])
        }

        if let anchorRegex = try? NSRegularExpression(
            pattern: #"<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>"#,
            options: [.caseInsensitive]
        ) {
            let scopeRange = NSRange(scope.startIndex..<scope.endIndex, in: scope)
            for match in anchorRegex.matches(in: scope, options: [], range: scopeRange) {
                guard let hrefRange = Range(match.range(at: 1), in: scope),
                      let textRange = Range(match.range(at: 2), in: scope) else { continue }
                let href = String(scope[hrefRange]).trimmingCharacters(in: .whitespacesAndNewlines)
                if href.isEmpty || href.hasPrefix("#") ||
                    href.lowercased().hasPrefix("http:") ||
                    href.lowercased().hasPrefix("https:") ||
                    href.lowercased().hasPrefix("mailto:") {
                    continue
                }
                let rawLabel = stripTagsAndDecodeEntities(String(scope[textRange]))
                let resolved = resolveZipPath(baseDir: navDir, href: href)
                setTocLabelIfBetter(&labels, resolvedPath: resolved, label: rawLabel)
            }
        }
        return labels
    }

    private func setTocLabelIfBetter(
        _ map: inout [String: String],
        resolvedPath: String,
        label: String
    ) {
        let cleanLabel = collapseWhitespace(label)
        guard !cleanLabel.isEmpty else { return }
        let key = resolvedPath.lowercased()
        guard let existing = map[key] else {
            map[key] = cleanLabel
            return
        }

        let existingIsChapter = VietnameseSpamStripper.matches(
            VietnameseSpamStripper.chapterHeadingRegex,
            in: existing
        )
        let newIsChapter = VietnameseSpamStripper.matches(
            VietnameseSpamStripper.chapterHeadingRegex,
            in: cleanLabel
        )
        let existingIsBare = VietnameseSpamStripper.matches(
            VietnameseSpamStripper.bareChapterLabelRegex,
            in: existing
        )
        let newIsBare = VietnameseSpamStripper.matches(
            VietnameseSpamStripper.bareChapterLabelRegex,
            in: cleanLabel
        )

        if !existingIsChapter && newIsChapter {
            map[key] = cleanLabel
        } else if existingIsBare && newIsChapter && !newIsBare {
            map[key] = cleanLabel
        }
    }

    // MARK: - Cover Helpers

    private func extractImageFromCoverHTML(
        archive: Archive,
        entriesByPath: [String: Entry],
        htmlPath: String
    ) -> (entry: Entry, path: String)? {
        guard let entry = findEntry(in: entriesByPath, path: htmlPath),
              let data = try? extractData(from: archive, entry: entry),
              let html = decodeHTMLString(data) else {
            return nil
        }

        let patterns = [
            #"<img\b[^>]*\bsrc=["']([^"']+)["']"#,
            #"<image\b[^>]*\b(?:xlink:)?href=["']([^"']+)["']"#,
        ]

        for pattern in patterns {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
                continue
            }
            let range = NSRange(html.startIndex..<html.endIndex, in: html)
            if let match = regex.firstMatch(in: html, options: [], range: range),
               let srcRange = Range(match.range(at: 1), in: html) {
                let htmlDir = parentDirectory(of: htmlPath)
                let resolved = resolveZipPath(baseDir: htmlDir, href: String(html[srcRange]))
                if let imgEntry = findEntry(in: entriesByPath, path: resolved) {
                    return (imgEntry, resolved)
                }
            }
        }
        return nil
    }

    private func isImagePathOrType(href: String, mediaType: String?) -> Bool {
        if let mediaType, mediaType.lowercased().hasPrefix("image/") {
            return true
        }
        return VietnameseSpamStripper.matches(Self.imageExtensionRegex, in: href)
    }

    private func inferImageMimeType(path: String, declaredMediaType: String?) -> String {
        if let declaredMediaType, declaredMediaType.lowercased().hasPrefix("image/") {
            return declaredMediaType.lowercased()
        }
        let lower = path.lowercased()
        if lower.hasSuffix(".png") { return "image/png" }
        if lower.hasSuffix(".webp") { return "image/webp" }
        if lower.hasSuffix(".gif") { return "image/gif" }
        if lower.hasSuffix(".svg") { return "image/svg+xml" }
        return "image/jpeg"
    }

    // MARK: - XHTML Parsing & Heuristics

    private struct ParsedHTMLPage {
        let headingTitle: String?
        let headTitle: String?
        let lines: [String]
        let hasTocNavMarker: Bool
        let hasSemanticNonChapterBody: Bool
        let anchorCount: Int
        let anchorTextLength: Int
    }

    private func parseXHTMLPage(data: Data, html: String) -> ParsedHTMLPage {
        // Attempt structured XMLParser extraction first (valid XHTML)
        let delegate = XHTMLPageParserDelegate()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        if parser.parse(), !delegate.lines.isEmpty {
            return ParsedHTMLPage(
                headingTitle: delegate.resolvedHeadingTitle,
                headTitle: delegate.headTitle,
                lines: delegate.lines,
                hasTocNavMarker: delegate.hasTocNavMarker,
                hasSemanticNonChapterBody: delegate.hasSemanticNonChapterBody,
                anchorCount: delegate.anchorCount,
                anchorTextLength: delegate.anchorTextLength
            )
        }

        // Resilient fallback for legacy HTML4 / non-strict XHTML EPUB chapters
        return parseHTMLFallback(html)
    }

    private func parseHTMLFallback(_ html: String) -> ParsedHTMLPage {
        let headTitle = firstCapture(
            pattern: #"<title[^>]*>([\s\S]*?)<\/title>"#,
            in: html
        ).map { collapseWhitespace(stripTagsAndDecodeEntities($0)) }.flatMap { $0.isEmpty ? nil : $0 }

        let bodyHtml: String
        if let bodyContent = firstCapture(pattern: #"<body[^>]*>([\s\S]*?)<\/body>"#, in: html) {
            bodyHtml = bodyContent
        } else {
            bodyHtml = html
        }

        let cleanedBody = bodyHtml
            .replacingOccurrences(of: #"<script[\s\S]*?<\/script>"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"<style[\s\S]*?<\/style>"#, with: "", options: [.regularExpression, .caseInsensitive])

        var headings: [String] = []
        if let headingRegex = try? NSRegularExpression(
            pattern: #"<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>"#,
            options: [.caseInsensitive]
        ) {
            let range = NSRange(cleanedBody.startIndex..<cleanedBody.endIndex, in: cleanedBody)
            for match in headingRegex.matches(in: cleanedBody, options: [], range: range) {
                if headings.count >= 2 { break }
                if let textRange = Range(match.range(at: 2), in: cleanedBody) {
                    let text = collapseWhitespace(stripTagsAndDecodeEntities(String(cleanedBody[textRange])))
                    if !text.isEmpty {
                        headings.append(text)
                    }
                }
            }
        }

        let headingTitle = Self.combineHeadingCandidates(headings)

        let withBreaks = cleanedBody
            .replacingOccurrences(of: #"<(?:br|hr)\s*\/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(
                of: #"<\/(?:p|div|h[1-6]|li|blockquote|section|article|tr)>"#,
                with: "\n",
                options: [.regularExpression, .caseInsensitive]
            )

        let plainText = decodeXMLEntities(
            withBreaks.replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
        )
        let lines = plainText
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { collapseWhitespace(String($0)) }
            .filter { !$0.isEmpty }

        var anchorCount = 0
        var anchorTextLength = 0
        if let anchorRegex = try? NSRegularExpression(
            pattern: #"<a\b[^>]*>([\s\S]*?)<\/a>"#,
            options: [.caseInsensitive]
        ) {
            let range = NSRange(cleanedBody.startIndex..<cleanedBody.endIndex, in: cleanedBody)
            for match in anchorRegex.matches(in: cleanedBody, options: [], range: range) {
                if let textRange = Range(match.range(at: 1), in: cleanedBody) {
                    let stripped = stripTagsAndDecodeEntities(String(cleanedBody[textRange]))
                        .replacingOccurrences(of: #"\s+"#, with: "", options: .regularExpression)
                    if !stripped.isEmpty {
                        anchorCount += 1
                        anchorTextLength += stripped.count
                    }
                }
            }
        }

        let hasTocNavMarker =
            (try? NSRegularExpression(
                pattern: #"<nav\b[^>]*\b(?:(?:epub:)?type=["'][^"']*\btoc\b|role=["'][^"']*\bdoc-toc\b)"#,
                options: [.caseInsensitive]
            ))
            .map { VietnameseSpamStripper.matches($0, in: cleanedBody) } ?? false

        let hasSemanticBody =
            (try? NSRegularExpression(
                pattern: #"<body\b[^>]*\b(?:epub:)?type=["']([^"']*)["']"#,
                options: [.caseInsensitive]
            ))
            .flatMap { regex -> Bool? in
                let range = NSRange(html.startIndex..<html.endIndex, in: html)
                guard let m = regex.firstMatch(in: html, options: [], range: range),
                      let r = Range(m.range(at: 1), in: html) else { return nil }
                return VietnameseSpamStripper.matches(Self.semanticExcludedBodyTypeRegex, in: String(html[r]))
            } ?? false

        return ParsedHTMLPage(
            headingTitle: headingTitle,
            headTitle: headTitle,
            lines: lines,
            hasTocNavMarker: hasTocNavMarker,
            hasSemanticNonChapterBody: hasSemanticBody,
            anchorCount: anchorCount,
            anchorTextLength: anchorTextLength
        )
    }

    private func isExcludedFilenameOrId(hrefOrPath: String, itemId: String = "") -> Bool {
        let stem = normalizeTokenName(getFileStem(hrefOrPath))
        if !stem.isEmpty && VietnameseSpamStripper.matches(Self.explicitChapterStemRegex, in: stem) {
            return false
        }
        if !stem.isEmpty && VietnameseSpamStripper.matches(Self.excludedFilenameTokenRegex, in: stem) {
            return true
        }

        let idNorm = normalizeTokenName(itemId)
        if !idNorm.isEmpty &&
            !VietnameseSpamStripper.matches(Self.explicitChapterStemRegex, in: idNorm) &&
            VietnameseSpamStripper.matches(Self.excludedFilenameTokenRegex, in: idNorm) {
            return true
        }

        return false
    }

    private func getFileStem(_ hrefOrPath: String) -> String {
        let beforeHash = hrefOrPath.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? hrefOrPath
        let clean = (beforeHash.removingPercentEncoding ?? beforeHash).trimmingCharacters(in: .whitespacesAndNewlines)
        let base = clean.split(separator: "/").last.map(String.init) ?? clean
        return base.replacingOccurrences(of: #"\.(x?html?|htm)$"#, with: "", options: [.regularExpression, .caseInsensitive])
    }

    private func normalizeTokenName(_ name: String) -> String {
        let stripped = VietnameseSpamStripper.stripVietnameseDiacritics(name).lowercased()
        return stripped
            .replacingOccurrences(of: #"[\s_.]+"#, with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    }

    private func isTocLikePage(_ parsed: ParsedHTMLPage) -> Bool {
        if parsed.hasTocNavMarker {
            return true
        }

        let totalBodyChars = parsed.lines
            .joined()
            .replacingOccurrences(of: #"\s+"#, with: "", options: .regularExpression)
            .count

        if parsed.anchorCount >= 3 && totalBodyChars > 0 &&
            Double(parsed.anchorTextLength) / Double(totalBodyChars) >= 0.45 {
            return true
        }
        if parsed.anchorCount >= 5 && !parsed.lines.isEmpty &&
            Double(parsed.anchorCount) >= Double(parsed.lines.count) * 0.5 {
            return true
        }

        if parsed.lines.count >= 3 {
            var tocEntryCount = 0
            var narrativeCount = 0
            for line in parsed.lines {
                if line.count <= 120 &&
                    VietnameseSpamStripper.matches(VietnameseSpamStripper.tocEntryLineRegex, in: line) {
                    tocEntryCount += 1
                } else if VietnameseSpamStripper.countWords([line]) >= 18 {
                    narrativeCount += 1
                }
            }
            let ratio = Double(tocEntryCount) / Double(parsed.lines.count)
            if tocEntryCount >= 2 && ratio >= 0.5 && narrativeCount == 0 {
                return true
            }
            if tocEntryCount >= 4 && ratio >= 0.5 {
                return true
            }
        }

        return false
    }

    private func isNonChapterEpubPage(
        parsed: ParsedHTMLPage,
        tocLabel: String?,
        cleanedParagraphs: [String],
        suggestedTitle: String,
        suggestedAuthor: String?
    ) -> Bool {
        if parsed.hasSemanticNonChapterBody {
            return true
        }

        if isTocLikePage(parsed) {
            return true
        }

        let hasExplicitChapterHeading =
            (parsed.headingTitle.map {
                VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: $0)
            } ?? false) ||
            (tocLabel.map {
                VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: $0)
            } ?? false)

        if !hasExplicitChapterHeading {
            var headingCandidates: [String] = []
            if let h = parsed.headingTitle { headingCandidates.append(h) }
            if let t = tocLabel { headingCandidates.append(t) }
            if parsed.headingTitle == nil, let ht = parsed.headTitle { headingCandidates.append(ht) }
            if let first = cleanedParagraphs.first, first.count <= 60 { headingCandidates.append(first) }

            for candidate in headingCandidates {
                let cleaned = cleanHeadingForMatch(candidate)
                if !cleaned.isEmpty &&
                    VietnameseSpamStripper.matches(VietnameseSpamStripper.nonChapterHeadingRegex, in: cleaned) {
                    return true
                }
            }
        }

        let normBookTitle = VietnameseSpamStripper.normalizeTitleForCompare(suggestedTitle)
        let normAuthor = suggestedAuthor.map { VietnameseSpamStripper.normalizeTitleForCompare($0) } ?? ""
        var metadataLineCount = 0
        var nonMetadataLines: [String] = []

        for line in parsed.lines {
            if VietnameseSpamStripper.matches(VietnameseSpamStripper.metadataLineRegex, in: line) {
                metadataLineCount += 1
                continue
            }
            let normLine = VietnameseSpamStripper.normalizeTitleForCompare(line)
            if !normLine.isEmpty && (normLine == normBookTitle || (!normAuthor.isEmpty && normLine == normAuthor)) {
                continue
            }
            if VietnameseSpamStripper.isSpamLine(line) {
                continue
            }
            nonMetadataLines.append(line)
        }

        if metadataLineCount > 0 {
            let proseWords = VietnameseSpamStripper.countWords(nonMetadataLines)
            if metadataLineCount >= 2 &&
                (proseWords < 40 || Double(metadataLineCount) >= Double(parsed.lines.count) * 0.45) {
                return true
            }
            if proseWords < VietnameseSpamStripper.minEPUBChapterWords {
                return true
            }
        }

        if !hasExplicitChapterHeading {
            let primaryLabel = parsed.headingTitle ?? tocLabel ?? cleanedParagraphs.first ?? ""
            if !primaryLabel.isEmpty &&
                VietnameseSpamStripper.matches(VietnameseSpamStripper.volumeDividerRegex, in: primaryLabel) &&
                !VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: primaryLabel) {
                let remainder = VietnameseSpamStripper.stripDuplicateChapterTitle(
                    primaryLabel,
                    paragraphs: cleanedParagraphs
                )
                if VietnameseSpamStripper.countWords(remainder) < 40 {
                    return true
                }
            }
        }

        return false
    }

    private func resolveEpubChapterTitle(
        chapterIndex: Int,
        headingTitle: String?,
        headTitle: String?,
        tocLabel: String?,
        firstParagraph: String?,
        suggestedTitle: String
    ) -> String {
        let normBookTitle = VietnameseSpamStripper.normalizeTitleForCompare(suggestedTitle)

        func isUsable(_ candidate: String?) -> Bool {
            guard let candidate else { return false }
            let trimmed = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, trimmed.count <= 140 else { return false }
            let norm = VietnameseSpamStripper.normalizeTitleForCompare(trimmed)
            guard !norm.isEmpty, norm != normBookTitle else { return false }
            if !VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: trimmed) &&
                VietnameseSpamStripper.matches(
                    VietnameseSpamStripper.nonChapterHeadingRegex,
                    in: cleanHeadingForMatch(trimmed)
                ) {
                return false
            }
            return true
        }

        let firstChapterHeading = firstParagraph.flatMap {
            VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: $0) ? $0 : nil
        }

        let candidates = [headingTitle, tocLabel, firstChapterHeading, headTitle]
            .compactMap { $0 }
            .filter { isUsable($0) }

        if let descriptive = candidates.first(where: {
            VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: $0) &&
                !VietnameseSpamStripper.matches(VietnameseSpamStripper.bareChapterLabelRegex, in: $0)
        }) {
            return descriptive.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        if let first = candidates.first {
            return first.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        return "Chương \(chapterIndex)"
    }

    private func cleanHeadingForMatch(_ text: String) -> String {
        var result = text.precomposedStringWithCanonicalMapping
            .replacingOccurrences(of: "[\u{200B}-\u{200D}\u{FEFF}]", with: "", options: .regularExpression)
            .lowercased()
        let trimChars = CharacterSet(charactersIn: " \t\n\r:：-–—·•.,;!?()[]{}«»\"'“”‘’*#~_=")
        result = result.trimmingCharacters(in: trimChars)
        return collapseWhitespace(result)
    }

    // MARK: - String & Entity Utilities

    private static func combineHeadingCandidates(_ headings: [String]) -> String? {
        guard let first = headings.first else { return nil }
        if headings.count >= 2 {
            let second = headings[1]
            if VietnameseSpamStripper.matches(VietnameseSpamStripper.bareChapterLabelRegex, in: first) &&
                second.count <= 120 &&
                !VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: second) {
                let prefix = first.trimmingCharacters(in: CharacterSet(charactersIn: " \t:：-–—·"))
                return "\(prefix): \(second)"
            }
        }
        return first
    }

    private func stripTagsAndDecodeEntities(_ text: String) -> String {
        decodeXMLEntities(
            text.replacingOccurrences(of: #"<[^>]+>"#, with: " ", options: .regularExpression)
        )
    }

    private func decodeXMLEntities(_ text: String) -> String {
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
            .replacingOccurrences(of: "&laquo;", with: "«", options: .caseInsensitive)
            .replacingOccurrences(of: "&raquo;", with: "»", options: .caseInsensitive)
            .replacingOccurrences(of: "&bull;", with: "•", options: .caseInsensitive)
            .replacingOccurrences(of: "&middot;", with: "·", options: .caseInsensitive)
            .replacingOccurrences(of: "&copy;", with: "©", options: .caseInsensitive)
            .replacingOccurrences(of: "&reg;", with: "®", options: .caseInsensitive)
            .replacingOccurrences(of: "&trade;", with: "™", options: .caseInsensitive)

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

    private func collapseWhitespace(_ text: String) -> String {
        text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func firstCapture(pattern: String, in text: String) -> String? {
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

    private static func compile(_ pattern: String) -> NSRegularExpression {
        do {
            return try NSRegularExpression(pattern: pattern, options: [.caseInsensitive])
        } catch {
            preconditionFailure("Invalid EPUB regex pattern: \(pattern) -> \(error)")
        }
    }

    // MARK: - XMLParser Delegates

    private final class ContainerXMLParserDelegate: NSObject, XMLParserDelegate {
        var rootFilePath: String?

        func parser(
            _ parser: XMLParser,
            didStartElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?,
            attributes attributeDict: [String: String]
        ) {
            let local = EPUBNovelImporter.localElementName(elementName)
            if local == "rootfile" && rootFilePath == nil {
                if let fullPath = EPUBNovelImporter.attributeValue(attributeDict, named: "full-path") {
                    rootFilePath = fullPath
                }
            }
        }
    }

    private final class OPFXMLParserDelegate: NSObject, XMLParserDelegate {
        var title: String?
        var author: String?
        var descriptionText: String?
        var coverMetaContent: String?
        var spineTocId: String?
        var manifest: [OPFManifestItem] = []
        var spineItemRefs: [String] = []
        var guideReferences: [OPFGuideReference] = []

        private var activeMetadataTag: String?
        private var activeBuffer = ""

        func parser(
            _ parser: XMLParser,
            didStartElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?,
            attributes attributeDict: [String: String]
        ) {
            let local = EPUBNovelImporter.localElementName(elementName)
            switch local {
            case "title", "creator", "description":
                activeMetadataTag = local
                activeBuffer = ""
            case "meta":
                if let name = EPUBNovelImporter.attributeValue(attributeDict, named: "name")?.lowercased(),
                   name == "cover",
                   let content = EPUBNovelImporter.attributeValue(attributeDict, named: "content")?
                    .trimmingCharacters(in: .whitespacesAndNewlines),
                   !content.isEmpty,
                   coverMetaContent == nil {
                    coverMetaContent = content
                }
            case "item":
                if let id = EPUBNovelImporter.attributeValue(attributeDict, named: "id"),
                   let href = EPUBNovelImporter.attributeValue(attributeDict, named: "href") {
                    let mediaType = EPUBNovelImporter.attributeValue(attributeDict, named: "media-type") ?? ""
                    let properties = EPUBNovelImporter.attributeValue(attributeDict, named: "properties") ?? ""
                    manifest.append(
                        OPFManifestItem(
                            id: id,
                            href: href,
                            mediaType: mediaType,
                            properties: properties
                        )
                    )
                }
            case "spine":
                if spineTocId == nil {
                    spineTocId = EPUBNovelImporter.attributeValue(attributeDict, named: "toc")
                }
            case "itemref":
                if let idref = EPUBNovelImporter.attributeValue(attributeDict, named: "idref") {
                    spineItemRefs.append(idref)
                }
            case "reference":
                if let type = EPUBNovelImporter.attributeValue(attributeDict, named: "type"),
                   let href = EPUBNovelImporter.attributeValue(attributeDict, named: "href") {
                    guideReferences.append(OPFGuideReference(type: type, href: href))
                }
            default:
                break
            }
        }

        func parser(_ parser: XMLParser, foundCharacters string: String) {
            if activeMetadataTag != nil {
                activeBuffer.append(string)
            }
        }

        func parser(
            _ parser: XMLParser,
            didEndElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?
        ) {
            let local = EPUBNovelImporter.localElementName(elementName)
            guard local == activeMetadataTag else { return }

            let cleaned = activeBuffer
                .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)

            if !cleaned.isEmpty {
                switch local {
                case "title":
                    if title == nil { title = cleaned }
                case "creator":
                    if author == nil { author = cleaned }
                case "description":
                    if descriptionText == nil { descriptionText = cleaned }
                default:
                    break
                }
            }

            activeMetadataTag = nil
            activeBuffer = ""
        }

        func buildDocument() -> OPFDocument {
            OPFDocument(
                title: title,
                author: author,
                description: descriptionText,
                coverMetaContent: coverMetaContent,
                spineTocId: spineTocId,
                manifest: manifest,
                spineItemRefs: spineItemRefs,
                guideReferences: guideReferences
            )
        }
    }

    private final class NCXXMLParserDelegate: NSObject, XMLParserDelegate {
        struct NavPoint {
            let label: String
            let src: String
        }

        var navPoints: [NavPoint] = []
        private var labelStack: [String] = []
        private var srcStack: [String?] = []
        private var inText = false
        private var textBuffer = ""

        func parser(
            _ parser: XMLParser,
            didStartElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?,
            attributes attributeDict: [String: String]
        ) {
            let local = EPUBNovelImporter.localElementName(elementName)
            switch local {
            case "navpoint":
                labelStack.append("")
                srcStack.append(nil)
            case "text":
                if !labelStack.isEmpty {
                    inText = true
                    textBuffer = ""
                }
            case "content":
                if !srcStack.isEmpty, let src = EPUBNovelImporter.attributeValue(attributeDict, named: "src") {
                    srcStack[srcStack.count - 1] = src.trimmingCharacters(in: .whitespacesAndNewlines)
                }
            default:
                break
            }
        }

        func parser(_ parser: XMLParser, foundCharacters string: String) {
            if inText {
                textBuffer.append(string)
            }
        }

        func parser(
            _ parser: XMLParser,
            didEndElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?
        ) {
            let local = EPUBNovelImporter.localElementName(elementName)
            switch local {
            case "text":
                if inText, !labelStack.isEmpty {
                    let cleaned = textBuffer
                        .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    if labelStack[labelStack.count - 1].isEmpty {
                        labelStack[labelStack.count - 1] = cleaned
                    }
                }
                inText = false
                textBuffer = ""
            case "navpoint":
                let label = labelStack.popLast() ?? ""
                let src = srcStack.popLast() ?? nil
                if !label.isEmpty, let src, !src.isEmpty {
                    navPoints.append(NavPoint(label: label, src: src))
                }
            default:
                break
            }
        }
    }

    private final class XHTMLPageParserDelegate: NSObject, XMLParserDelegate {
        private static let blockTags: Set<String> = [
            "p", "div", "h1", "h2", "h3", "h4", "h5", "h6",
            "li", "blockquote", "section", "article", "tr",
        ]

        var headTitle: String?
        var lines: [String] = []
        var hasTocNavMarker = false
        var hasSemanticNonChapterBody = false
        var anchorCount = 0
        var anchorTextLength = 0

        private var headings: [String] = []
        private var inBody = false
        private var inHeadTitle = false
        private var ignoredDepth = 0
        private var activeHeadingTag: String?
        private var headingBuffer = ""
        private var headTitleBuffer = ""
        private var currentLineBuffer = ""
        private var inAnchor = false
        private var anchorBuffer = ""

        var resolvedHeadingTitle: String? {
            EPUBNovelImporter.combineHeadingCandidates(headings)
        }

        func parser(
            _ parser: XMLParser,
            didStartElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?,
            attributes attributeDict: [String: String]
        ) {
            let local = EPUBNovelImporter.localElementName(elementName)

            if local == "script" || local == "style" {
                ignoredDepth += 1
                return
            }
            guard ignoredDepth == 0 else { return }

            if local == "title" && !inBody {
                inHeadTitle = true
                headTitleBuffer = ""
                return
            }

            if local == "body" {
                inBody = true
                if let epubType = EPUBNovelImporter.attributeValue(attributeDict, named: "epub:type") ??
                    EPUBNovelImporter.attributeValue(attributeDict, named: "type") {
                    if VietnameseSpamStripper.matches(
                        EPUBNovelImporter.semanticExcludedBodyTypeRegex,
                        in: epubType
                    ) {
                        hasSemanticNonChapterBody = true
                    }
                }
                return
            }

            guard inBody else { return }

            if local == "nav" {
                let epubType = (EPUBNovelImporter.attributeValue(attributeDict, named: "epub:type") ??
                    EPUBNovelImporter.attributeValue(attributeDict, named: "type") ?? "").lowercased()
                let role = (EPUBNovelImporter.attributeValue(attributeDict, named: "role") ?? "").lowercased()
                if epubType.contains("toc") || role.contains("doc-toc") {
                    hasTocNavMarker = true
                }
            }

            if local == "br" || local == "hr" {
                flushCurrentLine()
                return
            }

            if (local == "h1" || local == "h2" || local == "h3") && headings.count < 2 {
                activeHeadingTag = local
                headingBuffer = ""
            }

            if local == "a" {
                inAnchor = true
                anchorBuffer = ""
            }
        }

        func parser(_ parser: XMLParser, foundCharacters string: String) {
            guard ignoredDepth == 0 else { return }
            if inHeadTitle {
                headTitleBuffer.append(string)
            }
            if inBody {
                currentLineBuffer.append(string)
                if activeHeadingTag != nil {
                    headingBuffer.append(string)
                }
                if inAnchor {
                    anchorBuffer.append(string)
                }
            }
        }

        func parser(
            _ parser: XMLParser,
            didEndElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?
        ) {
            let local = EPUBNovelImporter.localElementName(elementName)

            if local == "script" || local == "style" {
                ignoredDepth = max(0, ignoredDepth - 1)
                return
            }
            guard ignoredDepth == 0 else { return }

            if local == "title" && inHeadTitle {
                inHeadTitle = false
                let cleaned = headTitleBuffer
                    .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !cleaned.isEmpty && headTitle == nil {
                    headTitle = cleaned
                }
                return
            }

            guard inBody else { return }

            if local == activeHeadingTag {
                let cleaned = headingBuffer
                    .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !cleaned.isEmpty && headings.count < 2 {
                    headings.append(cleaned)
                }
                activeHeadingTag = nil
                headingBuffer = ""
            }

            if local == "a" && inAnchor {
                inAnchor = false
                let compact = anchorBuffer
                    .replacingOccurrences(of: #"\s+"#, with: "", options: .regularExpression)
                if !compact.isEmpty {
                    anchorCount += 1
                    anchorTextLength += compact.count
                }
                anchorBuffer = ""
            }

            if Self.blockTags.contains(local) {
                flushCurrentLine()
            }

            if local == "body" {
                flushCurrentLine()
                inBody = false
            }
        }

        private func flushCurrentLine() {
            let cleaned = currentLineBuffer
                .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleaned.isEmpty {
                lines.append(cleaned)
            }
            currentLineBuffer = ""
        }
    }

    private static func localElementName(_ rawName: String) -> String {
        if let colonIndex = rawName.lastIndex(of: ":") {
            return String(rawName[rawName.index(after: colonIndex)...]).lowercased()
        }
        return rawName.lowercased()
    }

    private static func attributeValue(
        _ attributes: [String: String],
        named target: String
    ) -> String? {
        if let direct = attributes[target] {
            return direct
        }
        let lowerTarget = target.lowercased()
        return attributes.first { $0.key.lowercased() == lowerTarget }?.value
    }
}
