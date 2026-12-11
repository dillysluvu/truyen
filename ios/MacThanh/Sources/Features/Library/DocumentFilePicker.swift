import SwiftUI
import UIKit
import UniformTypeIdentifiers

public enum MacThanhDocumentTypes {
    public static var novelImportTypes: [UTType] {
        unique([
            UTType(filenameExtension: "epub"),
            UTType(filenameExtension: "txt"),
            UTType(filenameExtension: "json"),
            .plainText,
            .utf8PlainText,
            .json,
            .text,
            .data,
        ])
    }

    public static var backupJsonTypes: [UTType] {
        unique([
            .json,
            UTType(filenameExtension: "json"),
            .plainText,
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
}

/// Reliable UIKit document picker wrapper using `asCopy: true` so files from Files,
/// iCloud Drive, Telegram, or Zalo are copied locally without nested `.fileImporter` sheet bugs.
public struct DocumentFilePicker: UIViewControllerRepresentable {
    public let contentTypes: [UTType]
    public let onPick: (URL) -> Void
    public var onCancel: (() -> Void)?

    public init(
        contentTypes: [UTType] = MacThanhDocumentTypes.novelImportTypes,
        onPick: @escaping (URL) -> Void,
        onCancel: (() -> Void)? = nil
    ) {
        self.contentTypes = contentTypes
        self.onPick = onPick
        self.onCancel = onCancel
    }

    public func makeCoordinator() -> Coordinator {
        Coordinator(onPick: onPick, onCancel: onCancel)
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
        private let onCancel: (() -> Void)?

        init(onPick: @escaping (URL) -> Void, onCancel: (() -> Void)?) {
            self.onPick = onPick
            self.onCancel = onCancel
        }

        public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            guard let url = urls.first else {
                onCancel?()
                return
            }
            onPick(url)
        }

        public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            onCancel?()
        }
    }
}
