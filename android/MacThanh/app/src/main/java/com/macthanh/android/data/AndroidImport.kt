package com.macthanh.android.data

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.InputStream

fun queryDisplayName(context: Context, uri: Uri): String? {
    return try {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (index >= 0) cursor.getString(index) else null
            } else null
        }
    } catch (_: Exception) {
        null
    } ?: uri.lastPathSegment?.substringAfterLast('/')
}

fun importFromUri(context: Context, uri: Uri, repository: LibraryRepository): String {
    val displayName = queryDisplayName(context, uri)?.takeIf { it.isNotBlank() } ?: "Truyện mới nhập.txt"
    val bytes: ByteArray = try {
        context.contentResolver.openInputStream(uri)?.use { input: InputStream ->
            readLimitedBytes(input, 40 * 1024 * 1024)
        } ?: throw IllegalStateException("Không mở được tệp đã chọn.")
    } catch (e: IllegalArgumentException) {
        throw e
    } catch (e: Exception) {
        throw IllegalStateException("Không đọc được tệp: ${e.message ?: "lỗi không xác định"}")
    }

    if (displayName.endsWith(".json", ignoreCase = true)) {
        val (novels, chapters) = repository.importBackupJson(decodeTextBytes(bytes))
        return "Đã nhập bản sao lưu: $novels truyện, $chapters chương."
    }

    val parsed = parseBookBytes(bytes, displayName)
    if (parsed.chapters.isEmpty()) {
        throw IllegalStateException("Không tìm thấy nội dung chương trong tệp \"$displayName\".")
    }
    val novel = repository.addNovel(
        title = parsed.title,
        author = parsed.author.ifBlank { "Chưa rõ" },
        description = parsed.description,
        genres = listOf("Đã nhập"),
        chapters = parsed.chapters
    )
    return "Đã nhập \"${novel.title}\" (${novel.chapterCount} chương)."
}
