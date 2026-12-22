import Foundation

public struct ReadingPosition: Sendable, Equatable {
    public let paragraphIndex: Int
    /// Normalized vertical reading progress (`0...1`) inside `paragraphIndex`.
    public let localFrac: Double

    public init(paragraphIndex: Int, localFrac: Double) {
        self.paragraphIndex = paragraphIndex
        self.localFrac = localFrac
    }
}

public struct SwitchHeadSplitResult: Sendable, Equatable {
    public let chunks: [TTSSentence]
    public let headIndex: Int
    public let didSplit: Bool

    public init(chunks: [TTSSentence], headIndex: Int, didSplit: Bool) {
        self.chunks = chunks
        self.headIndex = headIndex
        self.didSplit = didSplit
    }
}

/// Splits Vietnamese prose paragraphs into TTS sentences while preserving punctuation,
/// closing quotes, abbreviations, numeric decimals, and accurate `TTSParagraphSpan` mappings.
public enum VietnameseSentenceSplitter: Sendable {
    public static let maxSentenceChars = 260

    private static let dotPlaceholder = "\u{E000}"
    private static let abbreviationPattern =
        #"(?:TP\.HCM|Tp\.HCM|TP\.|Tp\.|Th\.S|TS\.|PGS\.|GS\.|BS\.|KS\.|CN\.|Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|St\.|v\.v\.|etc\.|Q\.\d+|P\.\d+)"#

    // MARK: - Public API

