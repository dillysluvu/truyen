package com.macthanh.android.audio

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import com.macthanh.android.MacThanhApp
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
import java.util.Locale

data class TtsVoiceInfo(
    val name: String,
    val label: String,
    val locale: String,
    val quality: Int
)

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
    val error: String? = null,
    val sleepTimerLabel: String? = null,
    val ttsReady: Boolean = false,
    val vietnameseAvailable: Boolean = false,
    val voices: List<TtsVoiceInfo> = emptyList()
)

class TtsPlaybackManager(
    private val app: MacThanhApp,
    private val repository: LibraryRepository
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private val _state = MutableStateFlow(
        TtsUiState(
            speed = repository.settings.value.ttsRate,
            ttsReady = false
        )
    )
    val state: StateFlow<TtsUiState> = _state.asStateFlow()

    private var tts: TextToSpeech? = null
    private var engineReady = false
    private var pendingAction: (() -> Unit)? = null
    private var currentUtteranceId: String = ""
    private var utteranceCounter = 0
    private var errorStreak = 0

    private val audioManager = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var audioFocusRequest: AudioFocusRequest? = null
    private var audioFocusHeld = false
    private var pausedByFocusLoss = false

    private var sleepTimerJob: Job? = null
    private var sleepAtChapterEnd = false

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
        tts = TextToSpeech(app, listener)

        scope.launch {
            repository.settings.collect { settings ->
                _state.update { it.copy(speed = settings.ttsRate) }
                val engine = tts
                if (engineReady && engine != null) {
                    engine.setSpeechRate(settings.ttsRate.coerceIn(0.5f, 2.0f))
                    engine.setPitch(settings.ttsPitch.coerceIn(0.5f, 2.0f))
                    val wantedVoice = settings.ttsVoice
                    if (!wantedVoice.isNullOrBlank()) {
                        val match = try {
                            engine.voices?.firstOrNull { it.name == wantedVoice }
                        } catch (_: Exception) {
                            null
                        }
                        if (match != null && engine.voice?.name != match.name) {
                            try {
                                engine.voice = match
                            } catch (_: Exception) {
                                // Ignore voice switch failures.
                            }
                        }
                    }
                }
            }
        }
    }

    private fun handleInit(status: Int) {
        val engine = tts
        if (status != TextToSpeech.SUCCESS || engine == null) {
            _state.update {
                it.copy(
                    ttsReady = false,
                    error = "Không khởi tạo được giọng đọc (TTS) trên thiết bị."
                )
            }
            return
        }
        engineReady = true
        try {
            engine.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
        } catch (_: Exception) {
            // Older engines may not support setting audio attributes.
        }

        val vietnameseLocale = Locale.forLanguageTag("vi-VN")
        val languageResult = try {
            engine.setLanguage(vietnameseLocale)
        } catch (_: Exception) {
            TextToSpeech.LANG_NOT_SUPPORTED
        }
        var viAvailable = languageResult != TextToSpeech.LANG_MISSING_DATA &&
            languageResult != TextToSpeech.LANG_NOT_SUPPORTED
        if (!viAvailable) {
            val fallbackResult = try {
                engine.setLanguage(Locale("vi", "VN"))
            } catch (_: Exception) {
                TextToSpeech.LANG_NOT_SUPPORTED
            }
            viAvailable = fallbackResult != TextToSpeech.LANG_MISSING_DATA &&
                fallbackResult != TextToSpeech.LANG_NOT_SUPPORTED
        }

        val allVoices: List<Voice> = try {
            engine.voices?.toList().orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        val viVoices = allVoices.filter { it.locale.language.equals("vi", ignoreCase = true) }
        if (viVoices.isNotEmpty()) viAvailable = true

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
        engine.setSpeechRate(repository.settings.value.ttsRate.coerceIn(0.5f, 2.0f))
        engine.setPitch(repository.settings.value.ttsPitch.coerceIn(0.5f, 2.0f))
        engine.setOnUtteranceProgressListener(utteranceListener)

        _state.update {
            it.copy(
                ttsReady = true,
                vietnameseAvailable = viAvailable,
                voices = viVoices
                    .sortedByDescending { voice -> voice.quality }
                    .map { voice ->
                        TtsVoiceInfo(
                            name = voice.name,
                            label = voiceLabel(voice),
                            locale = voice.locale.toLanguageTag(),
                            quality = voice.quality
                        )
                    }
            )
        }

        val pending = pendingAction
        pendingAction = null
        pending?.invoke()
    }

    private fun voiceLabel(voice: Voice): String {
        val quality = when {
            voice.quality >= Voice.QUALITY_HIGH -> "Chất lượng cao"
            voice.quality >= Voice.QUALITY_NORMAL -> "Tiêu chuẩn"
            else -> "Cơ bản"
        }
        val name = voice.name
        val shortName = if (name.length > 26) name.take(26) + "…" else name
        return "${voice.locale.displayName} · $quality ($shortName)"
    }

    private val utteranceListener = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String?) {
            scope.launch { handleUtteranceStart(utteranceId) }
        }

        override fun onDone(utteranceId: String?) {
            scope.launch { handleUtteranceDone(utteranceId) }
        }

        @Deprecated("Deprecated in Java")
        override fun onError(utteranceId: String?) {
            scope.launch { handleUtteranceError(utteranceId) }
        }

        override fun onError(utteranceId: String?, errorCode: Int) {
            scope.launch { handleUtteranceError(utteranceId) }
        }

        override fun onStop(utteranceId: String?, interrupted: Boolean) {
            // State changes are managed explicitly by pause/stop.
        }
    }

    private fun handleUtteranceStart(utteranceId: String?) {
        if (utteranceId == null || utteranceId != currentUtteranceId) return
        val s = _state.value
        if (!s.isActive) return
        val sentence = s.sentences.getOrNull(s.currentSentenceIndex) ?: return
        errorStreak = 0
        _state.update {
            it.copy(
                isPlaying = true,
                isPreparing = false,
                currentParagraphIndex = sentence.paragraphIndex
            )
        }
        saveProgressFor(sentence)
    }

    private fun handleUtteranceDone(utteranceId: String?) {
        if (utteranceId == null || utteranceId != currentUtteranceId) return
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

    private fun handleUtteranceError(utteranceId: String?) {
        if (utteranceId == null || utteranceId != currentUtteranceId) return
        val s = _state.value
        if (!s.isActive) return
        errorStreak += 1
        if (errorStreak > 3) {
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
    // Public playback controls
    // -----------------------------------------------------------------------

    fun playChapter(novel: Novel, chapter: Chapter, startParagraphIndex: Int = 0) {
        loadChapterInternal(novel, chapter, startParagraphIndex, autoPlay = true)
    }

    private fun loadChapterInternal(novel: Novel, chapter: Chapter, startParagraphIndex: Int, autoPlay: Boolean) {
        val sentences = SentenceSplitter.split(chapter.paragraphs)
        if (sentences.isEmpty()) {
            _state.update { it.copy(error = "Chương này không có nội dung để đọc.") }
            return
        }
        val firstIndex = sentences.indexOfFirst { it.paragraphIndex >= startParagraphIndex }
        val startIndex = if (firstIndex >= 0) firstIndex else 0
        errorStreak = 0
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
                error = null
            )
        }
        repository.saveProgress(novel.id, chapter.index, sentences[startIndex].paragraphIndex, 0)
        ensureService()
        if (autoPlay) {
            requestAudioFocus()
            if (engineReady) {
                speakCurrentSentence()
            } else {
                pendingAction = { speakCurrentSentence() }
            }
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
                _state.update { it.copy(error = null) }
                ensureService()
                requestAudioFocus()
                if (engineReady) {
                    speakCurrentSentence()
                } else {
                    _state.update { it.copy(isPreparing = true) }
                    pendingAction = { speakCurrentSentence() }
                }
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
        try {
            tts?.stop()
        } catch (_: Exception) {
            // Ignore engine stop failures.
        }
        currentUtteranceId = ""
        pendingAction = null
        _state.update { it.copy(isPlaying = false, isPreparing = false) }
        if (abandonFocus) abandonAudioFocus()
    }

    fun stop() {
        stopInternal(null)
    }

    private fun stopInternal(errorMessage: String?) {
        try {
            tts?.stop()
        } catch (_: Exception) {
            // Ignore engine stop failures.
        }
        currentUtteranceId = ""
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
                error = errorMessage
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

    private fun speakCurrentSentence() {
        val engine = tts
        if (!engineReady || engine == null) {
            pendingAction = { speakCurrentSentence() }
            _state.update { it.copy(isPreparing = true) }
            return
        }
        val s = _state.value
        if (!s.isActive) return
        val sentence = s.sentences.getOrNull(s.currentSentenceIndex) ?: run {
            stopInternal(null)
            return
        }
        utteranceCounter += 1
        val id = "mac-thanh-$utteranceCounter"
        currentUtteranceId = id
        _state.update { it.copy(isPreparing = true, error = null) }
        val params = Bundle().apply {
            putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
        }
        val result = try {
            engine.speak(sentence.text, TextToSpeech.QUEUE_FLUSH, params, id)
        } catch (_: Exception) {
            TextToSpeech.ERROR
        }
        if (result == TextToSpeech.ERROR) {
            handleUtteranceError(id)
        }
    }

    fun setSpeed(rate: Float) {
        val clamped = rate.coerceIn(0.5f, 2.0f)
        repository.updateSettings { it.copy(ttsRate = clamped) }
        _state.update { it.copy(speed = clamped) }
        tts?.setSpeechRate(clamped)
        val s = _state.value
        if (s.isActive && (s.isPlaying || s.isPreparing)) {
            speakCurrentSentence()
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
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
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
