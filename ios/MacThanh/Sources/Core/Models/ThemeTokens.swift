import SwiftUI

// Strictly extension-safe: compiled into both MacThanh and MacThanhWidgets.
// Must NOT import SwiftData, AVFoundation, or reference UIApplication.shared.

public extension Color {
    /// Initializes a SwiftUI Color from a `#RRGGBB` or `#RRGGBBAA` hex string.
    init(hex: String) {
        let sanitized = hex
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "#", with: "")

        var value: UInt64 = 0
        guard Scanner(string: sanitized).scanHexInt64(&value) else {
            self.init(.sRGB, red: 0, green: 0, blue: 0, opacity: 1)
            return
        }

        switch sanitized.count {
        case 6:
            let r = Double((value >> 16) & 0xFF) / 255.0
            let g = Double((value >> 8) & 0xFF) / 255.0
            let b = Double(value & 0xFF) / 255.0
            self.init(.sRGB, red: r, green: g, blue: b, opacity: 1.0)
        case 8:
            let r = Double((value >> 24) & 0xFF) / 255.0
            let g = Double((value >> 16) & 0xFF) / 255.0
            let b = Double((value >> 8) & 0xFF) / 255.0
            let a = Double(value & 0xFF) / 255.0
            self.init(.sRGB, red: r, green: g, blue: b, opacity: a)
        default:
            self.init(.sRGB, red: 0, green: 0, blue: 0, opacity: 1)
        }
    }
}

public struct ReaderThemePalette: Identifiable, Sendable, Equatable {
    public let id: String
    public let label: String
    public let description: String
    public let bgHex: String
    public let textHex: String
    public let mutedHex: String
    public let surfaceHex: String
    public let surfaceElevatedHex: String
    public let borderHex: String
    public let accentHex: String
    public let onAccentHex: String
    public let accentSoftOpacity: Double
    public let highlightBgOpacity: Double
    public let highlightBorderOpacity: Double
    public let isDark: Bool

    public var bg: Color { Color(hex: bgHex) }
    public var text: Color { Color(hex: textHex) }
    public var muted: Color { Color(hex: mutedHex) }
    public var surface: Color { Color(hex: surfaceHex) }
    public var surfaceElevated: Color { Color(hex: surfaceElevatedHex) }
    public var border: Color { Color(hex: borderHex) }
    public var accent: Color { Color(hex: accentHex) }
    public var onAccent: Color { Color(hex: onAccentHex) }
    public var accentSoft: Color { Color(hex: accentHex).opacity(accentSoftOpacity) }
    public var highlightBg: Color { Color(hex: accentHex).opacity(highlightBgOpacity) }
    public var highlightBorder: Color { Color(hex: accentHex).opacity(highlightBorderOpacity) }
    public var colorScheme: ColorScheme { isDark ? .dark : .light }

    public init(
        id: String,
        label: String,
        description: String,
        bgHex: String,
        textHex: String,
        mutedHex: String,
        surfaceHex: String,
        surfaceElevatedHex: String,
        borderHex: String,
        accentHex: String,
        onAccentHex: String = "#FFFFFF",
        accentSoftOpacity: Double,
        highlightBgOpacity: Double,
        highlightBorderOpacity: Double,
        isDark: Bool
    ) {
        self.id = id
        self.label = label
        self.description = description
        self.bgHex = bgHex
        self.textHex = textHex
        self.mutedHex = mutedHex
        self.surfaceHex = surfaceHex
        self.surfaceElevatedHex = surfaceElevatedHex
        self.borderHex = borderHex
        self.accentHex = accentHex
        self.onAccentHex = onAccentHex
        self.accentSoftOpacity = accentSoftOpacity
        self.highlightBgOpacity = highlightBgOpacity
        self.highlightBorderOpacity = highlightBorderOpacity
        self.isDark = isDark
    }
}

