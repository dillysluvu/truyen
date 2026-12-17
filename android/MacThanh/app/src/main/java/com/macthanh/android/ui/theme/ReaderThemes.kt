package com.macthanh.android.ui.theme

import androidx.compose.ui.graphics.Color

data class ReaderTheme(
    val id: String,
    val label: String,
    val description: String,
    val bg: Color,
    val text: Color,
    val muted: Color,
    val surface: Color,
    val border: Color,
    val accent: Color,
    val isDark: Boolean
)

val READER_THEMES: List<ReaderTheme> = listOf(
    ReaderTheme(
        id = "solarized-osaka-dark",
        label = "Osaka Đêm",
        description = "Solarized Osaka tối sâu xanh đại dương, dịu mắt tuyệt đối khi đọc đêm",
        bg = Color(0xFF001820),
        text = Color(0xFFA3B6BA),
        muted = Color(0xFF637D85),
        surface = Color(0xFF04242E),
        border = Color(0xFF114251),
        accent = Color(0xFF2AA198),
        isDark = true
    ),
    ReaderTheme(
        id = "soft-dark",
        label = "Mực Đêm",
        description = "Khuyến nghị ban đêm trên màn OLED, chống bóng mờ tím khi cuộn",
        bg = Color(0xFF121418),
        text = Color(0xFFD4D7DF),
        muted = Color(0xFF8A909E),
        surface = Color(0xFF1A1D24),
        border = Color(0xFF2A2F3A),
        accent = Color(0xFFCFA25F),
        isDark = true
    ),
    ReaderTheme(
        id = "oled-black",
        label = "Huyền Mặc OLED",
        description = "Nền đen thuần tiết kiệm pin OLED, chữ xám dịu không lóa",
        bg = Color(0xFF000000),
        text = Color(0xFFA7ACB5),
        muted = Color(0xFF6E7480),
        surface = Color(0xFF0D0E12),
        border = Color(0xFF1F222A),
        accent = Color(0xFFC69956),
        isDark = true
    ),
    ReaderTheme(
        id = "everforest-dark",
        label = "Rừng Sâu",
        description = "Everforest tối tông rêu ấm và chữ giấy ngà, giảm mỏi mắt khi đọc dài",
        bg = Color(0xFF232A2E),
        text = Color(0xFFD3C6AA),
        muted = Color(0xFF859289),
        surface = Color(0xFF2D353B),
        border = Color(0xFF475258),
        accent = Color(0xFFA7C080),
        isDark = true
    ),
    ReaderTheme(
        id = "nord",
        label = "Bắc Âu",
        description = "Bảng màu Nord xanh băng Bắc Cực, êm mắt và thanh thoát",
        bg = Color(0xFF242933),
        text = Color(0xFFD8DEE9),
        muted = Color(0xFF8893A6),
        surface = Color(0xFF2E3440),
        border = Color(0xFF434C5E),
        accent = Color(0xFF88C0D0),
        isDark = true
    ),
    ReaderTheme(
        id = "catppuccin-mocha",
        label = "Mocha Đêm",
        description = "Catppuccin Mocha tông trầm pastel oải hương nhẹ nhàng ban đêm",
        bg = Color(0xFF1E1E2E),
        text = Color(0xFFCDD6F4),
        muted = Color(0xFF9399B2),
        surface = Color(0xFF252538),
        border = Color(0xFF45475A),
        accent = Color(0xFFCBA6F7),
        isDark = true
    ),
    ReaderTheme(
        id = "solarized-osaka-light",
        label = "Osaka Sáng",
        description = "Solarized Osaka nền kem ấm cổ điển, sắc chữ xanh phiến sắc nét không chói",
        bg = Color(0xFFFDF6E3),
        text = Color(0xFF2E444B),
        muted = Color(0xFF586E75),
        surface = Color(0xFFEEE8D5),
        border = Color(0xFFD8D0B8),
        accent = Color(0xFF1D837B),
        isDark = false
    ),
    ReaderTheme(
        id = "sepia",
        label = "Giấy Cổ",
        description = "Tông giấy cổ ấm mắt, phù hợp đọc lâu ban ngày",
        bg = Color(0xFFF3EBD8),
        text = Color(0xFF3C2F1E),
        muted = Color(0xFF78654C),
        surface = Color(0xFFE9DEC4),
        border = Color(0xFFD7C7A3),
        accent = Color(0xFF8F5422),
        isDark = false
    ),
    ReaderTheme(
        id = "matcha",
        label = "Trúc Diệp",
        description = "Sắc xanh trúc dịu nhẹ giúp giảm mỏi điều tiết mắt",
        bg = Color(0xFFE7EFE5),
        text = Color(0xFF233024),
        muted = Color(0xFF506652),
        surface = Color(0xFFDAE6D7),
        border = Color(0xFFBFD1BA),
        accent = Color(0xFF2C6B49),
        isDark = false
    ),
    ReaderTheme(
        id = "rose-pine-dawn",
        label = "Hồng Mai",
        description = "Rosé Pine Dawn giấy kem ánh hồng cổ điển, dịu dàng cho ngôn tình & văn học",
        bg = Color(0xFFFAF4ED),
        text = Color(0xFF46415C),
        muted = Color(0xFF797593),
        surface = Color(0xFFF2E9E1),
        border = Color(0xFFDFD5CD),
        accent = Color(0xFFB4637A),
        isDark = false
    ),
    ReaderTheme(
        id = "warm-light",
        label = "Giấy Sáng",
        description = "Nền giấy sáng tinh gọn, tương phản thanh lịch không chói gắt",
        bg = Color(0xFFFAF8F4),
        text = Color(0xFF1F1E1C),
        muted = Color(0xFF68655E),
        surface = Color(0xFFF0EDE6),
        border = Color(0xFFE2DDD3),
        accent = Color(0xFF9E5A1A),
        isDark = false
    )
)

fun readerThemeById(id: String?): ReaderTheme {
    return READER_THEMES.firstOrNull { it.id == id }
        ?: READER_THEMES.first { it.id == "soft-dark" }
}
