package com.macthanh.android

import android.app.Application
import com.macthanh.android.audio.TtsPlaybackManager
import com.macthanh.android.data.LibraryRepository

class MacThanhApp : Application() {
    lateinit var repository: LibraryRepository
        private set
    lateinit var ttsManager: TtsPlaybackManager
        private set

    override fun onCreate() {
        super.onCreate()
        repository = LibraryRepository(this)
        ttsManager = TtsPlaybackManager(this, repository)
    }
}
