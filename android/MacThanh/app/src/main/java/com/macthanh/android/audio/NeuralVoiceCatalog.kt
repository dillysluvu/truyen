package com.macthanh.android.audio

import kotlin.math.roundToInt

enum class NeuralVoiceGender(val label: String, val searchTerms: String) {
    FEMALE("Nữ", "nữ female"),
    MALE("Nam", "nam male")
}

enum class NeuralVoiceRegion(val label: String) {
    BAC("Miền Bắc"),
    TRUNG("Miền Trung"),
    NAM("Miền Nam"),
    QUOC_TE("Giọng quốc tế")
}

enum class NeuralVoiceEngine(val apiValue: String, val label: String) {
    EDGE("edge", "Edge Neural"),
    TIKTOK("tiktok", "TikTok Neural"),
    GEMINI("gemini", "Gemini AI Studio")
}

enum class VoiceEngineFilter(val label: String) {
    ALL("Tất cả giọng"),
    NATIVE_VI("Thuần Việt"),
    FREE("Miễn phí nhanh"),
    AI_STUDIO("AI Studio")
}

enum class VoiceGenderFilter(val label: String) {
    ALL("Tất cả"),
    FEMALE("Nữ"),
    MALE("Nam")
}

data class NeuralVoice(
    val id: String,
    val name: String,
    val gender: NeuralVoiceGender,
    val region: NeuralVoiceRegion,
    val badge: String?,
    val description: String,
    /** Tốc độ gợi ý khi đọc truyện chữ (lần) */
    val recommendedRate: Float,
    /** Cao độ gợi ý (Hz offset phía server, giống web) */
    val recommendedPitch: Int,
    val engine: NeuralVoiceEngine,
    /** Voice ID thật của engine (TikTok voice / Edge ShortName / Gemini voice) */
    val engineVoice: String,
    /** Giọng đọc tiếng Việt bản ngữ vs đa ngôn ngữ */
    val nativeVietnamese: Boolean = true
) {
    val engineLabel: String get() = engine.label
    val genderLabel: String get() = gender.label
    val regionLabel: String get() = region.label
    val badgeOrNull: String? get() = badge
}

/**
 * Danh sách giọng đọc AI tiếng Việt curated, đồng bộ với web
 * (`VIETNAMESE_NEURAL_VOICES` trong src/types/novel.ts) và iOS.
 */
object NeuralVoiceCatalog {
    const val DEFAULT_VOICE_ID = "tiktok-huong"
    const val PREVIEW_SAMPLE_TEXT =
        "Gió đêm thổi nhẹ qua mái hiên, ánh trăng bạc trải dài trên con đường đá cổ kính."

