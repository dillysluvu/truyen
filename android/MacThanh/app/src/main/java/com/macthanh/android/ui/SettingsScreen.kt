package com.macthanh.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.FileOpen
import androidx.compose.material.icons.filled.Restore
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.macthanh.android.audio.TtsPlaybackManager
import com.macthanh.android.data.LibraryRepository
import com.macthanh.android.data.importFromUri
import com.macthanh.android.ui.theme.READER_THEMES
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    repository: LibraryRepository,
    ttsManager: TtsPlaybackManager,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val settings by repository.settings.collectAsStateWithLifecycle()
    val tts by ttsManager.state.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }

    DisposableEffect(Unit) {
        onDispose { ttsManager.stopPreview() }
    }

    val importLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            scope.launch {
                try {
                    val msg = withContext(Dispatchers.IO) { importFromUri(context, uri, repository) }
                    snackbar.showSnackbar(msg)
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
                    snackbar.showSnackbar("Đã xuất bản sao lưu.")
                } catch (e: Exception) {
                    snackbar.showSnackbar(e.message ?: "Không xuất được bản sao lưu.")
                }
            }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Cài đặt", fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại")
                    }
                }
            )
        },
        snackbarHost = { SnackbarHost(snackbar) }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            SettingsSection("Giao diện ứng dụng") {
                Text(
                    "Chế độ sáng / tối",
                    style = MaterialTheme.typography.labelLarge
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("system" to "Hệ thống", "light" to "Sáng", "dark" to "Tối").forEach { (id, label) ->
                        val selected = settings.appTheme == id
                        if (selected) {
                            Button(
                                onClick = {},
                                modifier = Modifier.weight(1f)
                            ) { Text(label, maxLines = 1) }
                        } else {
                            OutlinedButton(
                                onClick = { repository.updateSettings { it.copy(appTheme = id) } },
                                modifier = Modifier.weight(1f)
                            ) { Text(label, maxLines = 1) }
                        }
                    }
                }

                Text("Màu nền đọc mặc định", style = MaterialTheme.typography.labelLarge)
                READER_THEMES.forEach { t ->
                    val selected = t.id == settings.readerTheme
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = if (selected) MaterialTheme.colorScheme.primaryContainer
                        else MaterialTheme.colorScheme.surfaceVariant,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                repository.updateSettings { it.copy(readerTheme = t.id) }
                            }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .background(t.bg, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 10.dp, vertical = 6.dp)
                            ) {
                                Text("Aa", color = t.text, fontWeight = FontWeight.Bold)
                            }
                            Spacer(Modifier.padding(horizontal = 6.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(t.label, fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal)
                                Text(
                                    t.description,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                            if (selected) Text("✓", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
                        }
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (settings.fontFamily == "serif") {
                        Button(onClick = {}, modifier = Modifier.weight(1f)) { Text("Có chân") }
                    } else {
                        OutlinedButton(
                            onClick = { repository.updateSettings { it.copy(fontFamily = "serif") } },
                            modifier = Modifier.weight(1f)
                        ) { Text("Có chân") }
                    }
                    if (settings.fontFamily == "sans") {
                        Button(onClick = {}, modifier = Modifier.weight(1f)) { Text("Không chân") }
                    } else {
                        OutlinedButton(
                            onClick = { repository.updateSettings { it.copy(fontFamily = "sans") } },
                            modifier = Modifier.weight(1f)
                        ) { Text("Không chân") }
                    }
                }
            }

            SettingsSection("Đọc thành tiếng (TTS)") {
                val status = when {
                    tts.isActive && tts.activeEngineLabel != null ->
                        "Đang đọc: ${tts.selectedVoiceName} · ${tts.activeEngineLabel}" +
                            if (tts.usingFallback) " (dự phòng)" else ""
                    !tts.ttsReady -> "Giọng AI trực tuyến sẵn sàng · TTS hệ thống dự phòng đang khởi tạo…"
                    !tts.vietnameseAvailable ->
                        "Giọng AI trực tuyến sẵn sàng · TTS hệ thống dự phòng chưa có giọng tiếng Việt."
                    else -> "Giọng AI trực tuyến sẵn sàng · TTS hệ thống dự phòng sẵn sàng."
                }
                Text(
                    text = status,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary
                )
                tts.error?.let {
                    Text(
                        text = it,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
                }

                NeuralVoicePicker(
                    selectedVoiceId = settings.ttsVoiceId,
                    currentRate = settings.ttsRate,
                    previewingVoiceId = tts.previewingVoiceId,
                    previewLoading = tts.previewLoading,
                    previewError = tts.previewError,
                    onSelect = { voice ->
                        repository.updateSettings {
                            it.copy(
                                ttsVoiceId = voice.id,
                                ttsRate = voice.recommendedRate,
                                ttsPitch = 1f
                            )
                        }
                    },
                    onPreview = { voice -> ttsManager.previewVoice(voice.id) },
                    onStopPreview = { ttsManager.stopPreview() },
                    maxListHeight = 320.dp
                )

                SliderSetting(
                    label = "Tốc độ đọc",
                    valueLabel = "%.2fx".format(settings.ttsRate),
                    value = settings.ttsRate.coerceIn(0.5f, 2.0f),
                    range = 0.5f..2.0f,
                    onChange = { value ->
                        val v = (Math.round(value * 20f) / 20f).coerceIn(0.5f, 2.0f)
                        repository.updateSettings { it.copy(ttsRate = v) }
                    }
                )
                SliderSetting(
                    label = "Cao độ giọng",
                    valueLabel = "%.2f".format(settings.ttsPitch),
                    value = settings.ttsPitch.coerceIn(0.5f, 2.0f),
                    range = 0.5f..2.0f,
                    onChange = { value ->
                        val v = (Math.round(value * 20f) / 20f).coerceIn(0.5f, 2.0f)
                        repository.updateSettings { it.copy(ttsPitch = v) }
                    }
                )

                SwitchRow(
                    title = "Tự động sang chương tiếp theo",
                    subtitle = "Khi đọc hết chương, TTS tiếp tục đọc chương kế bên.",
                    checked = settings.autoAdvanceChapter,
                    onCheckedChange = { v ->
                        repository.updateSettings { it.copy(autoAdvanceChapter = v) }
                    }
                )
                SwitchRow(
                    title = "Tự cuộn theo giọng đọc",
                    subtitle = "Giữ đoạn đang đọc luôn trong tầm mắt khi phát TTS.",
                    checked = settings.autoScroll,
                    onCheckedChange = { v ->
                        repository.updateSettings { it.copy(autoScroll = v) }
                    }
                )
            }

            SettingsSection("Sao lưu & dữ liệu") {
                Button(
                    onClick = { backupLauncher.launch("mac-thanh-backup.json") },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(Icons.Default.UploadFile, contentDescription = null)
                    Spacer(Modifier.padding(horizontal = 4.dp))
                    Text("Xuất sao lưu toàn bộ thư viện (JSON)")
                }
                OutlinedButton(
                    onClick = { importLauncher.launch(arrayOf("*/*")) },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(Icons.Default.Restore, contentDescription = null)
                    Spacer(Modifier.padding(horizontal = 4.dp))
                    Text("Khôi phục sao lưu JSON")
                }
                OutlinedButton(
                    onClick = { importLauncher.launch(arrayOf("*/*")) },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(Icons.Default.FileOpen, contentDescription = null)
                    Spacer(Modifier.padding(horizontal = 4.dp))
                    Text("Nhập truyện TXT / EPUB")
                }
                Text(
                    "Tệp JSON sao lưu tương thích với bản web và iOS của Mặc Thanh. Khi nhập tệp, ứng dụng tự nhận dạng TXT, EPUB hoặc JSON sao lưu.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            SettingsSection("Thông tin ứng dụng") {
                InfoRow("Tên ứng dụng", "Mặc Thanh")
                InfoRow("Phiên bản", "1.2.2 (bản dựng 3)")
                InfoRow("Nền tảng", "Android native · Jetpack Compose")
                InfoRow("Máy chủ AI & tải truyện", "macthanh.vercel.app")
            }
        }
    }
}

@Composable
private fun SettingsSection(
    title: String,
    content: @Composable () -> Unit
) {
    Card(
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.primary
            )
            content()
        }
    }
}

@Composable
private fun SliderSetting(
    label: String,
    valueLabel: String,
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
            Text(valueLabel, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
        }
        Slider(
            value = value.coerceIn(range.start, range.endInclusive),
            onValueChange = onChange,
            valueRange = range
        )
    }
}

@Composable
private fun SwitchRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            Text(
                subtitle,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
