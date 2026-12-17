package com.macthanh.android.data

data class Novel(
    val id: String,
    val title: String,
    val author: String,
    val genres: List<String>,
    val description: String,
    val coverAccent: String,
    val status: String,
    val chapterCount: Int,
    val sourceUrl: String? = null,
    val isSeeded: Boolean = false,
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = createdAt
)

data class Chapter(
    val id: String,
    val novelId: String,
    val index: Int,
    val title: String,
    val paragraphs: List<String>,
    val wordCount: Int,
    val createdAt: Long,
    val updatedAt: Long
)

data class ReadingProgress(
    val novelId: String,
    val chapterIndex: Int,
    val paragraphIndex: Int,
    val scrollPercent: Int,
    val lastReadAt: Long
)

data class Bookmark(
    val id: String,
    val novelId: String,
    val chapterIndex: Int,
    val chapterTitle: String,
    val paragraphIndex: Int,
    val excerpt: String,
    val note: String,
    val createdAt: Long
)

data class AppSettings(
    val appTheme: String = "system",
    val readerTheme: String = "soft-dark",
    val fontFamily: String = "serif",
    val fontSize: Float = 19f,
    val lineHeight: Float = 1.8f,
    val paragraphSpacing: Float = 1.15f,
    val ttsVoice: String? = null,
    val ttsVoiceId: String = "tiktok-huong",
    val ttsRate: Float = 1.0f,
    val ttsPitch: Float = 1.0f,
    val autoAdvanceChapter: Boolean = true,
    val autoScroll: Boolean = true
)

data class ParsedChapter(
    val title: String,
    val paragraphs: List<String>,
    val wordCount: Int = countWords(paragraphs)
)

data class ParsedBook(
    val title: String,
    val author: String = "",
    val description: String = "",
    val chapters: List<ParsedChapter>
)

data class LibraryState(
    val novels: List<Novel> = emptyList(),
    val chaptersByNovel: Map<String, List<Chapter>> = emptyMap(),
    val progress: Map<String, ReadingProgress> = emptyMap(),
    val bookmarks: List<Bookmark> = emptyList()
) {
    fun chapters(novelId: String): List<Chapter> = chaptersByNovel[novelId].orEmpty()
}

fun countWords(paragraphs: List<String>): Int {
    return paragraphs
        .joinToString(" ")
        .trim()
        .split(Regex("\\s+"))
        .count { it.isNotBlank() }
}

fun slugify(input: String): String {
    val normalized = java.text.Normalizer.normalize(input, java.text.Normalizer.Form.NFD)
        .replace(Regex("\\p{M}+"), "")
        .replace('đ', 'd')
        .replace('Đ', 'D')
        .lowercase()
    val slug = normalized.replace(Regex("[^a-z0-9]+"), "-").trim('-')
    return slug.ifBlank { "truyen" }
}
