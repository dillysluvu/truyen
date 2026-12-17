package com.macthanh.android.audio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import com.macthanh.android.MacThanhApp
import com.macthanh.android.MainActivity
import com.macthanh.android.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class TtsPlaybackService : Service() {

    companion object {
        const val ACTION_START = "com.macthanh.android.action.TTS_START"
        const val ACTION_TOGGLE = "com.macthanh.android.action.TTS_TOGGLE"
        const val ACTION_STOP = "com.macthanh.android.action.TTS_STOP"
        const val ACTION_PREV = "com.macthanh.android.action.TTS_PREV"
        const val ACTION_NEXT = "com.macthanh.android.action.TTS_NEXT"
        private const val CHANNEL_ID = "mac_thanh_tts"
        private const val NOTIFICATION_ID = 1001
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var collectJob: Job? = null
    private val manager: TtsPlaybackManager
        get() = (application as MacThanhApp).ttsManager

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        collectJob = serviceScope.launch {
            manager.state.collect { state ->
                if (!state.isActive) {
                    stopForegroundCompat()
                    stopSelf()
                    return@collect
                }
                val notification = buildNotification(state)
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(
                            NOTIFICATION_ID,
                            notification,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                        )
                    } else {
                        startForeground(NOTIFICATION_ID, notification)
                    }
                } catch (_: Exception) {
                    // If Android refuses foreground start, playback still works while visible.
                }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_TOGGLE -> manager.toggle()
            ACTION_STOP -> manager.stop()
            ACTION_PREV -> manager.prevSentence()
            ACTION_NEXT -> manager.nextSentence()
            ACTION_START -> Unit
        }
        val state = manager.state.value
        if (!state.isActive) {
            stopSelf()
        } else {
            try {
                val notification = buildNotification(state)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
            } catch (_: Exception) {
                // Ignore foreground start restrictions; manager keeps state.
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        collectJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Exception) {
            // Ignore.
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Đọc truyện bằng giọng nói",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Điều khiển phát giọng đọc Mặc Thanh ở nền"
                setShowBadge(false)
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    private fun pendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, TtsPlaybackService::class.java).setAction(action)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getService(this, requestCode, intent, flags)
    }

    private fun contentIntent(): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(MainActivity.EXTRA_OPEN_PLAYER, true)
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        return PendingIntent.getActivity(this, 0, intent, flags)
    }

    private fun buildNotification(state: TtsUiState): Notification {
        val playIcon = if (state.isPlaying) R.drawable.ic_stat_pause else R.drawable.ic_stat_play
        val playTitle = if (state.isPlaying) "Tạm dừng" else "Phát"
        val subtitle = buildString {
            append(state.novelTitle.ifBlank { "Mặc Thanh" })
            if (state.chapterTitle.isNotBlank()) append(" · ").append(state.chapterTitle)
        }
        val content = state.sentences.getOrNull(state.currentSentenceIndex)?.text
            ?: state.error

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_book)
            .setContentTitle(subtitle)
            .setContentText(content)
            .setStyle(
                MediaStyle()
                    .setShowActionsInCompactView(0, 1, 2)
            )
            .setContentIntent(contentIntent())
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(R.drawable.ic_stat_prev, "Câu trước", pendingIntent(ACTION_PREV, 1))
            .addAction(playIcon, playTitle, pendingIntent(ACTION_TOGGLE, 2))
            .addAction(R.drawable.ic_stat_next, "Câu sau", pendingIntent(ACTION_NEXT, 3))
            .addAction(R.drawable.ic_stat_close, "Dừng", pendingIntent(ACTION_STOP, 4))

        return builder.build()
    }
}
