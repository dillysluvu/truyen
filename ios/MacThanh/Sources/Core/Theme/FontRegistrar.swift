import CoreText
import Foundation
import SwiftUI
import UIKit

/// Safely registers bundled Vietnamese reader fonts, inspects exact PostScript names
/// from font descriptors, and resolves `SwiftUI.Font` instances with graceful system fallback.
public enum FontRegistrar {
    private enum StyleSlot: Hashable {
        case regular
        case medium
        case semibold
        case bold
        case italic
    }

    private static let lock = NSLock()
    private static var hasRegistered = false
    private static var resolvedPostScriptNames: [ReaderFontId: [StyleSlot: String]] = [:]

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

    /// Registers bundled `.ttf` fonts once per process and caches exact PostScript names.
    public static func registerBundledFonts() {
        lock.lock()
        defer { lock.unlock() }
        guard !hasRegistered else { return }
        hasRegistered = true

        var candidateURLs: [URL] = []
        var seenPaths = Set<String>()

        for fileName in bundledFontFiles {
            let parts = fileName.split(separator: ".", maxSplits: 1)
            guard parts.count == 2 else { continue }
            let base = String(parts[0])
            let ext = String(parts[1])
            if let url = Bundle.main.url(forResource: base, withExtension: ext, subdirectory: "Fonts")
                ?? Bundle.main.url(forResource: base, withExtension: ext) {
                if seenPaths.insert(url.path).inserted {
                    candidateURLs.append(url)
                }
            }
        }

        // Also discover any `.ttf` in `Fonts` subdirectory or bundle root dynamically.
        let extraURLs = (Bundle.main.urls(forResourcesWithExtension: "ttf", subdirectory: "Fonts") ?? [])
            + (Bundle.main.urls(forResourcesWithExtension: "ttf", subdirectory: nil) ?? [])
        for url in extraURLs where seenPaths.insert(url.path).inserted {
            candidateURLs.append(url)
        }

        guard !candidateURLs.isEmpty else { return }
        CTFontManagerRegisterFontURLs(candidateURLs as CFArray, .process, true, nil)
        indexResolvedDescriptors(from: candidateURLs)
    }

    /// Resolves a `SwiftUI.Font` for a `ReaderFontId` at the requested point size and style.
    public static func font(
        for fontId: ReaderFontId,
        size: CGFloat,
        weight: Font.Weight = .regular,
        italic: Bool = false
    ) -> Font {
        registerBundledFonts()

        let slot = styleSlot(for: weight, italic: italic)

        lock.lock()
        let mappedName = resolvedPostScriptNames[fontId]?[slot]
            ?? resolvedPostScriptNames[fontId]?[.regular]
        lock.unlock()

        if let mappedName, UIFont(name: mappedName, size: size) != nil {
            let base = Font.custom(mappedName, size: size)
            if mappedName == resolvedPostScriptNames[fontId]?[slot] {
                return base
            }
            let weighted = base.weight(weight)
            return italic ? weighted.italic() : weighted
        }

        let fallbackCandidate = preferredPostScriptName(for: fontId, weight: weight, italic: italic)
        if UIFont(name: fallbackCandidate, size: size) != nil {
            return .custom(fallbackCandidate, size: size)
        }

        if UIFont(name: fontId.regularFontName, size: size) != nil {
            let base = Font.custom(fontId.regularFontName, size: size).weight(weight)
            return italic ? base.italic() : base
        }

        let design: Font.Design = fontId.isSerif ? .serif : .default
        let fallback = Font.system(size: size, weight: weight, design: design)
        return italic ? fallback.italic() : fallback
    }

    /// Resolves a matching `UIFont` for CoreText/NSAttributedString measurement in `PagedReaderView`.
    public static func uiFont(
        for fontId: ReaderFontId,
        size: CGFloat,
        weight: Font.Weight = .regular
    ) -> UIFont {
        registerBundledFonts()
        let slot = styleSlot(for: weight, italic: false)

        lock.lock()
        let mappedName = resolvedPostScriptNames[fontId]?[slot]
            ?? resolvedPostScriptNames[fontId]?[.regular]
        lock.unlock()

        if let mappedName, let font = UIFont(name: mappedName, size: size) {
            return font
        }
        let fallbackCandidate = preferredPostScriptName(for: fontId, weight: weight, italic: false)
        if let font = UIFont(name: fallbackCandidate, size: size) {
            return font
        }
        if let font = UIFont(name: fontId.regularFontName, size: size) {
            return font
        }
        return UIFont.systemFont(ofSize: size)
    }

    private static func indexResolvedDescriptors(from urls: [URL]) {
        for url in urls {
            guard let descriptors = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor] else {
                continue
            }
            for descriptor in descriptors {
                let psName = CTFontDescriptorCopyAttribute(descriptor, kCTFontNameAttribute) as? String ?? ""
                let family = CTFontDescriptorCopyAttribute(descriptor, kCTFontFamilyNameAttribute) as? String ?? ""
                let style = CTFontDescriptorCopyAttribute(descriptor, kCTFontStyleNameAttribute) as? String ?? ""
                guard !psName.isEmpty else { continue }

                let combined = "\(url.lastPathComponent) \(family) \(psName)".lowercased()
                guard let fontId = matchFontId(combined) else { continue }
                let slot = matchStyleSlot(fileName: url.lastPathComponent, psName: psName, styleName: style)

                var table = resolvedPostScriptNames[fontId] ?? [:]
                if table[slot] == nil {
                    table[slot] = psName
                    resolvedPostScriptNames[fontId] = table
                }
            }
        }
    }

    private static func matchFontId(_ text: String) -> ReaderFontId? {
        if text.contains("literata") { return .literata }
        if text.contains("lora") { return .lora }
        if text.contains("merriweather") { return .merriweather }
        if text.contains("be vietnam") || text.contains("bevietnam") { return .beVietnamPro }
        return nil
    }

    private static func matchStyleSlot(fileName: String, psName: String, styleName: String) -> StyleSlot {
        let combined = "\(fileName) \(psName) \(styleName)".lowercased()
        if combined.contains("italic") {
            return .italic
        }
        if combined.contains("semibold") || combined.contains("semi-bold") {
            return .semibold
        }
        if combined.contains("bold") {
            return .bold
        }
        if combined.contains("medium") {
            return .medium
        }
        return .regular
    }

    private static func styleSlot(for weight: Font.Weight, italic: Bool) -> StyleSlot {
        if italic { return .italic }
        switch weight {
        case .bold, .heavy, .black:
            return .bold
        case .semibold:
            return .semibold
        case .medium:
            return .medium
        default:
            return .regular
        }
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
