import Foundation

public final class CompositeNovelImporter: NovelImporting {
    private let txtImporter = TXTNovelImporter()
    private let epubImporter = EPUBNovelImporter()

    public init() {}

    public func parseFile(at url: URL) async throws -> ImportParseOutcome {
        try await parseFile(at: url, onProgress: nil)
    }

    public func parseFile(
        at url: URL,
        onProgress: (@Sendable (Int, Int) -> Void)?
    ) async throws -> ImportParseOutcome {
        let epub = epubImporter
        let txt = txtImporter
        return try await Task.detached(priority: .userInitiated) {
            try Self.parseFileSynchronously(
                at: url,
                epubImporter: epub,
                txtImporter: txt,
                onProgress: onProgress
            )
        }.value
    }

    public func parseTXT(data: Data, fileName: String) async throws -> ParsedImportResult {
        let txt = txtImporter
        return try await Task.detached(priority: .userInitiated) {
            try txt.parse(data: data, fileName: fileName)
        }.value
    }

    public func parseEPUB(data: Data, fileName: String) async throws -> ParsedImportResult {
        let epub = epubImporter
        return try await Task.detached(priority: .userInitiated) {
            try epub.parse(data: data, fileName: fileName)
        }.value
    }

    public func parseBackupOrJSON(data: Data, fileName: String) async throws -> ImportParseOutcome {
        try await Task.detached(priority: .userInitiated) {
            try Self.parseBackupOrJSONSynchronously(data: data, fileName: fileName)
        }.value
    }

    // MARK: - Synchronous Off-Main-Actor Helpers

    private static func isTemporaryLocalURL(_ url: URL) -> Bool {
        let tempPath = FileManager.default.temporaryDirectory.standardizedFileURL.path
        let urlPath = url.standardizedFileURL.path
        return urlPath.hasPrefix(tempPath) || urlPath.contains("/tmp/")
    }

    private static func parseFileSynchronously(
        at url: URL,
        epubImporter: EPUBNovelImporter,
        txtImporter: TXTNovelImporter,
        onProgress: (@Sendable (Int, Int) -> Void)?
    ) throws -> ImportParseOutcome {
        let isTemp = isTemporaryLocalURL(url)
        let didAccess = isTemp ? false : url.startAccessingSecurityScopedResource()
        defer {
            if didAccess {
                url.stopAccessingSecurityScopedResource()
            }
        }

        let fileName = url.lastPathComponent.isEmpty ? "Truyện mới nhập" : url.lastPathComponent
        let ext = url.pathExtension.lowercased()

        let resourceValues = try? url.resourceValues(forKeys: [.isDirectoryKey])
        if resourceValues?.isDirectory == true || ext == "epub" {
            if isTemp || resourceValues?.isDirectory == true {
                return .novel(
                    try epubImporter.parse(fileURL: url, fileName: fileName, onProgress: onProgress)
                )
            }

            return try coordinateEPUBRead(
                at: url,
                fileName: fileName,
                epubImporter: epubImporter,
                onProgress: onProgress
            )
        }

        let data = isTemp ? (try Data(contentsOf: url)) : (try readCoordinatedData(from: url))

        switch ext {
        case "json":
            return try parseBackupOrJSONSynchronously(data: data, fileName: fileName)
        case "txt":
            return .novel(try txtImporter.parse(data: data, fileName: fileName))
        default:
            if data.starts(with: [0x50, 0x4B, 0x03, 0x04]) {
                return .novel(
                    try epubImporter.parse(data: data, fileName: fileName, onProgress: onProgress)
                )
            }
            if let text = try? txtImporter.decodeTextData(data),
               text.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("{") {
                if let outcome = try? parseBackupOrJSONSynchronously(data: data, fileName: fileName) {
                    return outcome
                }
            }
            return .novel(try txtImporter.parse(data: data, fileName: fileName))
        }
    }

    private static func coordinateEPUBRead(
        at url: URL,
        fileName: String,
        epubImporter: EPUBNovelImporter,
        onProgress: (@Sendable (Int, Int) -> Void)?
    ) throws -> ImportParseOutcome {
        var coordinatorError: NSError?
        var parseResult: Result<ParsedImportResult, Error>?

        let coordinator = NSFileCoordinator()
        coordinator.coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinatorError) { coordinatedURL in
            parseResult = Result {
                let values = try? coordinatedURL.resourceValues(forKeys: [.isDirectoryKey])
                if values?.isDirectory == true {
                    return try epubImporter.parse(
                        fileURL: coordinatedURL,
                        fileName: fileName,
                        onProgress: onProgress
                    )
                }
                do {
                    return try epubImporter.parse(
                        fileURL: coordinatedURL,
                        fileName: fileName,
                        onProgress: onProgress
                    )
                } catch {
                    let tempCopy = FileManager.default.temporaryDirectory
                        .appendingPathComponent("epub-copy-\(UUID().uuidString).epub")
                    defer { try? FileManager.default.removeItem(at: tempCopy) }
                    if (try? FileManager.default.copyItem(at: coordinatedURL, to: tempCopy)) != nil {
                        return try epubImporter.parse(
                            fileURL: tempCopy,
                            fileName: fileName,
                            onProgress: onProgress
                        )
                    }
                    throw error
                }
            }
        }

