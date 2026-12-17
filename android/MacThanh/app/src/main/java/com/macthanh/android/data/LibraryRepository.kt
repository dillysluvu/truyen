package com.macthanh.android.data

import android.content.Context
import com.macthanh.android.audio.NeuralVoiceCatalog
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import kotlinx.coroutines.asCoroutineDispatcher

class LibraryRepository(context: Context) {

    private val appContext = context.applicationContext
    private val libraryFile = File(appContext.filesDir, "library.json")
    private val prefs = appContext.getSharedPreferences("mac_thanh_prefs", Context.MODE_PRIVATE)
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val persistScope = CoroutineScope(SupervisorJob() + ioExecutor.asCoroutineDispatcher())
    private var scheduledPersist: Job? = null

    private val _state = MutableStateFlow(loadInitialLibrary())
    val state: StateFlow<LibraryState> = _state.asStateFlow()

    private val _settings = MutableStateFlow(loadSettings())
    val settings: StateFlow<AppSettings> = _settings.asStateFlow()

    // -----------------------------------------------------------------------
    // Loading & persistence
    // -----------------------------------------------------------------------

    private fun loadInitialLibrary(): LibraryState {
        return try {
            if (libraryFile.exists() && libraryFile.length() > 2) {
                parseLibrary(JSONObject(libraryFile.readText(Charsets.UTF_8)))
            } else {
                val seedText = appContext.assets.open("seed_novels.json").use { it.readBytes().toString(Charsets.UTF_8) }
                val seed = parseLibrary(JSONObject(seedText))
                seed
            }
        } catch (_: Exception) {
            try {
                val seedText = appContext.assets.open("seed_novels.json").use { it.readBytes().toString(Charsets.UTF_8) }
                parseLibrary(JSONObject(seedText))
            } catch (_: Exception) {
                LibraryState()
            }
        }
    }

