package com.macthanh.android.audio

import java.io.File
import java.security.MessageDigest

data class CachedSpeechAudio(
    val file: File,
    val engine: String,
    val fallback: String?
)

object NeuralTtsCacheKeys {
    fun sha256Hex(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(((b.toInt() and 0xFF) + 0x100).toString(16).substring(1))
        }
        return sb.toString()
    }

    fun keyFor(voiceId: String, rate: Float, pitch: Int, text: String): String {
        val voice = NeuralVoiceCatalog.find(voiceId)
        val raw = if (voice.engine == NeuralVoiceEngine.EDGE) {
            "${voice.id}|${String.format(java.util.Locale.US, "%.2f", rate)}|$pitch|$text"
        } else {
            "${voice.id}|||$text"
        }
        return sha256Hex(raw)
    }
}

class NeuralAudioCache(cacheRoot: File, private val maxEntries: Int = 240) {
    private val dir = File(cacheRoot, "neural_tts").apply { mkdirs() }

    fun fileFor(key: String): File = File(dir, "$key.audio")

    private fun metaFor(key: String): File = File(dir, "$key.meta")

    fun existing(key: String, defaultEngine: String): CachedSpeechAudio? {
        val audio = fileFor(key)
        if (!audio.isFile || audio.length() <= 0L) return null
        val meta = metaFor(key)
        var engine = ""
        var fallback: String? = null
        if (meta.isFile) {
            try {
                val lines = meta.readText(Charsets.UTF_8).split('\n')
                engine = lines.getOrNull(0)?.trim().orEmpty()
                fallback = lines.getOrNull(1)?.trim()?.takeIf { it.isNotEmpty() }
            } catch (_: Exception) {
                // Corrupt sidecar: treat as no metadata.
            }
        }
        if (engine.isBlank()) {
            engine = defaultEngine
        }
        try {
            audio.setLastModified(System.currentTimeMillis())
        } catch (_: Exception) {
            // Best effort LRU touch.
        }
        return CachedSpeechAudio(audio, engine, fallback)
    }

    fun store(key: String, bytes: ByteArray, engine: String, fallback: String?): CachedSpeechAudio {
        if (!dir.exists()) dir.mkdirs()
        val audio = fileFor(key)
        val meta = metaFor(key)
        val tmpAudio = File(dir, "$key.audio.tmp")
        try {
            tmpAudio.writeBytes(bytes)
            if (audio.exists()) audio.delete()
            if (!tmpAudio.renameTo(audio)) {
                audio.writeBytes(bytes)
                tmpAudio.delete()
            }
            meta.writeText("${engine}\n${fallback.orEmpty()}", Charsets.UTF_8)
        } catch (e: Exception) {
            try {
                tmpAudio.delete()
            } catch (_: Exception) {
            }
            throw e
        }
        prune()
        return CachedSpeechAudio(audio, engine, fallback)
    }

    private fun prune() {
        try {
            val audioFiles = dir.listFiles { f -> f.isFile && f.name.endsWith(".audio") } ?: return
            if (audioFiles.size <= maxEntries) return
            val sorted = audioFiles.sortedBy { it.lastModified() }
            val toRemove = sorted.size - maxEntries
            for (i in 0 until toRemove) {
                val f = sorted[i]
                val key = f.name.removeSuffix(".audio")
                f.delete()
                metaFor(key).delete()
            }
        } catch (_: Exception) {
            // Cache pruning must never break playback.
        }
    }
}