/// Exact 11 Thư Các Hiện Đại palettes matching `src/styles/globals.css` & `src/types/novel.ts`.
public enum ThemeTokens: Sendable {
    public static let solarizedOsakaDark = ReaderThemePalette(
        id: "solarized-osaka-dark",
        label: "Osaka Đêm",
        description: "Solarized Osaka tối sâu xanh đại dương, dịu mắt tuyệt đối khi đọc đêm",
        bgHex: "#001820",
        textHex: "#A3B6BA",
        mutedHex: "#637D85",
        surfaceHex: "#04242E",
        surfaceElevatedHex: "#093340",
        borderHex: "#114251",
        accentHex: "#2AA198",
        onAccentHex: "#001820",
        accentSoftOpacity: 0.16,
        highlightBgOpacity: 0.15,
        highlightBorderOpacity: 0.48,
        isDark: true
    )

    public static let softDark = ReaderThemePalette(
        id: "soft-dark",
        label: "Mực Đêm",
        description: "Khuyến nghị ban đêm trên iPhone OLED, chống bóng mờ tím khi cuộn",
        bgHex: "#121418",
        textHex: "#D4D7DF",
        mutedHex: "#8A909E",
        surfaceHex: "#1A1D24",
        surfaceElevatedHex: "#222630",
        borderHex: "#2A2F3A",
        accentHex: "#CFA25F",
        onAccentHex: "#121418",
        accentSoftOpacity: 0.14,
        highlightBgOpacity: 0.14,
        highlightBorderOpacity: 0.45,
        isDark: true
    )

    public static let oledBlack = ReaderThemePalette(
        id: "oled-black",
        label: "Huyền Mặc OLED",
        description: "Nền đen thuần tiết kiệm pin OLED, chữ xám dịu không lóa",
        bgHex: "#000000",
        textHex: "#A7ACB5",
        mutedHex: "#6E7480",
        surfaceHex: "#0D0E12",
        surfaceElevatedHex: "#15171E",
        borderHex: "#1F222A",
        accentHex: "#C69956",
        onAccentHex: "#000000",
        accentSoftOpacity: 0.14,
        highlightBgOpacity: 0.14,
        highlightBorderOpacity: 0.45,
        isDark: true
    )

    public static let everforestDark = ReaderThemePalette(
        id: "everforest-dark",
        label: "Rừng Sâu",
        description: "Everforest tối tông rêu ấm và chữ giấy ngà, giảm mỏi mắt khi đọc dài",
        bgHex: "#232A2E",
        textHex: "#D3C6AA",
        mutedHex: "#859289",
        surfaceHex: "#2D353B",
        surfaceElevatedHex: "#343F44",
        borderHex: "#475258",
        accentHex: "#A7C080",
        onAccentHex: "#1E2428",
        accentSoftOpacity: 0.15,
        highlightBgOpacity: 0.14,
        highlightBorderOpacity: 0.45,
        isDark: true
    )

    public static let nord = ReaderThemePalette(
        id: "nord",
        label: "Bắc Âu",
        description: "Bảng màu Nord xanh băng Bắc Cực, êm mắt và thanh thoát",
        bgHex: "#242933",
        textHex: "#D8DEE9",
        mutedHex: "#8893A6",
        surfaceHex: "#2E3440",
        surfaceElevatedHex: "#3B4252",
        borderHex: "#434C5E",
        accentHex: "#88C0D0",
        onAccentHex: "#1E232C",
        accentSoftOpacity: 0.15,
        highlightBgOpacity: 0.14,
        highlightBorderOpacity: 0.45,
        isDark: true
    )

    public static let catppuccinMocha = ReaderThemePalette(
        id: "catppuccin-mocha",
        label: "Mocha Đêm",
        description: "Catppuccin Mocha tông trầm pastel oải hương nhẹ nhàng ban đêm",
        bgHex: "#1E1E2E",
        textHex: "#CDD6F4",
        mutedHex: "#9399B2",
        surfaceHex: "#252538",
        surfaceElevatedHex: "#313244",
        borderHex: "#45475A",
        accentHex: "#CBA6F7",
        onAccentHex: "#1E1E2E",
        accentSoftOpacity: 0.15,
        highlightBgOpacity: 0.14,
        highlightBorderOpacity: 0.45,
        isDark: true
    )

