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
    )
)

fun readerThemeById(id: String?): ReaderTheme {
    return READER_THEMES.firstOrNull { it.id == id } ?: READER_THEMES[3]
}
