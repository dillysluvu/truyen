package com.macthanh.android.ui

import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.macthanh.android.audio.TtsPlaybackManager
import com.macthanh.android.data.AppSettings
import com.macthanh.android.data.Bookmark
import com.macthanh.android.data.Chapter
import com.macthanh.android.data.LibraryRepository
import com.macthanh.android.data.Novel
import com.macthanh.android.ui.theme.READER_THEMES
import com.macthanh.android.ui.theme.ReaderTheme
import com.macthanh.android.ui.theme.readerThemeById
import kotlinx.coroutines.flow.distinctUntilChanged

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReaderScreen(
    novelId: String,
    repository: LibraryRepository,
    ttsManager: TtsPlaybackManager,
    startAtTts: Boolean,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val library by repository.state.collectAsStateWithLifecycle()
    val settings by repository.settings.collectAsStateWithLifecycle()
    val tts by ttsManager.state.collectAsStateWithLifecycle()

    val novel = library.novels.firstOrNull { it.id == novelId }
    if (novel == null) {
        Column(
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            EmptyState("Không tìm thấy truyện", "Truyện có thể đã bị xóa khỏi thư viện.")
            OutlinedButton(onClick = onBack) { Text("Quay lại thư viện") }
        }
        return
    }

    val chapters = library.chapters(novelId)
    val saved = library.progress[novelId]
    var chapterIndex by remember(novelId) {
        mutableStateOf(
            (if (startAtTts && tts.isActive && tts.novelId == novelId) tts.chapterIndex else null)
                ?: saved?.chapterIndex?.takeIf { idx -> chapters.any { it.index == idx } }
                ?: chapters.firstOrNull()?.index
                ?: 1
        )
    }
    val chapter = chapters.firstOrNull { it.index == chapterIndex } ?: chapters.firstOrNull()
    if (chapter == null) {
        Column(
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            EmptyState("Truyện chưa có chương", "Hãy nhập lại tệp hoặc tải lại từ URL.")
            OutlinedButton(onClick = onBack) { Text("Quay lại thư viện") }
        }
        return
    }

    val theme = readerThemeById(settings.readerTheme)
    val fontFamily = if (settings.fontFamily == "sans") FontFamily.SansSerif else FontFamily.Serif
    val lineHeightSp = (settings.fontSize * settings.lineHeight).coerceIn(20f, 64f)

    val listState = rememberLazyListState()
    var scrollTarget by remember(chapter.id) { mutableStateOf<Int?>(null) }
    var trackingReady by remember(chapter.id) { mutableStateOf(false) }

    var showSettings by remember { mutableStateOf(false) }
    var showChapters by remember { mutableStateOf(false) }
    var showBookmarks by remember { mutableStateOf(false) }
    var showAi by remember { mutableStateOf(false) }
    var showTtsOptions by remember { mutableStateOf(false) }

    val ttsActiveHere = tts.isActive && tts.novelId == novelId

    // Keep reader chapter in sync when background TTS auto-advances chapters.
    LaunchedEffect(tts.isActive, tts.novelId, tts.chapterIndex) {
        if (tts.isActive && tts.novelId == novelId && tts.chapterIndex != chapterIndex) {
            chapterIndex = tts.chapterIndex
        }
    }

    // Initial / jump scroll positioning.
    LaunchedEffect(chapter.id, scrollTarget) {
        trackingReady = false
        val latest = repository.state.value.progress[novelId]
        val desired = scrollTarget
            ?: if (latest?.chapterIndex == chapter.index) latest.paragraphIndex else 0
        val maxParagraph = (chapter.paragraphs.size - 1).coerceAtLeast(0)
        val safe = desired.coerceIn(0, maxParagraph)
        val itemIndex = if (chapter.paragraphs.isEmpty()) 0 else safe + 1
        listState.scrollToItem(itemIndex.coerceAtMost(chapter.paragraphs.size))
        repository.saveProgress(novelId, chapter.index, safe, 0)
        trackingReady = true
    }

    // Save reading progress as the user scrolls.
    LaunchedEffect(chapter.id) {
        snapshotFlow { listState.firstVisibleItemIndex }
            .distinctUntilChanged()
            .collect { index ->
                if (trackingReady && chapter.paragraphs.isNotEmpty()) {
                    val p = (index - 1).coerceIn(0, chapter.paragraphs.size - 1)
                    val percent = if (chapter.paragraphs.isEmpty()) 0
                    else ((index.toFloat() / (chapter.paragraphs.size + 1)) * 100f).toInt().coerceIn(0, 100)
                    repository.saveProgress(novelId, chapter.index, p, percent)
                }
            }
    }

    // Follow the sentence currently being spoken by TTS.
    LaunchedEffect(ttsActiveHere, tts.currentParagraphIndex, tts.isPlaying, settings.autoScroll, chapter.id) {
        if (ttsActiveHere && tts.chapterIndex == chapter.index && tts.isPlaying && settings.autoScroll && chapter.paragraphs.isNotEmpty()) {
            val target = (tts.currentParagraphIndex + 1).coerceIn(0, chapter.paragraphs.size)
            listState.animateScrollToItem(target)
        }
    }

    val currentParagraphIndex by remember {
        derivedStateOf { (listState.firstVisibleItemIndex - 1).coerceAtLeast(0) }
    }
    val currentParagraph = chapter.paragraphs.getOrNull(currentParagraphIndex).orEmpty()
    val chapterPosition = chapters.indexOfFirst { it.index == chapter.index }
    val prevChapter = chapters.getOrNull(chapterPosition - 1)
    val nextChapter = chapters.getOrNull(chapterPosition + 1)

    fun jumpToChapter(target: Chapter, paragraphIndex: Int = 0) {
        val maxParagraph = (target.paragraphs.size - 1).coerceAtLeast(0)
        val safeParagraph = paragraphIndex.coerceIn(0, maxParagraph)
        repository.saveProgress(novelId, target.index, safeParagraph, 0)
        if (target.index == chapterIndex) {
            scrollTarget = safeParagraph
            if (tts.isActive && tts.novelId == novelId && tts.chapterIndex == target.index) {
                ttsManager.seekParagraph(safeParagraph)
            }
        } else {
            chapterIndex = target.index
            if (tts.isActive) {
                if (tts.novelId == novelId) {
                    ttsManager.playChapter(novel, target, safeParagraph)
                } else {
                    ttsManager.stop()
                }
            }
        }
    }

    val novelBookmarks = library.bookmarks.filter { it.novelId == novelId }

    Scaffold(
        containerColor = theme.bg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = theme.bg,
                    titleContentColor = theme.text,
                    navigationIconContentColor = theme.text,
                    actionIconContentColor = theme.text
                ),
                title = {
                    Column {
                        Text(
                            text = novel.title,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = chapter.title,
                            style = MaterialTheme.typography.labelSmall,
                            color = theme.muted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại")
                    }
                },
                actions = {
                    IconButton(onClick = { showAi = true }) {
                        Icon(Icons.Default.AutoAwesome, contentDescription = "Trợ lý AI")
                    }
                    IconButton(onClick = {
                        val excerpt = currentParagraph.ifBlank { chapter.title }.take(220)
                        repository.addBookmark(
                            novelId = novelId,
                            chapterIndex = chapter.index,
                            chapterTitle = chapter.title,
                            paragraphIndex = currentParagraphIndex,
                            excerpt = excerpt,
                            note = ""
                        )
                        Toast.makeText(context, "Đã đánh dấu đoạn đang đọc.", Toast.LENGTH_SHORT).show()
                    }) {
                        Icon(Icons.Default.BookmarkBorder, contentDescription = "Đánh dấu đoạn")
                    }
                    IconButton(onClick = { showBookmarks = true }) {
                        Icon(Icons.Default.Bookmark, contentDescription = "Danh sách đánh dấu")
                    }
                    IconButton(onClick = { showChapters = true }) {
                        Icon(Icons.AutoMirrored.Filled.List, contentDescription = "Danh sách chương")
                    }
                    IconButton(onClick = { showSettings = true }) {
                        Icon(Icons.Default.Settings, contentDescription = "Tùy chỉnh đọc")
                    }
                }
            )
        },
        bottomBar = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(theme.surface)
                    .navigationBarsPadding()
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (ttsActiveHere && tts.chapterIndex == chapter.index) {
                    TtsMiniBar(
                        tts = tts,
                        theme = theme,
                        onPrev = { ttsManager.prevSentence() },
                        onPlayPause = { ttsManager.toggle() },
                        onNext = { ttsManager.nextSentence() },
                        onStop = { ttsManager.stop() },
                        onOptions = { showTtsOptions = true }
                    )
                } else if (tts.isActive) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Đang đọc ở nền: ${tts.novelTitle} · ${tts.chapterTitle}",
                            style = MaterialTheme.typography.labelSmall,
                            color = theme.muted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        TextButton(onClick = { ttsManager.stop() }) { Text("Dừng") }
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            prevChapter?.let { jumpToChapter(it, 0) }
                        },
                        enabled = prevChapter != null,
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Chương trước", maxLines = 1, style = MaterialTheme.typography.labelSmall)
                    }
                    FilledTonalButton(
                        onClick = {
                            if (ttsActiveHere && tts.chapterIndex == chapter.index) {
                                ttsManager.toggle()
                            } else {
                                ttsManager.playChapter(novel, chapter, currentParagraphIndex)
                            }
                        },
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                    ) {
                        Icon(
                            imageVector = if (ttsActiveHere && tts.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(
                            text = if (ttsActiveHere && tts.isPlaying) "Tạm dừng" else "Đọc",
                            style = MaterialTheme.typography.labelMedium
                        )
                    }
                    OutlinedButton(
                        onClick = {
                            nextChapter?.let { jumpToChapter(it, 0) }
                        },
                        enabled = nextChapter != null,
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Chương sau", maxLines = 1, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
    ) { padding ->
        LazyColumn(
            state = listState,
            modifier = Modifier
                .fillMaxSize()
                .padding(padding),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 14.dp)
        ) {
            item(key = "chapter-header-${chapter.id}") {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 18.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        text = chapter.title,
                        style = MaterialTheme.typography.titleLarge,
                        fontFamily = fontFamily,
                        fontWeight = FontWeight.Bold,
                        color = theme.text,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "${chapter.wordCount} chữ · Chương ${chapter.index}/${chapters.size}",
                        style = MaterialTheme.typography.labelSmall,
                        color = theme.muted
                    )
                }
            }
            itemsIndexed(
                items = chapter.paragraphs,
                key = { index, paragraph ->
                    "${chapter.id}-p-$index-${paragraph.hashCode()}"
                }
            ) { pIndex, paragraph ->
                val isSpeaking = ttsActiveHere && tts.chapterIndex == chapter.index &&
                    tts.currentParagraphIndex == pIndex
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = (settings.fontSize * settings.paragraphSpacing * 0.62f).dp)
                        .background(
                            color = if (isSpeaking) theme.accent.copy(alpha = 0.16f) else Color.Transparent,
                            shape = RoundedCornerShape(10.dp)
                        )
                        .padding(horizontal = if (isSpeaking) 8.dp else 0.dp, vertical = if (isSpeaking) 4.dp else 0.dp)
                ) {
                    Text(
                        text = paragraph,
                        color = theme.text,
                        fontFamily = fontFamily,
                        fontSize = settings.fontSize.sp,
                        lineHeight = lineHeightSp.sp,
                        fontWeight = if (isSpeaking) FontWeight.Medium else FontWeight.Normal
                    )
                }
            }
            item(key = "chapter-end-${chapter.id}") {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 12.dp, bottom = 28.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text("— Hết chương —", color = theme.muted, style = MaterialTheme.typography.labelMedium)
                    if (nextChapter != null) {
                        FilledTonalButton(onClick = { jumpToChapter(nextChapter, 0) }) {
                            Text("Sang: ${nextChapter.title}", maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    } else {
                        Text("Bạn đã đọc đến chương mới nhất.", color = theme.muted, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }

    if (showSettings) {
        ReaderSettingsDialog(
            settings = settings,
            onUpdate = { transform -> repository.updateSettings(transform) },
            onDismiss = { showSettings = false }
        )
    }

    if (showChapters) {
        ChaptersDialog(
            novelTitle = novel.title,
            chapters = chapters,
            currentIndex = chapter.index,
            onSelect = { target ->
                showChapters = false
                jumpToChapter(target, 0)
            },
            onDismiss = { showChapters = false }
        )
    }

    if (showBookmarks) {
        BookmarksDialog(
            novelId = novelId,
            bookmarks = novelBookmarks,
            onJump = { bm ->
                val target = chapters.firstOrNull { it.index == bm.chapterIndex }
                if (target != null) {
                    showBookmarks = false
                    jumpToChapter(target, bm.paragraphIndex)
                }
            },
            onDelete = { id -> repository.deleteBookmark(id) },
            onDismiss = { showBookmarks = false }
        )
    }

    if (showTtsOptions) {
        TtsOptionsDialog(
            ttsManager = ttsManager,
            settings = settings,
            tts = tts,
            onUpdateSettings = { transform -> repository.updateSettings(transform) },
            onDismiss = { showTtsOptions = false }
        )
    }

    if (showAi) {
        AiAssistantDialog(
            novelTitle = novel.title,
            chapterTitle = chapter.title,
            chapterContent = chapter.paragraphs.joinToString("\n\n"),
            currentParagraph = currentParagraph,
            onDismiss = { showAi = false }
        )
    }
}

@Composable
private fun TtsMiniBar(
    tts: com.macthanh.android.audio.TtsUiState,
    theme: ReaderTheme,
    onPrev: () -> Unit,
    onPlayPause: () -> Unit,
    onNext: () -> Unit,
    onStop: () -> Unit,
    onOptions: () -> Unit
) {
    val sentence = tts.sentences.getOrNull(tts.currentSentenceIndex)?.text
        ?: tts.error
        ?: "Đang chuẩn bị giọng đọc…"
    Card(
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = theme.bg)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onPrev, modifier = Modifier.size(38.dp)) {
                Icon(Icons.Default.SkipPrevious, contentDescription = "Câu trước", tint = theme.text)
            }
            IconButton(onClick = onPlayPause, modifier = Modifier.size(42.dp)) {
                if (tts.isPreparing && !tts.isPlaying) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                } else {
                    Icon(
                        imageVector = if (tts.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                        contentDescription = if (tts.isPlaying) "Tạm dừng" else "Phát",
                        tint = theme.accent
                    )
                }
            }
            IconButton(onClick = onNext, modifier = Modifier.size(38.dp)) {
                Icon(Icons.Default.SkipNext, contentDescription = "Câu sau", tint = theme.text)
            }
            Column(modifier = Modifier.weight(1f).padding(horizontal = 4.dp)) {
                Text(
                    text = sentence,
                    style = MaterialTheme.typography.bodySmall,
                    color = theme.text,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                val total = tts.sentences.size.coerceAtLeast(1)
                Text(
                    text = "Câu ${tts.currentSentenceIndex + 1}/$total · ${"%.1f".format(tts.speed)}x" +
                        (tts.selectedVoiceName.takeIf { it.isNotBlank() }?.let { " · $it" } ?: "") +
                        (tts.sleepTimerLabel?.let { " · $it" } ?: ""),
                    style = MaterialTheme.typography.labelSmall,
                    color = theme.muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            IconButton(onClick = onOptions, modifier = Modifier.size(38.dp)) {
                Icon(Icons.Default.Tune, contentDescription = "Tùy chọn giọng đọc", tint = theme.text)
            }
            IconButton(onClick = onStop, modifier = Modifier.size(38.dp)) {
                Icon(Icons.Default.Stop, contentDescription = "Dừng đọc", tint = theme.text)
            }
        }
    }
}

@Composable
private fun ReaderSettingsDialog(
    settings: AppSettings,
    onUpdate: ((AppSettings) -> AppSettings) -> Unit,
    onDismiss: () -> Unit
) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 4.dp,
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier
                    .padding(20.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text("Tùy chỉnh đọc", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)

                Text("Màu nền đọc (${READER_THEMES.size} màu)", style = MaterialTheme.typography.labelLarge)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    READER_THEMES.forEach { t ->
                        val selected = t.id == settings.readerTheme
                        Column(
                            modifier = Modifier
                                .width(74.dp)
                                .clickable { onUpdate { it.copy(readerTheme = t.id) } },
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = t.bg,
                                border = BorderStroke(
                                    width = if (selected) 2.dp else 1.dp,
                                    color = if (selected) t.accent else t.border
                                ),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(42.dp)
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Text(
                                        text = if (selected) "✓" else "Aa",
                                        color = t.text,
                                        fontWeight = FontWeight.Bold,
                                        style = MaterialTheme.typography.labelMedium
                                    )
                                }
                            }
                            Text(
                                text = t.label,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (selected) t.accent else MaterialTheme.colorScheme.onSurfaceVariant,
                                textAlign = TextAlign.Center,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
                Text(
                    text = readerThemeById(settings.readerTheme).description,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                Text("Phông chữ", style = MaterialTheme.typography.labelLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (settings.fontFamily == "serif") {
                        Button(onClick = {}, modifier = Modifier.weight(1f)) { Text("Có chân (Serif)") }
                    } else {
                        OutlinedButton(
                            onClick = { onUpdate { it.copy(fontFamily = "serif") } },
                            modifier = Modifier.weight(1f)
                        ) { Text("Có chân (Serif)") }
                    }
                    if (settings.fontFamily == "sans") {
                        Button(onClick = {}, modifier = Modifier.weight(1f)) { Text("Không chân") }
                    } else {
                        OutlinedButton(
                            onClick = { onUpdate { it.copy(fontFamily = "sans") } },
                            modifier = Modifier.weight(1f)
                        ) { Text("Không chân") }
                    }
                }

                SliderRow(
                    label = "Cỡ chữ",
                    valueText = "%.0f".format(settings.fontSize),
                    value = settings.fontSize,
                    range = 14f..30f,
                    onChange = { v -> onUpdate { it.copy(fontSize = (Math.round(v * 2f) / 2f).coerceIn(14f, 30f)) } }
                )
                SliderRow(
                    label = "Giãn dòng",
                    valueText = "%.2f".format(settings.lineHeight),
                    value = settings.lineHeight,
                    range = 1.4f..2.4f,
                    onChange = { v -> onUpdate { it.copy(lineHeight = (Math.round(v * 20f) / 20f).coerceIn(1.4f, 2.4f)) } }
                )
                SliderRow(
                    label = "Khoảng cách đoạn",
                    valueText = "%.2f".format(settings.paragraphSpacing),
                    value = settings.paragraphSpacing,
                    range = 0.6f..2.2f,
                    onChange = { v -> onUpdate { it.copy(paragraphSpacing = (Math.round(v * 20f) / 20f).coerceIn(0.6f, 2.2f)) } }
                )

                TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.End)) {
                    Text("Xong")
                }
            }
        }
    }
}

