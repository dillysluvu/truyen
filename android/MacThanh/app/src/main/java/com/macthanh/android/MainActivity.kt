package com.macthanh.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.macthanh.android.ui.AppNavigation
import com.macthanh.android.ui.theme.MacThanhTheme
import kotlinx.coroutines.flow.MutableStateFlow

class MainActivity : ComponentActivity() {

    companion object {
        const val EXTRA_OPEN_PLAYER = "open_player"
        private const val REQUEST_NOTIFICATIONS = 42
    }

    private val openPlayerSignal = MutableStateFlow(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        if (intent?.getBooleanExtra(EXTRA_OPEN_PLAYER, false) == true) {
            openPlayerSignal.value = true
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                REQUEST_NOTIFICATIONS
            )
        }

        val app = application as MacThanhApp
        setContent {
            val settings by app.repository.settings.collectAsStateWithLifecycle()
            val openPlayer by openPlayerSignal.collectAsStateWithLifecycle()
            MacThanhTheme(appTheme = settings.appTheme) {
                AppNavigation(
                    app = app,
                    openPlayerFromIntent = openPlayer,
                    onOpenPlayerHandled = {
                        openPlayerSignal.value = false
                        intent?.removeExtra(EXTRA_OPEN_PLAYER)
                    }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(EXTRA_OPEN_PLAYER, false)) {
            openPlayerSignal.value = true
        }
    }
}
