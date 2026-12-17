import Foundation

/// Normalizes Vietnamese web-novel prose for natural TTS synthesis without altering
/// the on-screen reader text, and builds valid XML/SSML payloads for Edge Neural TTS.
public enum VietnameseTextNormalizer: Sendable {
    private static let romanMap: [Character: Int] = [
        "I": 1,
        "V": 5,
        "X": 10,
        "L": 50,
        "C": 100
    ]

    private static let preservedAcronyms: Set<String> = [
        "AI", "API", "APP", "ATM", "AV", "CEO", "CPU", "DJ", "DNA", "DVD",
        "EQ", "EXP", "FAQ", "FBI", "FPS", "GDP", "GM", "GMT", "GPS", "GPU",
        "HCM", "HD", "HDMI", "HP", "ID", "IQ", "IT", "KB", "KO", "KW", "LED",
        "LV", "MB", "MC", "MK", "MP", "MVP", "NBA", "NFC", "NGO", "NPC", "OK",
        "PC", "PDF", "PK", "RAM", "RMB", "RNA", "ROM", "RPG", "SIM", "SMS",
        "SSD", "TV", "UK", "URL", "USA", "USB", "USD", "VIP", "VN", "VND",
        "WIFI", "WWW"
    ]

    private static let preservedBrandWords: Set<String> = [
        "iPhone", "iPad", "MacBook", "YouTube", "TikTok",
        "WiFi", "ChatGPT", "JavaScript", "TypeScript", "GitHub"
    ]

    private static let homoglyphMap: [Character: Character] = [
        "\u{0430}": "a", "\u{0435}": "e", "\u{043E}": "o", "\u{0440}": "p",
        "\u{0441}": "c", "\u{0445}": "x", "\u{0456}": "i", "\u{0443}": "y",
        "\u{0458}": "j", "\u{0455}": "s", "\u{0501}": "d", "\u{0261}": "g",
        "\u{0410}": "A", "\u{0412}": "B", "\u{0415}": "E", "\u{041A}": "K",
        "\u{041C}": "M", "\u{041D}": "H", "\u{041E}": "O", "\u{0420}": "P",
        "\u{0421}": "C", "\u{0422}": "T", "\u{0425}": "X", "\u{0406}": "I",
        "\u{0408}": "J", "\u{0405}": "S"
    ]

    private static let vietnameseVowelString =
        "aàáạảãăằắặẳẵâầấậẩẫeèéẹẻẽêềếệểễiìíịỉĩoòóọỏõôồốộổỗơờớợởỡuùúụủũưừứựửữyỳýỵỷỹ"

    private static let vietnameseLowercaseVowels: Set<Character> = Set(vietnameseVowelString)

    private static let vietnameseSyllablePattern =
        "^(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdđghklmnpqrstvx])?[\(vietnameseVowelString)]{1,3}(?:ch|ng|nh|[cmnpt])?$"

    private static let allCapsWordPattern = #"(^|[^\p{L}])(\p{Lu}{2,})(?=$|[^\p{L}])"#
    private static let mixedCaseWordPattern = #"(^|[^\p{L}\p{N}])(\p{L}{2,})(?=$|[^\p{L}\p{N}])"#
    private static let romanNumeralWordPattern = #"^[IVXLC]{2,5}$"#

    /// Replaces Cyrillic/IPA lookalike homoglyphs with standard Latin equivalents
    /// so TTS engines do not split syllables or spell out words letter-by-letter.
    public static func sanitizeHomoglyphs(_ text: String) -> String {
        guard !text.isEmpty else { return text }
        var changed = false
        var out = String.UnicodeScalarView()
        out.reserveCapacity(text.unicodeScalars.count)
        for ch in text {
            if let mapped = homoglyphMap[ch] {
                changed = true
                for s in mapped.unicodeScalars { out.append(s) }
            } else {
                for s in ch.unicodeScalars { out.append(s) }
            }
        }
        return changed ? String(out) : text
    }

