package com.macthanh.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.macthanh.android.MacThanhApp

sealed interface AppScreen {
    data object Library : AppScreen
    data class Reader(val novelId: String, val startAtTts: Boolean = false) : AppScreen
    data object Settings : AppScreen
}

@Composable
fun AppNavigation(
    app: MacThanhApp,
    openPlayerFromIntent: Boolean,
    onOpenPlayerHandled: () -> Unit
) {
    var screen by remember { mutableStateOf<AppScreen>(AppScreen.Library) }

    LaunchedEffect(openPlayerFromIntent) {
        if (openPlayerFromIntent) {
            val tts = app.ttsManager.state.value
            val novelId = tts.novelId
            if (tts.isActive && novelId != null) {
                screen = AppScreen.Reader(novelId, startAtTts = true)
            }
            onOpenPlayerHandled()
        }
    }

    BackHandler(enabled = screen !is AppScreen.Library) {
        screen = when (val current = screen) {
            is AppScreen.Settings -> AppScreen.Library
            is AppScreen.Reader -> AppScreen.Library
            AppScreen.Library -> AppScreen.Library
        }
    }

    when (val current = screen) {
        AppScreen.Library -> LibraryScreen(
            repository = app.repository,
            onOpenNovel = { novelId ->
                screen = AppScreen.Reader(novelId)
            },
            onOpenSettings = { screen = AppScreen.Settings }
        )

        is AppScreen.Reader -> ReaderScreen(
            novelId = current.novelId,
            repository = app.repository,
            ttsManager = app.ttsManager,
            startAtTts = current.startAtTts,
            onBack = { screen = AppScreen.Library }
        )

        AppScreen.Settings -> SettingsScreen(
            repository = app.repository,
            ttsManager = app.ttsManager,
            onBack = { screen = AppScreen.Library }
        )
    }
}
