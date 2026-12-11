import AVFoundation
import XCTest
@testable import MacThanh

final class AudioTTSTests: XCTestCase {

    // MARK: - VietnameseTextNormalizer

    func testRomanNumeralsAndAbbreviations() {
        let input = "Chương IV: Cuộc gặp ở TP.HCM của PGS.TS Minh v.v. — VD: Đệ XII."
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(input)

        XCTAssertTrue(normalized.contains("Chương 4:"), "Expected Chương IV -> Chương 4, got: \(normalized)")
        XCTAssertTrue(normalized.contains("Thành phố Hồ Chí Minh"))
        XCTAssertTrue(normalized.contains("Phó giáo sư Tiến sĩ"))
        XCTAssertTrue(normalized.contains("vân vân"))
        XCTAssertTrue(normalized.contains("Ví dụ:"))
        XCTAssertTrue(normalized.contains("Đệ 12"), "Expected Đệ XII -> Đệ 12, got: \(normalized)")
    }

    func testDialogueQuoteNormalizationAndCompoundHyphens() {
        let input = "— “Ngươi là người Hán-Việt?” 「Đúng vậy」"
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(input)

        XCTAssertFalse(normalized.hasPrefix("-"))
        XCTAssertFalse(normalized.hasPrefix("—"))
        XCTAssertTrue(normalized.contains("\"Ngươi là người Hán-Việt?\""))
        XCTAssertTrue(normalized.contains("\"Đúng vậy\""))
    }

    func testEdgeSsmlEscapingAndNoLangTag() {
        let ssml = VietnameseTextNormalizer.buildEdgeSsml(
            text: "A & B < C > D \"Ngươi nói gì?\"",
            voice: "en-US-EmmaMultilingualNeural",
            rateProsody: "+10%",
            pitchProsody: "+0Hz"
        )

        XCTAssertTrue(ssml.contains("A &amp; B &lt; C &gt; D \"Ngươi nói gì?\""))
        XCTAssertFalse(ssml.contains("&quot;Ngươi"), "Dialogue quotes inside SSML body must remain raw")
        XCTAssertFalse(ssml.contains("<lang"), "Edge WebSocket rejects <lang> with close 1007")
        XCTAssertTrue(ssml.contains("volume=\"+0%\""))
        XCTAssertTrue(ssml.contains("xml:lang=\"en-US\""))
    }

    func testSplitChunksByUtf8BytesRespectsLimit() {
        let prose = String(repeating: "Trời đất mênh mông, kiếm khí tung hoành khắp thiên hạ. ", count: 15)
        let chunks = VietnameseTextNormalizer.splitChunksByUtf8Bytes(prose, maxBytes: 270)

        XCTAssertGreaterThan(chunks.count, 1)
        for chunk in chunks {
            XCTAssertLessThanOrEqual(chunk.utf8.count, 270)
            XCTAssertFalse(chunk.isEmpty)
        }
    }

    // MARK: - VietnameseSentenceSplitter

    func testSentenceSplitterPreservesDecimalsAbbreviationsAndSpans() {
        let paragraphs = [
            "Phiên bản 2.0.1 tại TP.HCM hoạt động ổn định. Ngài TS. Nguyễn vừa đến!",
            "“Đi thôi!” Hắn quay người bước đi."
        ]

        let sentences = VietnameseSentenceSplitter.splitVietnameseSentences(paragraphs)
        XCTAssertEqual(sentences.count, 4)

        XCTAssertEqual(sentences[0].paragraphIndex, 0)
        XCTAssertTrue(sentences[0].text.contains("2.0.1"))
        XCTAssertTrue(sentences[0].text.contains("TP.HCM"))

        XCTAssertEqual(sentences[1].paragraphIndex, 0)
        XCTAssertTrue(sentences[1].text.contains("TS. Nguyễn"))

        XCTAssertEqual(sentences[2].paragraphIndex, 1)
        XCTAssertEqual(sentences[3].paragraphIndex, 1)

        // Verify TTSParagraphSpan integrity
        for sentence in sentences {
            let spans = sentence.paragraphSpans ?? []
            XCTAssertEqual(spans.count, 1)
            XCTAssertEqual(spans[0].paragraphIndex, sentence.paragraphIndex)
            XCTAssertEqual(spans[0].charOffset, 0)
            XCTAssertEqual(spans[0].charLength, sentence.text.count)
            XCTAssertGreaterThanOrEqual(spans[0].paragraphEndRatio, spans[0].paragraphStartRatio)
        }
    }