    val voices: List<NeuralVoice> = listOf(
        NeuralVoice(
            id = "tiktok-huong",
            name = "Nữ Bắc · Trầm Ấm",
            gender = NeuralVoiceGender.FEMALE,
            region = NeuralVoiceRegion.BAC,
            badge = "Khuyên dùng",
            description = "Giọng nữ Bắc trầm ấm, kể chuyện tự nhiên như sách nói, miễn phí không giới hạn",
            recommendedRate = 1.05f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.TIKTOK,
            engineVoice = "vi_female_huong",
            nativeVietnamese = true
        ),
        NeuralVoice(
            id = "tiktok-bv074",
            name = "Nữ Bắc · Sáng Rõ",
            gender = NeuralVoiceGender.FEMALE,
            region = NeuralVoiceRegion.BAC,
            badge = "Thuần Việt",
            description = "Giọng nữ miền Bắc sáng rõ, nhịp đọc linh hoạt, phát âm tiếng Việt chuẩn tự nhiên",
            recommendedRate = 1.05f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.TIKTOK,
            engineVoice = "BV074_streaming",
            nativeVietnamese = true
        ),
        NeuralVoice(
            id = "edge-emma",
            name = "Nữ · Tải Nhanh",
            gender = NeuralVoiceGender.FEMALE,
            region = NeuralVoiceRegion.QUOC_TE,
            badge = "Mượt nhanh",
            description = "Giọng nữ mượt rõ, hỗ trợ chỉnh tốc độ & cao độ trực tiếp, miễn phí",
            recommendedRate = 1.1f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.EDGE,
            engineVoice = "en-US-EmmaMultilingualNeural",
            nativeVietnamese = false
        ),
        NeuralVoice(
            id = "edge-ava",
            name = "Nữ · Trong Trẻo",
            gender = NeuralVoiceGender.FEMALE,
            region = NeuralVoiceRegion.QUOC_TE,
            badge = "Biểu cảm",
            description = "Giọng nữ trong trẻo, sinh động, chỉnh được tốc độ & cao độ trực tiếp",
            recommendedRate = 1.08f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.EDGE,
            engineVoice = "en-US-AvaMultilingualNeural",
            nativeVietnamese = false
        ),
        NeuralVoice(
            id = "pro-nu-bac-sang",
            name = "Nữ Bắc · Tự Nhiên AI",
            gender = NeuralVoiceGender.FEMALE,
            region = NeuralVoiceRegion.BAC,
            badge = "AI Studio",
            description = "Giọng nữ Hà Nội phòng thu AI, biểu cảm hội thoại liền mạch như người đọc (có thể tự chuyển giọng dự phòng khi hết lượt)",
            recommendedRate = 1.1f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.GEMINI,
            engineVoice = "vi-vn-training-5"
        ),
        NeuralVoice(
            id = "tiktok-bv560",
            name = "Nam Nam · Truyền Cảm",
            gender = NeuralVoiceGender.MALE,
            region = NeuralVoiceRegion.NAM,
            badge = null,
            description = "Giọng nam miền Nam ấm áp, truyền cảm, hợp nghe chuyện dài tập",
            recommendedRate = 1.05f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.TIKTOK,
            engineVoice = "BV560_streaming"
        ),
        NeuralVoice(
            id = "tiktok-bv075",
            name = "Nam Bắc · Trầm Rõ",
            gender = NeuralVoiceGender.MALE,
            region = NeuralVoiceRegion.BAC,
            badge = null,
            description = "Giọng nam miền Bắc trầm rõ, dứt khoát cho tiên hiệp và kiếm hiệp",
            recommendedRate = 1.05f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.TIKTOK,
            engineVoice = "BV075_streaming"
        ),
        NeuralVoice(
            id = "edge-brian",
            name = "Nam · Ấm Áp",
            gender = NeuralVoiceGender.MALE,
            region = NeuralVoiceRegion.QUOC_TE,
            badge = "Biểu cảm",
            description = "Giọng nam ấm áp, kể chuyện tự nhiên, hỗ trợ chỉnh tốc độ & cao độ trực tiếp",
            recommendedRate = 1.05f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.EDGE,
            engineVoice = "en-US-BrianMultilingualNeural",
            nativeVietnamese = false
        ),
        NeuralVoice(
            id = "pro-nam-bac-am",
            name = "Nam Bắc · Tự Nhiên AI",
            gender = NeuralVoiceGender.MALE,
            region = NeuralVoiceRegion.BAC,
            badge = "AI Studio",
            description = "Giọng nam Bắc phòng thu AI, rõ chữ, kể chuyện mượt mà cho tiên hiệp và kiếm hiệp (có thể tự chuyển giọng dự phòng khi hết lượt)",
            recommendedRate = 1.1f,
            recommendedPitch = 0,
            engine = NeuralVoiceEngine.GEMINI,
            engineVoice = "vi-vn-assistant-5"
        )
    )

    private val voicesById: Map<String, NeuralVoice> = voices.associateBy { it.id }

    /** Map ID cũ (web/iOS/Edge/TikTok/Gemini raw) sang ID curated. */
    val legacyVoiceMap: Map<String, String> = mapOf(
        "vi-VN-HoaiMyNeural" to "tiktok-huong",
        "vi-VN-NamMinhNeural" to "tiktok-bv075",
        "vi_female_huong" to "tiktok-huong",
        "en-US-EmmaMultilingualNeural" to "edge-emma",
        "en-US-AvaMultilingualNeural" to "edge-ava",
        "en-US-BrianMultilingualNeural" to "edge-brian",
        "BV560_streaming" to "tiktok-bv560",
        "BV075_streaming" to "tiktok-bv075",
        "BV074_streaming" to "tiktok-bv074",
        "pro-nu-bac-am" to "tiktok-huong",
        "pro-nu-bac-em" to "tiktok-huong",
        "pro-nam-bac-diem" to "tiktok-bv560",
        "pro-nam-bac-nhe" to "tiktok-bv560",
        "gemini-vi-vn-csagent-3" to "tiktok-huong",
        "gemini-vi-vn-advisor-4" to "tiktok-huong",
        "gemini-vi-vn-advisor-6" to "pro-nu-bac-sang",
        "gemini-vi-vn-assistant-8" to "pro-nu-bac-sang",
        "gemini-vi-vn-advisor-2" to "pro-nam-bac-am",
        "gemini-vi-vn-assistant-5" to "pro-nam-bac-am",
        "gemini-vi-vn-training-2" to "pro-nam-bac-am",
        "gemini-vi-vn-tutor-7" to "pro-nam-bac-am",
        "gemini-Kore" to "tiktok-huong",
        "gemini-Aoede" to "tiktok-huong",
        "gemini-Leda" to "pro-nu-bac-sang",
        "gemini-Charon" to "pro-nam-bac-am",
        "gemini-Orus" to "pro-nam-bac-am",
        "gemini-Puck" to "pro-nam-bac-am"
    )

