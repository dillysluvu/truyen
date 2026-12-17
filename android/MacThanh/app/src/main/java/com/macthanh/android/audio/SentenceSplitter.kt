package com.macthanh.android.audio

import java.text.Normalizer
import java.util.Locale

data class TtsSentence(
    val text: String,
    val paragraphIndex: Int,
    val sentenceIndex: Int
)

object SentenceSplitter {
    private const val MAX_SENTENCE_CHARS = 230
    private val VI_LOCALE = Locale.forLanguageTag("vi-VN")

    private val PRESERVED_ACRONYMS = setOf(
        "AI", "API", "APP", "ATM", "AV", "CEO", "CPU", "DJ", "DNA", "DVD",
        "EQ", "EXP", "FAQ", "FBI", "FPS", "GDP", "GM", "GMT", "GPS", "GPU",
        "HCM", "HD", "HDMI", "HP", "ID", "IQ", "IT", "KB", "KO", "KW", "LED",
        "LV", "MB", "MC", "MK", "MP", "MVP", "NBA", "NFC", "NGO", "NPC", "OK",
        "PC", "PDF", "PK", "RAM", "RMB", "RNA", "ROM", "RPG", "SIM", "SMS",
        "SSD", "TV", "UK", "URL", "USA", "USB", "USD", "VIP", "VN", "VND",
        "WIFI", "WWW"
    )

    private val PRESERVED_BRAND_WORDS = setOf(
        "iPhone", "iPad", "MacBook", "YouTube", "TikTok",
        "WiFi", "ChatGPT", "JavaScript", "TypeScript", "GitHub"
    )

    private val HOMOGLYPH_MAP = mapOf(
        '\u0430' to 'a', '\u0435' to 'e', '\u043E' to 'o', '\u0440' to 'p',
        '\u0441' to 'c', '\u0445' to 'x', '\u0456' to 'i', '\u0443' to 'y',
        '\u0458' to 'j', '\u0455' to 's', '\u0501' to 'd', '\u0261' to 'g',
        '\u0410' to 'A', '\u0412' to 'B', '\u0415' to 'E', '\u041A' to 'K',
        '\u041C' to 'M', '\u041D' to 'H', '\u041E' to 'O', '\u0420' to 'P',
        '\u0421' to 'C', '\u0422' to 'T', '\u0425' to 'X', '\u0406' to 'I',
        '\u0408' to 'J', '\u0405' to 'S'
    )

    private const val VIETNAMESE_VOWELS =
        "aàáạảãăằắặẳẵâầấậẩẫeèéẹẻẽêềếệểễiìíịỉĩoòóọỏõôồốộổỗơờớợởỡuùúụủũưừứựửữyỳýỵỷỹ"

    private val VIETNAMESE_VOWEL_SET = VIETNAMESE_VOWELS.toSet()

    private val VIETNAMESE_SYLLABLE_RE = Regex(
        "^(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdđghklmnpqrstvx])?[$VIETNAMESE_VOWELS]{1,3}(?:ch|ng|nh|[cmnpt])?$"
    )

    private val ALL_CAPS_WORD_RE = Regex("(^|[^\\p{L}])(\\p{Lu}{2,})(?=$|[^\\p{L}])")
    private val MIXED_CASE_WORD_RE = Regex("(^|[^\\p{L}\\p{N}])(\\p{L}{2,})(?=$|[^\\p{L}\\p{N}])")
    private val ROMAN_NUMERAL_RE = Regex("^[IVXLC]{2,5}$")

    fun sanitizeHomoglyphs(input: String): String {
        if (input.isEmpty()) return input
        val sb = StringBuilder(input.length)
        for (ch in input) {
            sb.append(HOMOGLYPH_MAP[ch] ?: ch)
        }
        return sb.toString()
    }