    func testGroupingAndReadingPositionResolution() {
        let paragraphs = [
            "Câu thứ nhất rất ngắn. Câu thứ hai cũng ngắn không kém.",
            "Đoạn hai bắt đầu ở đây."
        ]
        let raw = VietnameseSentenceSplitter.splitVietnameseSentences(paragraphs)
        let grouped = VietnameseSentenceSplitter.groupSentencesForProTTS(raw, maxChars: 780, firstChunkMaxChars: 220)

        XCTAssertEqual(grouped.count, 1)
        let spans = grouped[0].paragraphSpans ?? []
        XCTAssertEqual(spans.count, 2)
        XCTAssertEqual(spans[0].paragraphIndex, 0)
        XCTAssertEqual(spans[1].paragraphIndex, 1)

        let startPos = VietnameseSentenceSplitter.resolveReadingPosition(sentence: grouped[0], rawFrac: 0.0)
        XCTAssertEqual(startPos.paragraphIndex, 0)

        let endPos = VietnameseSentenceSplitter.resolveReadingPosition(sentence: grouped[0], rawFrac: 1.0)
        XCTAssertEqual(endPos.paragraphIndex, 1)
        XCTAssertEqual(endPos.localFrac, 1.0, accuracy: 0.001)
    }

    // MARK: - SleepTimerController

    func testSleepTimerTenSecondFadeOutAndCompletion() {
        let startMs: Int64 = 1_000_000
        let initial = SleepTimerController.startDurationTimer(minutes: 15, nowMs: startMs)
        XCTAssertEqual(initial.mode, .duration)
        XCTAssertEqual(initial.totalSeconds, 900)
        XCTAssertEqual(initial.volumeFactor, 1.0, accuracy: 0.0001)

        guard let endMs = initial.endTimestamp else {
            return XCTFail("Expected endTimestamp for duration timer")
        }

        // Before the 10-second fade window
        let midTick = SleepTimerController.tick(state: initial, nowMs: endMs - 30_000)
        XCTAssertFalse(midTick.shouldStop)
        XCTAssertFalse(midTick.state.isFadingOut)
        XCTAssertEqual(midTick.state.volumeFactor, 1.0, accuracy: 0.0001)
        XCTAssertEqual(midTick.state.remainingSeconds, 30)

        // Halfway through the 10-second fade window
        let fadeHalf = SleepTimerController.tick(state: initial, nowMs: endMs - 5_000)
        XCTAssertFalse(fadeHalf.shouldStop)
        XCTAssertTrue(fadeHalf.state.isFadingOut)
        XCTAssertEqual(fadeHalf.state.remainingSeconds, 5)
        XCTAssertEqual(fadeHalf.state.volumeFactor, 0.5, accuracy: 0.0001)

        // 1 second left
        let fadeNearEnd = SleepTimerController.tick(state: initial, nowMs: endMs - 1_000)
        XCTAssertFalse(fadeNearEnd.shouldStop)
        XCTAssertTrue(fadeNearEnd.state.isFadingOut)
        XCTAssertEqual(fadeNearEnd.state.remainingSeconds, 1)
        XCTAssertEqual(fadeNearEnd.state.volumeFactor, 0.1, accuracy: 0.0001)

        // Expired
        let expired = SleepTimerController.tick(state: initial, nowMs: endMs)
        XCTAssertTrue(expired.shouldStop)
        XCTAssertEqual(expired.state.mode, .off)
        XCTAssertEqual(expired.state.volumeFactor, 1.0, accuracy: 0.0001)
    }