    public static let solarizedOsakaLight = ReaderThemePalette(
        id: "solarized-osaka-light",
        label: "Osaka Sáng",
        description: "Solarized Osaka nền kem ấm cổ điển, sắc chữ xanh phiến sắc nét không chói",
        bgHex: "#FDF6E3",
        textHex: "#2E444B",
        mutedHex: "#586E75",
        surfaceHex: "#EEE8D5",
        surfaceElevatedHex: "#F6F0DE",
        borderHex: "#D8D0B8",
        accentHex: "#1D837B",
        onAccentHex: "#FFFFFF",
        accentSoftOpacity: 0.13,
        highlightBgOpacity: 0.12,
        highlightBorderOpacity: 0.42,
        isDark: false
    )

    public static let sepia = ReaderThemePalette(
        id: "sepia",
        label: "Giấy Cổ",
        description: "Tông giấy cổ ấm mắt, phù hợp đọc lâu ban ngày",
        bgHex: "#F3EBD8",
        textHex: "#3C2F1E",
        mutedHex: "#78654C",
        surfaceHex: "#E9DEC4",
        surfaceElevatedHex: "#F8F2E4",
        borderHex: "#D7C7A3",
        accentHex: "#8F5422",
        onAccentHex: "#FFFFFF",
        accentSoftOpacity: 0.12,
        highlightBgOpacity: 0.12,
        highlightBorderOpacity: 0.40,
        isDark: false
    )

    public static let matcha = ReaderThemePalette(
        id: "matcha",
        label: "Trúc Diệp",
        description: "Sắc xanh trúc dịu nhẹ giúp giảm mỏi điều tiết mắt",
        bgHex: "#E7EFE5",
        textHex: "#233024",
        mutedHex: "#506652",
        surfaceHex: "#DAE6D7",
        surfaceElevatedHex: "#EFF5ED",
        borderHex: "#BFD1BA",
        accentHex: "#2C6B49",
        onAccentHex: "#FFFFFF",
        accentSoftOpacity: 0.12,
        highlightBgOpacity: 0.12,
        highlightBorderOpacity: 0.40,
        isDark: false
    )

    public static let rosePineDawn = ReaderThemePalette(
        id: "rose-pine-dawn",
        label: "Hồng Mai",
        description: "Rosé Pine Dawn giấy kem ánh hồng cổ điển, dịu dàng cho ngôn tình & văn học",
        bgHex: "#FAF4ED",
        textHex: "#46415C",
        mutedHex: "#797593",
        surfaceHex: "#F2E9E1",
        surfaceElevatedHex: "#FFFAF3",
        borderHex: "#DFD5CD",
        accentHex: "#B4637A",
        onAccentHex: "#FFFFFF",
        accentSoftOpacity: 0.13,
        highlightBgOpacity: 0.12,
        highlightBorderOpacity: 0.40,
        isDark: false
    )

    public static let warmLight = ReaderThemePalette(
        id: "warm-light",
        label: "Giấy Sáng",
        description: "Nền giấy sáng tinh gọn, tương phản thanh lịch không chói gắt",
        bgHex: "#FAF8F4",
        textHex: "#1F1E1C",
        mutedHex: "#68655E",
        surfaceHex: "#F0EDE6",
        surfaceElevatedHex: "#FFFFFF",
        borderHex: "#E2DDD3",
        accentHex: "#9E5A1A",
        onAccentHex: "#FFFFFF",
        accentSoftOpacity: 0.11,
        highlightBgOpacity: 0.10,
        highlightBorderOpacity: 0.36,
        isDark: false
    )

    public static let darkPalettes: [ReaderThemePalette] = [
        solarizedOsakaDark,
        softDark,
        oledBlack,
        everforestDark,
        nord,
        catppuccinMocha,
    ]

    public static let lightPalettes: [ReaderThemePalette] = [
        solarizedOsakaLight,
        sepia,
        matcha,
        rosePineDawn,
        warmLight,
    ]

    public static let allPalettes: [ReaderThemePalette] = darkPalettes + lightPalettes

    public static func palette(forRawId rawId: String) -> ReaderThemePalette {
        allPalettes.first { $0.id == rawId } ?? softDark
    }
}
