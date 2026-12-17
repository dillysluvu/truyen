package com.macthanh.android.audio

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import com.macthanh.android.MacThanhApp
import com.macthanh.android.data.ApiClient
import com.macthanh.android.data.AppSettings
import com.macthanh.android.data.Chapter
import com.macthanh.android.data.LibraryRepository
import com.macthanh.android.data.Novel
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
import kotlinx.coroutines.withContext
import java.util.Locale

data class TtsUiState(
    val isActive: Boolean = false,
    val isPreparing: Boolean = false,
    val isPlaying: Boolean = false,
    val novelId: String? = null,
    val novelTitle: String = "",
    val chapterIndex: Int = 1,
    val chapterTitle: String = "",
    val sentences: List<TtsSentence> = emptyList(),
    val currentSentenceIndex: Int = 0,
    val currentParagraphIndex: Int = 0,
    val speed: Float = 1.0f,
    val selectedVoiceId: String = NeuralVoiceCatalog.DEFAULT_VOICE_ID,
    val selectedVoiceName: String =
        NeuralVoiceCatalog.find(NeuralVoiceCatalog.DEFAULT_VOICE_ID).name,
    /** Tên engine thực tế đang phát (Edge/TikTok/Gemini/TTS hệ thống dự phòng) */
    val activeEngineLabel: String? = null,
    val usingFallback: Boolean = false,
    val error: String? = null,
    val sleepTimerLabel: String? = null,
    /** TTS hệ thống của thiết bị đã khởi tạo (dùng làm dự phòng offline/lỗi mạng) */
    val ttsReady: Boolean = false,
    val vietnameseAvailable: Boolean = false,
    // Trạng thái nghe thử giọng trong bảng chọn giọng
    val previewingVoiceId: String? = null,
    val previewLoading: Boolean = false,
    val previewError: String? = null
)

