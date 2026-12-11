import SwiftUI
import UIKit
import UniformTypeIdentifiers

public enum MacThanhDocumentTypes {
    public static var novelImportTypes: [UTType] {
        unique([
            UTType("org.idpf.epub-container"),
            UTType("com.apple.ibooks.epub"),
            UTType(filenameExtension: "epub"),
            UTType(filenameExtension: "txt"),
            UTType(filenameExtension: "json"),
            .zip,
            .archive,
            .plainText,
            .utf8PlainText,
            .json,
            .text,
            .content,
            .data,
            .item,
        ])
    }

    public static var backupJsonTypes: [UTType] {
        unique([
            .json,
            UTType(filenameExtension: "json"),
            .plainText,
            .utf8PlainText,
            .text,
        ])
    }

    private static func unique(_ candidates: [UTType?]) -> [UTType] {
        var result: [UTType] = []
        var seen = Set<String>()
        for type in candidates.compactMap({ $0 }) {
            if seen.insert(type.identifier).inserted {
                result.append(type)
            }
        }
        return result
    }

    /// Synchronously copies a picked file or unpacked `.epub` directory package into an app-owned
    /// temp directory while the security-scoped / FileProvider URL is guaranteed to be valid.
    public static func copyPickedItemToTempInbox(from sourceURL: URL) throws -> URL {
        let fm = FileManager.default
        let inboxDir = fm.temporaryDirectory.appendingPathComponent("MacThanhPickedImports", isDirectory: true)
        if !fm.fileExists(atPath: inboxDir.path) {
            try fm.createDirectory(at: inboxDir, withIntermediateDirectories: true)
        }

        let sanitizedName = sourceURL.lastPathComponent.isEmpty
            ? "imported-\(UUID().uuidString)"
            : sourceURL.lastPathComponent.replacingOccurrences(of: "/", with: "_")
        let destinationURL = inboxDir.appendingPathComponent("\(UUID().uuidString)-\(sanitizedName)")

        let didAccess = sourceURL.startAccessingSecurityScopedResource()
        defer {
            if didAccess {
                sourceURL.stopAccessingSecurityScopedResource()
            }
        }

        // `UIDocumentPickerViewController(forOpeningContentTypes:asCopy: true)` already creates
        // an app-owned copy in tmp/Inbox on the same APFS volume -> O(1) instant move.
        if sourceURL.path.contains("/tmp/") || sourceURL.path.contains("-Inbox") {
            if fm.fileExists(atPath: destinationURL.path) {
                try? fm.removeItem(at: destinationURL)
            }
            if (try? fm.moveItem(at: sourceURL, to: destinationURL)) != nil {
                return destinationURL
            }
        }

        var coordinatorError: NSError?
        var copyError: Error?
        let coordinator = NSFileCoordinator()
        coordinator.coordinate(readingItemAt: sourceURL, options: [.withoutChanges], error: &coordinatorError) { coordinatedURL in
            do {
                if fm.fileExists(atPath: destinationURL.path) {
                    try fm.removeItem(at: destinationURL)
                }
                try fm.copyItem(at: coordinatedURL, to: destinationURL)
            } catch {
                copyError = error
            }
        }

        if let copyError {
            throw copyError
        }
        if let coordinatorError {
            // Fallback direct copy if NSFileCoordinator cannot lock a provider-backed temp URL
            if fm.fileExists(atPath: sourceURL.path) {
                if fm.fileExists(atPath: destinationURL.path) {
                    try fm.removeItem(at: destinationURL)
                }
                try fm.copyItem(at: sourceURL, to: destinationURL)
            } else {
                throw coordinatorError
            }
        }

        return destinationURL
    }
}

/// Imperative presenter that attaches `UIDocumentPickerViewController(forOpeningContentTypes:asCopy: true)`
/// directly to the topmost `UIViewController`, avoiding nested SwiftUI `.sheet` presentation failures.
@MainActor
public final class DocumentPickerPresenter: NSObject, UIDocumentPickerDelegate {
    private static var activePresenter: DocumentPickerPresenter?

    private let onPick: (URL) -> Void
    private let onError: ((Error) -> Void)?
    private let onCancel: (() -> Void)?

    public init(
        onPick: @escaping (URL) -> Void,
        onError: ((Error) -> Void)? = nil,
        onCancel: (() -> Void)? = nil
    ) {
        self.onPick = onPick
        self.onError = onError
        self.onCancel = onCancel
        super.init()
    }

    public static func present(
        contentTypes: [UTType] = MacThanhDocumentTypes.novelImportTypes,
        onPick: @escaping (URL) -> Void,
        onError: ((Error) -> Void)? = nil,
        onCancel: (() -> Void)? = nil
    ) {
        guard let topController = resolveTopViewController() else {
            onCancel?()
            return
        }

        let presenter = DocumentPickerPresenter(onPick: onPick, onError: onError, onCancel: onCancel)
        activePresenter = presenter

        let picker = UIDocumentPickerViewController(forOpeningContentTypes: contentTypes, asCopy: true)
        picker.delegate = presenter
        picker.allowsMultipleSelection = false
        picker.modalPresentationStyle = .formSheet
        topController.present(picker, animated: true)
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        defer { Self.activePresenter = nil }
        guard let url = urls.first else {
            onCancel?()
            return
        }
        do {
            let localCopy = try MacThanhDocumentTypes.copyPickedItemToTempInbox(from: url)
            onPick(localCopy)
        } catch {
            onError?(error)
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        Self.activePresenter = nil
        onCancel?()
    }

    private static func resolveTopViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }
        let window = scenes.flatMap(\.windows).first(where: \.isKeyWindow)
            ?? scenes.flatMap(\.windows).first
        var top = window?.rootViewController
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }
}

/// SwiftUI `UIViewControllerRepresentable` wrapper with synchronous temp copy for compatibility.
public struct DocumentFilePicker: UIViewControllerRepresentable {
    public let contentTypes: [UTType]
    public let onPick: (URL) -> Void
    public var onError: ((Error) -> Void)?
    public var onCancel: (() -> Void)?

    public init(
        contentTypes: [UTType] = MacThanhDocumentTypes.novelImportTypes,
        onPick: @escaping (URL) -> Void,
        onError: ((Error) -> Void)? = nil,
        onCancel: (() -> Void)? = nil
    ) {
        self.contentTypes = contentTypes
        self.onPick = onPick
        self.onError = onError
        self.onCancel = onCancel
    }

    public func makeCoordinator() -> Coordinator {
        Coordinator(onPick: onPick, onError: onError, onCancel: onCancel)
    }

    public func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let controller = UIDocumentPickerViewController(
            forOpeningContentTypes: contentTypes,
            asCopy: true
        )
        controller.delegate = context.coordinator
        controller.allowsMultipleSelection = false
        return controller
    }

    public func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}

    public final class Coordinator: NSObject, UIDocumentPickerDelegate {
        private let onPick: (URL) -> Void
        private let onError: ((Error) -> Void)?
        private let onCancel: (() -> Void)?

        init(
            onPick: @escaping (URL) -> Void,
            onError: ((Error) -> Void)?,
            onCancel: (() -> Void)?
        ) {
            self.onPick = onPick
            self.onError = onError
            self.onCancel = onCancel
        }

        public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            guard let url = urls.first else {
                onCancel?()
                return
            }
            do {
                let localCopy = try MacThanhDocumentTypes.copyPickedItemToTempInbox(from: url)
                onPick(localCopy)
            } catch {
                onError?(error)
            }
        }

        public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            onCancel?()
        }
    }
}
