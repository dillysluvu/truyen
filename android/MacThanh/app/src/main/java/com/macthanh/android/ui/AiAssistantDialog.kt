package com.macthanh.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.macthanh.android.data.ApiClient
import kotlinx.coroutines.launch

@Composable
fun AiAssistantDialog(
    novelTitle: String,
    chapterTitle: String,
    chapterContent: String,
    currentParagraph: String,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    var action by remember { mutableStateOf("summarize-chapter") }
    var term by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var result by remember { mutableStateOf("") }
    var copied by remember { mutableStateOf(false) }

    fun run() {
        if (loading) return
        val chosenTerm = term.trim()
        if (action == "explain-term" && chosenTerm.isBlank()) {
            error = "Vui lòng nhập thuật ngữ cần giải thích."
            return
        }
        loading = true
        error = null
        result = ""
        copied = false
        scope.launch {
            try {
                val content = when (action) {
                    "smooth-convert" -> currentParagraph.ifBlank { chapterContent }.take(10000)
                    "explain-term" -> chapterContent.take(8000)
                    else -> chapterContent.take(12000)
                }
                result = ApiClient.askAi(
                    action = action,
                    novelTitle = novelTitle,
                    chapterTitle = chapterTitle,
                    content = content,
                    term = chosenTerm.takeIf { action == "explain-term" }
                )
            } catch (e: Exception) {
                error = e.message ?: "Không thể kết nối Trợ lý AI."
            } finally {
                loading = false
            }
        }
    }

    Dialog(onDismissRequest = { if (!loading) onDismiss() }) {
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
                    text = "Trợ lý AI",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "$novelTitle · $chapterTitle",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    val actions = listOf(
                        "summarize-chapter" to "Tóm tắt",
                        "explain-term" to "Thuật ngữ",
                        "smooth-convert" to "Làm mượt"
                    )
                    actions.forEach { (id, label) ->
                        if (action == id) {
                            Button(
                                onClick = {
                                    action = id
                                    error = null
                                },
                                modifier = Modifier.weight(1f),
                                contentPadding = androidx.compose.foundation.layout.PaddingValues(
                                    horizontal = 4.dp,
                                    vertical = 8.dp
                                )
                            ) { Text(label, style = MaterialTheme.typography.labelMedium, maxLines = 1) }
                        } else {
                            OutlinedButton(
                                onClick = {
                                    action = id
                                    error = null
                                },
                                modifier = Modifier.weight(1f),
                                contentPadding = androidx.compose.foundation.layout.PaddingValues(
                                    horizontal = 4.dp,
                                    vertical = 8.dp
                                )
                            ) { Text(label, style = MaterialTheme.typography.labelMedium, maxLines = 1) }
                        }
                    }
                }

                Text(
                    text = when (action) {
                        "explain-term" -> "Giải thích thuật ngữ, cảnh giới, nhân vật dựa trên ngữ cảnh chương hiện tại."
                        "smooth-convert" -> if (currentParagraph.isNotBlank())
                            "Làm mượt đoạn đang xem ở đầu màn hình đọc."
                        else "Làm mượt văn phong toàn chương hiện tại."
                        else -> "Tóm tắt chương hiện tại thành các ý chính."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                if (action == "explain-term") {
                    OutlinedTextField(
                        value = term,
                        onValueChange = { term = it },
                        label = { Text("Thuật ngữ / nhân vật / cảnh giới") },
                        singleLine = true,
                        enabled = !loading,
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                Button(
                    onClick = { run() },
                    enabled = !loading,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (loading) {
                        CircularProgressIndicator(
                            modifier = Modifier.width(18.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary
                        )
                        Spacer(Modifier.width(10.dp))
                        Text("AI đang xử lý…")
                    } else {
                        Text(if (result.isBlank()) "Bắt đầu" else "Gọi lại AI")
                    }
                }

                error?.let {
                    Text(
                        text = it,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall
                    )
                }

                if (result.isNotBlank()) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 280.dp)
                    ) {
                        Column(
                            modifier = Modifier
                                .padding(12.dp)
                                .verticalScroll(rememberScrollState())
                        ) {
                            Text(
                                text = result,
                                style = MaterialTheme.typography.bodyMedium
                            )
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End
                    ) {
                        TextButton(onClick = {
                            clipboard.setText(AnnotatedString(result))
                            copied = true
                        }) {
                            Text(if (copied) "Đã sao chép" else "Sao chép kết quả")
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End
                ) {
                    TextButton(onClick = onDismiss, enabled = !loading) {
                        Text("Đóng")
                    }
                }
            }
        }
    }
}