class TtsPlaybackManager(
    private val app: MacThanhApp,
    private val repository: LibraryRepository
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val cache = NeuralAudioCache(app.cacheDir)

    private val initialSettings = repository.settings.value
    private val initialVoice = NeuralVoiceCatalog.find(initialSettings.ttsVoiceId)
    private val _state = MutableStateFlow(
        TtsUiState(
            speed = initialSettings.ttsRate,
            selectedVoiceId = initialVoice.id,
            selectedVoiceName = initialVoice.name,
            ttsReady = false
        )
    )
    val state: StateFlow<TtsUiState> = _state.asStateFlow()

    // --- Neural / MediaPlayer playback state ---
    private var mainPlayer: MediaPlayer? = null
    private var loadJob: Job? = null
    private var prefetchJob: Job? = null
    private var restartJob: Job? = null
    private var playbackToken = 0
    private var activePlaybackEngine: String? = null
    private var usingSystemTts = false

    // --- Voice preview state ---
    private var previewPlayer: MediaPlayer? = null
    private var previewJob: Job? = null
    private var previewToken = 0

    // --- System TTS fallback state ---
    private var systemTts: TextToSpeech? = null
    private var engineReady = false
    private var viAvailable = false
    private var systemVoices: List<Voice> = emptyList()
    private var pendingAction: (() -> Unit)? = null
    private var systemUtteranceId: String = ""
    private var systemErrorStreak = 0

    private var lastSettings: AppSettings? = null

    private val audioManager = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var audioFocusRequest: AudioFocusRequest? = null
    private var audioFocusHeld = false
    private var pausedByFocusLoss = false

    private var sleepTimerJob: Job? = null
    private var sleepAtChapterEnd = false

    private val speechAudioAttributes: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

    private val audioFocusListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        scope.launch {
            when (focusChange) {
                AudioManager.AUDIOFOCUS_LOSS -> {
                    if (_state.value.isActive) {
                        pausedByFocusLoss = false
                        pauseInternal(abandonFocus = true)
                    }
                }
                AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                    val s = _state.value
                    if (s.isActive && (s.isPlaying || s.isPreparing)) {
                        pausedByFocusLoss = true
                        pauseInternal(abandonFocus = false)
                    }
                }
                AudioManager.AUDIOFOCUS_GAIN -> {
                    if (pausedByFocusLoss && _state.value.isActive && !_state.value.isPlaying) {
                        pausedByFocusLoss = false
                        toggle()
                    }
                }
            }
        }
    }

    init {
        val listener = TextToSpeech.OnInitListener { status ->
            scope.launch { handleInit(status) }
        }
        systemTts = TextToSpeech(app, listener)

        scope.launch {
            repository.settings.collect { settings -> onSettingsChanged(settings) }
        }
    }

    // -----------------------------------------------------------------------
    // Settings & system TTS fallback configuration
    // -----------------------------------------------------------------------

    private fun onSettingsChanged(settings: AppSettings) {
        val previous = lastSettings
        lastSettings = settings
        val resolvedId = NeuralVoiceCatalog.resolveVoiceId(settings.ttsVoiceId)
        val voice = NeuralVoiceCatalog.find(resolvedId)
        _state.update {
            it.copy(
                speed = settings.ttsRate,
                selectedVoiceId = voice.id,
                selectedVoiceName = voice.name,
                ttsReady = engineReady,
                vietnameseAvailable = viAvailable
            )
        }
        configureSystemTts(settings)

        if (previous == null) return
        val prevVoiceId = NeuralVoiceCatalog.resolveVoiceId(previous.ttsVoiceId)
        val voiceChanged = prevVoiceId != resolvedId
        val rateChanged = settings.ttsRate != previous.ttsRate
        val pitchChanged = settings.ttsPitch != previous.ttsPitch
        if (!voiceChanged && !rateChanged && !pitchChanged) return

        val s = _state.value
        if (!s.isActive) return

        if (voiceChanged) {
            stopPreviewInternal()
            if (s.isPlaying || s.isPreparing) {
                restartJob?.cancel()
                restartJob = null
                restartCurrentSentence()
            }
            return
        }

        if (usingSystemTts) {
            if (s.isPlaying || s.isPreparing) {
                restartJob?.cancel()
                restartJob = scope.launch {
                    delay(300)
                    restartJob = null
                    if (_state.value.isActive) restartCurrentSentence()
                }
            }
            return
        }

        val engine = activePlaybackEngine
        if (rateChanged && engine != null && NeuralVoiceCatalog.usesClientSideRate(engine)) {
            // Tốc độ phát phía client: chỉnh trực tiếp không cần tải lại audio.
            val player = mainPlayer
            if (player != null && s.isPlaying) {
                applyPlayerSpeed(player, engine, settings.ttsRate)
            }
        } else if (s.isPlaying || s.isPreparing) {
            // Giọng Edge/Azure đã áp tốc độ & cao độ phía server: tải lại audio (debounce khi kéo slider).
            restartJob?.cancel()
            restartJob = scope.launch {
                delay(350)
                restartJob = null
                if (_state.value.isActive) restartCurrentSentence()
            }
        }
    }

    private fun configureSystemTts(settings: AppSettings) {
        val engine = systemTts ?: return
        if (!engineReady) return
        try {
            engine.setSpeechRate(settings.ttsRate.coerceIn(0.5f, 2.0f))
            engine.setPitch(settings.ttsPitch.coerceIn(0.5f, 2.0f))
        } catch (_: Exception) {
            // Ignore unsupported system TTS parameters.
        }
        val wantedVoice = settings.ttsVoice
        if (!wantedVoice.isNullOrBlank()) {
            val match = systemVoices.firstOrNull { it.name == wantedVoice }
            if (match != null && engine.voice?.name != match.name) {
                try {
                    engine.voice = match
                } catch (_: Exception) {
                    // Ignore voice switch failures on fallback engine.
                }
            }
        }
    }

    private fun handleInit(status: Int) {
        val engine = systemTts
        if (status != TextToSpeech.SUCCESS || engine == null) {
            engineReady = false
            viAvailable = false
            val hadPending = pendingAction != null
            pendingAction = null
            _state.update { it.copy(ttsReady = false) }
            if (hadPending && _state.value.isActive && _state.value.isPreparing) {
                stopInternal("Không phát được giọng đọc. Kiểm tra kết nối mạng hoặc cài TTS tiếng Việt trong Cài đặt hệ thống.")
            }
            return
        }
        engineReady = true
        try {
            engine.setAudioAttributes(speechAudioAttributes)
        } catch (_: Exception) {
            // Older engines may not support setting audio attributes.
        }

        val vietnameseLocale = Locale.forLanguageTag("vi-VN")
        val languageResult = try {
            engine.setLanguage(vietnameseLocale)
        } catch (_: Exception) {
            TextToSpeech.LANG_NOT_SUPPORTED
        }
        var vi = languageResult != TextToSpeech.LANG_MISSING_DATA &&
            languageResult != TextToSpeech.LANG_NOT_SUPPORTED
        if (!vi) {
            val fallbackResult = try {
                engine.setLanguage(Locale("vi", "VN"))
            } catch (_: Exception) {
                TextToSpeech.LANG_NOT_SUPPORTED
            }
            vi = fallbackResult != TextToSpeech.LANG_MISSING_DATA &&
                fallbackResult != TextToSpeech.LANG_NOT_SUPPORTED
        }

        val allVoices: List<Voice> = try {
            engine.voices?.toList().orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        val viVoices = allVoices.filter { it.locale.language.equals("vi", ignoreCase = true) }
        if (viVoices.isNotEmpty()) vi = true
        systemVoices = viVoices.sortedByDescending { it.quality }

        val savedVoice = repository.settings.value.ttsVoice
        val chosen = viVoices.firstOrNull { it.name == savedVoice }
            ?: viVoices.maxByOrNull { it.quality }
            ?: allVoices.firstOrNull { it.locale == Locale.getDefault() }
        if (chosen != null) {
            try {
                engine.voice = chosen
            } catch (_: Exception) {
                // Keep default voice if this engine rejects it.
            }
        }
        viAvailable = vi
        configureSystemTts(repository.settings.value)
        engine.setOnUtteranceProgressListener(utteranceListener)

        _state.update {
            it.copy(
                ttsReady = true,
                vietnameseAvailable = vi
            )
        }

        val pending = pendingAction
        pendingAction = null
        pending?.invoke()
    }

    private val utteranceListener = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String?) {
            scope.launch { handleSystemStart(utteranceId) }
        }

        override fun onDone(utteranceId: String?) {
            scope.launch { handleSystemDone(utteranceId) }
        }

        @Deprecated("Deprecated in Java")
        override fun onError(utteranceId: String?) {
            scope.launch { handleSystemError(utteranceId) }
        }

        override fun onError(utteranceId: String?, errorCode: Int) {
            scope.launch { handleSystemError(utteranceId) }
        }

        override fun onStop(utteranceId: String?, interrupted: Boolean) {
            // State changes are managed explicitly by pause/stop/fallback.
        }
    }

    private fun handleSystemStart(utteranceId: String?) {
        if (utteranceId == null || utteranceId != systemUtteranceId) return
        if (!usingSystemTts) return
        val s = _state.value
        if (!s.isActive) return
        val sentence = s.sentences.getOrNull(s.currentSentenceIndex) ?: return
        systemErrorStreak = 0
        _state.update {
            it.copy(
                isPlaying = true,
                isPreparing = false,
                currentParagraphIndex = sentence.paragraphIndex
            )
        }
        saveProgressFor(sentence)
    }

    private fun handleSystemDone(utteranceId: String?) {
        if (utteranceId == null || utteranceId != systemUtteranceId) return
        if (!usingSystemTts) return
        if (!_state.value.isActive) return
        handleSentenceCompleted()
    }

    private fun handleSystemError(utteranceId: String?) {
        if (utteranceId == null || utteranceId != systemUtteranceId) return
        if (!usingSystemTts) return
        val s = _state.value
        if (!s.isActive) return
        systemErrorStreak += 1
        if (systemErrorStreak > 3) {
            stopInternal("Giọng đọc gặp lỗi liên tục. Hãy thử đổi giọng đọc trong Cài đặt.")
            return
        }
        _state.update {
            it.copy(error = "Giọng đọc gặp lỗi. Đang thử câu tiếp theo...")
        }
        val nextIndex = s.currentSentenceIndex + 1
        if (nextIndex < s.sentences.size) {
            _state.update { it.copy(currentSentenceIndex = nextIndex) }
            speakCurrentSentence()
        } else {
            stopInternal("Giọng đọc gặp lỗi khi đọc chương này.")
        }
    }

    // -----------------------------------------------------------------------
    // Neural audio loading & caching
    // -----------------------------------------------------------------------

    private suspend fun loadSpeechAudio(
        text: String,
        voiceId: String,
        rate: Float,
        pitch: Int
    ): CachedSpeechAudio {
        val voice = NeuralVoiceCatalog.find(voiceId)
        val key = NeuralTtsCacheKeys.keyFor(voice.id, rate, pitch, text)
        cache.existing(key, voice.engine.apiValue)?.let { return it }
        val audio = ApiClient.synthesizeSpeech(
            text = text,
            voiceId = voice.id,
            rate = rate,
            pitch = pitch
        )
        return cache.store(key, audio.bytes, audio.engine, audio.fallback)
    }

    private fun prefetchNextSentence() {
        prefetchJob?.cancel()
        prefetchJob = null
        val s = _state.value
        if (!s.isActive) return
        val nextSentence = s.sentences.getOrNull(s.currentSentenceIndex + 1) ?: return
        val settings = repository.settings.value
        val text = nextSentence.text
        if (text.isBlank()) return
        val voiceId = NeuralVoiceCatalog.resolveVoiceId(settings.ttsVoiceId)
        val rate = settings.ttsRate.coerceIn(0.5f, 2.5f)
        val pitch = NeuralVoiceCatalog.serverPitchFromMultiplier(settings.ttsPitch)
        prefetchJob = scope.launch(Dispatchers.IO) {
            runCatching { loadSpeechAudio(text, voiceId, rate, pitch) }
        }
    }

    // -----------------------------------------------------------------------
    // Main sentence playback (neural first, system TTS fallback)
    // -----------------------------------------------------------------------

    private fun speakCurrentSentence() {
        val s = _state.value
        if (!s.isActive) return
        val sentence = s.sentences.getOrNull(s.currentSentenceIndex) ?: run {
            stopInternal(null)
            return
        }
        cancelActivePlayback()
        stopPreviewInternal()
        val token = playbackToken
        _state.update {
            it.copy(
                isPreparing = true,
                isPlaying = false,
                error = null,
                usingFallback = false,
                activeEngineLabel = null
            )
        }
        val settings = repository.settings.value
        val voiceId = NeuralVoiceCatalog.resolveVoiceId(settings.ttsVoiceId)
        val rate = settings.ttsRate.coerceIn(0.5f, 2.5f)
        val pitch = NeuralVoiceCatalog.serverPitchFromMultiplier(settings.ttsPitch)
        val text = sentence.text
        loadJob = scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching { loadSpeechAudio(text, voiceId, rate, pitch) }
            }
            if (playbackToken != token || !_state.value.isActive) return@launch
            result.onSuccess { cached ->
                playNeuralAudio(token, cached, sentence, settings.ttsRate)
            }.onFailure { error ->
                fallbackToSystemTts(token, sentence, error.message ?: "Không tạo được giọng đọc.")
            }
        }
    }

    private fun playNeuralAudio(
        token: Int,
        cached: CachedSpeechAudio,
        sentence: TtsSentence,
        rate: Float
    ) {
        val player = try {
            MediaPlayer()
        } catch (e: Exception) {
            fallbackToSystemTts(token, sentence, e.message ?: "Không tạo được trình phát.")
            return
        }
        mainPlayer = player
        try {
            player.setAudioAttributes(speechAudioAttributes)
            player.setDataSource(cached.file.absolutePath)
            player.setOnPreparedListener { mp ->
                if (playbackToken != token || !_state.value.isActive) {
                    releaseMainPlayer(mp)
                    return@setOnPreparedListener
                }
                usingSystemTts = false
                systemErrorStreak = 0
                activePlaybackEngine = cached.engine
                applyPlayerSpeed(mp, cached.engine, rate)
                _state.update {
                    it.copy(
                        isPlaying = true,
                        isPreparing = false,
                        currentParagraphIndex = sentence.paragraphIndex,
                        activeEngineLabel = NeuralVoiceCatalog.engineDisplayName(cached.engine),
                        usingFallback = cached.fallback != null
                    )
                }
                saveProgressFor(sentence)
                try {
                    mp.start()
                } catch (e: Exception) {
                    releaseMainPlayer(mp)
                    fallbackToSystemTts(token, sentence, e.message ?: "Không phát được audio.")
                    return@setOnPreparedListener
                }
                prefetchNextSentence()
            }
            player.setOnCompletionListener { mp ->
                if (playbackToken != token) return@setOnCompletionListener
                releaseMainPlayer(mp)
                handleSentenceCompleted()
            }
            player.setOnErrorListener { mp, what, extra ->
                if (playbackToken == token) {
                    releaseMainPlayer(mp)
                    fallbackToSystemTts(token, sentence, "Lỗi phát audio ($what/$extra)")
                }
                true
            }
            player.prepareAsync()
        } catch (e: Exception) {
            releaseMainPlayer(player)
            fallbackToSystemTts(token, sentence, e.message ?: "Không phát được audio.")
        }
    }

    private fun applyPlayerSpeed(player: MediaPlayer, engine: String, rate: Float) {
        try {
            val params = player.playbackParams ?: PlaybackParams()
            if (NeuralVoiceCatalog.usesClientSideRate(engine)) {
                params.speed = rate.coerceIn(0.5f, 2.5f)
                params.pitch = 1f
            } else {
                // Edge/Azure đã áp tốc độ & cao độ phía server.
                params.speed = 1f
                params.pitch = 1f
            }
            player.playbackParams = params
        } catch (_: Exception) {
            // Một số thiết bị không hỗ trợ đổi PlaybackParams; phát tốc độ gốc.
        }
    }

    private fun fallbackToSystemTts(token: Int, sentence: TtsSentence, reason: String) {
        if (playbackToken != token || !_state.value.isActive) return
        activePlaybackEngine = null
        if (!engineReady) {
            pendingAction = {
                if (playbackToken == token && _state.value.isActive) {
                    fallbackToSystemTts(token, sentence, reason)
                }
            }
            _state.update { it.copy(isPreparing = true, isPlaying = false) }
            return
        }
        val engine = systemTts
        if (engine == null || !viAvailable) {
            stopInternal("Không phát được giọng AI ($reason). Thiết bị chưa có TTS tiếng Việt dự phòng.")
            return
        }
        usingSystemTts = true
        configureSystemTts(repository.settings.value)
        val id = "sys-$token-${secondToken()}"
        systemUtteranceId = id
        _state.update {
            it.copy(
                isPreparing = true,
                isPlaying = false,
                activeEngineLabel = "TTS hệ thống dự phòng",
                usingFallback = true
            )
        }
        val params = Bundle().apply {
            putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
        }
        val result = try {
            engine.speak(sentence.text, TextToSpeech.QUEUE_FLUSH, params, id)
        } catch (_: Exception) {
            TextToSpeech.ERROR
        }
        if (result == TextToSpeech.ERROR) {
            handleSystemError(id)
        }
    }

    private fun secondToken(): Int {
        systemUtteranceCounter += 1
        return systemUtteranceCounter
    }

    private var systemUtteranceCounter = 0

    private fun handleSentenceCompleted() {
        val s = _state.value
        if (!s.isActive) return
        val nextIndex = s.currentSentenceIndex + 1
        if (nextIndex < s.sentences.size) {
            _state.update { it.copy(currentSentenceIndex = nextIndex) }
            speakCurrentSentence()
        } else {
            onChapterFinished()
        }
    }

    private fun saveProgressFor(sentence: TtsSentence) {
        val s = _state.value
        val novelId = s.novelId ?: return
        val total = s.sentences.size.coerceAtLeast(1)
        val percent = ((s.currentSentenceIndex.toFloat() / total) * 100f).toInt().coerceIn(0, 100)
        repository.saveProgress(novelId, s.chapterIndex, sentence.paragraphIndex, percent)
    }

    private fun onChapterFinished() {
        val s = _state.value
        if (!s.isActive) return
        if (sleepAtChapterEnd) {
            sleepAtChapterEnd = false
            clearSleepTimerState()
            pauseInternal(abandonFocus = true)
            return
        }
        if (repository.settings.value.autoAdvanceChapter) {
            val novel = repository.state.value.novels.firstOrNull { it.id == s.novelId }
            val nextChapter = repository.state.value.chapters(s.novelId.orEmpty())
                .firstOrNull { it.index == s.chapterIndex + 1 }
            if (novel != null && nextChapter != null) {
                loadChapterInternal(novel, nextChapter, 0, autoPlay = true)
                return
            }
        }
        stopInternal(null)
    }

    // -----------------------------------------------------------------------
    // Preview a voice (independent of main narration)
    // -----------------------------------------------------------------------

    fun previewVoice(voiceId: String) {
        stopPreviewInternal()
        val resolvedId = NeuralVoiceCatalog.resolveVoiceId(voiceId)
        val voice = NeuralVoiceCatalog.find(resolvedId)
        val s = _state.value
        if (s.isActive && (s.isPlaying || s.isPreparing)) {
            pauseInternal(abandonFocus = false)
        }
        val token = ++previewToken
        val settings = repository.settings.value
        val isSelected = NeuralVoiceCatalog.resolveVoiceId(settings.ttsVoiceId) == resolvedId
        val rate = if (isSelected) {
            settings.ttsRate.coerceIn(0.5f, 2.5f)
        } else {
            voice.recommendedRate.coerceIn(0.5f, 2.5f)
        }
        val pitch = if (isSelected) {
            NeuralVoiceCatalog.serverPitchFromMultiplier(settings.ttsPitch)
        } else {
            voice.recommendedPitch
        }
        _state.update {
            it.copy(
                previewingVoiceId = resolvedId,
                previewLoading = true,
                previewError = null
            )
        }
        previewJob = scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    loadSpeechAudio(
                        NeuralVoiceCatalog.PREVIEW_SAMPLE_TEXT,
                        resolvedId,
                        rate,
                        pitch
                    )
                }
            }
            if (previewToken != token) return@launch
            result.onSuccess { cached ->
                playPreviewAudio(token, cached, rate)
            }.onFailure { error ->
                _state.update {
                    it.copy(
                        previewingVoiceId = null,
                        previewLoading = false,
                        previewError = error.message ?: "Không nghe thử được giọng này."
                    )
                }
            }
        }
    }

    private fun playPreviewAudio(token: Int, cached: CachedSpeechAudio, rate: Float) {
        val player = try {
            MediaPlayer()
        } catch (e: Exception) {
            previewFailure(token, e.message)
            return
        }
        previewPlayer = player
        try {
            player.setAudioAttributes(speechAudioAttributes)
            player.setDataSource(cached.file.absolutePath)
            player.setOnPreparedListener { mp ->
                if (previewToken != token) {
                    releasePreviewPlayer(mp)
                    return@setOnPreparedListener
                }
                applyPlayerSpeed(mp, cached.engine, rate)
                _state.update { it.copy(previewLoading = false) }
                try {
                    mp.start()
                } catch (e: Exception) {
                    previewFailure(token, e.message)
                }
            }
            player.setOnCompletionListener { mp ->
                if (previewToken == token) {
                    releasePreviewPlayer(mp)
                    _state.update {
                        it.copy(previewingVoiceId = null, previewLoading = false)
                    }
                }
            }
            player.setOnErrorListener { mp, what, extra ->
                if (previewToken == token) {
                    previewFailure(token, "Lỗi phát thử ($what/$extra)")
                }
                true
            }
            player.prepareAsync()
        } catch (e: Exception) {
            previewFailure(token, e.message)
        }
    }

    private fun previewFailure(token: Int, message: String?) {
        if (previewToken != token) return
        previewToken += 1
        previewPlayer?.let { releasePreviewPlayer(it) }
        previewPlayer = null
        previewJob?.cancel()
        previewJob = null
        _state.update {
            it.copy(
                previewingVoiceId = null,
                previewLoading = false,
                previewError = message ?: "Không nghe thử được giọng này."
            )
        }
    }

    fun stopPreview() {
        stopPreviewInternal()
    }

    private fun stopPreviewInternal() {
        previewToken += 1
        previewJob?.cancel()
        previewJob = null
        previewPlayer?.let { releasePreviewPlayer(it) }
        previewPlayer = null
        if (
            _state.value.previewingVoiceId != null ||
            _state.value.previewLoading ||
            _state.value.previewError != null
        ) {
            _state.update {
                it.copy(
                    previewingVoiceId = null,
                    previewLoading = false,
                    previewError = null
                )
            }
        }
    }

    // -----------------------------------------------------------------------
    // Public playback controls
    // -----------------------------------------------------------------------

    fun playChapter(novel: Novel, chapter: Chapter, startParagraphIndex: Int = 0) {
        loadChapterInternal(novel, chapter, startParagraphIndex, autoPlay = true)
    }

    private fun loadChapterInternal(
        novel: Novel,
        chapter: Chapter,
        startParagraphIndex: Int,
        autoPlay: Boolean
    ) {
        val sentences = SentenceSplitter.split(chapter.paragraphs)
        if (sentences.isEmpty()) {
            _state.update { it.copy(error = "Chương này không có nội dung để đọc.") }
            return
        }
        cancelActivePlayback()
        stopPreviewInternal()
        val firstIndex = sentences.indexOfFirst { it.paragraphIndex >= startParagraphIndex }
        val startIndex = if (firstIndex >= 0) firstIndex else 0
        systemErrorStreak = 0
        _state.update {
            it.copy(
                isActive = true,
                isPreparing = autoPlay,
                isPlaying = false,
                novelId = novel.id,
                novelTitle = novel.title,
                chapterIndex = chapter.index,
                chapterTitle = chapter.title,
                sentences = sentences,
                currentSentenceIndex = startIndex,
                currentParagraphIndex = sentences[startIndex].paragraphIndex,
                error = null,
                usingFallback = false,
                activeEngineLabel = null
            )
        }
        repository.saveProgress(novel.id, chapter.index, sentences[startIndex].paragraphIndex, 0)
        ensureService()
        if (autoPlay) {
            requestAudioFocus()
            speakCurrentSentence()
        }
    }

    fun toggle() {
        val s = _state.value
        if (!s.isActive) return
        when {
            s.isPlaying -> pauseInternal(abandonFocus = true)
            s.isPreparing -> Unit
            s.sentences.isEmpty() -> Unit
            else -> {
                stopPreviewInternal()
                _state.update { it.copy(error = null) }
                ensureService()
                requestAudioFocus()
                speakCurrentSentence()
            }
        }
    }

    fun pause() {
        pausedByFocusLoss = false
        pauseInternal(abandonFocus = true)
    }

    private fun pauseInternal(abandonFocus: Boolean) {
        val s = _state.value
        if (!s.isActive) return
        cancelActivePlayback()
        pendingAction = null
        _state.update { it.copy(isPlaying = false, isPreparing = false) }
        if (abandonFocus) abandonAudioFocus()
    }

    fun stop() {
        stopInternal(null)
    }

    private fun stopInternal(errorMessage: String?) {
        stopPreviewInternal()
        cancelActivePlayback()
        pendingAction = null
        sleepTimerJob?.cancel()
        sleepTimerJob = null
        sleepAtChapterEnd = false
        pausedByFocusLoss = false
        abandonAudioFocus()
        _state.update {
            it.copy(
                isActive = false,
                isPreparing = false,
                isPlaying = false,
                sentences = emptyList(),
                currentSentenceIndex = 0,
                currentParagraphIndex = 0,
                sleepTimerLabel = null,
                error = errorMessage,
                usingFallback = false,
                activeEngineLabel = null
            )
        }
        app.stopService(Intent(app, TtsPlaybackService::class.java))
    }

    fun nextSentence() {
        val s = _state.value
        if (!s.isActive || s.sentences.isEmpty()) return
        val next = (s.currentSentenceIndex + 1).coerceAtMost(s.sentences.lastIndex)
        if (next == s.currentSentenceIndex) return
        _state.update {
            it.copy(
                currentSentenceIndex = next,
                currentParagraphIndex = s.sentences[next].paragraphIndex
            )
        }
        if (s.isPlaying || s.isPreparing) {
            speakCurrentSentence()
        } else {
            saveProgressFor(s.sentences[next])
        }
    }

    fun prevSentence() {
        val s = _state.value
        if (!s.isActive || s.sentences.isEmpty()) return
        val prev = (s.currentSentenceIndex - 1).coerceAtLeast(0)
        if (prev == s.currentSentenceIndex) return
        _state.update {
            it.copy(
                currentSentenceIndex = prev,
                currentParagraphIndex = s.sentences[prev].paragraphIndex
            )
        }
        if (s.isPlaying || s.isPreparing) {
            speakCurrentSentence()
        } else {
            saveProgressFor(s.sentences[prev])
        }
    }

    fun seekParagraph(paragraphIndex: Int) {
        val s = _state.value
        if (!s.isActive || s.sentences.isEmpty()) return
        val index = s.sentences.indexOfFirst { it.paragraphIndex >= paragraphIndex }
        if (index < 0) return
        seekSentence(index)
    }

    private fun seekSentence(index: Int) {
        val s = _state.value
        if (!s.isActive || s.sentences.isEmpty()) return
        val target = index.coerceIn(0, s.sentences.lastIndex)
        _state.update {
            it.copy(
                currentSentenceIndex = target,
                currentParagraphIndex = s.sentences[target].paragraphIndex
            )
        }
        if (s.isPlaying || s.isPreparing) {
            speakCurrentSentence()
        } else {
            saveProgressFor(s.sentences[target])
        }
    }

    fun setSpeed(rate: Float) {
        val clamped = rate.coerceIn(0.5f, 2.0f)
        _state.update { it.copy(speed = clamped) }
        repository.updateSettings { it.copy(ttsRate = clamped) }
    }

    private fun restartCurrentSentence() {
        val s = _state.value
        if (!s.isActive) return
        cancelActivePlayback()
        _state.update { it.copy(isPlaying = false, isPreparing = true, error = null) }
        requestAudioFocus()
        speakCurrentSentence()
    }

    private fun cancelActivePlayback() {
        playbackToken += 1
        loadJob?.cancel()
        loadJob = null
        prefetchJob?.cancel()
        prefetchJob = null
        restartJob?.cancel()
        restartJob = null
        pendingAction = null
        systemUtteranceId = ""
        usingSystemTts = false
        activePlaybackEngine = null
        mainPlayer?.let { releaseMainPlayer(it) }
        mainPlayer = null
        try {
            systemTts?.stop()
        } catch (_: Exception) {
            // Ignore engine stop failures.
        }
    }

    private fun releaseMainPlayer(player: MediaPlayer) {
        if (mainPlayer === player) mainPlayer = null
        releasePlayer(player)
    }

    private fun releasePreviewPlayer(player: MediaPlayer) {
        if (previewPlayer === player) previewPlayer = null
        releasePlayer(player)
    }

    private fun releasePlayer(player: MediaPlayer) {
        try {
            player.setOnPreparedListener(null)
            player.setOnCompletionListener(null)
            player.setOnErrorListener(null)
        } catch (_: Exception) {
            // ignore
        }
        try {
            if (player.isPlaying) player.stop()
        } catch (_: Exception) {
            // ignore
        }
        try {
            player.reset()
        } catch (_: Exception) {
            // ignore
        }
        try {
            player.release()
        } catch (_: Exception) {
            // ignore
        }
    }

    // -----------------------------------------------------------------------
    // Sleep timer
    // -----------------------------------------------------------------------

    fun setSleepTimer(minutes: Int?) {
        sleepTimerJob?.cancel()
        sleepTimerJob = null
        sleepAtChapterEnd = false
        if (minutes == null) {
            _state.update { it.copy(sleepTimerLabel = null) }
            return
        }
        _state.update { it.copy(sleepTimerLabel = "Dừng sau $minutes phút") }
        sleepTimerJob = scope.launch {
            delay(minutes * 60_000L)
            if (_state.value.isActive) {
                pauseInternal(abandonFocus = true)
            }
            _state.update { it.copy(sleepTimerLabel = null) }
        }
    }

    fun setSleepAtChapterEnd(enabled: Boolean) {
        sleepTimerJob?.cancel()
        sleepTimerJob = null
        sleepAtChapterEnd = enabled
        _state.update {
            it.copy(sleepTimerLabel = if (enabled) "Dừng khi hết chương" else null)
        }
    }

    private fun clearSleepTimerState() {
        sleepTimerJob?.cancel()
        sleepTimerJob = null
        _state.update { it.copy(sleepTimerLabel = null) }
    }

    // -----------------------------------------------------------------------
    // Foreground service & audio focus
    // -----------------------------------------------------------------------

    private fun ensureService() {
        val intent = Intent(app, TtsPlaybackService::class.java)
            .setAction(TtsPlaybackService.ACTION_START)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            app.startForegroundService(intent)
        } else {
            app.startService(intent)
        }
    }

    private fun requestAudioFocus() {
        if (audioFocusHeld) return
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(speechAudioAttributes)
                .setWillPauseWhenDucked(true)
                .setAcceptsDelayedFocusGain(false)
                .setOnAudioFocusChangeListener(audioFocusListener)
                .build()
            audioFocusRequest = request
            audioManager.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        } else {
            @Suppress("DEPRECATION")
            val result = audioManager.requestAudioFocus(
                audioFocusListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN
            )
            result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        }
        audioFocusHeld = granted
    }

    private fun abandonAudioFocus() {
        if (!audioFocusHeld) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        } else {
            @Suppress("DEPRECATION")
            audioManager.abandonAudioFocus(audioFocusListener)
        }
        audioFocusHeld = false
    }
}