    func testSleepTimerEndOfChapterMode() {
        let eoc = SleepTimerController.startEndOfChapterTimer()
        XCTAssertEqual(eoc.mode, .endOfChapter)
        XCTAssertTrue(SleepTimerController.shouldStopOnChapterEnd(eoc))
        XCTAssertFalse(SleepTimerController.shouldStopOnChapterEnd(.initial))
    }

    // MARK: - TTSDiskCache

    func testDiskCacheLRUEviction() async throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MacThanhCacheTests-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let cache = TTSDiskCache(maxBytes: 250, directoryURL: tempDir)
        let dataA = Data(repeating: 0xAA, count: 100)
        let dataB = Data(repeating: 0xBB, count: 100)
        let dataC = Data(repeating: 0xCC, count: 100)

        _ = try await cache.store(data: dataA, forKey: "keyA", format: .mp3)
        _ = try await cache.store(data: dataB, forKey: "keyB", format: .mp3)

        // Touch keyA so keyB becomes least-recently-used
        let hitA = await cache.cachedFileURL(forKey: "keyA", format: .mp3)
        XCTAssertNotNil(hitA)

        // Storing keyC (300 > 250) must evict keyB, keeping keyA and keyC
        _ = try await cache.store(data: dataC, forKey: "keyC", format: .mp3)

        let total = await cache.totalBytes()
        XCTAssertEqual(total, 200)

        let checkA = await cache.cachedFileURL(forKey: "keyA", format: .mp3)
        let checkB = await cache.cachedFileURL(forKey: "keyB", format: .mp3)
        let checkC = await cache.cachedFileURL(forKey: "keyC", format: .mp3)

        XCTAssertNotNil(checkA)
        XCTAssertNil(checkB)
        XCTAssertNotNil(checkC)

        try await cache.clearAll()
        let afterClear = await cache.totalBytes()
        XCTAssertEqual(afterClear, 0)
    }

    // MARK: - ProceduralAmbientEngine

    @MainActor
    func testAmbientVolumeClampingAndLoopCrossfadeInvariants() throws {
        XCTAssertEqual(ProceduralAmbientEngine.clampVolume(0.0), ProceduralAmbientEngine.minVolume)
        XCTAssertEqual(ProceduralAmbientEngine.clampVolume(1.0), ProceduralAmbientEngine.maxVolume)
        XCTAssertEqual(ProceduralAmbientEngine.clampVolume(0.22), 0.22, accuracy: 0.0001)

        let sampleRate = 44_100.0
        guard let rainBuffer = ProceduralAmbientEngine.makePinkBrownBuffer(
            sampleRate: sampleRate,
            durationSeconds: 1.0,
            brownWeight: 0.35
        ),
        let samples = rainBuffer.floatChannelData?[0] else {
            return XCTFail("Failed to synthesize pink/brown loop buffer")
        }

        let count = Int(rainBuffer.frameLength)
        let fadeCount = min(Int(floor(sampleRate * 0.15)), count / 4)
        XCTAssertGreaterThan(fadeCount, 0)

        // Crossfade invariant: head[i] == tail[i] across the entire crossfade window
        for i in 0..<fadeCount {
            XCTAssertEqual(samples[i], samples[count - fadeCount + i], accuracy: 0.0001)
            XCTAssertTrue(samples[i].isFinite)
            XCTAssertLessThanOrEqual(abs(samples[i]), 1.0)
        }

        // Verify fireplace crackle buffer also honors finite, bounded crossfade invariant
        let pair = ProceduralAmbientEngine.makeBuffers(for: .fireplace, sampleRate: sampleRate)
        guard let rumble = pair.primary,
              let crackle = pair.secondary,
              let crackleSamples = crackle.floatChannelData?[0] else {
            return XCTFail("Expected both rumble and crackle buffers for fireplace mode")
        }
        XCTAssertGreaterThan(rumble.frameLength, 0)
        let crackleCount = Int(crackle.frameLength)
        let crackleFade = min(Int(floor(sampleRate * 0.12)), crackleCount / 4)
        XCTAssertEqual(crackleSamples[0], crackleSamples[crackleCount - crackleFade], accuracy: 0.0001)
    }
}
