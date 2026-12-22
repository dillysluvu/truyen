import Foundation

/// Illustration / ornament roles recognised in EPUB chapters.
public enum ChapterImageRole: String, Sendable, CaseIterable {
    case art
    case flourish
    case scene
    case ending
    case crest
    case figure
}

/// A lightweight marker paragraph such as `[[img:art~left:oebps/mountain.png|Alt]]`
/// that stands in for an EPUB image inside chapter paragraphs.
public struct ChapterImageMarker: Equatable, Sendable {
    public let role: ChapterImageRole
    public let key: String
    public let alt: String?
    public let layout: String?

    public init(role: ChapterImageRole, key: String, alt: String? = nil, layout: String? = nil) {
        self.role = role
        self.key = key
        self.alt = alt
        self.layout = layout
    }

    private static let markerRegex = try! NSRegularExpression(
        pattern: #"^\[\[img:(art|flourish|scene|ending|crest|figure)(?:~([a-z]+))?:([^\]|]+?)(?:\|([^\]]*))?\]\]$"#
    )

    public static func parse(_ text: String) -> ChapterImageMarker? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("[[img:") else { return nil }
        let range = NSRange(trimmed.startIndex..<trimmed.endIndex, in: trimmed)
        guard let match = markerRegex.firstMatch(in: trimmed, options: [], range: range) else {
            return nil
        }
        func group(_ index: Int) -> String? {
            guard let r = Range(match.range(at: index), in: trimmed) else { return nil }
            return String(trimmed[r])
        }
        guard let roleRaw = group(1), let role = ChapterImageRole(rawValue: roleRaw),
              let key = group(3) else {
            return nil
        }
        let alt = group(4)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return ChapterImageMarker(
            role: role,
            key: key,
            alt: (alt?.isEmpty ?? true) ? nil : alt,
            layout: group(2)
        )
    }

    public static func isMarker(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("[[img:")
    }
}
