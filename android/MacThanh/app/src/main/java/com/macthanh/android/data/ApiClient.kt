package com.macthanh.android.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(message: String) : Exception(message)

data class ScrapePreview(
    val title: String,
    val author: String,
    val description: String,
    val sourceUrl: String,
    val chapterCount: Int
)

object ApiClient {
    private const val BASE_URL = "https://macthanh.vercel.app"
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(75, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    private suspend fun postJson(path: String, body: JSONObject): JSONObject = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url("$BASE_URL$path")
            .header("Accept", "application/json")
            .post(body.toString().toRequestBody(jsonMedia))
            .build()
        try {
            client.newCall(request).execute().use { response ->
                val text = response.body?.string().orEmpty()
                val json = try {
                    if (text.isBlank()) null else JSONObject(text)
                } catch (_: Exception) {
                    null
                }
                if (!response.isSuccessful || json == null) {
                    val message = json?.optString("error")?.takeIf { it.isNotBlank() }
                        ?: if (response.code == 504) "Máy chủ phản hồi quá lâu (HTTP 504). Vui lòng thử lại."
                        else "Máy chủ phản hồi lỗi (HTTP ${response.code})."
                    throw ApiException(message)
                }
                json
            }
        } catch (e: ApiException) {
            throw e
        } catch (e: IOException) {
            throw ApiException("Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.")
        }
    }

    suspend fun askAi(
        action: String,
        novelTitle: String?,
        chapterTitle: String?,
        content: String,
        term: String? = null
    ): String {
        val body = JSONObject().apply {
            put("action", action)
            put("content", content)
            if (!novelTitle.isNullOrBlank()) put("novelTitle", novelTitle)
            if (!chapterTitle.isNullOrBlank()) put("chapterTitle", chapterTitle)
            if (!term.isNullOrBlank()) put("term", term)
        }
        val json = postJson("/api/ai", body)
        if (!json.optBoolean("ok", false)) {
            throw ApiException(json.optString("error").ifBlank { "Trợ lý AI không trả về kết quả." })
        }
        val result = json.optString("result").trim()
        if (result.isBlank()) throw ApiException("Trợ lý AI trả về nội dung rỗng. Vui lòng thử lại.")
        return result
    }

    suspend fun scrapePreview(url: String): ScrapePreview {
        val body = JSONObject().apply {
            put("action", "preview")
            put("url", url)
        }
        val json = postJson("/api/scrape", body)
        if (!json.optBoolean("ok", false)) {
            throw ApiException(json.optString("error").ifBlank { "Không tải được thông tin truyện." })
        }
        val preview = json.optJSONObject("preview")
            ?: throw ApiException("Máy chủ không trả về thông tin truyện.")
        val chapters = preview.optJSONArray("chapters")
        val chapterCount = chapters?.length() ?: 0
        if (chapterCount <= 0) throw ApiException("Không tìm thấy chương nào tại URL này.")
        return ScrapePreview(
            title = preview.optString("title").trim().ifBlank { "Truyện từ URL" },
            author = preview.optString("author").trim(),
            description = preview.optString("description").trim(),
            sourceUrl = preview.optString("sourceUrl").trim().ifBlank { url },
            chapterCount = chapterCount
        )
    }

    suspend fun scrapeChapters(url: String, start: Int, end: Int): List<ParsedChapter> {
        val body = JSONObject().apply {
            put("action", "chapters")
            put("url", url)
            put("start", start)
            put("end", end)
        }
        val json = postJson("/api/scrape", body)
        if (!json.optBoolean("ok", false)) {
            throw ApiException(json.optString("error").ifBlank { "Không tải được nội dung chương." })
        }
        val arr = json.optJSONArray("chapters") ?: return emptyList()
        val result = mutableListOf<ParsedChapter>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val title = o.optString("title").trim()
            val paragraphs = mutableListOf<String>()
            o.optJSONArray("paragraphs")?.let { pArr ->
                for (j in 0 until pArr.length()) {
                    val p = pArr.optString(j).trim()
                    if (p.isNotEmpty()) paragraphs.add(p)
                }
            }
            if (paragraphs.isNotEmpty()) {
                val words = o.optInt("wordCount", 0).takeIf { it > 0 } ?: countWords(paragraphs)
                result.add(ParsedChapter(title.ifBlank { "Chương ${o.optInt("index", i + 1)}" }, paragraphs, words))
            }
        }
        return result
    }
}