    public static func splitVietnameseSentences(_ paragraphs: [String]) -> [TTSSentence] {
        var results: [TTSSentence] = []
        var globalIndex = 0

        for (pIdx, rawParagraph) in paragraphs.enumerated() {
            guard !rawParagraph.isEmpty else { continue }
            if ChapterImageMarker.isMarker(rawParagraph) { continue }
            let normalized = collapseWhitespace(rawParagraph).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !normalized.isEmpty else { continue }

            let protectedText = protectNonBreakingDots(normalized)
            let sentencePattern = #"[^.!?…]+(?:(?:\.{3}|[.!?…])+[”"»)'’\]]*)?|(?:\.{3}|[.!?…])+[”"»)'’\]]*"#
            let rawMatches = matchAll(sentencePattern, in: protectedText)
            let candidateParts = rawMatches.isEmpty ? [protectedText] : rawMatches

            var paragraphSentences: [String] = []
            for rawPart in candidateParts {
                let restored = restoreDots(rawPart).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !restored.isEmpty else { continue }

                // Merge stray closing punctuation back into the previous sentence
                if matchesEntirely(#"^[”"»)'’\].,!?…]+$"#, in: restored),
                   !paragraphSentences.isEmpty {
                    let lastIndex = paragraphSentences.count - 1
                    paragraphSentences[lastIndex] += restored
                    continue
                }

                let bounded = splitLongSentence(restored, maxChars: maxSentenceChars)
                for chunk in bounded {
                    let trimmed = chunk.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty {
                        paragraphSentences.append(trimmed)
                    }
                }
            }

            let totalParagraphChars = max(
                1,
                paragraphSentences.enumerated().reduce(0) { sum, entry in
                    sum + entry.element.count + (entry.offset > 0 ? 1 : 0)
                }
            )
            var charCursor = 0

            for (sIdx, sentenceText) in paragraphSentences.enumerated() {
                let startRatio = min(1.0, max(0.0, Double(charCursor) / Double(totalParagraphChars)))
                let endRatio: Double
                if sIdx == paragraphSentences.count - 1 {
                    endRatio = 1.0
                } else {
                    let rawEnd = Double(charCursor + sentenceText.count) / Double(totalParagraphChars)
                    endRatio = min(1.0, max(startRatio, rawEnd))
                }
                charCursor += sentenceText.count + 1

                let span = TTSParagraphSpan(
                    paragraphIndex: pIdx,
                    charOffset: 0,
                    charLength: sentenceText.count,
                    paragraphStartRatio: startRatio,
                    paragraphEndRatio: endRatio
                )

                results.append(
                    TTSSentence(
                        globalIndex: globalIndex,
                        paragraphIndex: pIdx,
                        endParagraphIndex: pIdx,
                        paragraphStartRatio: startRatio,
                        paragraphEndRatio: endRatio,
                        paragraphSpans: [span],
                        sentenceIndex: sIdx,
                        text: sentenceText
                    )
                )
                globalIndex += 1
            }
        }

        return results
    }

    /// Groups adjacent short sentences within the same paragraph into chunks up to `maxChars`,
    /// keeping the opening chunk capped at `firstChunkMaxChars` for fast time-to-first-audio.
    public static func groupSentencesForTTS(
        _ sentences: [TTSSentence],
        maxChars: Int = 260,
        firstChunkMaxChars: Int = 160
    ) -> [TTSSentence] {
        var grouped: [TTSSentence] = []
        let effectiveFirstLimit = firstChunkMaxChars > 0 ? min(maxChars, firstChunkMaxChars) : maxChars

        for sentence in sentences {
            let currentLimit = grouped.count == 1 ? effectiveFirstLimit : maxChars
            if let last = grouped.last,
               last.paragraphIndex == sentence.paragraphIndex,
               last.text.count + 1 + sentence.text.count <= currentLimit {
                var mutableLast = last
                appendSentenceToChunk(&mutableLast, incoming: sentence, separator: " ")
                grouped[grouped.count - 1] = mutableLast
            } else {
                grouped.append(cloneSentenceWithSpans(sentence))
            }
        }

        var sentenceCounters: [Int: Int] = [:]
        return grouped.enumerated().map { idx, item in
            let sIdx = sentenceCounters[item.paragraphIndex] ?? 0
            sentenceCounters[item.paragraphIndex] = sIdx + 1
            var copy = item
            copy.globalIndex = idx
            copy.sentenceIndex = sIdx
            return copy
        }
    }

    /// Groups adjacent sentences across short paragraph boundaries into larger chunks (~780 chars)
    /// for Gemini AI TTS, with a fast-start opening chunk (~220 chars).
    public static func groupSentencesForProTTS(
        _ sentences: [TTSSentence],
        maxChars: Int = 780,
        firstChunkMaxChars: Int = 220
    ) -> [TTSSentence] {
        var grouped: [TTSSentence] = []
        let effectiveFirstLimit = firstChunkMaxChars > 0 ? min(maxChars, firstChunkMaxChars) : maxChars

        for sentence in sentences {
            let currentLimit = grouped.count == 1 ? effectiveFirstLimit : maxChars
            if let last = grouped.last,
               last.text.count + 1 + sentence.text.count <= currentLimit {
                let lastPara = last.endParagraphIndex ?? last.paragraphIndex
                let separator = lastPara == sentence.paragraphIndex ? " " : "\n"
                var mutableLast = last
                appendSentenceToChunk(&mutableLast, incoming: sentence, separator: separator)
                grouped[grouped.count - 1] = mutableLast
            } else {
                grouped.append(cloneSentenceWithSpans(sentence))
            }
        }

        return grouped.enumerated().map { idx, item in
            var copy = item
            copy.globalIndex = idx
            copy.sentenceIndex = 0
            return copy
        }
    }

    /// Resolves the exact target paragraph and intra-paragraph fraction (`0...1`)
    /// corresponding to a normalized audio playback fraction (`0...1`) within a chunk.
    public static func resolveReadingPosition(
        sentence: TTSSentence,
        rawFrac: Double
    ) -> ReadingPosition {
        let frac = min(1.0, max(0.0, rawFrac.isFinite ? rawFrac : 0.0))
        if let spans = sentence.paragraphSpans, !spans.isEmpty {
            let totalChars = max(1, sentence.text.count)
            let targetChar = frac * Double(totalChars)

            for (idx, sp) in spans.enumerated() {
                let spEnd = sp.charOffset + sp.charLength
                if targetChar <= Double(spEnd) || idx == spans.count - 1 {
                    let withinSpan = min(
                        1.0,
                        max(0.0, (targetChar - Double(sp.charOffset)) / Double(max(1, sp.charLength)))
                    )
                    let localFrac = sp.paragraphStartRatio + (sp.paragraphEndRatio - sp.paragraphStartRatio) * withinSpan
                    return ReadingPosition(
                        paragraphIndex: sp.paragraphIndex,
                        localFrac: min(1.0, max(0.0, localFrac))
                    )
                }
            }
        }

        let startP = sentence.paragraphIndex
        let endP = sentence.endParagraphIndex ?? startP
        let startR = sentence.paragraphStartRatio ?? 0.0
        let endR = sentence.paragraphEndRatio ?? 1.0

        if endP <= startP {
            return ReadingPosition(
                paragraphIndex: startP,
                localFrac: min(1.0, max(0.0, startR + (endR - startR) * frac))
            )
        }

        let spanCount = endP - startP + 1
        let pos = frac * Double(spanCount)
        let offset = min(spanCount - 1, Int(floor(pos)))
        return ReadingPosition(
            paragraphIndex: startP + offset,
            localFrac: min(1.0, max(0.0, pos - Double(offset)))
        )
    }

    /// Splits a long target chunk (`> splitThreshold` chars) into a fast-start opening head
    /// (`<= maxHeadChars` at the first clean sentence/clause boundary) plus a trailing tail chunk.
    public static func splitSwitchHeadChunk(
        chunks: [TTSSentence],
        targetIndex: Int,
        maxHeadChars: Int = 150,
        splitThreshold: Int = 160
    ) -> SwitchHeadSplitResult {
        guard targetIndex >= 0, targetIndex < chunks.count else {
            return SwitchHeadSplitResult(chunks: chunks, headIndex: targetIndex, didSplit: false)
        }

        let target = chunks[targetIndex]
        guard target.text.count > splitThreshold else {
            return SwitchHeadSplitResult(chunks: chunks, headIndex: targetIndex, didSplit: false)
        }

        let text = target.text
        let protectedText = protectNonBreakingDots(text)
        let windowCount = min(protectedText.count, maxHeadChars + 1)
        let protectedWindowEnd = protectedText.index(protectedText.startIndex, offsetBy: windowCount)
        let protectedWindow = String(protectedText[..<protectedWindowEnd])

        var splitOffset = -1

        // 1. Prefer first natural sentence boundary within [35...maxHeadChars]
        if let sentenceEndRe = try? NSRegularExpression(pattern: #"[.!?…]+[”"»)'’\]]*(?:\s+|$)"#) {
            let nsWindow = protectedWindow as NSString
            let matches = sentenceEndRe.matches(in: protectedWindow, range: NSRange(location: 0, length: nsWindow.length))
            for match in matches {
                if let matchRange = Range(match.range, in: protectedWindow) {
                    let charPos = protectedWindow.distance(from: protectedWindow.startIndex, to: matchRange.upperBound)
                    if charPos >= 35 && charPos <= maxHeadChars {
                        splitOffset = charPos
                        break
                    }
                }
            }
        }

        // 2. Next prefer a paragraph newline boundary within [35...maxHeadChars]
        if splitOffset <= 0, let nlIndex = protectedWindow.firstIndex(of: "\n") {
            let nlPos = protectedWindow.distance(from: protectedWindow.startIndex, to: nlIndex)
            if nlPos >= 35 && nlPos <= maxHeadChars {
                splitOffset = nlPos + 1
            }
        }

        // 3. Next prefer a natural clause boundary (; : , — – -) within maxHeadChars
        if splitOffset <= 0,
           let clauseEnd = firstRegexMatchEnd(#".*[;:,—–-]\s+"#, in: protectedWindow) {
            let trimmedCount = protectedWindow[..<clauseEnd].trimmingCharacters(in: .whitespacesAndNewlines).count
            if trimmedCount >= 45 {
                splitOffset = protectedWindow.distance(from: protectedWindow.startIndex, to: clauseEnd)
            }
        }

        // 4. Fallback to last whitespace within maxHeadChars
        if splitOffset <= 0 {
            if let lastSpace = protectedWindow.lastIndex(of: " ") {
                let spacePos = protectedWindow.distance(from: protectedWindow.startIndex, to: lastSpace)
                splitOffset = spacePos >= 35 ? spacePos + 1 : maxHeadChars
            } else {
                splitOffset = maxHeadChars
            }
        }

        let safeOffset = min(text.count, max(1, splitOffset))
        let splitIdx = text.index(text.startIndex, offsetBy: safeOffset)
        let headRaw = String(text[..<splitIdx])
        let headLeadTrim = headRaw.count - trimStart(headRaw).count
        let headText = headRaw.trimmingCharacters(in: .whitespacesAndNewlines)

        let tailRaw = String(text[splitIdx...])
        let tailLeadTrim = tailRaw.count - trimStart(tailRaw).count
        let tailText = tailRaw.trimmingCharacters(in: .whitespacesAndNewlines)

        guard !headText.isEmpty, tailText.count >= 12 else {
            return SwitchHeadSplitResult(chunks: chunks, headIndex: targetIndex, didSplit: false)
        }

        let headStart = headLeadTrim
        let headEnd = headStart + headText.count
        let tailStart = safeOffset + tailLeadTrim
        let tailEnd = tailStart + tailText.count

        let headSpans = sliceParagraphSpans(source: target, sliceStart: headStart, sliceEnd: headEnd)
        let tailSpans = sliceParagraphSpans(source: target, sliceStart: tailStart, sliceEnd: tailEnd)

        let headChunk = TTSSentence(
            globalIndex: target.globalIndex,
            paragraphIndex: headSpans[0].paragraphIndex,
            endParagraphIndex: headSpans[headSpans.count - 1].paragraphIndex,
            paragraphStartRatio: headSpans[0].paragraphStartRatio,
            paragraphEndRatio: headSpans[headSpans.count - 1].paragraphEndRatio,
            paragraphSpans: headSpans,
            sentenceIndex: target.sentenceIndex,
            text: headText
        )

        let tailChunk = TTSSentence(
            globalIndex: target.globalIndex + 1,
            paragraphIndex: tailSpans[0].paragraphIndex,
            endParagraphIndex: tailSpans[tailSpans.count - 1].paragraphIndex,
            paragraphStartRatio: tailSpans[0].paragraphStartRatio,
            paragraphEndRatio: tailSpans[tailSpans.count - 1].paragraphEndRatio,
            paragraphSpans: tailSpans,
            sentenceIndex: target.sentenceIndex + 1,
            text: tailText
        )

        var merged: [TTSSentence] = []
        merged.reserveCapacity(chunks.count + 1)
        merged.append(contentsOf: chunks[..<targetIndex])
        merged.append(headChunk)
        merged.append(tailChunk)
        if targetIndex + 1 < chunks.count {
            merged.append(contentsOf: chunks[(targetIndex + 1)...])
        }

        var sentenceCounters: [Int: Int] = [:]
        let reindexed = merged.enumerated().map { idx, item -> TTSSentence in
            let sIdx = sentenceCounters[item.paragraphIndex] ?? 0
            sentenceCounters[item.paragraphIndex] = sIdx + 1
            var copy = item
            copy.globalIndex = idx
            copy.sentenceIndex = sIdx
            return copy
        }

        return SwitchHeadSplitResult(chunks: reindexed, headIndex: targetIndex, didSplit: true)
    }

    // MARK: - Private Helpers

    private static func protectNonBreakingDots(_ text: String) -> String {
        var out = text
        // Protect decimal/version numbers like 1.5, 2.0.1, 100.000
        out = replacingRegex(#"(?<=\d)\.(?=\d)"#, in: out, with: dotPlaceholder)
        // Protect abbreviations like TP.HCM, Th.S, TS., v.v.
        out = replacingRegex(abbreviationPattern, in: out, options: [.caseInsensitive]) { match in
            match.replacingOccurrences(of: ".", with: dotPlaceholder)
        }
        // Protect single-letter initials followed by dot and uppercase letter (e.g. N.V.A)
        out = replacingRegex(#"\b([A-ZÀ-Ỹ])\.(?=[A-ZÀ-Ỹ])"#, in: out, with: "$1\(dotPlaceholder)")
        return out
    }

    private static func restoreDots(_ text: String) -> String {
        text.replacingOccurrences(of: dotPlaceholder, with: ".")
    }

    private static func splitLongSentence(_ sentence: String, maxChars: Int) -> [String] {
        let trimmed = sentence.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        if trimmed.count <= maxChars { return [trimmed] }

        var chunks: [String] = []
        var remaining = trimmed

        while remaining.count > maxChars {
            let windowEnd = remaining.index(remaining.startIndex, offsetBy: min(remaining.count, maxChars + 1))
            let window = String(remaining[..<windowEnd])
            var splitOffset = -1

            if let clauseEnd = firstRegexMatchEnd(#".*[;:,—–-]\s+"#, in: window) {
                let trimmedLen = window[..<clauseEnd].trimmingCharacters(in: .whitespacesAndNewlines).count
                if trimmedLen >= Int(floor(Double(maxChars) * 0.3)) {
                    splitOffset = window.distance(from: window.startIndex, to: clauseEnd)
                }
            }

            if splitOffset <= 0 {
                if let lastSpace = window.lastIndex(of: " ") {
                    let afterSpace = window.index(after: lastSpace)
                    let pos = window.distance(from: window.startIndex, to: afterSpace)
                    splitOffset = pos > 0 ? pos : maxChars
                } else {
                    splitOffset = maxChars
                }
            }

            let splitIdx = remaining.index(remaining.startIndex, offsetBy: min(remaining.count, splitOffset))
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

    private static func normalizedSpans(for sentence: TTSSentence) -> [TTSParagraphSpan] {
        if let spans = sentence.paragraphSpans, !spans.isEmpty {
            return spans
        }
        return [
            TTSParagraphSpan(
                paragraphIndex: sentence.paragraphIndex,
                charOffset: 0,
                charLength: sentence.text.count,
                paragraphStartRatio: sentence.paragraphStartRatio ?? 0.0,
                paragraphEndRatio: sentence.paragraphEndRatio ?? 1.0
            )
        ]
    }

    private static func cloneSentenceWithSpans(_ sentence: TTSSentence) -> TTSSentence {
        let spans = normalizedSpans(for: sentence)
        let first = spans[0]
        let last = spans[spans.count - 1]
        return TTSSentence(
            globalIndex: sentence.globalIndex,
            paragraphIndex: first.paragraphIndex,
            endParagraphIndex: last.paragraphIndex,
            paragraphStartRatio: first.paragraphStartRatio,
            paragraphEndRatio: last.paragraphEndRatio,
            paragraphSpans: spans,
            sentenceIndex: sentence.sentenceIndex,
            text: sentence.text
        )
    }

    private static func appendSentenceToChunk(
        _ target: inout TTSSentence,
        incoming: TTSSentence,
        separator: String
    ) {
        var spans = normalizedSpans(for: target)
        let offsetDelta = target.text.count + separator.count
        target.text = "\(target.text)\(separator)\(incoming.text)"

        let incomingSpans = normalizedSpans(for: incoming)
        for sp in incomingSpans {
            let shiftedOffset = offsetDelta + sp.charOffset
            if let lastIdx = spans.indices.last,
               spans[lastIdx].paragraphIndex == sp.paragraphIndex {
                spans[lastIdx].charLength = shiftedOffset + sp.charLength - spans[lastIdx].charOffset
                spans[lastIdx].paragraphEndRatio = max(spans[lastIdx].paragraphEndRatio, sp.paragraphEndRatio)
            } else {
                spans.append(
                    TTSParagraphSpan(
                        paragraphIndex: sp.paragraphIndex,
                        charOffset: shiftedOffset,
                        charLength: sp.charLength,
                        paragraphStartRatio: sp.paragraphStartRatio,
                        paragraphEndRatio: sp.paragraphEndRatio
                    )
                )
            }
        }

        let first = spans[0]
        let last = spans[spans.count - 1]
        target.paragraphIndex = first.paragraphIndex
        target.endParagraphIndex = last.paragraphIndex
        target.paragraphStartRatio = first.paragraphStartRatio
        target.paragraphEndRatio = last.paragraphEndRatio
        target.paragraphSpans = spans
    }

    private static func sliceParagraphSpans(
        source: TTSSentence,
        sliceStart: Int,
        sliceEnd: Int
    ) -> [TTSParagraphSpan] {
        let baseSpans = normalizedSpans(for: source)
        var sliced: [TTSParagraphSpan] = []

        for sp in baseSpans {
            let spStart = sp.charOffset
            let spEnd = sp.charOffset + sp.charLength
            let ovStart = max(sliceStart, spStart)
            let ovEnd = min(sliceEnd, spEnd)
            guard ovEnd > ovStart else { continue }

            let spLen = max(1, sp.charLength)
            let ratioRange = sp.paragraphEndRatio - sp.paragraphStartRatio
            let subStartRatio = sp.paragraphStartRatio + ratioRange * (Double(ovStart - spStart) / Double(spLen))
            let subEndRatio = sp.paragraphStartRatio + ratioRange * (Double(ovEnd - spStart) / Double(spLen))

            sliced.append(
                TTSParagraphSpan(
                    paragraphIndex: sp.paragraphIndex,
                    charOffset: ovStart - sliceStart,
                    charLength: ovEnd - ovStart,
                    paragraphStartRatio: min(1.0, max(0.0, subStartRatio)),
                    paragraphEndRatio: min(1.0, max(0.0, subEndRatio))
                )
            )
        }

        if sliced.isEmpty {
            return [
                TTSParagraphSpan(
                    paragraphIndex: source.paragraphIndex,
                    charOffset: 0,
                    charLength: max(0, sliceEnd - sliceStart),
                    paragraphStartRatio: source.paragraphStartRatio ?? 0.0,
                    paragraphEndRatio: source.paragraphEndRatio ?? 1.0
                )
            ]
        }

        return sliced
    }

    private static func collapseWhitespace(_ text: String) -> String {
        replacingRegex(#"\s+"#, in: text, with: " ")
    }

    private static func trimStart(_ text: String) -> String {
        guard let firstNonWS = text.firstIndex(where: { !$0.isWhitespace && !$0.isNewline }) else {
            return ""
        }
        return String(text[firstNonWS...])
    }

    private static func matchAll(_ pattern: String, in text: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        let nsString = text as NSString
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: nsString.length))
        return matches.map { nsString.substring(with: $0.range) }
    }

    private static func matchesEntirely(_ pattern: String, in text: String) -> Bool {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return false }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return regex.firstMatch(in: text, range: range) != nil
    }

    private static func firstRegexMatchEnd(_ pattern: String, in text: String) -> String.Index? {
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
        transform: (String) -> String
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
            mutable.replaceCharacters(in: match.range, with: transform(fullMatch))
        }
        return mutable as String
    }
}
