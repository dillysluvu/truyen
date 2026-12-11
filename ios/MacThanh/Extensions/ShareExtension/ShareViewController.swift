import Foundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Strictly extension-safe: compiles in MacThanhShareExtension (APPLICATION_EXTENSION_API_ONLY = YES).
// Must NEVER reference UIApplication.shared, SwiftData, AVFoundation, DomainModels, or ThemeTokens.

@objc(ShareViewController)
public final class ShareViewController: UIViewController {
    private static let shareInboxDirectoryName = "ShareInbox"
    private static let shareInboxDarwinNotification = "com.macthanh.app.darwin.shareInboxUpdated"
    private static let epubTypeIdentifier = "org.idpf.epub-container"

    private let viewModel = ShareExtensionViewModel()
    private var hasStartedExtraction = false

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        installHostingController()
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !hasStartedExtraction else { return }
        hasStartedExtraction = true

        Task { @MainActor [weak self] in
            await self?.processSharedItems()
        }
    }

    private func installHostingController() {
        let rootView = ShareExtensionView(
            viewModel: viewModel,
            onComplete: { [weak self] in
                self?.completeSharing()
            },
            onCancel: { [weak self] in
                self?.cancelSharing()
            }
        )

        let hosting = UIHostingController(rootView: rootView)
        hosting.view.backgroundColor = .clear
        hosting.view.translatesAutoresizingMaskIntoConstraints = false

        addChild(hosting)
        view.addSubview(hosting.view)
        NSLayoutConstraint.activate([
            hosting.view.topAnchor.constraint(equalTo: view.topAnchor),
            hosting.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            hosting.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            hosting.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        hosting.didMove(toParent: self)
    }

    private func completeSharing() {
        extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }

    private func cancelSharing() {
        let error = NSError(
            domain: "com.macthanh.app.share",
            code: NSUserCancelledError,
            userInfo: [NSLocalizedDescriptionKey: "Người dùng đã hủy chia sẻ."]
        )
        extensionContext?.cancelRequest(withError: error)
    }

    private func processSharedItems() async {
        guard let inboxURL = Self.shareInboxDirectoryURL() else {
            viewModel.state = .failed("Không thể truy cập vùng chứa dùng chung (App Group).")
            return
        }

        let inputItems = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        var providers: [NSItemProvider] = []
        for item in inputItems {
            if let attachments = item.attachments {
                providers.append(contentsOf: attachments)
            }
        }

        guard !providers.isEmpty else {
            viewModel.state = .failed("Không tìm thấy tệp hoặc văn bản hợp lệ được chia sẻ.")
            return
        }

        var importedSummaries: [ShareImportSummaryItem] = []

        for provider in providers {
            if let result = await Self.extractPayload(from: provider, into: inboxURL) {
                SharedAppGroup.enqueuePendingShareImport(result.pendingRecord)
                importedSummaries.append(result.summary)
            }
        }

        if importedSummaries.isEmpty {
            viewModel.state = .failed("Định dạng được chia sẻ chưa được hỗ trợ. Hỗ trợ .epub, .txt, .json và văn bản.")
            return
        }

        Self.postShareInboxUpdatedNotification()
        viewModel.state = .saved(importedSummaries)
    }

    private static func shareInboxDirectoryURL() -> URL? {
        guard let container = SharedAppGroup.containerURL else { return nil }
        let inbox = container.appendingPathComponent(shareInboxDirectoryName, isDirectory: true)
        if !FileManager.default.fileExists(atPath: inbox.path) {
            do {
                try FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
            } catch {
                return nil
            }
        }
        return inbox
    }

    private static func postShareInboxUpdatedNotification() {
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        CFNotificationCenterPostNotification(
            center,
            CFNotificationName(shareInboxDarwinNotification as CFString),
            nil,
            nil,
            true
        )
    }

    private struct ExtractedResult: Sendable {
        let pendingRecord: PendingShareImport
        let summary: ShareImportSummaryItem
    }

    private static func extractPayload(
        from provider: NSItemProvider,
        into inboxURL: URL
    ) async -> ExtractedResult? {
        let epubIdentifier = epubTypeIdentifier
        let epubExtIdentifier = UTType(filenameExtension: "epub")?.identifier

        if provider.hasItemConformingToTypeIdentifier(epubIdentifier) {
            return await copyFileRepresentation(
                provider: provider,
                typeIdentifier: epubIdentifier,
                fallbackExtension: "epub",
                sourceType: "epub",
                inboxURL: inboxURL
            )
        }

        if let epubExtIdentifier, provider.hasItemConformingToTypeIdentifier(epubExtIdentifier) {
            return await copyFileRepresentation(
                provider: provider,
                typeIdentifier: epubExtIdentifier,
                fallbackExtension: "epub",
                sourceType: "epub",
                inboxURL: inboxURL
            )
        }

        if provider.hasItemConformingToTypeIdentifier(UTType.json.identifier) {
            return await copyFileRepresentation(
                provider: provider,
                typeIdentifier: UTType.json.identifier,
                fallbackExtension: "json",
                sourceType: "json",
                inboxURL: inboxURL
            )
        }

        if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            if let fileResult = await loadFileURLItem(provider: provider, inboxURL: inboxURL) {
                return fileResult
            }
        }

        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            return await extractTextOrFile(
                provider: provider,
                typeIdentifier: UTType.plainText.identifier,
                inboxURL: inboxURL
            )
        }

        if provider.hasItemConformingToTypeIdentifier(UTType.text.identifier) {
            return await extractTextOrFile(
                provider: provider,
                typeIdentifier: UTType.text.identifier,
                inboxURL: inboxURL
            )
        }

        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            return await extractURLItem(provider: provider, inboxURL: inboxURL)
        }

        return nil
    }

    private static func copyFileRepresentation(
        provider: NSItemProvider,
        typeIdentifier: String,
        fallbackExtension: String,
        sourceType: String,
        inboxURL: URL
    ) async -> ExtractedResult? {
        await withCheckedContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: typeIdentifier) { tempURL, _ in
                guard let tempURL else {
                    continuation.resume(returning: nil)
                    return
                }

                let result = persistCopiedFile(
                    from: tempURL,
                    suggestedName: provider.suggestedName,
                    fallbackExtension: fallbackExtension,
                    explicitSourceType: sourceType,
                    inboxURL: inboxURL
                )
                continuation.resume(returning: result)
            }
        }
    }

    private static func loadFileURLItem(
        provider: NSItemProvider,
        inboxURL: URL
    ) async -> ExtractedResult? {
        await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
                guard let url = coerceURL(from: item), url.isFileURL else {
                    continuation.resume(returning: nil)
                    return
                }

                let didAccess = url.startAccessingSecurityScopedResource()
                defer {
                    if didAccess {
                        url.stopAccessingSecurityScopedResource()
                    }
                }

                let ext = url.pathExtension.lowercased()
                let sourceType: String
                switch ext {
                case "epub": sourceType = "epub"
                case "json": sourceType = "json"
                default: sourceType = "txt"
                }

                let result = persistCopiedFile(
                    from: url,
                    suggestedName: provider.suggestedName,
                    fallbackExtension: ext.isEmpty ? "txt" : ext,
                    explicitSourceType: sourceType,
                    inboxURL: inboxURL
                )
                continuation.resume(returning: result)
            }
        }
    }

    private static func extractTextOrFile(
        provider: NSItemProvider,
        typeIdentifier: String,
        inboxURL: URL
    ) async -> ExtractedResult? {
        // First try loading as in-memory text/data; if unavailable, fall back to file representation.
        let loadedItemResult: ExtractedResult? = await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: typeIdentifier, options: nil) { item, _ in
                if let text = item as? String {
                    continuation.resume(returning: persistRawText(text, suggestedName: provider.suggestedName, sourceType: "text", inboxURL: inboxURL))
                } else if let attributed = item as? NSAttributedString {
                    continuation.resume(returning: persistRawText(attributed.string, suggestedName: provider.suggestedName, sourceType: "text", inboxURL: inboxURL))
                } else if let data = item as? Data, let text = String(data: data, encoding: .utf8) {
                    continuation.resume(returning: persistRawText(text, suggestedName: provider.suggestedName, sourceType: "text", inboxURL: inboxURL))
                } else if let url = coerceURL(from: item), url.isFileURL {
                    let didAccess = url.startAccessingSecurityScopedResource()
                    defer {
                        if didAccess {
                            url.stopAccessingSecurityScopedResource()
                        }
                    }
                    continuation.resume(returning: persistCopiedFile(
                        from: url,
                        suggestedName: provider.suggestedName,
                        fallbackExtension: "txt",
                        explicitSourceType: "txt",
                        inboxURL: inboxURL
                    ))
                } else {
                    continuation.resume(returning: nil)
                }
            }
        }

        if let loadedItemResult {
            return loadedItemResult
        }

        return await copyFileRepresentation(
            provider: provider,
            typeIdentifier: typeIdentifier,
            fallbackExtension: "txt",
            sourceType: "txt",
            inboxURL: inboxURL
        )
    }

    private static func extractURLItem(
        provider: NSItemProvider,
        inboxURL: URL
    ) async -> ExtractedResult? {
        await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
                guard let url = coerceURL(from: item) else {
                    continuation.resume(returning: nil)
                    return
                }

                if url.isFileURL {
                    let didAccess = url.startAccessingSecurityScopedResource()
                    defer {
                        if didAccess {
                            url.stopAccessingSecurityScopedResource()
                        }
                    }
                    let ext = url.pathExtension.lowercased()
                    let sourceType = ext == "epub" ? "epub" : (ext == "json" ? "json" : "txt")
                    continuation.resume(returning: persistCopiedFile(
                        from: url,
                        suggestedName: provider.suggestedName,
                        fallbackExtension: ext.isEmpty ? "txt" : ext,
                        explicitSourceType: sourceType,
                        inboxURL: inboxURL
                    ))
                    return
                }

                let title = provider.suggestedName ?? url.host ?? "Liên kết đã chia sẻ"
                let content = "\(title)\n\(url.absoluteString)"
                continuation.resume(returning: persistRawText(
                    content,
                    suggestedName: title,
                    sourceType: "url",
                    inboxURL: inboxURL
                ))
            }
        }
    }

    private static func coerceURL(from item: NSSecureCoding?) -> URL? {
        if let url = item as? URL {
            return url
        }
        if let nsURL = item as? NSURL {
            return nsURL as URL
        }
        if let data = item as? Data {
            return URL(dataRepresentation: data, relativeTo: nil)
        }
        if let str = item as? String {
            return URL(string: str)
        }
        return nil
    }

    private static func persistCopiedFile(
        from sourceURL: URL,
        suggestedName: String?,
        fallbackExtension: String,
        explicitSourceType: String,
        inboxURL: URL
    ) -> ExtractedResult? {
        let originalName = sourceURL.lastPathComponent.isEmpty
            ? "\(suggestedName ?? "Truyen").\(fallbackExtension)"
            : sourceURL.lastPathComponent
        let sanitizedOriginal = sanitizeFileName(originalName, fallbackExtension: fallbackExtension)
        let recordId = UUID().uuidString
        let storedFileName = "\(recordId)-\(sanitizedOriginal)"
        let destinationURL = inboxURL.appendingPathComponent(storedFileName)

        do {
            if FileManager.default.fileExists(atPath: destinationURL.path) {
                try FileManager.default.removeItem(at: destinationURL)
            }
            try FileManager.default.copyItem(at: sourceURL, to: destinationURL)

            let attributes = try FileManager.default.attributesOfItem(atPath: destinationURL.path)
            let fileSize = (attributes[.size] as? NSNumber)?.int64Value ?? 0

            let detectedExtension = destinationURL.pathExtension.lowercased()
            let resolvedSourceType: String
            switch detectedExtension {
            case "epub": resolvedSourceType = "epub"
            case "json": resolvedSourceType = "json"
            default: resolvedSourceType = explicitSourceType
            }

            let title = (destinationURL.deletingPathExtension().lastPathComponent)
                .replacingOccurrences(of: "\(recordId)-", with: "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let displayTitle = title.isEmpty ? (suggestedName ?? sanitizedOriginal) : title

            let pending = PendingShareImport(
                id: recordId,
                fileName: sanitizedOriginal,
                relativeFilePath: "\(shareInboxDirectoryName)/\(storedFileName)",
                sourceType: resolvedSourceType,
                suggestedTitle: displayTitle
            )
            let summary = ShareImportSummaryItem(
                id: recordId,
                fileName: sanitizedOriginal,
                sourceType: resolvedSourceType,
                suggestedTitle: displayTitle,
                byteCount: fileSize
            )
            return ExtractedResult(pendingRecord: pending, summary: summary)
        } catch {
            return nil
        }
    }

    private static func persistRawText(
        _ rawText: String,
        suggestedName: String?,
        sourceType: String,
        inboxURL: URL
    ) -> ExtractedResult? {
        let trimmed = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let data = trimmed.data(using: .utf8) else {
            return nil
        }

        let firstLine = trimmed
            .components(separatedBy: .newlines)
            .first(where: { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let titleCandidate = (suggestedName?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            ? suggestedName!
            : (firstLine ?? "Văn bản đã chia sẻ")
        let title = String(titleCandidate.prefix(80))

        let recordId = UUID().uuidString
        let displayFileName = sanitizeFileName("\(title).txt", fallbackExtension: "txt")
        let storedFileName = "\(recordId)-\(displayFileName)"
        let destinationURL = inboxURL.appendingPathComponent(storedFileName)

        do {
            try data.write(to: destinationURL, options: [.atomic])
            let pending = PendingShareImport(
                id: recordId,
                fileName: displayFileName,
                relativeFilePath: "\(shareInboxDirectoryName)/\(storedFileName)",
                sourceType: sourceType,
                suggestedTitle: title
            )
            let summary = ShareImportSummaryItem(
                id: recordId,
                fileName: displayFileName,
                sourceType: sourceType,
                suggestedTitle: title,
                byteCount: Int64(data.count)
            )
            return ExtractedResult(pendingRecord: pending, summary: summary)
        } catch {
            return nil
        }
    }

    private static func sanitizeFileName(_ raw: String, fallbackExtension: String) -> String {
        let invalidCharacters = CharacterSet(charactersIn: "/\\:?%*|\"<>")
        let cleaned = raw
            .components(separatedBy: invalidCharacters)
            .joined(separator: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines)

        let base = cleaned.isEmpty ? "Truyen.\(fallbackExtension)" : cleaned
        if URL(fileURLWithPath: base).pathExtension.isEmpty {
            return "\(base).\(fallbackExtension)"
        }
        return base
    }
}
