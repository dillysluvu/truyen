import Foundation
import ImageIO
import UniformTypeIdentifiers
import ZIPFoundation

public struct EPUBNovelImporter: Sendable {
    private static let maxReserveCapacityBytes = 4 * 1024 * 1024
    private static let maxRawCoverBytes = 400 * 1024
    private static let maxCoverPixelDimension = 600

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
    private static let drmMarkerRegex = compile(#"<(?:\w+:)?(?:EncryptedData|EncryptedKey|CipherData)\b"#)
    private static let strayAmpersandRegex = compile(#"&(?!(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);)"#)
    private static let containerFullPathRegex = compile(#"full-path=["']([^"']+)["']"#)
    private static let htmlTagRegex = compile(#"<[^>]+>"#)
    private static let decimalEntityRegex = compile(#"&#(\d+);"#, caseInsensitive: false)
    private static let hexEntityRegex = compile(#"&#x([0-9a-f]+);"#)
    private static let navTocBlockRegex = compile(#"<nav\b[^>]*\b(?:epub:)?type=["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>"#)
    private static let navAnyBlockRegex = compile(#"<nav\b[^>]*>([\s\S]*?)<\/nav>"#)
    private static let navAnchorRegex = compile(#"<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>"#)
    private static let imgSrcRegex = compile(#"<img\b[^>]*\bsrc=["']([^"']+)["']"#)
    private static let svgImageHrefRegex = compile(#"<image\b[^>]*\b(?:xlink:)?href=["']([^"']+)["']"#)
    private static let titleTagRegex = compile(#"<title[^>]*>([\s\S]*?)<\/title>"#)
    private static let bodyTagRegex = compile(#"<body[^>]*>([\s\S]*?)<\/body>"#)
    private static let scriptTagRegex = compile(#"<script[\s\S]*?<\/script>"#)
    private static let styleTagRegex = compile(#"<style[\s\S]*?<\/style>"#)
    private static let headingTagRegex = compile(#"<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>"#)
    private static let lineBreakTagRegex = compile(#"<(?:br|hr)\s*\/?>"#)
    private static let blockCloseTagRegex = compile(#"<\/(?:p|div|h[1-6]|li|blockquote|section|article|tr)>"#)
    private static let anchorTagRegex = compile(#"<a\b[^>]*>([\s\S]*?)<\/a>"#)
    private static let tocNavMarkerRegex = compile(#"<nav\b[^>]*\b(?:(?:epub:)?type=["'][^"']*\btoc\b|role=["'][^"']*\bdoc-toc\b)"#)
    private static let bodyEpubTypeRegex = compile(#"<body\b[^>]*\b(?:epub:)?type=["']([^"']*)["']"#)
    private static let spineTocAttrRegex = compile(#"<spine\b[^>]*\btoc=["']([^"']+)["']"#)
    private static let metaTagRegex = compile(#"<meta\b([^>]+)\/?>"#)
    private static let coverNameAttrRegex = compile(#"\bname=["'](cover)["']"#)
    private static let contentAttrRegex = compile(#"\bcontent=["']([^"']+)["']"#)
    private static let itemTagRegex = compile(#"<item\b([^>]+)\/?>"#)
    private static let idAttrRegex = compile(#"\bid=["']([^"']+)["']"#)
    private static let hrefAttrRegex = compile(#"\bhref=["']([^"']+)["']"#)
    private static let mediaTypeAttrRegex = compile(#"\bmedia-type=["']([^"']+)["']"#)
    private static let propertiesAttrRegex = compile(#"\bproperties=["']([^"']+)["']"#)
    private static let itemrefTagRegex = compile(#"<itemref\b([^>]+)\/?>"#)
    private static let idrefAttrRegex = compile(#"\bidref=["']([^"']+)["']"#)
    private static let guideRefTagRegex = compile(#"<reference\b([^>]+)\/?>"#)
    private static let typeAttrRegex = compile(#"\btype=["']([^"']+)["']"#)
    private static let htmlStemSuffixRegex = compile(#"\.(x?html?|htm)$"#)
    private static let epubExtensionSuffixRegex = compile(#"\.epub$"#)
    private static let tokenSeparatorRegex = compile(#"[\s_.]+"#, caseInsensitive: false)

    public init() {}

    public func parse(
        fileURL: URL,
        fileName: String? = nil,
        onProgress: (@Sendable (Int, Int) -> Void)? = nil
    ) throws -> ParsedImportResult {
        let resolvedName = fileName ?? (fileURL.lastPathComponent.isEmpty ? "Truyện EPUB.epub" : fileURL.lastPathComponent)
        let resourceValues = try? fileURL.resourceValues(forKeys: [.isDirectoryKey])
        if resourceValues?.isDirectory == true {
            let directorySource = try DirectoryEPUBSource(rootURL: fileURL)
            return try parse(source: directorySource, fileName: resolvedName, onProgress: onProgress)
        }

        if let archive = try? Archive(url: fileURL, accessMode: .read) {
            let archiveSource = ArchiveEPUBSource(archive: archive)
            return try parse(source: archiveSource, fileName: resolvedName, onProgress: onProgress)
        }

        let data = try Data(contentsOf: fileURL)
        return try parse(data: data, fileName: resolvedName, onProgress: onProgress)
    }

    public func parse(
        data: Data,
        fileName: String = "Truyện EPUB.epub",
        onProgress: (@Sendable (Int, Int) -> Void)? = nil
    ) throws -> ParsedImportResult {
        let archive: Archive
        do {
            archive = try Archive(data: data, accessMode: .read)
        } catch {
            throw NovelImportError.invalidEPUBArchive("Không thể giải nén tệp ZIP/EPUB.")
        }

        let archiveSource = ArchiveEPUBSource(archive: archive)
        return try parse(source: archiveSource, fileName: fileName, onProgress: onProgress)
    }

    // MARK: - Core EPUB Parsing Pipeline

    private func parse(
        source: EPUBContentSource,
        fileName: String,
        onProgress: (@Sendable (Int, Int) -> Void)?
    ) throws -> ParsedImportResult {
        try checkDRMProtection(in: source)

        var opfPath: String?
        if let containerData = source.readDataIfPresent(path: "META-INF/container.xml") {
            opfPath = parseContainerXML(containerData)
        }

        if opfPath == nil {
            opfPath = source.allPaths.first(where: { $0.lowercased().hasSuffix(".opf") })
        }

        var suggestedTitle = VietnameseSpamStripper.replacingMatches(
            Self.epubExtensionSuffixRegex,
            in: fileName,
            with: ""
        ).trimmingCharacters(in: .whitespacesAndNewlines)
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
        var coverCandidate: (path: String, mediaType: String?)?

        if let opfPath,
           let opfData = source.readDataIfPresent(path: opfPath),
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

            var manifestById: [String: OPFManifestItem] = [:]
            for item in opf.manifest where manifestById[item.id] == nil {
                manifestById[item.id] = item
            }

            var ncxPath: String?
            for item in opf.manifest {
                let resolved = resolveZipPath(baseDir: opfDir, href: item.href)
                if item.properties.lowercased().split(separator: " ").contains("nav") {
                    excludedPaths.insert(resolved.lowercased())
                    if let navData = source.readDataIfPresent(path: resolved),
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
                if let ncxData = source.readDataIfPresent(path: ncxPath) {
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
                if source.contains(path: resolved) {
                    coverCandidate = (resolved, item.mediaType)
                    break
                }
            }

            // 2) EPUB 2 <meta name="cover" content="..." />
            if coverCandidate == nil, let coverMeta = opf.coverMetaContent {
                if let item = manifestById[coverMeta] {
                    let resolved = resolveZipPath(baseDir: opfDir, href: item.href)
                    if isImagePathOrType(href: item.href, mediaType: item.mediaType) {
                        if source.contains(path: resolved) {
                            coverCandidate = (resolved, item.mediaType)
                        }
                    } else if let foundPath = extractImageFromCoverHTML(source: source, htmlPath: resolved) {
                        coverCandidate = (foundPath, nil)
                    }
                } else {
                    let resolved = resolveZipPath(baseDir: opfDir, href: coverMeta)
                    if isImagePathOrType(href: resolved, mediaType: nil), source.contains(path: resolved) {
                        coverCandidate = (resolved, nil)
                    }
                }
            }

            // 3) Manifest image item mentioning cover/bia
            if coverCandidate == nil {
                for item in opf.manifest {
                    if isImagePathOrType(href: item.href, mediaType: item.mediaType) &&
                        VietnameseSpamStripper.matches(Self.coverHintRegex, in: "\(item.id) \(item.href)") {
                        let resolved = resolveZipPath(baseDir: opfDir, href: item.href)
                        if source.contains(path: resolved) {
                            coverCandidate = (resolved, item.mediaType)
                            break
                        }
                    }
                }
            }

            // 4) Guide <reference type="cover" ... />
            if coverCandidate == nil, let coverGuidePath,
               let foundPath = extractImageFromCoverHTML(source: source, htmlPath: coverGuidePath) {
                coverCandidate = (foundPath, nil)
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
                   let foundPath = extractImageFromCoverHTML(source: source, htmlPath: firstPath) {
                    coverCandidate = (foundPath, nil)
                }
            }
        }

        // 6) Fallback scan of image entries
        if coverCandidate == nil {
            let imagePaths = source.allPaths
                .filter { path in
                    let lower = path.lowercased()
                    return lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg") ||
                        lower.hasSuffix(".png") || lower.hasSuffix(".webp") || lower.hasSuffix(".gif")
                }
                .sorted { $0.localizedStandardCompare($1) == .orderedAscending }

            let preferred = imagePaths.first { path in
                let lower = path.lowercased()
                return lower.contains("cover") || lower.contains("bia")
            } ?? (imagePaths.count == 1 ? imagePaths.first : nil)

            if let preferred {
                coverCandidate = (preferred, nil)
            }
        }

        if let coverCandidate,
           let rawCoverData = source.readDataIfPresent(path: coverCandidate.path),
           !rawCoverData.isEmpty {
            let rawMime = inferImageMimeType(path: coverCandidate.path, declaredMediaType: coverCandidate.mediaType)
            let (finalData, finalMime) = downscaleCoverIfNeeded(rawCoverData, mimeType: rawMime)
            suggestedCoverUrl = "data:\(finalMime);base64,\(finalData.base64EncodedString())"
        }

        if orderedSpineItems.isEmpty {
            let fallbackPaths = source.allPaths
                .filter { path in
                    VietnameseSpamStripper.matches(Self.htmlExtensionRegex, in: path) &&
                        !isExcludedFilenameOrId(hrefOrPath: path)
                }
                .sorted { $0.localizedStandardCompare($1) == .orderedAscending }

            orderedSpineItems = fallbackPaths.map {
                SpineCandidate(id: "", href: $0, path: $0, properties: "")
            }
        }

        var chapters: [ParsedChapterInput] = []
        var totalRemovedSpam = 0
        var novelImages: [String: String] = [:]
        var imageDataCache: [String: String?] = [:]

        func extractChapters(
            from items: [SpineCandidate],
            minWords: Int,
            ignoreExclusions: Bool,
            reportProgress: Bool
        ) {
            chapters.removeAll(keepingCapacity: true)
            totalRemovedSpam = 0
            let totalItems = items.count
            var processedCount = 0

            for spineItem in items {
                processedCount += 1
                if reportProgress && (processedCount == 1 || processedCount % 20 == 0) {
                    onProgress?(processedCount, totalItems)
                }

                autoreleasepool {
                    let lowerPath = spineItem.path.lowercased()
                    if !ignoreExclusions {
                        if excludedPaths.contains(lowerPath) { return }
                        if spineItem.properties.lowercased().split(separator: " ").contains("nav") { return }
                        if isExcludedFilenameOrId(hrefOrPath: spineItem.href, itemId: spineItem.id) { return }
                    }

                    guard let htmlData = source.readDataIfPresent(path: spineItem.path),
                          let html = decodeHTMLString(htmlData) else {
                        return
                    }

                    let htmlWithImages = injectImageMarkers(
                        into: html,
                        htmlPath: spineItem.path,
                        source: source,
                        images: &novelImages,
                        cache: &imageDataCache
                    )
                    let parsedPage = parseXHTMLPage(data: Data(htmlWithImages.utf8), html: htmlWithImages)
                    let stripResult = VietnameseSpamStripper.stripSpamLines(parsedPage.lines)
                    let rawParagraphs = VietnameseSpamStripper.splitParagraphs(stripResult.cleaned)
                    let tocLabel = tocLabelByPath[lowerPath]

                    if !ignoreExclusions && isNonChapterEpubPage(
                        parsed: parsedPage,
                        tocLabel: tocLabel,
                        cleanedParagraphs: rawParagraphs.filter { !ChapterImageMarker.isMarker($0) },
                        suggestedTitle: suggestedTitle,
                        suggestedAuthor: suggestedAuthor
                    ) {
                        return
                    }

                    if ignoreExclusions && isTocLikePage(parsedPage) {
                        return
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
                    let textOnlyParagraphs = paragraphs.filter { !ChapterImageMarker.isMarker($0) }
                    let wordCount = VietnameseSpamStripper.countWords(paragraphs)
                    if textOnlyParagraphs.isEmpty || wordCount < minWords {
                        return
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

            if reportProgress && totalItems > 0 {
                onProgress?(totalItems, totalItems)
            }
        }

        extractChapters(
            from: orderedSpineItems,
            minWords: VietnameseSpamStripper.minEPUBChapterWords,
            ignoreExclusions: false,
            reportProgress: true
        )
        if chapters.isEmpty {
            extractChapters(
                from: orderedSpineItems,
                minWords: 1,
                ignoreExclusions: false,
                reportProgress: true
            )
        }

        // Rescue fallback when OPF spine yielded 0 chapters (e.g., broken OPF or combined HTML file)
        if chapters.isEmpty {
            let allHTMLCandidates = source.allPaths
                .filter { VietnameseSpamStripper.matches(Self.htmlExtensionRegex, in: $0) }
                .sorted { $0.localizedStandardCompare($1) == .orderedAscending }
                .map { SpineCandidate(id: "", href: $0, path: $0, properties: "") }

            extractChapters(
                from: allHTMLCandidates,
                minWords: 1,
                ignoreExclusions: true,
                reportProgress: true
            )

            // If still a single giant combined page with chapter headings, split with TXTNovelImporter
            if chapters.count <= 1 {
                let combinedLines = chapters.first?.paragraphs ?? allHTMLCandidates.flatMap { candidate -> [String] in
                    guard let htmlData = source.readDataIfPresent(path: candidate.path),
                          let html = decodeHTMLString(htmlData) else { return [] }
                    return parseXHTMLPage(data: htmlData, html: html).lines
                }
                if !combinedLines.isEmpty {
                    let headingCount = combinedLines.filter {
                        VietnameseSpamStripper.matches(VietnameseSpamStripper.chapterHeadingRegex, in: $0)
                    }.count
                    if headingCount >= 2 {
                        let txtSplit = TXTNovelImporter().parse(
                            rawText: combinedLines.joined(separator: "\n"),
                            fallbackTitle: suggestedTitle
                        )
                        if !txtSplit.chapters.isEmpty {
                            chapters = txtSplit.chapters
                            totalRemovedSpam += txtSplit.removedSpamLines
                        }
                    }
                }
            }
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
            sourceType: .epub,
            images: novelImages.isEmpty ? nil : novelImages
        )
    }

    // MARK: - DRM & Cover Helpers

    private func checkDRMProtection(in source: EPUBContentSource) throws {
        if let rightsData = source.readDataIfPresent(path: "META-INF/rights.xml"),
           let rightsXML = decodeHTMLString(rightsData),
           VietnameseSpamStripper.matches(Self.drmMarkerRegex, in: rightsXML) {
            throw NovelImportError.invalidEPUBArchive(
                "Tệp EPUB này có khóa bản quyền (DRM) nên không thể giải mã."
            )
        }

        if let encData = source.readDataIfPresent(path: "META-INF/encryption.xml"),
           let encXML = decodeHTMLString(encData),
           VietnameseSpamStripper.matches(Self.drmMarkerRegex, in: encXML) {
            let isFontObfuscationOnly = isFontEmbeddingOnlyEncryption(encXML)
            if !isFontObfuscationOnly {
                throw NovelImportError.invalidEPUBArchive(
                    "Tệp EPUB này có khóa bản quyền (DRM) nên không thể giải mã."
                )
            }
        }
    }

    private func isFontEmbeddingOnlyEncryption(_ xml: String) -> Bool {
        let lower = xml.lowercased()
        let hasFontAlgorithm =
            lower.contains("idpf.org/2008/embedding") ||
            lower.contains("ns.adobe.com/pdf/enc#rc")
        guard hasFontAlgorithm else { return false }

        // If any CipherReference points to HTML/OPF content or non-font AES/RSA algorithm, treat as DRM
        if lower.contains(".xhtml") || lower.contains(".html") || lower.contains(".opf") {
            return false
        }
        if lower.contains("xmlenc#aes") || lower.contains("xmlenc#rsa") || lower.contains("fairplay") {
            return false
        }
        return true
    }

    private func downscaleCoverIfNeeded(_ data: Data, mimeType: String) -> (Data, String) {
        guard data.count > Self.maxRawCoverBytes, mimeType != "image/svg+xml" else {
            return (data, mimeType)
        }
        guard let imageSource = CGImageSourceCreateWithData(data as CFData, nil) else {
            return (data, mimeType)
        }
        let thumbOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: Self.maxCoverPixelDimension,
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(
            imageSource,
            0,
            thumbOptions as CFDictionary
        ) else {
            return (data, mimeType)
        }
        let outData = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            outData as CFMutableData,
            UTType.jpeg.identifier as CFString,
            1,
            nil
        ) else {
            return (data, mimeType)
        }
        let destOptions: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: 0.78,
        ]
        CGImageDestinationAddImage(destination, cgImage, destOptions as CFDictionary)
        guard CGImageDestinationFinalize(destination), outData.length > 0 else {
            return (data, mimeType)
        }
        let resized = outData as Data
        if resized.count < data.count {
            return (resized, "image/jpeg")
        }
        return (data, mimeType)
    }

    // MARK: - Path & Encoding Utilities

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

    // MARK: - XML Parsing (container.xml, OPF & NCX)

    private func parseContainerXML(_ data: Data) -> String? {
        let delegate = ContainerXMLParserDelegate()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        if parser.parse(), let path = delegate.rootFilePath, !path.isEmpty {
            return path
        }
        if let xml = decodeHTMLString(data),
           let fallbackPath = firstCapture(Self.containerFullPathRegex, in: xml),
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
        if parser.parse() {
            let doc = delegate.buildDocument()
            if !doc.manifest.isEmpty || doc.title != nil {
                return doc
            }
        }

        // Retry after escaping stray '&' entities and trimming leading BOM/whitespace
        if let rawXML = decodeHTMLString(data) {
            let trimmedXML = rawXML.trimmingCharacters(in: .whitespacesAndNewlines)
            let sanitizedXML = VietnameseSpamStripper.replacingMatches(
                Self.strayAmpersandRegex,
                in: trimmedXML,
                with: "&amp;"
            )
            if let sanitizedData = sanitizedXML.data(using: .utf8) {
                let retryDelegate = OPFXMLParserDelegate()
                let retryParser = XMLParser(data: sanitizedData)
                retryParser.delegate = retryDelegate
                if retryParser.parse() {
                    let doc = retryDelegate.buildDocument()
                    if !doc.manifest.isEmpty || doc.title != nil {
                        return doc
                    }
                }
            }

            // Regex fallback for severely malformed OPFs
            return parseOPFRegexFallback(sanitizedXML)
        }

        return nil
    }

    private func parseOPFRegexFallback(_ xml: String) -> OPFDocument? {
        let title = extractXMLTagText(xml, tag: "title")
        let author = extractXMLTagText(xml, tag: "creator")
        let description = extractXMLTagText(xml, tag: "description")
        let spineTocId = firstCapture(Self.spineTocAttrRegex, in: xml)

        var coverMetaContent: String?
        let xmlRange = NSRange(xml.startIndex..<xml.endIndex, in: xml)
        for match in Self.metaTagRegex.matches(in: xml, options: [], range: xmlRange) {
            guard let attrRange = Range(match.range(at: 1), in: xml) else { continue }
            let attrs = String(xml[attrRange])
            if firstCapture(Self.coverNameAttrRegex, in: attrs) != nil,
               let content = firstCapture(Self.contentAttrRegex, in: attrs),
               !content.isEmpty {
                coverMetaContent = decodeXMLEntities(content).trimmingCharacters(in: .whitespacesAndNewlines)
                break
            }
        }

        var manifest: [OPFManifestItem] = []
        for match in Self.itemTagRegex.matches(in: xml, options: [], range: xmlRange) {
            guard let attrRange = Range(match.range(at: 1), in: xml) else { continue }
            let attrs = String(xml[attrRange])
            guard let id = firstCapture(Self.idAttrRegex, in: attrs),
                  let href = firstCapture(Self.hrefAttrRegex, in: attrs) else {
                continue
            }
            let mediaType = firstCapture(Self.mediaTypeAttrRegex, in: attrs) ?? ""
            let properties = firstCapture(Self.propertiesAttrRegex, in: attrs) ?? ""
            manifest.append(
                OPFManifestItem(
                    id: decodeXMLEntities(id),
                    href: decodeXMLEntities(href),
                    mediaType: decodeXMLEntities(mediaType),
                    properties: decodeXMLEntities(properties)
                )
            )
        }

        var spineRefs: [String] = []
        for match in Self.itemrefTagRegex.matches(in: xml, options: [], range: xmlRange) {
            guard let attrRange = Range(match.range(at: 1), in: xml) else { continue }
            let attrs = String(xml[attrRange])
            if let idref = firstCapture(Self.idrefAttrRegex, in: attrs) {
                spineRefs.append(decodeXMLEntities(idref))
            }
        }

        var guideRefs: [OPFGuideReference] = []
        for match in Self.guideRefTagRegex.matches(in: xml, options: [], range: xmlRange) {
            guard let attrRange = Range(match.range(at: 1), in: xml) else { continue }
            let attrs = String(xml[attrRange])
            if let type = firstCapture(Self.typeAttrRegex, in: attrs),
               let href = firstCapture(Self.hrefAttrRegex, in: attrs) {
                guideRefs.append(
                    OPFGuideReference(
                        type: decodeXMLEntities(type),
                        href: decodeXMLEntities(href)
                    )
                )
            }
        }

        if manifest.isEmpty && title == nil {
            return nil
        }

        return OPFDocument(
            title: title,
            author: author,
            description: description,
            coverMetaContent: coverMetaContent,
            spineTocId: spineTocId,
            manifest: manifest,
            spineItemRefs: spineRefs,
            guideReferences: guideRefs
        )
    }

    private func extractXMLTagText(_ xml: String, tag: String) -> String? {
        let pattern = "<(?:[a-z0-9_-]+:)?\(tag)\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?\(tag)>"
        guard let raw = firstCapture(pattern: pattern, in: xml) else { return nil }
        let cleaned = collapseWhitespace(stripTagsAndDecodeEntities(raw))
        return cleaned.isEmpty ? nil : cleaned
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

        var scope = navHtml
        let fullRange = NSRange(navHtml.startIndex..<navHtml.endIndex, in: navHtml)
        if let match = Self.navTocBlockRegex.firstMatch(in: navHtml, options: [], range: fullRange) ??
            Self.navAnyBlockRegex.firstMatch(in: navHtml, options: [], range: fullRange),
           let groupRange = Range(match.range(at: 1), in: navHtml) {
            scope = String(navHtml[groupRange])
        }

        let scopeRange = NSRange(scope.startIndex..<scope.endIndex, in: scope)
        for match in Self.navAnchorRegex.matches(in: scope, options: [], range: scopeRange) {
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

    // MARK: - Cover HTML Extraction

    private func extractImageFromCoverHTML(
        source: EPUBContentSource,
        htmlPath: String
    ) -> String? {
        guard let data = source.readDataIfPresent(path: htmlPath),
              let html = decodeHTMLString(data) else {
            return nil
        }

        for regex in [Self.imgSrcRegex, Self.svgImageHrefRegex] {
            let range = NSRange(html.startIndex..<html.endIndex, in: html)
            if let match = regex.firstMatch(in: html, options: [], range: range),
               let srcRange = Range(match.range(at: 1), in: html) {
                let htmlDir = parentDirectory(of: htmlPath)
                let resolved = resolveZipPath(baseDir: htmlDir, href: String(html[srcRange]))
                if source.contains(path: resolved) {
                    return resolved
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

    // MARK: - EPUB Illustration Extraction

    private static let imgTagRegex = compile(#"<(img|image)\b([^>]*?)/?>"#)
    private static let imgAttrRegex = compile(#"([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*["']([^"']*)["']"#)
    private static let headDivOpenRegex = compile(#"<div\b[^>]*\bclass=["'][^"']*\bhead\b[^"']*["'][^>]*>"#)
    private static let headLayoutTokenRegex = compile(#"\b(high|left|middle|right|low)\b"#)

    /// Replaces `<img>` / `<svg image>` tags with `[[img:role~layout:key|alt]]`
    /// marker lines and stores each unique image once as a data URL.
    private func injectImageMarkers(
        into html: String,
        htmlPath: String,
        source: EPUBContentSource,
        images: inout [String: String],
        cache: inout [String: String?]
    ) -> String {
        let fullRange = NSRange(html.startIndex..<html.endIndex, in: html)
        let matches = Self.imgTagRegex.matches(in: html, options: [], range: fullRange)
        guard !matches.isEmpty else { return html }

        let htmlDir = parentDirectory(of: htmlPath)
        var out = ""
        out.reserveCapacity(html.count + matches.count * 40)
        var cursor = html.startIndex

        for match in matches {
            guard let tagRange = Range(match.range, in: html) else { continue }
            out += html[cursor..<tagRange.lowerBound]

            let attrs = parseImageTagAttributes(String(html[tagRange]))
            let rawSrc = (attrs["src"] ?? attrs["xlink:href"] ?? attrs["href"] ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let isRemote = rawSrc.hasPrefix("http://") || rawSrc.hasPrefix("https://") || rawSrc.hasPrefix("//")
            if rawSrc.isEmpty || isRemote {
                cursor = tagRange.upperBound
                continue
            }

            let headLayout = enclosingHeadLayout(in: html, before: tagRange.lowerBound)
            let className = attrs["class"] ?? ""

            var key: String?
            var dataUrl: String?

            if rawSrc.lowercased().hasPrefix("data:image/") {
                let inlineKey = "inline-\(htmlPath.lowercased())-\(html.distance(from: html.startIndex, to: tagRange.lowerBound))"
                key = inlineKey
                dataUrl = rawSrc
            } else {
                let cleanSrc = rawSrc
                    .split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? rawSrc
                let withoutQuery = cleanSrc
                    .split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? cleanSrc
                let resolved = resolveZipPath(baseDir: htmlDir, href: withoutQuery)
                let cacheKey = resolved.lowercased()
                if let cached = cache[cacheKey] {
                    dataUrl = cached
                } else {
                    var loaded: String?
                    if let data = source.readDataIfPresent(path: resolved), !data.isEmpty {
                        let mime = inferImageMimeType(path: resolved, declaredMediaType: nil)
                        loaded = "data:\(mime);base64,\(data.base64EncodedString())"
                    }
                    cache[cacheKey] = loaded
                    dataUrl = loaded
                }
                key = cacheKey
            }

            if let key, let dataUrl, !dataUrl.isEmpty {
                images[key] = dataUrl
                let role = resolveChapterImageRole(className: className, src: rawSrc)
                let alt = (attrs["alt"] ?? "")
                    .replacingOccurrences(of: "]", with: " ")
                    .replacingOccurrences(of: "\n", with: " ")
                    .replacingOccurrences(of: "&", with: "&amp;")
                    .replacingOccurrences(of: "<", with: "&lt;")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                let layoutSuffix: String
                if let headLayout, headLayout != "high", role == .art || role == .flourish {
                    layoutSuffix = "~\(headLayout)"
                } else {
                    layoutSuffix = ""
                }
                let altSuffix = alt.isEmpty ? "" : "|\(alt)"
                out += "\n[[img:\(role.rawValue)\(layoutSuffix):\(key)\(altSuffix)]]\n"
            }

            cursor = tagRange.upperBound
        }
        out += html[cursor...]
        return out
    }

    private func parseImageTagAttributes(_ tag: String) -> [String: String] {
        var result: [String: String] = [:]
        let fullRange = NSRange(tag.startIndex..<tag.endIndex, in: tag)
        for match in Self.imgAttrRegex.matches(in: tag, options: [], range: fullRange) {
            guard let nameRange = Range(match.range(at: 1), in: tag),
                  let valueRange = Range(match.range(at: 2), in: tag) else { continue }
            let name = String(tag[nameRange]).lowercased()
            if result[name] == nil {
                result[name] = String(tag[valueRange])
            }
        }
        return result
    }

    private func enclosingHeadLayout(in html: String, before position: String.Index) -> String? {
        let prefix = String(html[html.startIndex..<position])
        let range = NSRange(prefix.startIndex..<prefix.endIndex, in: prefix)
        guard let last = Self.headDivOpenRegex.matches(in: prefix, options: [], range: range).last,
              let classRange = Range(last.range, in: prefix) else {
            return nil
        }
        let tag = String(prefix[classRange])
        guard let classMatch = tag.range(of: #"class=["']([^"']*)["']"#, options: .regularExpression) else {
            return nil
        }
        let classValue = String(tag[classMatch])
        let classRangeNS = NSRange(classValue.startIndex..<classValue.endIndex, in: classValue)
        guard let token = Self.headLayoutTokenRegex.firstMatch(in: classValue, options: [], range: classRangeNS),
              let tokenRange = Range(token.range(at: 1), in: classValue) else {
            return nil
        }
        return String(classValue[tokenRange]).lowercased()
    }

    private func resolveChapterImageRole(className: String, src: String) -> ChapterImageRole {
        let hint = "\(className) \(src)".lowercased()
        if hint.range(of: #"(?:^|[-_\s/])(?:cover|bia)(?:[-_.\s]|$)"#, options: .regularExpression) != nil {
            return .figure
        }
        if hint.range(of: #"(?:scene|break|divider|separator|ornament-scene)"#, options: .regularExpression) != nil {
            if hint.contains("flourish") { return .flourish }
            return .scene
        }
        if hint.range(of: #"(?:ending|tail-piece|end-piece|the-end)"#, options: .regularExpression) != nil {
            return .ending
        }
        if hint.range(of: #"(?:flourish|inline-ornament)"#, options: .regularExpression) != nil {
            return .flourish
        }
        if hint.range(of: #"(?:crest|emblem|badge|coat)"#, options: .regularExpression) != nil {
            return .crest
        }
        if hint.range(of: #"(?:^|[-_\s/])(?:art|head|header|illustration)(?:[-_.\s]|$)"#, options: .regularExpression) != nil {
            return .art
        }
        return .figure
    }

    private static let imageMarkerInlineRegex = try! NSRegularExpression(
        pattern: #"\[\[img:[^\]]+\]\]"#
    )

    /// Splits a line so each `[[img:...]]` marker becomes its own paragraph.
    private func splitImageMarkers(in line: String) -> [String] {
        guard line.contains("[[img:") else { return [line] }
        let ns = line as NSString
        let matches = Self.imageMarkerInlineRegex.matches(
            in: line,
            options: [],
            range: NSRange(location: 0, length: ns.length)
        )
        guard !matches.isEmpty else { return [line] }
        var out: [String] = []
        var cursor = 0
        for match in matches {
            if match.range.location > cursor {
                let before = ns.substring(with: NSRange(location: cursor, length: match.range.location - cursor))
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !before.isEmpty { out.append(before) }
            }
            out.append(ns.substring(with: match.range))
            cursor = match.range.location + match.range.length
        }
        if cursor < ns.length {
            let tail = ns.substring(with: NSRange(location: cursor, length: ns.length - cursor))
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !tail.isEmpty { out.append(tail) }
        }
        return out
    }

    private func parseXHTMLPage(data: Data, html: String) -> ParsedHTMLPage {
        let delegate = XHTMLPageParserDelegate()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        var parsed = parser.parse() && !delegate.lines.isEmpty
        if parsed {
            let markerCount = delegate.lines.filter { $0.contains("[[img:") }.count
            if markerCount > 0 {
                let expected = Self.imgTagRegex.numberOfMatches(
                    in: html,
                    options: [],
                    range: NSRange(html.startIndex..<html.endIndex, in: html)
                )
                // XMLParser drops placeholder text if a marker sits inside a
                // malformed/unknown element; fall back to the regex parser.
                if markerCount < expected {
                    parsed = false
                }
            }
        }
        if parsed {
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

        return parseHTMLFallback(html)
    }

    private func parseHTMLFallback(_ html: String) -> ParsedHTMLPage {
        let headTitle = firstCapture(Self.titleTagRegex, in: html)
            .map { collapseWhitespace(stripTagsAndDecodeEntities($0)) }
            .flatMap { $0.isEmpty ? nil : $0 }

        let bodyHtml: String
        if let bodyContent = firstCapture(Self.bodyTagRegex, in: html) {
            bodyHtml = bodyContent
        } else {
            bodyHtml = html
        }

        var cleanedBody = VietnameseSpamStripper.replacingMatches(Self.scriptTagRegex, in: bodyHtml, with: "")
        cleanedBody = VietnameseSpamStripper.replacingMatches(Self.styleTagRegex, in: cleanedBody, with: "")

        var headings: [String] = []
        let cleanedRange = NSRange(cleanedBody.startIndex..<cleanedBody.endIndex, in: cleanedBody)
        for match in Self.headingTagRegex.matches(in: cleanedBody, options: [], range: cleanedRange) {
            if headings.count >= 2 { break }
            if let textRange = Range(match.range(at: 2), in: cleanedBody) {
                let text = collapseWhitespace(stripTagsAndDecodeEntities(String(cleanedBody[textRange])))
                if !text.isEmpty {
                    headings.append(text)
                }
            }
        }

        let headingTitle = Self.combineHeadingCandidates(headings)

        var withBreaks = VietnameseSpamStripper.replacingMatches(Self.lineBreakTagRegex, in: cleanedBody, with: "\n")
        withBreaks = VietnameseSpamStripper.replacingMatches(Self.blockCloseTagRegex, in: withBreaks, with: "\n")

        let plainText = decodeXMLEntities(
            VietnameseSpamStripper.replacingMatches(Self.htmlTagRegex, in: withBreaks, with: "")
        )
        let rawLines = plainText
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { collapseWhitespace(String($0)) }
            .filter { !$0.isEmpty }
        let lines = rawLines.flatMap { splitImageMarkers(in: $0) }

        var anchorCount = 0
        var anchorTextLength = 0
        for match in Self.anchorTagRegex.matches(in: cleanedBody, options: [], range: cleanedRange) {
            if let textRange = Range(match.range(at: 1), in: cleanedBody) {
                let compactCount = stripTagsAndDecodeEntities(String(cleanedBody[textRange]))
                    .unicodeScalars
                    .filter { !CharacterSet.whitespacesAndNewlines.contains($0) }
                    .count
                if compactCount > 0 {
                    anchorCount += 1
                    anchorTextLength += compactCount
                }
            }
        }

        let hasTocNavMarker = VietnameseSpamStripper.matches(Self.tocNavMarkerRegex, in: cleanedBody)

        let htmlRange = NSRange(html.startIndex..<html.endIndex, in: html)
        let hasSemanticBody: Bool
        if let m = Self.bodyEpubTypeRegex.firstMatch(in: html, options: [], range: htmlRange),
           let r = Range(m.range(at: 1), in: html) {
            hasSemanticBody = VietnameseSpamStripper.matches(Self.semanticExcludedBodyTypeRegex, in: String(html[r]))
        } else {
            hasSemanticBody = false
        }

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
        return VietnameseSpamStripper.replacingMatches(Self.htmlStemSuffixRegex, in: base, with: "")
    }

    private func normalizeTokenName(_ name: String) -> String {
        let stripped = VietnameseSpamStripper.stripVietnameseDiacritics(name).lowercased()
        return VietnameseSpamStripper.replacingMatches(Self.tokenSeparatorRegex, in: stripped, with: "-")
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    }

    private func isTocLikePage(_ parsed: ParsedHTMLPage) -> Bool {
        if parsed.hasTocNavMarker {
            return true
        }

        let totalBodyChars = parsed.lines.reduce(0) { sum, line in
            sum + line.unicodeScalars.filter { !CharacterSet.whitespacesAndNewlines.contains($0) }.count
        }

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

        if parsed.lines.count > 25 && hasExplicitChapterHeading {
            return false
        }

        let normBookTitle = VietnameseSpamStripper.normalizeTitleForCompare(suggestedTitle)
        let normAuthor = suggestedAuthor.map { VietnameseSpamStripper.normalizeTitleForCompare($0) } ?? ""
        var metadataLineCount = 0
        var nonMetadataLines: [String] = []
        var nonMetadataWords = 0

        for line in parsed.lines {
            if VietnameseSpamStripper.matches(VietnameseSpamStripper.metadataLineRegex, in: line) {
                metadataLineCount += 1
                continue
            }
            if line.count <= 140 {
                let normLine = VietnameseSpamStripper.normalizeTitleForCompare(line)
                if !normLine.isEmpty && (normLine == normBookTitle || (!normAuthor.isEmpty && normLine == normAuthor)) {
                    continue
                }
            }
            nonMetadataLines.append(line)
            nonMetadataWords += VietnameseSpamStripper.countWords([line])
            if nonMetadataWords >= 60 && metadataLineCount == 0 && hasExplicitChapterHeading {
                return false
            }
        }

        if metadataLineCount > 0 {
            let proseWords = nonMetadataWords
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
        let stripped = text.contains("<")
            ? VietnameseSpamStripper.replacingMatches(Self.htmlTagRegex, in: text, with: " ")
            : text
        return decodeXMLEntities(stripped)
    }

    private func decodeXMLEntities(_ text: String) -> String {
        guard text.contains("&") else { return text }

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

        if output.contains("&#") {
            let matches = Self.decimalEntityRegex.matches(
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

            let hexMatches = Self.hexEntityRegex.matches(
                in: output,
                options: [],
                range: NSRange(output.startIndex..<output.endIndex, in: output)
            ).reversed()
            for match in hexMatches {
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
        VietnameseSpamStripper.collapseWhitespace(text)
    }

    private func firstCapture(_ regex: NSRegularExpression, in text: String) -> String? {
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        guard let match = regex.firstMatch(in: text, options: [], range: range),
              let captureRange = Range(match.range(at: 1), in: text) else {
            return nil
        }
        return String(text[captureRange])
    }

    private func firstCapture(pattern: String, in text: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return nil
        }
        return firstCapture(regex, in: text)
    }

    private static func compile(_ pattern: String, caseInsensitive: Bool = true) -> NSRegularExpression {
        let options: NSRegularExpression.Options = caseInsensitive ? [.caseInsensitive] : []
        do {
            return try NSRegularExpression(pattern: pattern, options: options)
        } catch {
            preconditionFailure("Invalid EPUB regex pattern: \(pattern) -> \(error)")
        }
    }

    // MARK: - EPUB Source Abstraction (Flat ZIP & Directory Package)

    private protocol EPUBContentSource {
        var allPaths: [String] { get }
        func contains(path: String) -> Bool
        func readDataIfPresent(path: String) -> Data?
    }

    private static func normalizeLookupPath(_ path: String) -> String {
        path.replacingOccurrences(of: "\\", with: "/")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            .lowercased()
    }

    private struct ArchiveEPUBSource: EPUBContentSource {
        let archive: Archive
        let entriesByPath: [String: Entry]
        let allPaths: [String]

        init(archive: Archive) {
            self.archive = archive
            var index: [String: Entry] = [:]
            var paths: [String] = []
            for entry in archive where entry.type == .file {
                paths.append(entry.path)
                let normalized = EPUBNovelImporter.normalizeLookupPath(entry.path)
                index[normalized] = entry
                if let decoded = normalized.removingPercentEncoding, decoded != normalized {
                    index[decoded] = entry
                }
            }
            self.entriesByPath = index
            self.allPaths = paths
        }

        func contains(path: String) -> Bool {
            entry(for: path) != nil
        }

        func readDataIfPresent(path: String) -> Data? {
            guard let entry = entry(for: path) else { return nil }
            var data = Data()
            let reserveBytes = min(Int(clamping: entry.uncompressedSize), EPUBNovelImporter.maxReserveCapacityBytes)
            if reserveBytes > 0 {
                data.reserveCapacity(reserveBytes)
            }
            do {
                _ = try archive.extract(entry, bufferSize: 32 * 1024) { chunk in
                    data.append(chunk)
                }
                return data
            } catch {
                return nil
            }
        }

        private func entry(for path: String) -> Entry? {
            let normalized = EPUBNovelImporter.normalizeLookupPath(path)
            if let direct = entriesByPath[normalized] {
                return direct
            }
            if let decoded = normalized.removingPercentEncoding {
                return entriesByPath[decoded]
            }
            return nil
        }
    }

    private struct DirectoryEPUBSource: EPUBContentSource {
        let filesByPath: [String: URL]
        let allPaths: [String]

        init(rootURL: URL) throws {
            let standardizedRoot = rootURL.standardizedFileURL
            let rootPrefix = standardizedRoot.path.hasSuffix("/")
                ? standardizedRoot.path
                : standardizedRoot.path + "/"

            var map: [String: URL] = [:]
            var paths: [String] = []

            if let enumerator = FileManager.default.enumerator(
                at: standardizedRoot,
                includingPropertiesForKeys: [.isRegularFileKey],
                options: [.skipsHiddenFiles]
            ) {
                for case let fileURL as URL in enumerator {
                    let values = try? fileURL.resourceValues(forKeys: [.isRegularFileKey])
                    guard values?.isRegularFile == true else { continue }
                    let fullPath = fileURL.standardizedFileURL.path
                    let relPath: String
                    if fullPath.hasPrefix(rootPrefix) {
                        relPath = String(fullPath.dropFirst(rootPrefix.count))
                    } else {
                        relPath = fileURL.lastPathComponent
                    }
                    paths.append(relPath)
                    let normalized = EPUBNovelImporter.normalizeLookupPath(relPath)
                    map[normalized] = fileURL
                    if let decoded = normalized.removingPercentEncoding, decoded != normalized {
                        map[decoded] = fileURL
                    }
                }
            }

            self.filesByPath = map
            self.allPaths = paths
        }

        func contains(path: String) -> Bool {
            url(for: path) != nil
        }

        func readDataIfPresent(path: String) -> Data? {
            guard let url = url(for: path) else { return nil }
            return try? Data(contentsOf: url)
        }

        private func url(for path: String) -> URL? {
            let normalized = EPUBNovelImporter.normalizeLookupPath(path)
            if let direct = filesByPath[normalized] {
                return direct
            }
            if let decoded = normalized.removingPercentEncoding {
                return filesByPath[decoded]
            }
            return nil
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

            let cleaned = VietnameseSpamStripper.collapseWhitespace(activeBuffer)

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
                    let cleaned = VietnameseSpamStripper.collapseWhitespace(textBuffer)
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
                let cleaned = VietnameseSpamStripper.collapseWhitespace(headTitleBuffer)
                if !cleaned.isEmpty && headTitle == nil {
                    headTitle = cleaned
                }
                return
            }

            guard inBody else { return }

            if local == activeHeadingTag {
                let cleaned = VietnameseSpamStripper.collapseWhitespace(headingBuffer)
                if !cleaned.isEmpty && headings.count < 2 {
                    headings.append(cleaned)
                }
                activeHeadingTag = nil
                headingBuffer = ""
            }

            if local == "a" && inAnchor {
                inAnchor = false
                let compactCount = anchorBuffer.unicodeScalars
                    .filter { !CharacterSet.whitespacesAndNewlines.contains($0) }
                    .count
                if compactCount > 0 {
                    anchorCount += 1
                    anchorTextLength += compactCount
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

        private static let imageMarkerRegex = try! NSRegularExpression(
            pattern: #"\[\[img:[^\]]+\]\]"#
        )

        private func flushCurrentLine() {
            let cleaned = VietnameseSpamStripper.collapseWhitespace(currentLineBuffer)
            currentLineBuffer = ""
            guard !cleaned.isEmpty else { return }
            guard cleaned.contains("[[img:") else {
                lines.append(cleaned)
                return
            }
            // Emit illustration markers as their own paragraph slots so the
            // reader can render them as figures instead of inline text.
            let ns = cleaned as NSString
            let matches = Self.imageMarkerRegex.matches(
                in: cleaned,
                options: [],
                range: NSRange(location: 0, length: ns.length)
            )
            var cursor = 0
            for match in matches {
                if match.range.location > cursor {
                    let before = ns.substring(with: NSRange(location: cursor, length: match.range.location - cursor))
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    if !before.isEmpty { lines.append(before) }
                }
                lines.append(ns.substring(with: match.range))
                cursor = match.range.location + match.range.length
            }
            if cursor < ns.length {
                let tail = ns.substring(with: NSRange(location: cursor, length: ns.length - cursor))
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !tail.isEmpty { lines.append(tail) }
            }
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
