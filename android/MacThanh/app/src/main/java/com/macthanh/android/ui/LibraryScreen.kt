package com.macthanh.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.FileOpen
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.macthanh.android.data.ApiClient
import com.macthanh.android.data.LibraryRepository
import com.macthanh.android.data.ParsedChapter
import com.macthanh.android.data.ScrapePreview
import com.macthanh.android.data.importFromUri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryScreen(
    repository: LibraryRepository,
    onOpenNovel: (String) -> Unit,
    onOpenSettings: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val state by repository.state.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }

    var query by remember { mutableStateOf("") }
    var showAddMenu by remember { mutableStateOf(false) }
    var showUrlDialog by remember { mutableStateOf(false) }
    var deleteTargetId by remember { mutableStateOf<String?>(null) }

    val importLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            scope.launch {
                try {
                    val message = withContext(Dispatchers.IO) {
                        importFromUri(context, uri, repository)
                    }
                    snackbar.showSnackbar(message)
                } catch (e: Exception) {
                    snackbar.showSnackbar(e.message ?: "Không nhập được tệp.")
                }
            }
        }
    }

    val backupLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri ->
        if (uri != null) {
            scope.launch {
                try {
                    val json = withContext(Dispatchers.IO) { repository.exportBackupJson() }
                    withContext(Dispatchers.IO) {
                        context.contentResolver.openOutputStream(uri)?.use { out ->
                            out.write(json.toByteArray(Charsets.UTF_8))
                        } ?: error("Không mở được tệp để ghi.")
                    }
                    snackbar.showSnackbar("Đã xuất sao lưu thư viện.")
                } catch (e: Exception) {
                    snackbar.showSnackbar(e.message ?: "Không xuất được sao lưu.")
                }
            }
        }
    }

    val filteredNovels = remember(state.novels, query) {
        val q = query.trim().lowercase()
        if (q.isEmpty()) state.novels
        else state.novels.filter {
            it.title.lowercase().contains(q) ||
                it.author.lowercase().contains(q) ||
                it.genres.any { g -> g.lowercase().contains(q) }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("Mặc Thanh", fontWeight = FontWeight.Bold)
                        Text(
                            "Thư viện đọc truyện",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                },
                actions = {
                    IconButton(onClick = {
                        importLauncher.launch(arrayOf("*/*"))
                    }) {
                        Icon(Icons.Default.FileOpen, contentDescription = "Nhập tệp")
                    }
                    IconButton(onClick = { showUrlDialog = true }) {
                        Icon(Icons.Default.Link, contentDescription = "Nhập từ URL")
                    }
                    IconButton(onClick = onOpenSettings) {
                        Icon(Icons.Default.Settings, contentDescription = "Cài đặt")
                    }
                }
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { showAddMenu = true },
                icon = { Icon(Icons.Default.Add, contentDescription = null) },
                text = { Text("Thêm truyện") }
            )
        },
        snackbarHost = { SnackbarHost(snackbar) }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                placeholder = { Text("Tìm theo tên truyện, tác giả, thể loại…") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
                shape = RoundedCornerShape(14.dp)
            )

            if (filteredNovels.isEmpty()) {
                EmptyState(
                    title = if (state.novels.isEmpty()) "Thư viện đang trống" else "Không tìm thấy truyện",
                    subtitle = if (state.novels.isEmpty())
                        "Nhấn “Thêm truyện” để nhập TXT, EPUB,JSON sao lưu hoặc tải truyện từ URL."
                    else "Thử từ khóa tìm kiếm khác.",
                    modifier = Modifier.padding(top = 48.dp)
                )
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(
                        start = 16.dp,
                        end = 16.dp,
                        top = 4.dp,
                        bottom = 96.dp
                    ),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    items(filteredNovels, key = { it.id }) { novel ->
                        val chapters = state.chapters(novel.id)
                        val progress = state.progress[novel.id]
                        LibraryNovelCard(
                            novelTitle = novel.title,
                            novelAuthor = novel.author,
                            genres = novel.genres,
                            description = novel.description,
                            chapterCount = chapters.size,
                            cover = { modifier ->
                                NovelCoverWide(
                                    novel = novel,
                                    modifier = modifier
                                )
                            },
                            progressLabel = progress?.let {
                                val ch = chapters.firstOrNull { c -> c.index == it.chapterIndex }
                                if (ch != null) "Đang đọc ${ch.title}" else "Chương ${it.chapterIndex}"
                            },
                            progressChapter = progress?.chapterIndex ?: 0,
                            totalChapters = chapters.size,
                            onOpen = { onOpenNovel(novel.id) },
                            onDelete = { deleteTargetId = novel.id }
                        )
                    }
                }
            }
        }
    }

    if (showAddMenu) {
        AlertDialog(
            onDismissRequest = { showAddMenu = false },
            title = { Text("Thêm truyện") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(
                        onClick = {
                            showAddMenu = false
                            importLauncher.launch(arrayOf("*/*"))
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.FileOpen, contentDescription = null)
                        Spacer(Modifier.width(10.dp))
                        Text("Nhập tệp TXT / EPUB / JSON sao lưu")
                    }
                    TextButton(
                        onClick = {
                            showAddMenu = false
                            showUrlDialog = true
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.Link, contentDescription = null)
                        Spacer(Modifier.width(10.dp))
                        Text("Tải truyện từ URL")
                    }
                    TextButton(
                        onClick = {
                            showAddMenu = false
                            backupLauncher.launch("mac-thanh-backup.json")
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Default.UploadFile, contentDescription = null)
                        Spacer(Modifier.width(10.dp))
                        Text("Xuất sao lưu thư viện (JSON)")
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showAddMenu = false }) { Text("Đóng") }
            }
        )
    }

    if (showUrlDialog) {
        UrlImportDialog(
            repository = repository,
            onDismiss = { showUrlDialog = false },
            onDone = { message ->
                showUrlDialog = false
                scope.launch { snackbar.showSnackbar(message) }
            }
        )
    }

    deleteTargetId?.let { novelId ->
        val novel = state.novels.firstOrNull { it.id == novelId }
        AlertDialog(
            onDismissRequest = { deleteTargetId = null },
            title = { Text("Xóa truyện khỏi thư viện?") },
            text = {
                Text("Truyện “${novel?.title.orEmpty()}” cùng tiến độ đọc và đánh dấu sẽ bị xóa khỏi thiết bị này.")
            },
            confirmButton = {
                TextButton(onClick = {
                    repository.deleteNovel(novelId)
                    deleteTargetId = null
                    scope.launch { snackbar.showSnackbar("Đã xóa truyện.") }
                }) { Text("Xóa", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { deleteTargetId = null }) { Text("Hủy") }
            }
        )
    }
}

