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

    func testAllCapsVietnameseWordsAreLowercasedWithoutSpellingLetters() {
        XCTAssertEqual(
            VietnameseTextNormalizer.normalizeVietnameseForTTS("LONG"),
            "long"
        )

        let input = "THANH LONG XUẤT THẾ! Khách VIP và NPC đều kinh ngạc, KHÔNG thể tin! Chương IV: Hán-Việt."
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(input)

        XCTAssertTrue(normalized.contains("thanh long xuất thế!"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("không thể tin!"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("Chương 4: Hán-Việt"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("VIP"), "Acronyms must be preserved")
        XCTAssertTrue(normalized.contains("NPC"), "Acronyms must be preserved")
    }

    func testZeroWidthCharactersDatesTimesAndUnitsAreNormalized() {
        let input = "L\u{200B}ONG, ＴＨＡＮＨ LONG lúc 14h30 ngày 12/05/2026: tăng 25%, chạy 10km & nặng 60kg."
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(input)

        XCTAssertTrue(normalized.contains("long"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("thanh long"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("14 giờ 30"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("ngày 12 tháng 05 năm 2026"), "Got: \(normalized)")
        XCTAssertFalse(normalized.contains("ngày ngày"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("25 phần trăm"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("10 ki-lô-mét"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("60 ki-lô-gam"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("và"), "Got: \(normalized)")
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

    // MARK: - DualBusAudioEngine Format Conversion

    func testCanonicalBufferConversionFrom24kHzMonoWAV() throws {
        // 0.1s of 24 kHz mono PCM16 samples wrapped in a RIFF/WAV header
        let sampleCount = 2400
        let pcm = Data(repeating: 0x00, count: sampleCount * 2)
        let wavData = GeminiTTSProvider.wrapPCM16AsWAV(pcm, sampleRate: 24_000)

        let tempURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("macthanh-conv-\(UUID().uuidString).wav")
        defer { try? FileManager.default.removeItem(at: tempURL) }
        try wavData.write(to: tempURL, options: .atomic)

        let converted = try DualBusAudioEngine.convertAudioFileToCanonicalBuffer(at: tempURL)
        XCTAssertEqual(converted.format.sampleRate, DualBusAudioEngine.canonicalSampleRate, accuracy: 0.1)
        XCTAssertEqual(converted.format.channelCount, DualBusAudioEngine.canonicalChannelCount)
        XCTAssertGreaterThan(converted.frameLength, 0)
    }

    // MARK: - Provider Fallback Chain

    @MainActor
    func testFallbackChainFromTikTokToEdgeWhenPrimaryFails() async throws {
        let failingTikTok = MockTestTTSProvider(engine: .tiktok, shouldFail: true)
        let workingEdge = MockTestTTSProvider(engine: .edge, shouldFail: false)
        let workingGemini = MockTestTTSProvider(engine: .gemini, shouldFail: false)
        let voice = VietnameseNeuralVoices.voice(for: "tiktok-huong")

        let result = try await TTSPlaybackController.synthesizeWithFallbackChain(
            text: "Xin chào đạo hữu.",
            voice: voice,
            settings: .default,
            edge: workingEdge,
            tiktok: failingTikTok,
            gemini: workingGemini,
            localNeural: UnconfiguredLocalNeuralTTSProvider()
        )

        XCTAssertEqual(result.engine, .edge)
        XCTAssertNotNil(result.fallbackNotice)
        XCTAssertFalse(result.audioData.isEmpty)
    }

    @MainActor
    func testFallbackChainFromGeminiToNeuralWhenQuotaFails() async throws {
        let workingTikTok = MockTestTTSProvider(engine: .tiktok, shouldFail: false)
        let workingEdge = MockTestTTSProvider(engine: .edge, shouldFail: false)
        let failingGemini = MockTestTTSProvider(engine: .gemini, shouldFail: true)
        let voice = VietnameseNeuralVoices.voice(for: "pro-nu-bac-sang")

        let result = try await TTSPlaybackController.synthesizeWithFallbackChain(
            text: "Kiếm khí phá không.",
            voice: voice,
            settings: .default,
            edge: workingEdge,
            tiktok: workingTikTok,
            gemini: failingGemini,
            localNeural: UnconfiguredLocalNeuralTTSProvider()
        )

        XCTAssertEqual(result.engine, .tiktok)
        XCTAssertNotNil(result.fallbackNotice)
    }

    // MARK: - SleepTimer Volume Restoration Ordering

    @MainActor
    func testSleepTimerRestoresVolumeAfterExpiryCallback() {
        var events: [String] = []
        let controller = SleepTimerController(
            onVolumeFactorChanged: { factor in
                events.append(String(format: "vol:%.2f", factor))
            },
            onTimerExpired: {
                events.append("expired")
            }
        )

        let startMs: Int64 = 10_000
        controller.startDuration(minutes: 1, nowMs: startMs)
        let endMs = startMs + 60_000

        // Fade down to 50% at 5s remaining
        XCTAssertFalse(controller.refresh(nowMs: endMs - 5_000))
        XCTAssertEqual(controller.state.volumeFactor, 0.5, accuracy: 0.001)

        // Expire: must fire onTimerExpired BEFORE restoring volume to 1.00
        XCTAssertTrue(controller.refresh(nowMs: endMs))
        XCTAssertEqual(controller.state.mode, .off)
        XCTAssertEqual(controller.state.volumeFactor, 1.0, accuracy: 0.001)

        guard let expiredIdx = events.firstIndex(of: "expired"),
              let restoreIdx = events.lastIndex(of: "vol:1.00") else {
            return XCTFail("Expected both expired and vol:1.00 events, got \(events)")
        }
        XCTAssertLessThan(expiredIdx, restoreIdx, "Pause/expired must occur before restoring volume to 1.0")
    }

    // MARK: - TikTok Parallel Ordering & Endpoint Parity

    func testTikTokUsesOttsyPrimaryAndPreservesParallelChunkOrder() async throws {
        XCTAssertEqual(
            TikTokTTSProvider.defaultUpstreamEndpoint.absoluteString,
            "https://ottsy.weilbyte.dev/api/generation"
        )
        XCTAssertEqual(
            TikTokTTSProvider.mirrorFallbackEndpoint.absoluteString,
            "https://tiktok-tts.weilnet.workers.dev/api/generation"
        )

        AudioMockURLProtocol.reset()
        AudioMockURLProtocol.setHandler { request in
            let urlStr = request.url?.absoluteString ?? ""
            XCTAssertTrue(urlStr.contains("ottsy.weilbyte.dev"))

            let bodyData = AudioMockURLProtocol.readBody(from: request)
            let json = (try? JSONSerialization.jsonObject(with: bodyData) as? [String: Any]) ?? [:]
            let chunkText = (json["text"] as? String) ?? ""
            let loweredChunkText = chunkText.lowercased()

            // Simulate chunk 1 returning faster than chunk 0 to prove index-ordered reassembly
            // (compare case-insensitively because TTS normalization lowercases ALL-CAPS words)
            let payloadBytes: Data
            if loweredChunkText.contains("doan_mot") {
                Thread.sleep(forTimeInterval: 0.04)
                payloadBytes = Data([0x11, 0x11])
            } else if loweredChunkText.contains("doan_hai") {
                payloadBytes = Data([0x22, 0x22])
            } else {
                payloadBytes = Data([0x33, 0x33])
            }

            let responseJSON = ["success": true, "data": payloadBytes.base64EncodedString()] as [String: Any]
            let data = try JSONSerialization.data(withJSONObject: responseJSON)
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (resp, data)
        }

        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AudioMockURLProtocol.self]
        let session = URLSession(configuration: config)
        let provider = TikTokTTSProvider(urlSession: session)

        // Construct text > 270 UTF-8 bytes so it splits into >= 2 chunks
        let longText = "DOAN_MOT " + String(repeating: "Kiếm khí tung hoành khắp bốn phương trời đất. ", count: 5)
            + "DOAN_HAI " + String(repeating: "Thiên địa huyền hoàng vũ trụ hồng hoang. ", count: 3)
        let voice = VietnameseNeuralVoices.voice(for: "tiktok-huong")
        let result = try await provider.synthesize(text: longText, voice: voice, settings: .default)

        XCTAssertEqual(result.engine, .tiktok)
        XCTAssertTrue(result.audioData.starts(with: Data([0x11, 0x11])), "First chunk must remain first despite slower response")
        XCTAssertTrue(result.audioData.count >= 4)
    }

    // MARK: - Studio EQ, TimePitch Overlap/Bypass & PCM Micro-Fade

    @MainActor
    func testDualBusStudioEQTimePitchAndMicroFade() throws {
        let engine = DualBusAudioEngine(studioEQEnabled: true)
        XCTAssertEqual(engine.timePitchOverlap, 24.0, accuracy: 0.01)
        XCTAssertFalse(engine.isStudioEQBypassed)
        XCTAssertEqual(engine.studioEQUnit.bands.count, 3)
        XCTAssertEqual(engine.studioEQUnit.bands[0].frequency, 85.0, accuracy: 0.1)
        XCTAssertEqual(engine.studioEQUnit.bands[1].frequency, 2800.0, accuracy: 0.1)
        XCTAssertEqual(engine.studioEQUnit.bands[1].gain, 1.8, accuracy: 0.05)
        XCTAssertEqual(engine.studioEQUnit.bands[2].frequency, 7500.0, accuracy: 0.1)
        XCTAssertEqual(engine.studioEQUnit.bands[2].gain, -1.5, accuracy: 0.05)

        engine.setStudioEQEnabled(false)
        XCTAssertTrue(engine.isStudioEQBypassed)
        engine.setStudioEQEnabled(true)
        XCTAssertFalse(engine.isStudioEQBypassed)

        // 1.0x / 0 Hz must bypass AVAudioUnitTimePitch bit-exactly
        engine.applyTimePitch(rate: 1.0, pitch: 0.0, applyClientSideRate: true)
        XCTAssertTrue(engine.isTimePitchBypassed)

        // 1.05x must engage AVAudioUnitTimePitch
        engine.applyTimePitch(rate: 1.05, pitch: 0.0, applyClientSideRate: true)
        XCTAssertFalse(engine.isTimePitchBypassed)

        // Cosine micro-fade must zero out start & end samples while preserving interior signal
        let format = DualBusAudioEngine.makeCanonicalSpeechFormat()
        let frameCount: AVAudioFrameCount = 4410 // 100ms at 44.1 kHz
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCount),
              let channels = buffer.floatChannelData else {
            return XCTFail("Failed to allocate PCM buffer")
        }
        buffer.frameLength = frameCount
        for ch in 0..<Int(format.channelCount) {
            for i in 0..<Int(frameCount) {
                channels[ch][i] = 0.75
            }
        }

        DualBusAudioEngine.applyCosineMicroFade(to: buffer, fadeDurationSeconds: 0.012)
        XCTAssertEqual(channels[0][0], 0.0, accuracy: 0.0001)
        XCTAssertEqual(channels[1][0], 0.0, accuracy: 0.0001)
        XCTAssertEqual(channels[0][Int(frameCount) - 1], 0.0, accuracy: 0.0001)
        XCTAssertEqual(channels[1][Int(frameCount) - 1], 0.0, accuracy: 0.0001)
        XCTAssertEqual(channels[0][Int(frameCount) / 2], 0.75, accuracy: 0.0001)
    }

    @MainActor
    func testEmergencyGoogleTranslateFallbackDoesNotPersistLongTermCache() async throws {
        let failingTikTok = MockTestTTSProvider(engine: .tiktok, shouldFail: true)
        let failingEdge = MockTestTTSProvider(engine: .edge, shouldFail: true)
        let failingGemini = MockTestTTSProvider(engine: .gemini, shouldFail: true)
        let gtx = MockTestTTSProvider(engine: .tiktok, shouldFail: false)
        let voice = VietnameseNeuralVoices.voice(for: "tiktok-huong")

        let envelope = try await TTSPlaybackController.synthesizeEnvelopeWithFallbackChain(
            text: "Xin chào.",
            voice: voice,
            settings: .default,
            edge: failingEdge,
            tiktok: failingTikTok,
            gemini: failingGemini,
            googleTranslate: gtx,
            localNeural: UnconfiguredLocalNeuralTTSProvider()
        )

        XCTAssertEqual(envelope.engineLabel, "Google Dịch (Dự phòng)")
        XCTAssertFalse(envelope.shouldPersistCache)
    }

    // MARK: - OfflineAudioVault & OfflineVoicePackManager

    func testOfflineAudioVaultStoreLookupSummariesAndDeletion() async throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MacThanhOfflineVaultTests-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let vault = OfflineAudioVault(baseDirectoryURL: tempDir)
        let sampleA = Data(repeating: 0xAA, count: 128)
        let sampleB = Data(repeating: 0xBB, count: 256)
        let sampleC = Data(repeating: 0xCC, count: 64)

        _ = try await vault.store(
            data: sampleA,
            novelId: "novel-1",
            chapterIndex: 1,
            sentenceIndex: 0,
            voiceId: "tiktok-huong",
            fileExtension: "mp3"
        )
        _ = try await vault.store(
            data: sampleB,
            novelId: "novel-1",
            chapterIndex: 3,
            sentenceIndex: 2,
            voiceId: "tiktok-huong",
            fileExtension: "mp3"
        )
        _ = try await vault.store(
            data: sampleC,
            novelId: "novel-2",
            chapterIndex: 1,
            sentenceIndex: 0,
            voiceId: "edge-emma",
            fileExtension: "wav"
        )

        let hit = await vault.cachedFileURL(
            novelId: "novel-1",
            chapterIndex: 3,
            sentenceIndex: 2,
            voiceId: "tiktok-huong"
        )
        XCTAssertNotNil(hit)
        let miss = await vault.cachedFileURL(
            novelId: "novel-1",
            chapterIndex: 3,
            sentenceIndex: 2,
            voiceId: "tiktok-bv560"
        )
        XCTAssertNil(miss)

        let indices = await vault.downloadedChapterIndices(for: "novel-1")
        XCTAssertEqual(indices, Set([1, 3]))

        let novel1Bytes = await vault.totalBytes(for: "novel-1")
        XCTAssertEqual(novel1Bytes, 384)

        let summaries = await vault.storageSummaries()
        XCTAssertEqual(summaries.count, 2)
        XCTAssertEqual(summaries[0].novelId, "novel-1")
        XCTAssertEqual(summaries[0].fileCount, 2)
        XCTAssertEqual(summaries[0].bytes, 384)

        try await vault.deleteOfflineAudio(for: "novel-1")
        let afterDeleteNovel1 = await vault.totalBytes(for: "novel-1")
        XCTAssertEqual(afterDeleteNovel1, 0)
        let remainingSummaries = await vault.storageSummaries()
        XCTAssertEqual(remainingSummaries.count, 1)
        XCTAssertEqual(remainingSummaries[0].novelId, "novel-2")

        try await vault.deleteAll()
        let emptySummaries = await vault.storageSummaries()
        XCTAssertTrue(emptySummaries.isEmpty)
    }

    @MainActor
    func testOfflineVoicePackManagerCatalogAndSystemVoiceDetection() {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("MacThanhOfflineVoicesTests-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let manager = OfflineVoicePackManager(baseDirectoryURL: tempDir)
        XCTAssertEqual(manager.packs.count, 2)
        XCTAssertEqual(manager.packs.map(\.id), ["vi_VN-vais1000-medium", "vi_VN-25hours_single-low"])
        XCTAssertTrue(manager.packs.allSatisfy { !$0.isInstalled })
        XCTAssertEqual(manager.totalInstalledBytes, 0)

        manager.refreshSystemVoices()
        XCTAssertFalse(manager.bestSystemVoiceName.isEmpty)
        XCTAssertTrue(OfflineVoiceQualityTier.allCases.contains(manager.systemQualityTier))

        // Verify tier mapping & ranking invariants
        XCTAssertGreaterThan(
            OfflineVoicePackManager.qualityRank(.premium),
            OfflineVoicePackManager.qualityRank(.enhanced)
        )
        XCTAssertGreaterThan(
            OfflineVoicePackManager.qualityRank(.enhanced),
            OfflineVoicePackManager.qualityRank(.default)
        )
        XCTAssertEqual(OfflineVoicePackManager.qualityTier(for: []), .unavailable)
    }

    // MARK: - DualBusAudioEngine Session Resilience & Volume Clamping

    @MainActor
    func testDualBusAudioEngineSessionResilienceAndVolumeClamping() throws {
        let ambient = ProceduralAmbientEngine()
        let engine = DualBusAudioEngine(ambient: ambient, studioEQEnabled: true)

        // Volume clamping invariants
        XCTAssertEqual(DualBusAudioEngine.clampMasterVolume(-0.5), 0.0, accuracy: 0.0001)
        XCTAssertEqual(DualBusAudioEngine.clampMasterVolume(2.0), 1.0, accuracy: 0.0001)
        XCTAssertEqual(DualBusAudioEngine.clampMasterVolume(.nan), 1.0, accuracy: 0.0001)
        XCTAssertEqual(DualBusAudioEngine.clampMasterVolume(0.42), 0.42, accuracy: 0.0001)

        engine.setMasterOutputVolume(0.35)
        XCTAssertEqual(engine.currentMasterVolume, 0.35, accuracy: 0.0001)
        engine.setMasterOutputVolume(1.5)
        XCTAssertEqual(engine.currentMasterVolume, 1.0, accuracy: 0.0001)

        // Rate bypass at 1.0x vs active at 1.25x and server-side rate bypass
        engine.applyTimePitch(rate: 1.0, pitch: 0.0, applyClientSideRate: true)
        XCTAssertTrue(engine.isTimePitchBypassed)
        engine.applyTimePitch(rate: 1.25, pitch: 0.0, applyClientSideRate: true)
        XCTAssertFalse(engine.isTimePitchBypassed)
        engine.applyTimePitch(rate: 1.5, pitch: 5.0, applyClientSideRate: false)
        XCTAssertTrue(engine.isTimePitchBypassed)

        // Configure AVAudioSession without illegal .playback options (must not throw OSStatus -50)
        XCTAssertNoThrow(try engine.configureAudioSession())
        // Exercise self-healing engine start path (tolerant of headless CI VMs without audio HAL)
        _ = try? engine.ensureEngineRunning()

        // Pause/stop idempotency and fraction bounds when idle
        engine.pauseSpeech()
        engine.stopSpeech()
        XCTAssertEqual(engine.currentPlaybackFraction(), 0.0, accuracy: 0.0001)
        let timing = engine.currentAudioTiming()
        XCTAssertEqual(timing.elapsed, 0.0, accuracy: 0.0001)
        XCTAssertEqual(timing.duration, 0.0, accuracy: 0.0001)
    }

    func testHomoglyphsStickyShiftAndTikTokPreparation() {
        let homoglyphInput = "tr\u{043E}ng ph\u{00F2}ng v\u{00E0} \u{0441}\u{00E1}\u{0441} TRong KHông PHẠM VI."
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(homoglyphInput)
        XCTAssertTrue(normalized.contains("trong phòng và các"), "Got: \(normalized)")
        XCTAssertTrue(normalized.contains("trong không phạm vi"), "Got: \(normalized)")

        let tikTokReady = VietnameseTextNormalizer.prepareTextForTikTok(
            "Trong phòng nói: \"Chào AI… Đừng đi!\" — Sau đó."
        )
        XCTAssertFalse(tikTokReady.contains("Trong"), "Capitalized word should be lowercased for TikTok G2P: \(tikTokReady)")
        XCTAssertTrue(tikTokReady.contains("trong phòng nói"))
        XCTAssertTrue(tikTokReady.contains("AI"))
        XCTAssertFalse(tikTokReady.contains("\""))
        XCTAssertFalse(tikTokReady.contains("…"))
    }

    func testElevenThemesAndNineCuratedVoices() {
        XCTAssertEqual(ThemeTokens.allPalettes.count, 11)
        XCTAssertEqual(ThemeTokens.darkPalettes.count, 6)
        XCTAssertEqual(ThemeTokens.lightPalettes.count, 5)
        XCTAssertEqual(ThemeTokens.palette(forRawId: "solarized-osaka-dark").bgHex, "#001820")
        XCTAssertEqual(ThemeTokens.palette(forRawId: "solarized-osaka-light").bgHex, "#FDF6E3")

        XCTAssertEqual(VietnameseNeuralVoices.all.count, 9)
        let bv074 = VietnameseNeuralVoices.voice(for: "tiktok-bv074")
        XCTAssertEqual(bv074.id, "tiktok-bv074")
        XCTAssertEqual(bv074.tiktokVoice, "BV074_streaming")
        XCTAssertEqual(VietnameseNeuralVoices.resolveSupportedVoiceId("BV074_streaming"), "tiktok-bv074")

        let mappedIds = ThemeTokens.allPalettes.compactMap { ReaderThemeId(rawValue: $0.id) }
        XCTAssertEqual(mappedIds.count, 11)
        XCTAssertEqual(Set(mappedIds).count, ReaderThemeId.allCases.count)
    }

    func testVoicePickerSearchFavoritesAndFilters() {
        let voices = VietnameseNeuralVoices.all
        let favs: Set<String> = ["tiktok-bv074", "edge-brian"]

        // Diacritic-insensitive Vietnamese search
        let nuBac = VoicePickerCatalogLogic.filterAndSort(
            voices: voices,
            query: "nu bac",
            filter: .all,
            favoriteIds: []
        )
        XCTAssertTrue(nuBac.contains(where: { $0.id == "tiktok-huong" }))
        XCTAssertTrue(nuBac.contains(where: { $0.id == "tiktok-bv074" }))

        let sangRo = VoicePickerCatalogLogic.filterAndSort(
            voices: voices,
            query: "sang ro",
            filter: .all,
            favoriteIds: []
        )
        XCTAssertEqual(sangRo.map(\.id), ["tiktok-bv074"])

        // Favorites-first ordering preserving catalog relative order
        let sorted = VoicePickerCatalogLogic.filterAndSort(
            voices: voices,
            query: "",
            filter: .all,
            favoriteIds: favs
        )
        XCTAssertEqual(sorted.count, voices.count)
        XCTAssertEqual(Array(sorted.prefix(2)).map(\.id), ["tiktok-bv074", "edge-brian"])

        // Quick filters
        let onlyFavs = VoicePickerCatalogLogic.filterAndSort(
            voices: voices,
            query: "",
            filter: .favorites,
            favoriteIds: favs
        )
        XCTAssertEqual(onlyFavs.map(\.id), ["tiktok-bv074", "edge-brian"])

        let onlyNative = VoicePickerCatalogLogic.filterAndSort(
            voices: voices,
            query: "",
            filter: .nativeVN,
            favoriteIds: []
        )
        XCTAssertTrue(onlyNative.allSatisfy(\.nativeVietnamese))
        XCTAssertFalse(onlyNative.isEmpty)

        let onlyMale = VoicePickerCatalogLogic.filterAndSort(
            voices: voices,
            query: "",
            filter: .male,
            favoriteIds: []
        )
        XCTAssertTrue(onlyMale.allSatisfy { $0.gender == .male })
        XCTAssertFalse(onlyMale.isEmpty)

        let onlyFemale = VoicePickerCatalogLogic.filterAndSort(
            voices: voices,
            query: "",
            filter: .female,
            favoriteIds: []
        )
        XCTAssertTrue(onlyFemale.allSatisfy { $0.gender == .female })
        XCTAssertFalse(onlyFemale.isEmpty)

        let onlyAI = VoicePickerCatalogLogic.filterAndSort(
            voices: voices,
            query: "",
            filter: .ai,
            favoriteIds: []
        )
        XCTAssertTrue(onlyAI.allSatisfy { $0.engine == .gemini })
        XCTAssertEqual(onlyAI.count, 2)

        // UserDefaults persistence & toggle
        let suiteName = "macthanh.tests.voicepicker.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        var current = VoicePickerCatalogLogic.loadFavoriteIds(from: defaults)
        XCTAssertTrue(current.isEmpty)
        current = VoicePickerCatalogLogic.toggleFavorite("tiktok-bv074", in: current)
        current = VoicePickerCatalogLogic.toggleFavorite("edge-brian", in: current)
        VoicePickerCatalogLogic.saveFavoriteIds(current, to: defaults)
        XCTAssertEqual(VoicePickerCatalogLogic.loadFavoriteIds(from: defaults), ["tiktok-bv074", "edge-brian"])

        current = VoicePickerCatalogLogic.toggleFavorite("edge-brian", in: current)
        VoicePickerCatalogLogic.saveFavoriteIds(current, to: defaults)
        XCTAssertEqual(VoicePickerCatalogLogic.loadFavoriteIds(from: defaults), ["tiktok-bv074"])
    }
}

private final class AudioMockURLProtocol: URLProtocol {
    private final class HandlerBox: @unchecked Sendable {
        let lock = NSLock()
        var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    }

    private static let box = HandlerBox()

    static func setHandler(_ handler: @escaping (URLRequest) throws -> (HTTPURLResponse, Data)) {
        box.lock.lock()
        box.handler = handler
        box.lock.unlock()
    }

    static func reset() {
        box.lock.lock()
        box.handler = nil
        box.lock.unlock()
    }

    static func readBody(from request: URLRequest) -> Data {
        if let body = request.httpBody {
            return body
        }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.box.lock.lock()
        let handler = Self.box.handler
        Self.box.lock.unlock()

        guard let handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.unknown))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private struct MockTestTTSProvider: TTSProvider {
    let providerId: TTSProviderId = .edgeTTS
    let engine: TTSVoiceEngine
    let shouldFail: Bool

    func supports(voice: TTSVoiceOption) -> Bool {
        voice.engine == engine
    }

    func synthesize(
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult {
        if shouldFail {
            throw NSError(domain: "MockTestTTS", code: -1, userInfo: [NSLocalizedDescriptionKey: "Simulated failure"])
        }
        return TTSAudioSynthesisResult(
            audioData: Data([0x01, 0x02, 0x03, 0x04]),
            format: .mp3,
            voiceId: voice.id,
            engine: engine,
            appliedClientSideRate: engine != .edge,
            fallbackNotice: nil
        )
    }
}
