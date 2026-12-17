package com.macthanh.android.audio

data class TtsSentence(
    val text: String,
    val paragraphIndex: Int,
    val sentenceIndex: Int
)

object SentenceSplitter {
    private const val MAX_SENTENCE_CHARS = 230

    fun normalizeForSpeech(raw: String): String {
        var text = raw
        text = text.replace(Regex("https?://\\S+"), " ")
        text = text.replace(Regex("\\*\\*|__|[*_`#>~|]"), " ")
        text = text.replace(Regex("[\\u200B-\\u200D\\uFEFF]"), "")
        text = text.replace(Regex("\\s+"), " ").trim()
        return text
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