        if coordinatorError != nil {
            return .novel(
                try epubImporter.parse(fileURL: url, fileName: fileName, onProgress: onProgress)
            )
        }

        switch parseResult {
        case .success(let parsed):
            return .novel(parsed)
        case .failure(let error):
            throw error
        case .none:
            return .novel(
                try epubImporter.parse(fileURL: url, fileName: fileName, onProgress: onProgress)
            )
        }
    }

    private static func readCoordinatedData(from url: URL) throws -> Data {
        var coordinatorError: NSError?
        var readResult: Result<Data, Error>?
        let coordinator = NSFileCoordinator()
        coordinator.coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinatorError) { coordinatedURL in
            readResult = Result { try Data(contentsOf: coordinatedURL) }
        }

        if let coordinatorError {
            if let direct = try? Data(contentsOf: url) {
                return direct
            }
            throw coordinatorError
        }

        switch readResult {
        case .success(let data):
            return data
        case .failure(let error):
            throw error
        case .none:
            return try Data(contentsOf: url)
        }
    }

    private static func parseBackupOrJSONSynchronously(
        data: Data,
        fileName: String
    ) throws -> ImportParseOutcome {
        let decoder = JSONDecoder()

        if let backup = try? decoder.decode(BackupPayload.self, from: data),
           backup.version == 1 {
            if !backup.appName.isEmpty && !BackupPayload.supportedAppNames.contains(backup.appName) {
                throw NovelImportError.invalidJSONFormat(
                    "File sao lưu JSON không thuộc định dạng Mặc Thanh hoặc Truyện Âm."
                )
            }

            let normalizedChapters = backup.chapters.map { chapter in
                let cleanedParagraphs = VietnameseSpamStripper.stripDuplicateChapterTitle(
                    chapter.title,
                    paragraphs: chapter.paragraphs
                )
                return ChapterDTO(
                    id: chapter.id.isEmpty ? "\(chapter.novelId)::\(chapter.index)" : chapter.id,
                    novelId: chapter.novelId,
                    index: chapter.index,
                    title: chapter.title,
                    paragraphs: cleanedParagraphs,
                    wordCount: VietnameseSpamStripper.countWords(cleanedParagraphs),
                    createdAt: chapter.createdAt,
                    updatedAt: chapter.updatedAt
                )
            }

            let normalizedBackup = BackupPayload(
                version: backup.version,
                exportedAt: backup.exportedAt,
                appName: backup.appName,
                novels: backup.novels,
                chapters: normalizedChapters,
                progress: backup.progress,
                bookmarks: backup.bookmarks,
                settings: backup.settings
            )
            return .backup(normalizedBackup)
        }

        if let simpleNovel = try? decoder.decode(SimpleJSONNovel.self, from: data) {
            var removedSpamLines = 0
            var chapters: [ParsedChapterInput] = []

            for ch in simpleNovel.chapters {
                let rawLines: [String]
                if let paragraphs = ch.paragraphs {
                    rawLines = paragraphs
                } else if let content = ch.content {
                    rawLines = content
                        .replacingOccurrences(of: "\r\n", with: "\n")
                        .replacingOccurrences(of: "\r", with: "\n")
                        .split(separator: "\n", omittingEmptySubsequences: false)
                        .map(String.init)
                } else {
                    rawLines = []
                }

                let stripResult = VietnameseSpamStripper.stripSpamLines(rawLines)
                removedSpamLines += stripResult.removedCount

                let trimmedTitle = ch.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let chapterTitle = trimmedTitle.isEmpty ? "Chương \(chapters.count + 1)" : trimmedTitle
                let paragraphs = VietnameseSpamStripper.stripDuplicateChapterTitle(
                    chapterTitle,
                    paragraphs: VietnameseSpamStripper.splitParagraphs(stripResult.cleaned)
                )
                if paragraphs.isEmpty { continue }

                chapters.append(
                    ParsedChapterInput(
                        index: chapters.count + 1,
                        title: chapterTitle,
                        paragraphs: paragraphs,
                        wordCount: VietnameseSpamStripper.countWords(paragraphs)
                    )
                )
            }

            if chapters.isEmpty {
                throw NovelImportError.emptyContent
            }

            let cleanFileName = fileName
                .replacingOccurrences(of: #"\.json$"#, with: "", options: [.regularExpression, .caseInsensitive])
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let suggestedTitle = simpleNovel.title?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .nilIfEmpty ?? cleanFileName.nilIfEmpty ?? "Truyện JSON"

            return .novel(
                ParsedImportResult(
                    suggestedTitle: suggestedTitle,
                    suggestedAuthor: simpleNovel.author?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                    suggestedDescription: simpleNovel.description?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                    chapters: chapters,
                    removedSpamLines: removedSpamLines,
                    sourceType: .json
                )
            )
        }

        throw NovelImportError.invalidJSONFormat(
            "File JSON không phải định dạng sao lưu hoặc truyện hợp lệ."
        )
    }
}

private struct SimpleJSONNovel: Decodable {
    let title: String?
    let author: String?
    let description: String?
    let chapters: [SimpleJSONChapter]
}

private struct SimpleJSONChapter: Decodable {
    let title: String?
    let paragraphs: [String]?
    let content: String?
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