@Composable
private fun SliderRow(
    label: String,
    valueText: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    onChange: (Float) -> Unit
) {
    Column {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(label, style = MaterialTheme.typography.labelLarge)
            Text(valueText, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
        }
        Slider(
            value = value.coerceIn(range.start, range.endInclusive),
            onValueChange = onChange,
            valueRange = range
        )
    }
}

@Composable
private fun ChaptersDialog(
    novelTitle: String,
    chapters: List<Chapter>,
    currentIndex: Int,
    onSelect: (Chapter) -> Unit,
    onDismiss: () -> Unit
) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 4.dp,
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 600.dp)
        ) {
            Column(modifier = Modifier.padding(20.dp)) {
                Text(
                    text = "Danh sách chương",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "$novelTitle · ${chapters.size} chương",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.height(10.dp))
                LazyColumn(
                    modifier = Modifier.weight(1f, fill = false),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    items(chapters, key = { it.id }) { ch ->
                        val selected = ch.index == currentIndex
                        Card(
                            colors = CardDefaults.cardColors(
                                containerColor = if (selected) MaterialTheme.colorScheme.primaryContainer
                                else MaterialTheme.colorScheme.surfaceVariant
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onSelect(ch) }
                        ) {
                            Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                                Text(
                                    text = ch.title,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = "Chương ${ch.index} · ${ch.wordCount} chữ",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.End)) {
                    Text("Đóng")
                }
            }
        }
    }
}

