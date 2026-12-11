import Foundation

public final class CompositeNovelImporter: NovelImporting {
    private let txtImporter = TXTNovelImporter()
    private let epubImporter = EPUBNovelImporter()

    public init() {}

    public func parseFile(at url: URL) async throws -> ImportParseOutcome {
        let data = try readCoordinatedData(from: url)
        let fileName = url.lastPathComponent
        let ext = url.pathExtension.lowercased()

        switch ext {
        case "epub":
            return .novel(try await parseEPUB(data: data, fileName: fileName))
        case "json":
            return try await parseBackupOrJSON(data: data, fileName: fileName)
        case "txt":
            return .novel(try await parseTXT(data: data, fileName: fileName))
        default:
            // Sniff magic bytes when file extension is missing or non-standard
            if data.starts(with: [0x50, 0x4B, 0x03, 0x04]) {
                return .novel(try await parseEPUB(data: data, fileName: fileName))
            }
            if let text = try? txtImporter.decodeTextData(data),
               text.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("{") {
                if let outcome = try? await parseBackupOrJSON(data: data, fileName: fileName) {
                    return outcome
                }
            }
            return .novel(try await parseTXT(data: data, fileName: fileName))
        }
    }

    public func parseTXT(data: Data, fileName: String) async throws -> ParsedImportResult {
        try txtImporter.parse(data: data, fileName: fileName)
    }

    public func parseEPUB(data: Data, fileName: String) async throws -> ParsedImportResult {
        try epubImporter.parse(data: data, fileName: fileName)
    }

    public func parseBackupOrJSON(data: Data, fileName: String) async throws -> ImportParseOutcome {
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

            let cleanFileName = fileName
                .replacingOccurrences(of: #"\.json$"#, with: "", options: [.regularExpression, .caseInsensitive])
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let suggestedTitle = simpleNovel.title?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .nilIfEmpty ?? cleanFileName.nilIfEmpty ?? "Truyện JSON"

            if chapters.isEmpty {
                throw NovelImportError.emptyContent
            }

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

    private func readCoordinatedData(from url: URL) throws -> Data {
        let didAccess = url.startAccessingSecurityScopedResource()
        defer {
            if didAccess {
                url.stopAccessingSecurityScopedResource()
            }
        }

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