@Composable
private fun LibraryNovelCard(
    novelTitle: String,
    novelAuthor: String,
    genres: List<String>,
    description: String,
    chapterCount: Int,
    cover: @Composable (Modifier) -> Unit,
    progressLabel: String?,
    progressChapter: Int,
    totalChapters: Int,
    onOpen: () -> Unit,
    onDelete: () -> Unit
) {
    var menuOpen by remember { mutableStateOf(false) }
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onOpen),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.Top
        ) {
            cover(Modifier.size(width = 82.dp, height = 114.dp))
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.Top) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = novelTitle,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = novelAuthor,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Box {
                        IconButton(
                            onClick = { menuOpen = true },
                            modifier = Modifier.size(32.dp)
                        ) {
                            Icon(Icons.Default.MoreVert, contentDescription = "Tùy chọn")
                        }
                        DropdownMenu(
                            expanded = menuOpen,
                            onDismissRequest = { menuOpen = false }
                        ) {
                            DropdownMenuItem(
                                text = { Text("Xóa khỏi thư viện") },
                                leadingIcon = {
                                    Icon(Icons.Default.Delete, contentDescription = null)
                                },
                                onClick = {
                                    menuOpen = false
                                    onDelete()
                                }
                            )
                        }
                    }
                }
                if (genres.isNotEmpty()) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = genres.joinToString(" · "),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                if (description.isNotBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = description,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    text = "$chapterCount chương",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                if (progressChapter > 0 && totalChapters > 0) {
                    Spacer(Modifier.height(4.dp))
                    LinearProgressIndicator(
                        progress = { (progressChapter.toFloat() / totalChapters).coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = progressLabel ?: "Chương $progressChapter",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

@Composable
private fun UrlImportDialog(
    repository: LibraryRepository,
    onDismiss: () -> Unit,
    onDone: (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<ScrapePreview?>(null) }
    var loadingPreview by remember { mutableStateOf(false) }
    var downloading by remember { mutableStateOf(false) }
    var progressText by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = { if (!downloading) onDismiss() },
        title = { Text("Tải truyện từ URL") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = url,
                    onValueChange = {
                        url = it
                        preview = null
                        error = null
                    },
                    label = { Text("Đường dẫn trang truyện hoặc chương") },
                    placeholder = { Text("https://…") },
                    singleLine = true,
                    enabled = !loadingPreview && !downloading,
                    modifier = Modifier.fillMaxWidth()
                )
                preview?.let { p ->
                    Card(
                        colors = CardDefaults.cardColors(
                            containerColor = MaterialTheme.colorScheme.surfaceVariant
                        )
                    ) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(p.title, fontWeight = FontWeight.Bold)
                            Text(
                                "Tác giả: ${p.author.ifBlank { "Chưa rõ" }}",
                                style = MaterialTheme.typography.bodySmall
                            )
                            Text(
                                "Số chương phát hiện: ${p.chapterCount}",
                                style = MaterialTheme.typography.bodySmall
                            )
                            if (p.description.isNotBlank()) {
                                Text(
                                    p.description,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 3,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
                if (downloading || progressText.isNotBlank()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (downloading) {
                            CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                            Spacer(Modifier.width(10.dp))
                        }
                        Text(progressText, style = MaterialTheme.typography.bodySmall)
                    }
                }
                error?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            when {
                preview == null -> {
                    Button(
                        onClick = {
                            val clean = url.trim()
                            if (clean.isBlank()) {
                                error = "Vui lòng nhập URL."
                                return@Button
                            }
                            loadingPreview = true
                            error = null
                            scope.launch {
                                try {
                                    preview = ApiClient.scrapePreview(clean)
                                } catch (e: Exception) {
                                    error = e.message ?: "Không tải được thông tin truyện."
                                } finally {
                                    loadingPreview = false
                                }
                            }
                        },
                        enabled = !loadingPreview && url.isNotBlank()
                    ) {
                        if (loadingPreview) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.onPrimary
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                        Text(if (loadingPreview) "Đang kiểm tra…" else "Xem trước")
                    }
                }
                else -> {
                    Button(
                        onClick = {
                            val p = preview ?: return@Button
                            downloading = true
                            error = null
                            progressText = "Đang tải chương 1 / ${p.chapterCount}…"
                            scope.launch {
                                try {
                                    val collected = mutableListOf<ParsedChapter>()
                                    val batchSize = 8
                                    var start = 1
                                    while (start <= p.chapterCount) {
                                        val end = minOf(start + batchSize - 1, p.chapterCount)
                                        val batch = ApiClient.scrapeChapters(url.trim(), start, end)
                                        collected.addAll(batch)
                                        progressText = "Đã tải ${minOf(end, p.chapterCount)} / ${p.chapterCount} chương…"
                                        start = end + 1
                                    }
                                    if (collected.isEmpty()) {
                                        throw IllegalStateException("Không tải được nội dung chương nào.")
                                    }
                                    val novel = repository.addNovel(
                                        title = p.title,
                                        author = p.author.ifBlank { "Chưa rõ" },
                                        description = p.description,
                                        genres = listOf("Đã nhập URL"),
                                        chapters = collected,
                                        sourceUrl = p.sourceUrl
                                    )
                                    onDone("Đã nhập “${novel.title}” (${novel.chapterCount} chương).")
                                } catch (e: Exception) {
                                    error = e.message ?: "Không tải được truyện."
                                    downloading = false
                                }
                            }
                        },
                        enabled = !downloading
                    ) {
                        Text(if (downloading) "Đang tải…" else "Tải về thư viện")
                    }
                }
            }
        },
        dismissButton = {
            OutlinedButton(
                onClick = {
                    if (preview != null) {
                        preview = null
                        error = null
                        progressText = ""
                    } else {
                        onDismiss()
                    }
                },
                enabled = !downloading
            ) { Text(if (preview != null) "Quay lại" else "Hủy") }
        }
    )
}
