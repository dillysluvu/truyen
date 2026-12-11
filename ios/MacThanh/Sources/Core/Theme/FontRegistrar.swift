import CoreText
import Foundation
import SwiftUI
import UIKit

/// Safely registers bundled Vietnamese reader fonts and resolves `SwiftUI.Font` instances
/// with system serif/sans fallback when bundled TTF resources are absent.
public enum FontRegistrar {
    private static let lock = NSLock()
    private static var hasRegistered = false

    private static let bundledFontFiles: [String] = [
        "Literata-Regular.ttf",
        "Literata-Italic.ttf",
        "Literata-Medium.ttf",
        "Literata-SemiBold.ttf",
        "Literata-Bold.ttf",
        "Lora-Regular.ttf",
        "Lora-Italic.ttf",
        "Lora-Medium.ttf",
        "Lora-SemiBold.ttf",
        "Lora-Bold.ttf",
        "Merriweather-Regular.ttf",
        "Merriweather-Italic.ttf",
        "Merriweather-Bold.ttf",
        "BeVietnamPro-Regular.ttf",
        "BeVietnamPro-Medium.ttf",
        "BeVietnamPro-SemiBold.ttf",
        "BeVietnamPro-Bold.ttf",
    ]

    /// Registers bundled `.ttf` fonts once per process. Safe to call multiple times.
    public static func registerBundledFonts() {
        lock.lock()
        defer { lock.unlock() }
        guard !hasRegistered else { return }
        hasRegistered = true

        var candidateURLs: [URL] = []
        for fileName in bundledFontFiles {
            let parts = fileName.split(separator: ".", maxSplits: 1)
            guard parts.count == 2 else { continue }
            let base = String(parts[0])
            let ext = String(parts[1])
            if let url = Bundle.main.url(forResource: base, withExtension: ext, subdirectory: "Fonts") {
                candidateURLs.append(url)
            } else if let url = Bundle.main.url(forResource: base, withExtension: ext) {
                candidateURLs.append(url)
            }
        }

        guard !candidateURLs.isEmpty else { return }
        CTFontManagerRegisterFontURLs(candidateURLs as CFArray, .process, true, nil)
    }

    /// Resolves a `SwiftUI.Font` for a `ReaderFontId` at the requested point size and style.
    public static func font(
        for fontId: ReaderFontId,
        size: CGFloat,
        weight: Font.Weight = .regular,
        italic: Bool = false
    ) -> Font {
        registerBundledFonts()

        let postScriptName = preferredPostScriptName(for: fontId, weight: weight, italic: italic)
        if UIFont(name: postScriptName, size: size) != nil {
            return .custom(postScriptName, size: size)
        }

        // Fall back to regular PostScript name for that family if bold/italic weight isn't bundled.
        if UIFont(name: fontId.regularFontName, size: size) != nil {
            let base = Font.custom(fontId.regularFontName, size: size).weight(weight)
            return italic ? base.italic() : base
        }

        // Final graceful fallback to system serif or sans-serif.
        let design: Font.Design = fontId.isSerif ? .serif : .default
        let fallback = Font.system(size: size, weight: weight, design: design)
        return italic ? fallback.italic() : fallback
    }

    private static func preferredPostScriptName(
        for fontId: ReaderFontId,
        weight: Font.Weight,
        italic: Bool
    ) -> String {
        if italic {
            return fontId.italicFontName
        }

        switch fontId {
        case .literata:
            switch weight {
            case .bold, .heavy, .black: return "Literata-Bold"
            case .semibold: return "Literata-SemiBold"
            case .medium: return "Literata-Medium"
            default: return fontId.regularFontName
            }
        case .lora:
            switch weight {
            case .bold, .heavy, .black: return "Lora-Bold"
            case .semibold: return "Lora-SemiBold"
            case .medium: return "Lora-Medium"
            default: return fontId.regularFontName
            }
        case .merriweather:
            switch weight {
            case .bold, .heavy, .black, .semibold: return "Merriweather-Bold"
            default: return fontId.regularFontName
            }
        case .beVietnamPro:
            switch weight {
            case .bold, .heavy, .black: return "BeVietnamPro-Bold"
            case .semibold: return "BeVietnamPro-SemiBold"
            case .medium: return "BeVietnamPro-Medium"
            default: return fontId.regularFontName
            }
        }
    }
}