    public static func isValidVietnameseSyllable(_ rawLowered: String) -> Bool {
        let nfc = rawLowered.precomposedStringWithCanonicalMapping
        return nfc.range(of: vietnameseSyllablePattern, options: .regularExpression) != nil
    }

    /// Converts a valid Roman numeral (1...399) into an integer.
    public static func romanToInt(_ roman: String) -> Int? {
        let upper = roman.uppercased()
        guard !upper.isEmpty,
              upper.allSatisfy({ romanMap[$0] != nil }) else {
            return nil
        }

        var total = 0
        var prev = 0
        for ch in upper.reversed() {
            guard let val = romanMap[ch] else { return nil }
            if val < prev {
                total -= val
            } else {
                total += val
                prev = val
            }
        }
        return (total > 0 && total <= 399) ? total : nil
    }

    /// Cleans a single paragraph of web-novel artifacts while keeping dialogue quotes
    /// and compound hyphens intact for natural Vietnamese narration.
    public static func normalizeParagraph(_ rawParagraph: String) -> String {
        // Normalize Unicode (compose Vietnamese diacritics, unify full-width/CJK
        // compatibility characters) and strip zero-width/invisible formatting chars.
        var text = sanitizeHomoglyphs(
            normalizeInvisibleCharactersAndSpaces(
                rawParagraph.precomposedStringWithCompatibilityMapping
            )
        )

        // Normalize CJK / full-width punctuation that appears in translated web novels
        text = text.replacingOccurrences(of: "、", with: ", ")
        text = text.replacingOccurrences(of: "，", with: ", ")
        text = text.replacingOccurrences(of: "。", with: ". ")
        text = text.replacingOccurrences(of: "！", with: "! ")
        text = text.replacingOccurrences(of: "？", with: "? ")
        text = text.replacingOccurrences(of: "：", with: ": ")
        text = text.replacingOccurrences(of: "；", with: "; ")
        text = text.replacingOccurrences(of: "（", with: "(")
        text = text.replacingOccurrences(of: "）", with: ")")
        text = text.replacingOccurrences(of: "～", with: " ")

        // Strip decorative dividers & markdown wrappers that sound robotic when spoken
        text = replacingRegex(#"[*_`~]{2,}"#, in: text, with: " ")
        text = replacingRegex(#"^[=\-*~_#•·♦◆★☆]{3,}$"#, in: text, with: " ")
        text = replacingRegex(#"[【】《》〈〉]"#, in: text, with: ", ")
        text = replacingRegex(#"[\[\]()]"#, in: text, with: ", ")

        // Normalize dialogue quotation marks into standard double quotes so TTS preserves
        // conversational character inflection vs calm narration
        text = replacingRegex(#"[“”«»「」『』]"#, in: text, with: "\"")
        text = replacingRegex(#"\"\s*([^\"\n]+?)\s*\""#, in: text, with: "\"$1\"")

        // Convert Roman numerals following Vietnamese section/cultivation words (Chương IV -> Chương 4)
        text = replacingRegex(
            #"(^|[^\p{L}\p{N}])(Chương|Hồi|Quyển|Tập|Phần|Đệ|Thiên|Mục|Tầng|Cấp|Bậc|Kỳ|Cảnh)\s+([IVXLC]{1,7})(?=$|[^\p{L}\p{N}])"#,
            in: text,
            options: [.caseInsensitive]
        ) { fullMatch, groups in
            guard groups.count >= 3, let num = romanToInt(groups[2]) else {
                return fullMatch
            }
            return "\(groups[0])\(groups[1]) \(num)"
        }

        // Expand common Vietnamese abbreviations & units for natural speech
        text = replacingRegex(#"\bTP\.?\s*HCM\b"#, in: text, options: [.caseInsensitive], with: "Thành phố Hồ Chí Minh")
        text = replacingRegex(#"\bTPHCM\b"#, in: text, options: [.caseInsensitive], with: "Thành phố Hồ Chí Minh")
        text = replacingRegex(#"\bTP\.\s*"#, in: text, options: [.caseInsensitive], with: "Thành phố ")
        text = replacingRegex(#"\bPGS\.?\s*TS\.?\b"#, in: text, options: [.caseInsensitive], with: "Phó giáo sư Tiến sĩ")
        text = replacingRegex(#"\bGS\.?\s*TS\.?\b"#, in: text, options: [.caseInsensitive], with: "Giáo sư Tiến sĩ")
        text = replacingRegex(#"\bTh\.?\s*S\.?\b"#, in: text, options: [.caseInsensitive], with: "Thạc sĩ")
        text = replacingRegex(#"\bTS(?:\.\s*|\s+|(?=$|[^\p{L}\p{N}]))"#, in: text, options: [.caseInsensitive], with: "Tiến sĩ ")
        text = replacingRegex(#"\bGS(?:\.\s*|\s+|(?=$|[^\p{L}\p{N}]))"#, in: text, options: [.caseInsensitive], with: "Giáo sư ")
        text = replacingRegex(#"\bBS(?:\.\s*|\s+|(?=$|[^\p{L}\p{N}]))"#, in: text, options: [.caseInsensitive], with: "Bác sĩ ")
        text = replacingRegex(#"\bKS(?:\.\s*|\s+|(?=$|[^\p{L}\p{N}]))"#, in: text, options: [.caseInsensitive], with: "Kỹ sư ")
        text = replacingRegex(#"\bNXB\b"#, in: text, options: [.caseInsensitive], with: "Nhà xuất bản")
        text = replacingRegex(#"\bUBND\b"#, in: text, options: [.caseInsensitive], with: "Ủy ban nhân dân")
        text = replacingRegex(#"\bSĐT\b"#, in: text, options: [.caseInsensitive], with: "số điện thoại")
        text = replacingRegex(#"\bv\.\s*v\.?(?=$|[^\p{L}])"#, in: text, options: [.caseInsensitive], with: "vân vân")
        text = replacingRegex(#"\bVD\s*:\s*"#, in: text, options: [.caseInsensitive], with: "Ví dụ: ")
        text = replacingRegex(#"\b(?:ngày\s+)?(\d{1,2})/(\d{1,2})/(\d{4})\b"#, in: text, options: [.caseInsensitive], with: "ngày $1 tháng $2 năm $3")
        text = replacingRegex(#"\b(\d{1,2})[hg](\d{1,2})\b"#, in: text, options: [.caseInsensitive], with: "$1 giờ $2 ")
        text = replacingRegex(#"\b(\d{1,2})h\b"#, in: text, options: [.caseInsensitive], with: "$1 giờ ")
        text = replacingRegex(#"(\d+(?:[.,]\d+)?)\s*%\s*"#, in: text, with: "$1 phần trăm ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*°\s*C\s*"#, in: text, options: [.caseInsensitive], with: "$1 độ C ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*km\s*/\s*h\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 ki-lô-mét trên giờ ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*km\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 ki-lô-mét ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*cm\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 xăng-ti-mét ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*mm\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 mi-li-mét ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*kg\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 ki-lô-gam ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*mg\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 mi-li-gam ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*ml\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 mi-li-lít ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*m2\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 mét vuông ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*m\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 mét ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*(?:VNĐ|VND|₫|đ)(?=$|[^\p{L}])\s*"#, in: text, options: [.caseInsensitive], with: "$1 đồng ")
        text = replacingRegex(#"\b(\d+(?:[.,]\d+)?)\s*USD\b\s*"#, in: text, options: [.caseInsensitive], with: "$1 đô la Mỹ ")
        text = replacingRegex(#"(?<![\p{L}\d-])(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)(?!\s*[-–—]\s*\d|[\p{L}\d])"#, in: text, with: "$1 đến $2")
        text = replacingRegex(#"(?<=\p{L})\s*/\s*(?=\p{L})"#, in: text, with: ", ")
        text = replacingRegex(#"\s*&\s*"#, in: text, with: " và ")
        text = replacingRegex(#"\s*≈\s*"#, in: text, with: " xấp xỉ ")
        text = replacingRegex(#"\s*±\s*"#, in: text, with: " cộng trừ ")
        text = replacingRegex(#"\s*≥\s*"#, in: text, with: " lớn hơn hoặc bằng ")
        text = replacingRegex(#"\s*≤\s*"#, in: text, with: " nhỏ hơn hoặc bằng ")
        text = replacingRegex(#"\s*×\s*"#, in: text, with: " nhân ")
        text = replacingRegex(#"\s*÷\s*"#, in: text, with: " chia ")

        // Strip leading dialogue dashes cleanly before converting mid-sentence dashes
        text = replacingRegex(#"^\s*[-–—]+\s+"#, in: text, with: "")

        // Smooth dramatic dashes and ellipses into natural breath pauses (~0.3s comma beat)
        // while keeping ASCII hyphens intact in compound words (e.g. Hán-Việt) and headings
        text = replacingRegex(#"\s*[—–]\s*"#, in: text, with: ", ")
        text = replacingRegex(#"\.{3,}|…+"#, in: text, with: "… ")
        text = replacingRegex(#"!{2,}"#, in: text, with: "!")
        text = replacingRegex(#"\?{2,}"#, in: text, with: "?")
        text = replacingRegex(#"[!?]{2,}"#, in: text, with: "!")

        // Clean colliding commas around terminal punctuation or colons
        text = replacingRegex(#"([.!?…:])\s*,+"#, in: text, with: "$1")
        text = replacingRegex(#",+\s*([.!?…])"#, in: text, with: "$1")
        text = replacingRegex(#",\s*,+"#, in: text, with: ", ")
        text = replacingRegex(#"\s+([,.;:!?…])"#, in: text, with: "$1")
        text = replacingRegex(#":(?=[^\s\d])"#, in: text, with: ": ")
        text = replacingRegex(#"[ \t]+"#, in: text, with: " ")
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)

        // Strip leading stray punctuation and dangling trailing commas
        text = replacingRegex(#"^[,;:\-–—]+\s*"#, in: text, with: "")
        text = replacingRegex(#",+\s*$"#, in: text, with: "")
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)

        // Lowercase ALL-CAPS & sticky-Shift mixed-case Vietnamese words so TTS doesn't spell them letter-by-letter
        text = normalizeAllCapsVietnamese(text)
        text = normalizeMixedCaseVietnamese(text)
        return text.precomposedStringWithCanonicalMapping
    }

    /// Normalizes a full multi-paragraph string for TTS playback while preserving
    /// paragraph boundaries (`\n\n`) for natural breath pauses.
    public static func normalizeVietnameseForTTS(_ raw: String) -> String {
        guard !raw.isEmpty else { return "" }

        let cleaned = stripInvalidXmlControlChars(raw)
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")

        let paragraphs = cleaned
            .components(separatedBy: "\n")
            .map { normalizeParagraph($0) }
            .filter { !$0.isEmpty }

        if paragraphs.isEmpty { return "" }
        if paragraphs.count == 1 { return paragraphs[0] }

        let terminalCharacters: Set<Character> = [".", "!", "?", "…", "\"", ":"]
        let separator = paragraphs.joined(separator: "\n\n")
        _ = separator
        return paragraphs
            .map { paragraph in
                if let last = paragraph.last, terminalCharacters.contains(last) {
                    return paragraph
                }
                return "\(paragraph)."
            }
            .joined(separator: "\n\n")
    }

    /// Prepares already-normalized Vietnamese prose specifically for TikTok Neural TTS
    /// (`vi_female_huong`, `BV074_streaming`, `BV560_streaming`, `BV075_streaming`).
    /// Eliminates sporadic letter-by-letter spelling of capitalized words ("Trong" -> "tờ rờ o nờ gi")
    /// without altering on-screen reader text or Gemini AI Studio voices.
    public static func prepareTextForTikTok(_ normalizedText: String) -> String {
        guard !normalizedText.isEmpty else { return "" }
        var text = replacingRegex(#"\"+"#, in: normalizedText, with: " ")
        text = replacingRegex(#"…+"#, in: text, with: ", ")
        text = replacingRegex(#"\s+-\s+"#, in: text, with: ", ")
        text = replacingRegex(#"(^|[^\p{L}])(\p{L}+)(?=$|[^\p{L}])"#, in: text) { fullMatch, groups in
            guard groups.count >= 2 else { return fullMatch }
            let prefix = groups[0]
            let word = groups[1]
            if preservedAcronyms.contains(word) { return fullMatch }
            return prefix + word.lowercased(with: Locale(identifier: "vi_VN"))
        }
        text = replacingRegex(#"\s+([,.;:!?])"#, in: text, with: "$1")
        text = replacingRegex(#",\s*,+"#, in: text, with: ", ")
        text = replacingRegex(#"([.!?])\s*,+"#, in: text, with: "$1")
        text = replacingRegex(#"[ \t]+"#, in: text, with: " ")
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Escapes ONLY `&`, `<`, `>` for XML 1.0 text nodes inside Edge SSML `<prosody>`.
    /// Raw double quotes (`"`) are intentionally preserved so dialogue inflections
    /// read cleanly without `&quot;` pre-quote audio glitches.
    public static func escapeEdgeSsmlText(_ text: String) -> String {
        stripInvalidXmlControlChars(text)
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
    }

    /// Escapes XML attribute values including quotes and apostrophes.
    public static func escapeXmlAttribute(_ value: String) -> String {
        stripInvalidXmlControlChars(value)
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "'", with: "&apos;")
    }

    /// Builds clean Microsoft Edge SSML with `volume="+0%"`, proper XML escaping of `&`, `<`, `>`,
    /// preserved raw dialogue quotes, and NO `<lang>` tag (which Edge rejects with close 1007).
    public static func buildEdgeSsml(
        text: String,
        voice: String,
        rateProsody: String,
        pitchProsody: String
    ) -> String {
        let voiceLocale = extractLocale(from: voice) ?? "en-US"
        let escapedVoice = escapeXmlAttribute(voice)
        let escapedPitch = escapeXmlAttribute(pitchProsody)
        let escapedRate = escapeXmlAttribute(rateProsody)
        let escapedBody = escapeEdgeSsmlText(text)
        return "<speak version=\"1.0\" xmlns=\"http://www.w3.org/2001/10/synthesis\" xmlns:mstts=\"https://www.w3.org/2001/mstts\" xml:lang=\"\(voiceLocale)\"><voice name=\"\(escapedVoice)\"><prosody pitch=\"\(escapedPitch)\" rate=\"\(escapedRate)\" volume=\"+0%\">\(escapedBody)</prosody></voice></speak>"
    }

    /// Formats playback speed (`0.75...2.5`) into Edge SSML prosody percentage string.
    public static func formatRateProsody(_ rate: Double) -> String {
        let clamped = rate.isFinite ? min(2.5, max(0.75, rate)) : 1.0
        let deltaPct = Int(((clamped - 1.0) * 100.0).rounded())
        return deltaPct >= 0 ? "+\(deltaPct)%" : "\(deltaPct)%"
    }

    /// Formats pitch offset (`-20...20` Hz) into Edge SSML prosody Hz string.
    public static func formatPitchProsody(_ pitch: Double) -> String {
        let clamped = pitch.isFinite ? Int(min(20.0, max(-20.0, pitch)).rounded()) : 0
        return clamped >= 0 ? "+\(clamped)Hz" : "\(clamped)Hz"
    }

    /// Splits Vietnamese text strictly by UTF-8 byte length (e.g. `<= 270` bytes for TikTok's
    /// 300-byte upstream limit) at natural sentence/clause/whitespace boundaries.
    public static func splitChunksByUtf8Bytes(_ text: String, maxBytes: Int) -> [String] {
        guard maxBytes > 0 else { return [] }
        let collapsed = replacingRegex(#"[ \t]+"#, in: text.replacingOccurrences(of: "\n", with: " "), with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !collapsed.isEmpty else { return [] }
        if collapsed.utf8.count <= maxBytes {
            return [collapsed]
        }

        var chunks: [String] = []
        var remaining = collapsed

        while !remaining.isEmpty {
            if remaining.utf8.count <= maxBytes {
                chunks.append(remaining)
                break
            }

            let prefixEnd = maxUtf8PrefixEndIndex(in: remaining, maxBytes: maxBytes)
            let window = String(remaining[..<prefixEnd])
            let windowLen = window.count
            let minBreak = Int(floor(Double(windowLen) * 0.35))
            var splitIndex: String.Index?

            // 1. Prefer sentence boundary (. ! ? …) followed by space
            if let sentenceEnd = lastRegexMatchEnd(#".*[.!?…][”\"»)'’\]]*\s+"#, in: window) {
                let candidateTrimmed = window[..<sentenceEnd].trimmingCharacters(in: .whitespacesAndNewlines)
                if candidateTrimmed.count >= minBreak {
                    splitIndex = remaining.index(remaining.startIndex, offsetBy: window[..<sentenceEnd].count)
                }
            }

            // 2. Next prefer clause punctuation (; : , — – -) followed by space
            if splitIndex == nil,
               let clauseEnd = lastRegexMatchEnd(#".*[;:,—–-]\s+"#, in: window) {
                let candidateTrimmed = window[..<clauseEnd].trimmingCharacters(in: .whitespacesAndNewlines)
                if candidateTrimmed.count >= minBreak {
                    splitIndex = remaining.index(remaining.startIndex, offsetBy: window[..<clauseEnd].count)
                }
            }

            // 3. Next prefer whitespace boundary (including right after prefixEnd if next char is space)
            if splitIndex == nil {
                if prefixEnd < remaining.endIndex, remaining[prefixEnd] == " " {
                    splitIndex = prefixEnd
                } else if let lastSpace = window.lastIndex(of: " ") {
                    let afterSpace = window.index(after: lastSpace)
                    let offset = window.distance(from: window.startIndex, to: afterSpace)
                    splitIndex = offset > 0 ? remaining.index(remaining.startIndex, offsetBy: offset) : prefixEnd
                } else {
                    splitIndex = prefixEnd
                }
            }

            let resolvedSplit = splitIndex ?? prefixEnd
            let head = String(remaining[..<resolvedSplit]).trimmingCharacters(in: .whitespacesAndNewlines)
            if !head.isEmpty {
                chunks.append(head)
            }
            remaining = String(remaining[resolvedSplit...]).trimmingCharacters(in: .whitespacesAndNewlines)
        }

        return chunks
    }

    /// Splits text into chunks <= `maxChars` characters at natural punctuation or word boundaries.
    public static func splitShortChunks(_ text: String, maxChars: Int) -> [String] {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, maxChars > 0 else { return [] }
        if trimmed.count <= maxChars { return [trimmed] }

        var chunks: [String] = []
        var remaining = trimmed

        while remaining.count > maxChars {
            let windowEnd = remaining.index(remaining.startIndex, offsetBy: min(remaining.count, maxChars + 1))
            let window = String(remaining[..<windowEnd])
            var splitOffset: Int?

            if let punctEnd = lastRegexMatchEnd(#".*[.!?…;:,—–-]\s+"#, in: window) {
                let trimmedCount = window[..<punctEnd].trimmingCharacters(in: .whitespacesAndNewlines).count
                if trimmedCount >= Int(floor(Double(maxChars) * 0.35)) {
                    splitOffset = window.distance(from: window.startIndex, to: punctEnd)
                }
            }

            if splitOffset == nil {
                if let lastSpace = window.lastIndex(of: " ") {
                    let afterSpace = window.index(after: lastSpace)
                    let offset = window.distance(from: window.startIndex, to: afterSpace)
                    splitOffset = offset > 0 ? offset : maxChars
                } else {
                    splitOffset = maxChars
                }
            }

            let splitIdx = remaining.index(remaining.startIndex, offsetBy: min(remaining.count, splitOffset ?? maxChars))
            let head = String(remaining[..<splitIdx]).trimmingCharacters(in: .whitespacesAndNewlines)
            if !head.isEmpty {
                chunks.append(head)
            }
            remaining = String(remaining[splitIdx...]).trimmingCharacters(in: .whitespacesAndNewlines)
        }

        if !remaining.isEmpty {
            chunks.append(remaining)
        }
        return chunks
    }

    // MARK: - Private Helpers

    /// Removes zero-width/bidi/soft-hyphen formatting characters and normalizes
    /// exotic Unicode spaces to plain ASCII spaces before TTS synthesis.
    private static func normalizeInvisibleCharactersAndSpaces(_ input: String) -> String {
        var output = String.UnicodeScalarView()
        output.reserveCapacity(input.unicodeScalars.count)
        for scalar in input.unicodeScalars {
            let value = scalar.value
            let isInvisible =
                value == 0x00AD || value == 0x034F || value == 0x061C || value == 0x180E ||
                (0x200B...0x200F).contains(value) ||
                (0x202A...0x202E).contains(value) ||
                (0x2060...0x2064).contains(value) ||
                (0x2066...0x206F).contains(value) ||
                (0xFE00...0xFE0F).contains(value) ||
                value == 0xFEFF
            if isInvisible { continue }

            let isUnicodeSpace =
                value == 0x00A0 ||
                (0x2000...0x200A).contains(value) ||
                value == 0x202F || value == 0x205F || value == 0x3000
            if isUnicodeSpace {
                output.append(" ")
            } else {
                output.append(scalar)
            }
        }
        return String(output)
    }

    /// Lowers ALL-CAPS Vietnamese words so neural TTS pronounces them as words
    /// instead of spelling out each letter (e.g. "LONG" -> "long", "PHẠM VI" -> "phạm vi").
    private static func normalizeAllCapsVietnamese(_ text: String) -> String {
        guard let regex = try? NSRegularExpression(pattern: allCapsWordPattern) else {
            return text
        }
        let nsText = text as NSString
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: nsText.length))
        guard !matches.isEmpty else { return text }

        let viLocale = Locale(identifier: "vi_VN")
        var shouldLower = matches.map { match -> Bool in
            let word = nsText.substring(with: match.range(at: 2))
            if preservedAcronyms.contains(word) { return false }
            if word.range(of: romanNumeralWordPattern, options: .regularExpression) != nil {
                return false
            }
            let lowered = word.lowercased(with: viLocale)
            return lowered.contains(where: { vietnameseLowercaseVowels.contains($0) })
        }

        // Also lowercase Roman-looking Vietnamese syllables (VI, LI, XI) next to ALL-CAPS VN words
        for i in 0..<matches.count {
            if shouldLower[i] { continue }
            let word = nsText.substring(with: matches[i].range(at: 2))
            if preservedAcronyms.contains(word) { continue }
            guard word.range(of: romanNumeralWordPattern, options: .regularExpression) != nil else {
                continue
            }
            let lowered = word.lowercased(with: viLocale)
            guard isValidVietnameseSyllable(lowered) else { continue }

            let wordRange = matches[i].range(at: 2)
            var adjacent = false
            if i > 0 && shouldLower[i - 1] {
                let prevEnd = matches[i - 1].range(at: 2).location + matches[i - 1].range(at: 2).length
                if wordRange.location >= prevEnd {
                    let gap = nsText.substring(with: NSRange(location: prevEnd, length: wordRange.location - prevEnd))
                    if gap.range(of: #"^[\s-]+$"#, options: .regularExpression) != nil {
                        adjacent = true
                    }
                }
            }
            if !adjacent && i + 1 < matches.count && shouldLower[i + 1] {
                let curEnd = wordRange.location + wordRange.length
                let nextStart = matches[i + 1].range(at: 2).location
                if nextStart >= curEnd {
                    let gap = nsText.substring(with: NSRange(location: curEnd, length: nextStart - curEnd))
                    if gap.range(of: #"^[\s-]+$"#, options: .regularExpression) != nil {
                        adjacent = true
                    }
                }
            }
            if adjacent { shouldLower[i] = true }
        }

        let mutable = NSMutableString(string: text)
        for i in (0..<matches.count).reversed() where shouldLower[i] {
            let wordRange = matches[i].range(at: 2)
            let lowered = nsText.substring(with: wordRange).lowercased(with: viLocale)
            mutable.replaceCharacters(in: wordRange, with: lowered)
        }
        return mutable as String
    }

    /// Lowers sticky-Shift erratic mixed-case Vietnamese words ("TRong" -> "trong")
    /// while preserving Title Case, ALL-CAPS acronyms, and known brand casing.
    private static func normalizeMixedCaseVietnamese(_ text: String) -> String {
        let viLocale = Locale(identifier: "vi_VN")
        return replacingRegex(mixedCaseWordPattern, in: text) { fullMatch, groups in
            guard groups.count >= 2 else { return fullMatch }
            let prefix = groups[0]
            let word = groups[1]
            if preservedBrandWords.contains(word) { return fullMatch }
            if preservedAcronyms.contains(word.uppercased()) { return fullMatch }

            let lowered = word.lowercased(with: viLocale)
            if word == lowered { return fullMatch }
            if word == word.uppercased(with: viLocale) { return fullMatch }

            if let first = lowered.first {
                let titleCased = String(first).uppercased(with: viLocale) + String(lowered.dropFirst())
                if word == titleCased { return fullMatch }
            }

            guard isValidVietnameseSyllable(lowered) else { return fullMatch }
            return prefix + lowered
        }
    }

    private static func stripInvalidXmlControlChars(_ input: String) -> String {
        String(input.unicodeScalars.filter { scalar in
            let v = scalar.value
            if v == 0x7F { return false }
            if v < 0x20 {
                return v == 0x09 || v == 0x0A || v == 0x0D
            }
            return true
        })
    }

    private static func extractLocale(from voice: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: #"\b[a-z]{2,}-[A-Z]{2}\b"#) else {
            return nil
        }
        let range = NSRange(voice.startIndex..<voice.endIndex, in: voice)
        guard let match = regex.firstMatch(in: voice, range: range),
              let swiftRange = Range(match.range, in: voice) else {
            return nil
        }
        return String(voice[swiftRange])
    }

    private static func maxUtf8PrefixEndIndex(in text: String, maxBytes: Int) -> String.Index {
        var byteCount = 0
        var lastValid = text.startIndex
        var idx = text.startIndex
        while idx < text.endIndex {
            let nextIdx = text.index(after: idx)
            let charBytes = text[idx..<nextIdx].utf8.count
            if byteCount + charBytes > maxBytes {
                break
            }
            byteCount += charBytes
            lastValid = nextIdx
            idx = nextIdx
        }
        if lastValid == text.startIndex && text.startIndex < text.endIndex {
            return text.index(after: text.startIndex)
        }
        return lastValid
    }

    private static func lastRegexMatchEnd(_ pattern: String, in text: String) -> String.Index? {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        guard let match = regex.firstMatch(in: text, range: range),
              let swiftRange = Range(match.range, in: text) else {
            return nil
        }
        return swiftRange.upperBound
    }

    private static func replacingRegex(
        _ pattern: String,
        in text: String,
        options: NSRegularExpression.Options = [],
        with template: String
    ) -> String {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else {
            return text
        }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return regex.stringByReplacingMatches(in: text, range: range, withTemplate: template)
    }

    private static func replacingRegex(
        _ pattern: String,
        in text: String,
        options: NSRegularExpression.Options = [],
        transform: (String, [String]) -> String
    ) -> String {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else {
            return text
        }
        let nsString = text as NSString
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: nsString.length))
        guard !matches.isEmpty else { return text }

        let mutable = NSMutableString(string: text)
        for match in matches.reversed() {
            let fullMatch = nsString.substring(with: match.range)
            var groups: [String] = []
            for idx in 1..<match.numberOfRanges {
                let groupRange = match.range(at: idx)
                if groupRange.location != NSNotFound {
                    groups.append(nsString.substring(with: groupRange))
                } else {
                    groups.append("")
                }
            }
            let replacement = transform(fullMatch, groups)
            mutable.replaceCharacters(in: match.range, with: replacement)
        }
        return mutable as String
    }
}