    fun resolveVoiceId(id: String?): String {
        val trimmed = id?.trim().orEmpty()
        if (trimmed.isEmpty()) return DEFAULT_VOICE_ID
        if (voicesById.containsKey(trimmed)) return trimmed
        return legacyVoiceMap[trimmed] ?: DEFAULT_VOICE_ID
    }

    fun find(id: String?): NeuralVoice =
        voicesById[resolveVoiceId(id)] ?: voices.first()

    fun filter(
        query: String = "",
        gender: VoiceGenderFilter = VoiceGenderFilter.ALL,
        engineFilter: VoiceEngineFilter = VoiceEngineFilter.ALL
    ): List<NeuralVoice> {
        val normalized = query.trim().lowercase()
        return voices.filter { voice ->
            val genderMatch = when (gender) {
                VoiceGenderFilter.ALL -> true
                VoiceGenderFilter.FEMALE -> voice.gender == NeuralVoiceGender.FEMALE
                VoiceGenderFilter.MALE -> voice.gender == NeuralVoiceGender.MALE
            }
            val engineMatch = when (engineFilter) {
                VoiceEngineFilter.ALL -> true
                VoiceEngineFilter.NATIVE_VI -> voice.nativeVietnamese
                VoiceEngineFilter.FREE -> voice.engine != NeuralVoiceEngine.GEMINI
                VoiceEngineFilter.AI_STUDIO -> voice.engine == NeuralVoiceEngine.GEMINI
            }
            if (!genderMatch || !engineMatch) return@filter false
            if (normalized.isEmpty()) return@filter true
            val haystack = buildString {
                append(voice.name).append(' ')
                append(voice.description).append(' ')
                append(voice.badge ?: "").append(' ')
                append(voice.engine.label).append(' ')
                append(voice.engine.apiValue).append(' ')
                append(voice.region.label).append(' ')
                append(voice.gender.label).append(' ')
                append(voice.gender.searchTerms)
            }.lowercase()
            haystack.contains(normalized)
        }
    }

    /**
     * Engine trả về từ header `X-TTS-Engine` có chỉnh tốc độ phía client không?
     * Edge/Azure đã áp tốc độ & cao độ phía server; TikTok/Gemini/Google gtx thì không.
     */
    fun usesClientSideRate(actualEngine: String?): Boolean {
        val engine = actualEngine?.trim()?.lowercase().orEmpty()
        return engine != "edge" && engine != "azure"
    }

    fun engineDisplayName(actualEngine: String?): String {
        return when (actualEngine?.trim()?.lowercase()) {
            "edge" -> "Edge Neural"
            "azure" -> "Azure Neural"
            "tiktok" -> "TikTok Neural"
            "gemini" -> "Gemini AI Studio"
            "gtranslate", "gtranslate-tts" -> "Giọng dự phòng khẩn"
            else -> "Giọng AI"
        }
    }

    /**
     * Android lưu `ttsPitch` dạng hệ số TTS hệ thống (0.5..2.0, mặc định 1.0).
     * Server /api/tts nhận pitch dạng Hz offset (-20..+20, mặc định 0).
     */
    fun serverPitchFromMultiplier(multiplier: Float): Int {
        val safe = if (multiplier.isFinite()) multiplier.coerceIn(0.5f, 2.0f) else 1f
        return ((safe - 1f) * 100f).roundToInt().coerceIn(-20, 20)
    }
}