@Composable
private fun BookmarksDialog(
    novelId: String,
    bookmarks: List<Bookmark>,
    onJump: (Bookmark) -> Unit,
    onDelete: (String) -> Unit,
    onDismiss: () -> Unit
) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 4.dp,
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 600.dp)
        ) {
            Column(modifier = Modifier.padding(20.dp)) {
                Text(
                    text = "Đánh dấu đã lưu",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "${bookmarks.size} đánh dấu trong truyện này",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.height(10.dp))
                if (bookmarks.isEmpty()) {
                    EmptyState(
                        title = "Chưa có đánh dấu",
                        subtitle = "Nhấn biểu tượng đánh dấu ở thanh trên cùng để lưu đoạn đang đọc."
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier.weight(1f, fill = false),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(bookmarks, key = { it.id }) { bm ->
                            Card(
                                colors = CardDefaults.cardColors(
                                    containerColor = MaterialTheme.colorScheme.surfaceVariant
                                ),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { onJump(bm) }
                            ) {
                                Row(
                                    modifier = Modifier.padding(10.dp),
                                    verticalAlignment = Alignment.Top
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = bm.chapterTitle,
                                            fontWeight = FontWeight.SemiBold,
                                            style = MaterialTheme.typography.bodyMedium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            text = bm.excerpt,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 3,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        if (bm.note.isNotBlank()) {
                                            Text(
                                                text = "Ghi chú: ${bm.note}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.primary,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                    IconButton(onClick = { onDelete(bm.id) }) {
                                        Icon(Icons.Default.Delete, contentDescription = "Xóa đánh dấu")
                                    }
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                TextButton(onClick = onDismiss, modifier = Modifier.align(Alignment.End)) {
                    Text("Đóng")
                }
            }
        }
    }
}

@Composable
private fun TtsOptionsDialog(
    ttsManager: TtsPlaybackManager,
    settings: AppSettings,
    tts: com.macthanh.android.audio.TtsUiState,
    onUpdateSettings: ((AppSettings) -> AppSettings) -> Unit,
    onDismiss: () -> Unit
) {
    var speedDraft by remember(settings.ttsRate) { mutableStateOf(settings.ttsRate.coerceIn(0.5f, 2.0f)) }
    var pitchDraft by remember(settings.ttsPitch) { mutableStateOf(settings.ttsPitch.coerceIn(0.5f, 2.0f)) }

    Dialog(onDismissRequest = {
        ttsManager.stopPreview()
        onDismiss()
    }) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 4.dp,
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier
                    .padding(20.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "Giọng đọc & hẹn giờ",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )

                val activeEngine = tts.activeEngineLabel
                val statusText = when {
                    tts.isActive && activeEngine != null ->
                        "Đang đọc: ${tts.selectedVoiceName} · $activeEngine" +
                            if (tts.usingFallback) " (dự phòng)" else ""
                    else -> "Giọng AI đã chọn: ${tts.selectedVoiceName} · ${settings.ttsRate.coerceIn(0.5f, 2.5f).let { "%.2fx".format(it) }}"
                }
                Text(
                    text = statusText,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary
                )
                val fallbackNote = when {
                    !tts.ttsReady -> "TTS hệ thống dự phòng: đang khởi tạo…"
                    !tts.vietnameseAvailable ->
                        "TTS hệ thống dự phòng: thiết bị chưa có giọng tiếng Việt (vẫn đọc được khi có mạng)."
                    else -> "TTS hệ thống dự phòng: sẵn sàng khi mất mạng."
                }
                Text(
                    text = fallbackNote,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                tts.error?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }

                NeuralVoicePicker(
                    selectedVoiceId = settings.ttsVoiceId,
                    currentRate = settings.ttsRate,
                    previewingVoiceId = tts.previewingVoiceId,
                    previewLoading = tts.previewLoading,
                    previewError = tts.previewError,
                    onSelect = { voice ->
                        onUpdateSettings {
                            it.copy(
                                ttsVoiceId = voice.id,
                                ttsRate = voice.recommendedRate,
                                ttsPitch = 1f
                            )
                        }
                    },
                    onPreview = { voice -> ttsManager.previewVoice(voice.id) },
                    onStopPreview = { ttsManager.stopPreview() },
                    maxListHeight = 280.dp
                )

                SliderRow(
                    label = "Tốc độ đọc",
                    valueText = "%.2fx".format(speedDraft),
                    value = speedDraft,
                    range = 0.5f..2.0f,
                    onChange = { speedDraft = it }
                )
                Button(
                    onClick = { ttsManager.setSpeed(speedDraft) },
                    modifier = Modifier.align(Alignment.End)
                ) { Text("Áp dụng tốc độ") }

                SliderRow(
                    label = "Cao độ giọng",
                    valueText = "%.2f".format(pitchDraft),
                    value = pitchDraft,
                    range = 0.5f..2.0f,
                    onChange = { pitchDraft = it }
                )
                Button(
                    onClick = {
                        onUpdateSettings { it.copy(ttsPitch = pitchDraft) }
                    },
                    modifier = Modifier.align(Alignment.End)
                ) { Text("Áp dụng cao độ") }

                Text("Hẹn giờ tắt", style = MaterialTheme.typography.labelLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(
                        onClick = {
                            ttsManager.setSleepTimer(null)
                            ttsManager.setSleepAtChapterEnd(false)
                        },
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp)
                    ) { Text("Tắt") }
                    listOf(15, 30, 60).forEach { minutes ->
                        OutlinedButton(
                            onClick = { ttsManager.setSleepTimer(minutes) },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp)
                        ) { Text("${minutes}p") }
                    }
                }
                OutlinedButton(
                    onClick = { ttsManager.setSleepAtChapterEnd(true) },
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Dừng khi đọc hết chương hiện tại") }
                tts.sleepTimerLabel?.let {
                    Text(
                        text = "Đang bật: $it",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary
                    )
                }

                TextButton(
                    onClick = {
                        ttsManager.stopPreview()
                        onDismiss()
                    },
                    modifier = Modifier.align(Alignment.End)
                ) {
                    Text("Đóng")
                }
            }
        }
    }
}