    fun normalizeForSpeech(raw: String): String {
        var text = Normalizer.normalize(raw, Normalizer.Form.NFKC)
        text = sanitizeHomoglyphs(text)
        text = text.replace(Regex("https?://\\S+"), " ")
        text = text.replace(Regex("\\*\\*|__|[*_`#>~|]"), " ")
        text = text.replace(Regex("[\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0]"), "")
        text = text.replace(Regex("[\\u00A0\\u2000-\\u200A\\u202F\\u205F\\u3000]"), " ")
        text = text.replace(Regex("\\s+"), " ").trim()

        // Lowercase ALL-CAPS & sticky-Shift mixed-case Vietnamese words so TTS never spells them out
        text = ALL_CAPS_WORD_RE.replace(text) { m ->
            val prefix = m.groupValues[1]
            val word = m.groupValues[2]
            if (PRESERVED_ACRONYMS.contains(word) || ROMAN_NUMERAL_RE.matches(word)) {
                m.value
            } else {
                val lowered = word.lowercase(VI_LOCALE)
                if (lowered.any { it in VIETNAMESE_VOWEL_SET }) "$prefix$lowered" else m.value
            }
        }
        text = MIXED_CASE_WORD_RE.replace(text) { m ->
            val prefix = m.groupValues[1]
            val word = m.groupValues[2]
            if (PRESERVED_BRAND_WORDS.contains(word) || PRESERVED_ACRONYMS.contains(word.uppercase())) {
                return@replace m.value
            }
            val lowered = word.lowercase(VI_LOCALE)
            if (word == lowered || word == word.uppercase(VI_LOCALE)) {
                return@replace m.value
            }
            val titleCased = lowered.take(1).uppercase(VI_LOCALE) + lowered.drop(1)
            if (word == titleCased) {
                return@replace m.value
            }
            val nfcLower = Normalizer.normalize(lowered, Normalizer.Form.NFC)
            if (VIETNAMESE_SYLLABLE_RE.matches(nfcLower)) "$prefix$nfcLower" else m.value
        }

        return Normalizer.normalize(text, Normalizer.Form.NFC)
    }

    fun split(paragraphs: List<String>): List<TtsSentence> {
        val result = mutableListOf<TtsSentence>()
        paragraphs.forEachIndexed { paragraphIndex, paragraph ->
            val sentences = splitParagraph(paragraph)
            sentences.forEachIndexed { sentenceIndex, sentence ->
                result.add(TtsSentence(sentence, paragraphIndex, sentenceIndex))
            }
        }
        return result
    }

    private fun splitParagraph(text: String): List<String> {
        val cleaned = normalizeForSpeech(text)
        if (cleaned.isEmpty()) return emptyList()
        val rawSentences = mutableListOf<String>()
        val current = StringBuilder()
        var i = 0
        while (i < cleaned.length) {
            val c = cleaned[i]
            current.append(c)
            if (c == '.' || c == '!' || c == '?' || c == '…') {
                var j = i + 1
                while (j < cleaned.length && (cleaned[j] == '.' || cleaned[j] == '!' || cleaned[j] == '?' || cleaned[j] == '…' ||
                        cleaned[j] == '”' || cleaned[j] == '"' || cleaned[j] == '’' || cleaned[j] == '\'' ||
                        cleaned[j] == ')' || cleaned[j] == ']' || cleaned[j] == '»')
                ) {
                    current.append(cleaned[j])
                    j++
                }
                val boundary = j >= cleaned.length || cleaned[j].isWhitespace()
                if (boundary) {
                    val sentence = current.toString().trim()
                    if (sentence.isNotEmpty()) rawSentences.add(sentence)
                    current.clear()
                    i = j
                    continue
                }
                i = j
                continue
            }
            if (current.length >= MAX_SENTENCE_CHARS && (c == ' ' || c == ',' || c == ';')) {
                val sentence = current.toString().trim()
                if (sentence.isNotEmpty()) rawSentences.add(sentence)
                current.clear()
            }
            i++
        }
        if (current.isNotBlank()) rawSentences.add(current.toString().trim())

        val result = mutableListOf<String>()
        for (sentence in rawSentences) {
            if (sentence.length <= MAX_SENTENCE_CHARS + 40) {
                result.add(sentence)
            } else {
                result.addAll(hardSplit(sentence))
            }
        }
        return result.map { it.trim() }.filter { it.isNotEmpty() }
    }

    private fun hardSplit(sentence: String): List<String> {
        val chunks = mutableListOf<String>()
        var remaining = sentence.trim()
        while (remaining.length > MAX_SENTENCE_CHARS + 40) {
            val limit = MAX_SENTENCE_CHARS
            var cut = -1
            for (i in limit downTo 60) {
                val ch = remaining[i]
                if (ch == ' ' || ch == ',' || ch == ';' || ch == ':') {
                    cut = i
                    break
                }
            }
            if (cut <= 0) cut = limit
            chunks.add(remaining.substring(0, cut).trim())
            remaining = remaining.substring(cut).trim()
        }
        if (remaining.isNotEmpty()) chunks.add(remaining)
        return chunks
    }
}