    private fun parseLibrary(root: JSONObject): LibraryState {
        val novels = mutableListOf<Novel>()
        val chaptersByNovel = linkedMapOf<String, MutableList<Chapter>>()
        val progress = linkedMapOf<String, ReadingProgress>()
        val bookmarks = mutableListOf<Bookmark>()

        root.optJSONArray("novels")?.let { arr ->
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                novelFromJson(o)?.let { novels.add(it) }
            }
        }
        root.optJSONArray("chapters")?.let { arr ->
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                chapterFromJson(o)?.let { ch ->
                    chaptersByNovel.getOrPut(ch.novelId) { mutableListOf() }.add(ch)
                }
            }
        }
        chaptersByNovel.values.forEach { list -> list.sortBy { it.index } }

        root.optJSONArray("progress")?.let { arr ->
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val novelId = o.optString("novelId")
                if (novelId.isBlank()) continue
                progress[novelId] = ReadingProgress(
                    novelId = novelId,
                    chapterIndex = o.optInt("chapterIndex", 1).coerceAtLeast(1),
                    paragraphIndex = o.optInt("paragraphIndex", 0).coerceAtLeast(0),
                    scrollPercent = o.optInt("scrollPercent", 0).coerceIn(0, 100),
                    lastReadAt = o.optLong("lastReadAt", 0L)
                )
            }
        }
        root.optJSONArray("bookmarks")?.let { arr ->
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val novelId = o.optString("novelId")
                if (novelId.isBlank()) continue
                bookmarks.add(
                    Bookmark(
                        id = o.optString("id").ifBlank { "bm-${System.nanoTime()}-$i" },
                        novelId = novelId,
                        chapterIndex = o.optInt("chapterIndex", 1).coerceAtLeast(1),
                        chapterTitle = o.optString("chapterTitle").ifBlank { "Chương ${o.optInt("chapterIndex", 1)}" },
                        paragraphIndex = o.optInt("paragraphIndex", 0).coerceAtLeast(0),
                        excerpt = o.optString("excerpt"),
                        note = o.optString("note"),
                        createdAt = o.optLong("createdAt", System.currentTimeMillis())
                    )
                )
            }
        }

        return LibraryState(
            novels = novels.sortedByDescending { it.updatedAt },
            chaptersByNovel = chaptersByNovel,
            progress = progress,
            bookmarks = bookmarks.sortedByDescending { it.createdAt }
        )
    }

    private fun parseLibraryFileText(): JSONObject = JSONObject(libraryFile.readText(Charsets.UTF_8))

    private fun novelFromJson(o: JSONObject): Novel? {
        val id = o.optString("id").trim()
        val title = o.optString("title").trim()
        if (id.isBlank() || title.isBlank()) return null
        val genres = mutableListOf<String>()
        o.optJSONArray("genres")?.let { arr ->
            for (i in 0 until arr.length()) {
                val g = arr.optString(i).trim()
                if (g.isNotBlank()) genres.add(g)
            }
        }
        val now = System.currentTimeMillis()
        return Novel(
            id = id,
            title = title,
            author = o.optString("author").ifBlank { "Chưa rõ" },
            genres = genres,
            description = o.optString("description"),
            coverAccent = o.optString("coverAccent").ifBlank { "#0F766E" },
            status = o.optString("status").ifBlank { "ongoing" },
            chapterCount = o.optInt("chapterCount", 0),
            sourceUrl = o.optString("sourceUrl").takeIf { it.isNotBlank() },
            isSeeded = o.optBoolean("isSeeded", false),
            createdAt = o.optLong("createdAt", now),
            updatedAt = o.optLong("updatedAt", o.optLong("createdAt", now))
        )
    }

    private fun chapterFromJson(o: JSONObject): Chapter? {
        val novelId = o.optString("novelId").trim()
        if (novelId.isBlank()) return null
        val index = o.optInt("index", 0)
        if (index <= 0) return null
        val paragraphs = mutableListOf<String>()
        o.optJSONArray("paragraphs")?.let { arr ->
            for (i in 0 until arr.length()) {
                val p = arr.optString(i)
                if (p.isNotBlank()) paragraphs.add(p)
            }
        }
        val now = System.currentTimeMillis()
        return Chapter(
            id = o.optString("id").ifBlank { "$novelId::$index" },
            novelId = novelId,
            index = index,
            title = o.optString("title").ifBlank { "Chương $index" },
            paragraphs = paragraphs,
            wordCount = o.optInt("wordCount", countWords(paragraphs)),
            createdAt = o.optLong("createdAt", now),
            updatedAt = o.optLong("updatedAt", now)
        )
    }

    private fun serializedNovel(n: Novel): JSONObject = JSONObject().apply {
        put("id", n.id)
        put("title", n.title)
        put("author", n.author)
        put("genres", JSONArray(n.genres))
        put("description", n.description)
        put("coverAccent", n.coverAccent)
        put("status", n.status)
        put("chapterCount", n.chapterCount)
        if (n.sourceUrl != null) put("sourceUrl", n.sourceUrl)
        put("isSeeded", n.isSeeded)
        put("createdAt", n.createdAt)
        put("updatedAt", n.updatedAt)
    }

    private fun serializedChapter(c: Chapter): JSONObject = JSONObject().apply {
        put("id", c.id)
        put("novelId", c.novelId)
        put("index", c.index)
        put("title", c.title)
        put("paragraphs", JSONArray(c.paragraphs))
        put("wordCount", c.wordCount)
        put("createdAt", c.createdAt)
        put("updatedAt", c.updatedAt)
    }

    private fun serializedProgress(p: ReadingProgress): JSONObject = JSONObject().apply {
        put("novelId", p.novelId)
        put("chapterIndex", p.chapterIndex)
        put("paragraphIndex", p.paragraphIndex)
        put("scrollPercent", p.scrollPercent)
        put("lastReadAt", p.lastReadAt)
    }

    private fun serializedBookmark(b: Bookmark): JSONObject = JSONObject().apply {
        put("id", b.id)
        put("novelId", b.novelId)
        put("chapterIndex", b.chapterIndex)
        put("chapterTitle", b.chapterTitle)
        put("paragraphIndex", b.paragraphIndex)
        put("excerpt", b.excerpt)
        put("note", b.note)
        put("createdAt", b.createdAt)
    }

    private fun serializeSettings(s: AppSettings): JSONObject = JSONObject().apply {
        put("appTheme", s.appTheme)
        put("readerTheme", s.readerTheme)
        put("fontFamily", s.fontFamily)
        put("fontSize", s.fontSize.toDouble())
        put("lineHeight", s.lineHeight.toDouble())
        put("paragraphSpacing", s.paragraphSpacing.toDouble())
        if (s.ttsVoice != null) put("ttsVoice", s.ttsVoice)
        put("ttsVoiceId", s.ttsVoiceId)
        put("ttsRate", s.ttsRate.toDouble())
        put("ttsPitch", s.ttsPitch.toDouble())
        put("tts", JSONObject().apply {
            put("provider", "edge-tts")
            put("voiceId", s.ttsVoiceId)
            put("rate", s.ttsRate.toDouble())
            put("pitch", NeuralVoiceCatalog.serverPitchFromMultiplier(s.ttsPitch))
            put("autoAdvanceChapter", s.autoAdvanceChapter)
            put("autoScroll", s.autoScroll)
        })
        put("autoAdvanceChapter", s.autoAdvanceChapter)
        put("autoScroll", s.autoScroll)
    }

    private fun serializeLibrary(snapshot: LibraryState): JSONObject = JSONObject().apply {
        put("version", 1)
        put("novels", JSONArray(snapshot.novels.map { serializedNovel(it) }))
        val chapters = JSONArray()
        snapshot.chaptersByNovel.values.forEach { list -> list.forEach { chapters.put(serializedChapter(it)) } }
        put("chapters", chapters)
        put("progress", JSONArray(snapshot.progress.values.map { serializedProgress(it) }))
        put("bookmarks", JSONArray(snapshot.bookmarks.map { serializedBookmark(it) }))
    }

    private fun schedulePersist(delayMs: Long = 0L) {
        scheduledPersist?.cancel()
        scheduledPersist = persistScope.launch {
            if (delayMs > 0) delay(delayMs)
            val payload = JSONObject().apply {
                put("version", 1)
                val snapshot = _state.value
                put("novels", JSONArray(snapshot.novels.map { serializedNovel(it) }))
                val chapters = JSONArray()
                snapshot.chaptersByNovel.values.forEach { list -> list.forEach { chapters.put(serializedChapter(it)) } }
                put("chapters", chapters)
                put("progress", JSONArray(snapshot.progress.values.map { serializedProgress(it) }))
                put("bookmarks", JSONArray(snapshot.bookmarks.map { serializedBookmark(it) }))
            }
            try {
                val tmp = File(libraryFile.parentFile, "library.json.tmp")
                tmp.writeText(payload.toString(), Charsets.UTF_8)
                if (!tmp.renameTo(libraryFile)) {
                    libraryFile.writeText(payload.toString(), Charsets.UTF_8)
                    tmp.delete()
                }
            } catch (_: Exception) {
                // Keep in-memory state even if disk write fails.
            }
        }
    }

    // -----------------------------------------------------------------------
    // Reading progress & bookmarks
    // -----------------------------------------------------------------------

    fun saveProgress(novelId: String, chapterIndex: Int, paragraphIndex: Int, scrollPercent: Int = 0) {
        val existing = _state.value.progress[novelId]
        val safeChapter = chapterIndex.coerceAtLeast(1)
        val safeParagraph = paragraphIndex.coerceAtLeast(0)
        val safeScroll = scrollPercent.coerceIn(0, 100)
        if (existing != null &&
            existing.chapterIndex == safeChapter &&
            existing.paragraphIndex == safeParagraph &&
            existing.scrollPercent == safeScroll
        ) return
        val updated = ReadingProgress(
            novelId = novelId,
            chapterIndex = safeChapter,
            paragraphIndex = safeParagraph,
            scrollPercent = safeScroll,
            lastReadAt = System.currentTimeMillis()
        )
        _state.update { it.copy(progress = it.progress + (novelId to updated)) }
        schedulePersist(450)
    }

    fun addBookmark(
        novelId: String,
        chapterIndex: Int,
        chapterTitle: String,
        paragraphIndex: Int,
        excerpt: String,
        note: String
    ): Bookmark {
        val bookmark = Bookmark(
            id = "bm-${System.currentTimeMillis()}-${(1000..9999).random()}",
            novelId = novelId,
            chapterIndex = chapterIndex,
            chapterTitle = chapterTitle,
            paragraphIndex = paragraphIndex,
            excerpt = excerpt.take(220),
            note = note.trim(),
            createdAt = System.currentTimeMillis()
        )
        _state.update { it.copy(bookmarks = listOf(bookmark) + it.bookmarks) }
        schedulePersist()
        return bookmark
    }

    fun deleteBookmark(id: String) {
        _state.update { it.copy(bookmarks = it.bookmarks.filterNot { b -> b.id == id }) }
        schedulePersist()
    }

    // -----------------------------------------------------------------------
    // Novel mutations
    // -----------------------------------------------------------------------

    fun addNovel(
        title: String,
        author: String,
        description: String,
        genres: List<String>,
        chapters: List<ParsedChapter>,
        coverAccent: String = "#0F766E",
        status: String = "ongoing",
        sourceUrl: String? = null
    ): Novel {
        val cleanTitle = title.trim().ifBlank { "Truyện mới nhập" }
        val now = System.currentTimeMillis()
        val baseId = slugify(cleanTitle)
        val existingIds = _state.value.novels.map { it.id }.toSet()
        var id = baseId
        var suffix = 2
        while (id in existingIds) {
            id = "$baseId-$suffix"
            suffix += 1
        }
        val validChapters = chapters.filter { it.paragraphs.isNotEmpty() }
        val novel = Novel(
            id = id,
            title = cleanTitle,
            author = author.trim().ifBlank { "Chưa rõ" },
            genres = genres.filter { it.isNotBlank() },
            description = description.trim(),
            coverAccent = coverAccent,
            status = status,
            chapterCount = validChapters.size,
            sourceUrl = sourceUrl,
            isSeeded = false,
            createdAt = now,
            updatedAt = now
        )
        val chapterEntities = validChapters.mapIndexed { idx, parsed ->
            Chapter(
                id = "$id::${idx + 1}",
                novelId = id,
                index = idx + 1,
                title = parsed.title.ifBlank { "Chương ${idx + 1}" },
                paragraphs = parsed.paragraphs,
                wordCount = countWords(parsed.paragraphs),
                createdAt = now,
                updatedAt = now
            )
        }
        _state.update { state ->
            state.copy(
                novels = listOf(novel) + state.novels,
                chaptersByNovel = state.chaptersByNovel + (id to chapterEntities)
            )
        }
        schedulePersist()
        return novel
    }

    fun deleteNovel(novelId: String) {
        _state.update { state ->
            state.copy(
                novels = state.novels.filterNot { it.id == novelId },
                chaptersByNovel = state.chaptersByNovel - novelId,
                progress = state.progress - novelId,
                bookmarks = state.bookmarks.filterNot { it.novelId == novelId }
            )
        }
        schedulePersist()
    }

    // -----------------------------------------------------------------------
    // Settings
    // -----------------------------------------------------------------------

    private fun loadSettings(): AppSettings {
        return AppSettings(
            appTheme = prefs.getString("appTheme", "system") ?: "system",
            readerTheme = prefs.getString("readerTheme", "soft-dark") ?: "soft-dark",
            fontFamily = prefs.getString("fontFamily", "serif") ?: "serif",
            fontSize = prefs.getFloat("fontSize", 19f),
            lineHeight = prefs.getFloat("lineHeight", 1.8f),
            paragraphSpacing = prefs.getFloat("paragraphSpacing", 1.15f),
            ttsVoice = prefs.getString("ttsVoice", null),
            ttsVoiceId = NeuralVoiceCatalog.resolveVoiceId(prefs.getString("ttsVoiceId", null)),
            ttsRate = prefs.getFloat("ttsRate", 1.0f),
            ttsPitch = prefs.getFloat("ttsPitch", 1.0f),
            autoAdvanceChapter = prefs.getBoolean("autoAdvanceChapter", true),
            autoScroll = prefs.getBoolean("autoScroll", true)
        )
    }

    private fun saveSettingsToPrefs(s: AppSettings) {
        prefs.edit()
            .putString("appTheme", s.appTheme)
            .putString("readerTheme", s.readerTheme)
            .putString("fontFamily", s.fontFamily)
            .putFloat("fontSize", s.fontSize)
            .putFloat("lineHeight", s.lineHeight)
            .putFloat("paragraphSpacing", s.paragraphSpacing)
            .putString("ttsVoice", s.ttsVoice)
            .putString("ttsVoiceId", s.ttsVoiceId)
            .putFloat("ttsRate", s.ttsRate)
            .putFloat("ttsPitch", s.ttsPitch)
            .putBoolean("autoAdvanceChapter", s.autoAdvanceChapter)
            .putBoolean("autoScroll", s.autoScroll)
            .apply()
    }

    fun updateSettings(transform: (AppSettings) -> AppSettings) {
        val next = transform(_settings.value)
        _settings.value = next
        saveSettingsToPrefs(next)
    }

    // -----------------------------------------------------------------------
    // Backup export / import (compatible with web/iOS backup JSON)
    // -----------------------------------------------------------------------

    fun exportBackupJson(): String {
        val snapshot = _state.value
        val root = JSONObject().apply {
            put("version", 1)
            put("exportedAt", System.currentTimeMillis())
            put("appName", "Mặc Thanh")
            put("novels", JSONArray(snapshot.novels.map { serializedNovel(it) }))
            val chapters = JSONArray()
            snapshot.chaptersByNovel.values.forEach { list -> list.forEach { chapters.put(serializedChapter(it)) } }
            put("chapters", chapters)
            put("progress", JSONArray(snapshot.progress.values.map { serializedProgress(it) }))
            put("bookmarks", JSONArray(snapshot.bookmarks.map { serializedBookmark(it) }))
            put("settings", serializeSettings(_settings.value))
        }
        return root.toString(2)
    }

    fun importBackupJson(raw: String): Pair<Int, Int> {
        val root = JSONObject(raw)
        val incoming = parseLibrary(root)
        if (incoming.novels.isEmpty()) {
            throw IllegalArgumentException("Tệp sao lưu không chứa truyện nào.")
        }

        var importedNovels = 0
        var importedChapters = 0
        _state.update { current ->
            val novelsById = LinkedHashMap<String, Novel>()
            val chaptersById = LinkedHashMap<String, List<Chapter>>()
            val incomingNovels = incoming.novels.sortedByDescending { it.updatedAt }
            for (n in incomingNovels) {
                novelsById[n.id] = n
                chaptersById[n.id] = incoming.chaptersByNovel[n.id].orEmpty()
                importedNovels += 1
                importedChapters += incoming.chaptersByNovel[n.id].orEmpty().size
            }
            for (n in current.novels) {
                if (!novelsById.containsKey(n.id)) {
                    novelsById[n.id] = n
                    chaptersById[n.id] = current.chaptersByNovel[n.id].orEmpty()
                }
            }
            val mergedProgress = current.progress.toMutableMap()
            incoming.progress.forEach { (novelId, incomingProg) ->
                val existing = mergedProgress[novelId]
                if (existing == null || incomingProg.lastReadAt >= existing.lastReadAt) {
                    mergedProgress[novelId] = incomingProg
                }
            }
            val existingBookmarkKeys = current.bookmarks.map { "${it.novelId}::${it.chapterIndex}::${it.paragraphIndex}::${it.note.trim().lowercase()}" }.toSet()
            val mergedBookmarks = current.bookmarks.toMutableList()
            for (bm in incoming.bookmarks) {
                val key = "${bm.novelId}::${bm.chapterIndex}::${bm.paragraphIndex}::${bm.note.trim().lowercase()}"
                if (key !in existingBookmarkKeys) {
                    mergedBookmarks.add(bm)
                }
            }
            mergedBookmarks.sortByDescending { it.createdAt }
            current.copy(
                novels = novelsById.values.sortedByDescending { it.updatedAt },
                chaptersByNovel = chaptersById,
                progress = mergedProgress,
                bookmarks = mergedBookmarks
            )
        }

        root.optJSONObject("settings")?.let { s ->
            val tts = s.optJSONObject("tts")
            val incomingVoice = s.optString("ttsVoiceId").takeIf { it.isNotBlank() }
                ?: tts?.optString("voiceId")?.takeIf { it.isNotBlank() }
            val nestedPitchHz = tts?.optDouble("pitch", Double.NaN)?.takeIf { !it.isNaN() }
            val nestedRate = tts?.optDouble("rate", Double.NaN)?.takeIf { !it.isNaN() }
            val flatRate = s.optDouble("ttsRate", Double.NaN)?.takeIf { !it.isNaN() }
            updateSettings { cur ->
                cur.copy(
                    readerTheme = s.optString("readerTheme").takeIf { it.isNotBlank() }?.takeIf { id -> id in listOf("sepia", "matcha", "warm-light", "soft-dark", "oled-black") }
                        ?: s.optString("theme").takeIf { it.isNotBlank() }?.takeIf { id -> id in listOf("sepia", "matcha", "warm-light", "soft-dark", "oled-black") }
                        ?: cur.readerTheme,
                    fontFamily = s.optString("fontFamily").takeIf { it == "serif" || it == "sans" } ?: cur.fontFamily,
                    fontSize = s.optDouble("fontSize", cur.fontSize.toDouble()).toFloat().coerceIn(14f, 32f),
                    lineHeight = s.optDouble("lineHeight", cur.lineHeight.toDouble()).toFloat().coerceIn(1.4f, 2.4f),
                    paragraphSpacing = s.optDouble("paragraphSpacing", cur.paragraphSpacing.toDouble()).toFloat().coerceIn(0.6f, 2.2f),
                    ttsVoiceId = if (incomingVoice != null) NeuralVoiceCatalog.resolveVoiceId(incomingVoice) else cur.ttsVoiceId,
                    ttsRate = (flatRate ?: nestedRate ?: cur.ttsRate.toDouble()).toFloat().let {
                        val mapped = if (it > 2.5f) it / 100f else it
                        mapped.coerceIn(0.75f, 2.5f)
                    },
                    ttsPitch = if (nestedPitchHz != null && flatRate == null) {
                        if (kotlin.math.abs(nestedPitchHz) <= 20.0) (1f + nestedPitchHz.toFloat() / 100f).coerceIn(0.5f, 2.0f)
                        else cur.ttsPitch
                    } else cur.ttsPitch
                )
            }
        }

        schedulePersist()
        return importedNovels to importedChapters
    }
}
