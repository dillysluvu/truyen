import CryptoKit
import Foundation

public enum EdgeTTSError: LocalizedError, Sendable {
    case emptyText
    case invalidURL
    case connectionTimeout
    case synthesisTimeout
    case emptyAudio
    case invalidResponse(String)

    public var errorDescription: String? {
        switch self {
        case .emptyText:
            return "Văn bản tổng hợp Edge TTS bị rỗng."
        case .invalidURL:
            return "Không thể tạo URL kết nối Edge TTS."
        case .connectionTimeout:
            return "Hết thời gian kết nối Edge TTS."
        case .synthesisTimeout:
            return "Hết thời gian chờ tổng hợp âm thanh Edge TTS."
        case .emptyAudio:
            return "Edge TTS không trả về dữ liệu âm thanh."
        case .invalidResponse(let detail):
            return "Lỗi phản hồi Edge TTS: \(detail)"
        }
    }
}

/// Direct Microsoft Edge Neural TTS WebSocket provider using `URLSessionWebSocketTask`
/// with 2-way hedged racing per chunk (matching `synthesizeEdgeChunkHedged` in `route.ts`),
/// plus optional Azure Speech F0 fast-path when `azureSpeechKey` is configured in Keychain.
public final class EdgeTTSProvider: TTSProvider, @unchecked Sendable {
    public let providerId: TTSProviderId = .edgeTTS

    public static let trustedClientToken = "6A5AA1D4EAFF4E9FB37E23D68491D6F4"
    public static let webSocketEndpoint = "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1"
    public static let secMsGecVersion = "2-143.0.3650.96"
    public static let maxChunkChars = 260

    private static let edgeCopyright = "Copyright (C) Microsoft Corporation. All rights reserved."
    private static let audioDelimiter = Data("Path:audio\r\n".utf8)
    private static let outputFormat = "audio-24khz-48kbitrate-mono-mp3"

    private let urlSession: URLSession
    private let timeoutSeconds: TimeInterval

    public init(urlSession: URLSession = .shared, timeoutSeconds: TimeInterval = 9.0) {
        self.urlSession = urlSession
        self.timeoutSeconds = timeoutSeconds
    }

    public func supports(voice: TTSVoiceOption) -> Bool {
        voice.engine == .edge || voice.edgeVoice != nil
    }

    public func synthesize(
        text: String,
        voice: TTSVoiceOption,
        settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult {
        let edgeVoice = voice.edgeVoice ?? (voice.gender == .male ? "en-US-BrianMultilingualNeural" : "en-US-EmmaMultilingualNeural")
        return try await synthesizeEdgeVoice(
            text: text,
            edgeVoiceName: edgeVoice,
            publicVoiceId: voice.id,
            settings: settings
        )
    }

    /// Synthesizes text with a specific Microsoft Edge Neural voice short name (e.g. `en-US-AvaMultilingualNeural`).
    public func synthesizeEdgeVoice(
        text: String,
        edgeVoiceName: String,
        publicVoiceId: String,
        settings: TTSSettings
    ) async throws -> TTSAudioSynthesisResult {
        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(text)
        let effectiveText = normalized.isEmpty ? text.trimmingCharacters(in: .whitespacesAndNewlines) : normalized
        let chunks = VietnameseTextNormalizer.splitShortChunks(effectiveText, maxChars: Self.maxChunkChars)
        guard !chunks.isEmpty else {
            throw EdgeTTSError.emptyText
        }

        let rateProsody = VietnameseTextNormalizer.formatRateProsody(settings.rate)
        let pitchProsody = VietnameseTextNormalizer.formatPitchProsody(settings.pitch)

        let chunkBuffers: [Data]
        if chunks.count == 1 {
            let single = try await synthesizeChunkHedged(
                chunk: chunks[0],
                edgeVoice: edgeVoiceName,
                rateProsody: rateProsody,
                pitchProsody: pitchProsody
            )
            chunkBuffers = [single]
        } else {
            chunkBuffers = try await withThrowingTaskGroup(of: (Int, Data).self) { group in
                for (index, chunk) in chunks.enumerated() {
                    group.addTask { [self] in
                        try Task.checkCancellation()
                        let mp3 = try await self.synthesizeChunkHedged(
                            chunk: chunk,
                            edgeVoice: edgeVoiceName,
                            rateProsody: rateProsody,
                            pitchProsody: pitchProsody
                        )
                        return (index, mp3)
                    }
                }

                var ordered = Array<Data?>(repeating: nil, count: chunks.count)
                for try await (index, data) in group {
                    ordered[index] = data
                }
                return ordered.compactMap { $0 }
            }
        }

        var combined = Data()
        for buf in chunkBuffers {
            combined.append(buf)
        }

        guard !combined.isEmpty else {
            throw EdgeTTSError.emptyAudio
        }

        return TTSAudioSynthesisResult(
            audioData: combined,
            format: .mp3,
            voiceId: publicVoiceId,
            engine: .edge,
            appliedClientSideRate: false,
            fallbackNotice: nil
        )
    }

    // MARK: - Optional Azure Speech Fast-Path

    /// Attempts Azure Cognitive Services Neural TTS (`vi-VN-HoaiMyNeural` / `vi-VN-NamMinhNeural`)
    /// if the user has stored an `azureSpeechKey` in Keychain. Returns `nil` if unconfigured.
    public func synthesizeAzureFastPathIfConfigured(
        text: String,
        gender: TTSVoiceGender,
        publicVoiceId: String,
        settings: TTSSettings,
        keychain: KeychainStoring
    ) async -> TTSAudioSynthesisResult? {
        let key = resolveSecret(in: keychain, keys: ["azureSpeechKey", "macthanh.azureSpeechKey", "azure_speech_key"])
        guard !key.isEmpty else { return nil }

        let rawRegion = resolveSecret(in: keychain, keys: ["azureSpeechRegion", "macthanh.azureSpeechRegion", "azure_speech_region"])
        let safeRegion = Self.sanitizeAzureRegion(rawRegion)
        let azureVoice = gender == .male ? "vi-VN-NamMinhNeural" : "vi-VN-HoaiMyNeural"

        let normalized = VietnameseTextNormalizer.normalizeVietnameseForTTS(text)
        let effectiveText = normalized.isEmpty ? text.trimmingCharacters(in: .whitespacesAndNewlines) : normalized
        guard !effectiveText.isEmpty else { return nil }

        let ssml = VietnameseTextNormalizer.buildEdgeSsml(
            text: effectiveText,
            voice: azureVoice,
            rateProsody: VietnameseTextNormalizer.formatRateProsody(settings.rate),
            pitchProsody: VietnameseTextNormalizer.formatPitchProsody(settings.pitch)
        )

        guard let encodedRegion = safeRegion.addingPercentEncoding(withAllowedCharacters: .urlHostAllowed),
              let url = URL(string: "https://\(encodedRegion).tts.speech.microsoft.com/cognitiveservices/v1") else {
            return nil
        }

        var request = URLRequest(url: url, timeoutInterval: 6.0)
        request.httpMethod = "POST"
        request.setValue(key, forHTTPHeaderField: "Ocp-Apim-Subscription-Key")
        request.setValue("application/ssml+xml", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.outputFormat, forHTTPHeaderField: "X-Microsoft-OutputFormat")
        request.setValue("mac-thanh-ios", forHTTPHeaderField: "User-Agent")
        request.httpBody = Data(ssml.utf8)

        do {
            let (data, response) = try await withThrowingTaskGroup(of: (Data, URLResponse).self) { group in
                group.addTask { [urlSession] in
                    try await urlSession.data(for: request)
                }
                group.addTask {
                    try await Task.sleep(nanoseconds: 6_000_000_000)
                    throw EdgeTTSError.synthesisTimeout
                }
                let first = try await group.next()!
                group.cancelAll()
                return first
            }

            guard let http = response as? HTTPURLResponse,
                  (200...299).contains(http.statusCode),
                  !data.isEmpty else {
                return nil
            }

            return TTSAudioSynthesisResult(
                audioData: data,
                format: .mp3,
                voiceId: publicVoiceId,
                engine: .edge,
                appliedClientSideRate: false,
                fallbackNotice: nil
            )
        } catch {
            return nil
        }
    }

    // MARK: - 2-Way Hedged WebSocket Synthesis

    private func synthesizeChunkHedged(
        chunk: String,
        edgeVoice: String,
        rateProsody: String,
        pitchProsody: String
    ) async throws -> Data {
        try await withThrowingTaskGroup(of: Data.self) { group in
            for _ in 0..<2 {
                group.addTask { [self] in
                    try await self.synthesizeChunk(
                        chunk: chunk,
                        edgeVoice: edgeVoice,
                        rateProsody: rateProsody,
                        pitchProsody: pitchProsody
                    )
                }
            }

            var lastError: Error = EdgeTTSError.emptyAudio
            while !group.isEmpty {
                do {
                    if let winner = try await group.next() {
                        group.cancelAll()
                        return winner
                    }
                } catch {
                    if Task.isCancelled {
                        group.cancelAll()
                        throw error
                    }
                    lastError = error
                }
            }
            throw lastError
        }
    }

    private func synthesizeChunk(
        chunk: String,
        edgeVoice: String,
        rateProsody: String,
        pitchProsody: String
    ) async throws -> Data {
        let connectionId = UUID().uuidString.lowercased()
        let secMsGec = Self.generateSecMsGecV2()
        var components = URLComponents(string: Self.webSocketEndpoint)
        components?.queryItems = [
            URLQueryItem(name: "TrustedClientToken", value: Self.trustedClientToken),
            URLQueryItem(name: "Sec-MS-GEC", value: secMsGec),
            URLQueryItem(name: "Sec-MS-GEC-Version", value: Self.secMsGecVersion),
            URLQueryItem(name: "ConnectionId", value: connectionId)
        ]

        guard let url = components?.url else {
            throw EdgeTTSError.invalidURL
        }

        var request = URLRequest(url: url, timeoutInterval: timeoutSeconds)
        request.setValue(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
            forHTTPHeaderField: "User-Agent"
        )
        request.setValue("chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold", forHTTPHeaderField: "Origin")

        let task = urlSession.webSocketTask(with: request)
        task.resume()

        let ssml = VietnameseTextNormalizer.buildEdgeSsml(
            text: chunk,
            voice: edgeVoice,
            rateProsody: rateProsody,
            pitchProsody: pitchProsody
        )

        return try await withThrowingTaskGroup(of: Data.self) { group in
            group.addTask {
                defer {
                    task.cancel(with: .goingAway, reason: nil)
                }

                let timestamp = Self.edgeTimestampString()
                let speechConfig = """
                X-Timestamp:\(timestamp)\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"\(Self.outputFormat)"}}}}
                """
                try await task.send(.string(speechConfig))

                let requestId = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
                let ssmlMessage = "X-RequestId:\(requestId)\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:\(timestamp)\r\nPath:ssml\r\n\r\n\(ssml)"
                try await task.send(.string(ssmlMessage))

                var audioData = Data()
                while !Task.isCancelled {
                    let message = try await task.receive()
                    switch message {
                    case .string(let textFrame):
                        if textFrame.contains("Path:turn.end") {
                            guard !audioData.isEmpty else {
                                throw EdgeTTSError.emptyAudio
                            }
                            return audioData
                        }
                    case .data(let binaryFrame):
                        if let extracted = Self.extractAudioPayload(from: binaryFrame) {
                            audioData.append(extracted)
                        }
                    @unknown default:
                        break
                    }
                }

                throw CancellationError()
            }

            group.addTask { [timeoutSeconds] in
                try await Task.sleep(nanoseconds: UInt64(timeoutSeconds * 1_000_000_000))
                task.cancel(with: .goingAway, reason: nil)
                throw EdgeTTSError.synthesisTimeout
            }

            let firstResult = try await group.next()
            group.cancelAll()
            guard let firstResult else {
                throw EdgeTTSError.emptyAudio
            }
            return firstResult
        }
    }

    // MARK: - Protocol Parsing & Sec-MS-GEC v2

    public static func extractAudioPayload(from frame: Data) -> Data? {
        if let range = frame.range(of: audioDelimiter) {
            let payloadStart = range.upperBound
            guard payloadStart < frame.endIndex else { return nil }
            return Data(frame[payloadStart..<frame.endIndex])
        }

        // Fallback: 2-byte big-endian header length prefix used in Bing Speech binary frames
        guard frame.count >= 2 else { return nil }
        let start = frame.startIndex
        let headerLen = Int(frame[start]) << 8 | Int(frame[start + 1])
        let payloadOffset = 2 + headerLen
        guard headerLen > 0, payloadOffset < frame.count else { return nil }
        let headerSlice = Data(frame[(start + 2)..<(start + payloadOffset)])
        if let headerText = String(data: headerSlice, encoding: .utf8),
           headerText.contains("Path:audio") {
            return Data(frame[(start + payloadOffset)..<frame.endIndex])
        }
        return nil
    }

    /// Generates `Sec-MS-GEC` v2 token (`<CS64>-<SHA256>`) matching `msedge-tts` `SecMsGec.js`.
    public static func generateSecMsGecV2(now: Date = Date()) -> String {
        let unixSeconds = Int64(floor(now.timeIntervalSince1970))
        let ticks = unixSeconds + 11_644_473_600
        let rounded = ticks - (ticks % 300)
        let windowsTicks = rounded * 10_000_000
        let input = "\(edgeCopyright)\(windowsTicks)\(trustedClientToken)"
        let message = Array(input.utf8)
        let digest = Array(SHA256.hash(data: message))
        let checksum = cs64(message: message, digest: digest)
        return "\(toUpperHex(checksum))-\(toUpperHex(digest))"
    }

    private static func sanitizeAzureRegion(_ raw: String) -> String {
        let lowered = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-")
        guard (2...32).contains(lowered.count),
              lowered.unicodeScalars.allSatisfy({ allowed.contains($0) }) else {
            return "southeastasia"
        }
        return lowered
    }

    private func resolveSecret(in keychain: KeychainStoring, keys: [String]) -> String {
        for key in keys {
            if let value = try? keychain.loadSecret(forKey: key) {
                let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    return trimmed
                }
            }
        }
        return ""
    }

    private static func cs64(message: [UInt8], digest: [UInt8]) -> [UInt8] {
        let firstKey = readUInt32LE(digest, offset: 0) | 1
        let secondKey = readUInt32LE(digest, offset: 4) | 1

        let paddedCount = ((message.count + 7) / 8) * 8
        var padded = message
        if padded.count < paddedCount {
            padded.append(contentsOf: repeatElement(0, count: paddedCount - padded.count))
        }

        let swapFirst = (swappedWord: UInt32(0xEF0569FB), swappedSum: UInt32(0x76F50F34), swappedProduct: UInt32(0xC3EFEA97))
        let swapSecond = (swappedWord: UInt32(0xC31713DB), swappedSum: UInt32(0x1881CE3C), swappedProduct: UInt32(0x35BD1EC9))
        let mixFirst: [UInt32] = [0xCF98B111, 0x87085B9F, 0x12CEB96D, 0x257E1D83]
        let mixSecond: [UInt32] = [0xA27416F5, 0xD38396FF, 0x7C932B89, 0xBFA49F69]

        var swapSum: UInt32 = 0
        var lastSwap: UInt32 = 0
        var mix: UInt32 = 0
        var mixSum: UInt32 = 0

        var offset = 0
        while offset < padded.count {
            let firstWord = readUInt32LE(padded, offset: offset)
            let secondWord = readUInt32LE(padded, offset: offset + 4)

            let firstSwap = swapTerm(word: firstWord, key: firstKey, multipliers: swapFirst)
            lastSwap = swapTerm(word: secondWord, key: secondKey, multipliers: swapSecond)
            swapSum = swapSum &+ firstSwap &+ lastSwap

            mix = swapAndMultiply(value: (mix &+ firstWord) &* firstKey, multipliers: mixFirst)
            mixSum = mixSum &+ mix
            mix = swapAndMultiply(value: (mix &+ secondWord) &* secondKey, multipliers: mixSecond)
            mixSum = mixSum &+ mix

            offset += 8
        }

        var out = [UInt8](repeating: 0, count: 8)
        writeUInt32LE(lastSwap ^ mix, into: &out, offset: 0)
        writeUInt32LE(swapSum ^ mixSum, into: &out, offset: 4)
        return out
    }

    private static func swapTerm(
        word: UInt32,
        key: UInt32,
        multipliers: (swappedWord: UInt32, swappedSum: UInt32, swappedProduct: UInt32)
    ) -> UInt32 {
        let sum = (word &* key) &+ (swapHalves(word) &* multipliers.swappedWord)
        let product = swapHalves(sum) &* multipliers.swappedSum
        return (swapHalves(product) &* multipliers.swappedProduct) &+ product
    }

    private static func swapAndMultiply(value: UInt32, multipliers: [UInt32]) -> UInt32 {
        var current = value
        for multiplier in multipliers {
            current = swapHalves(current) &* multiplier
        }
        return current
    }

    private static func swapHalves(_ value: UInt32) -> UInt32 {
        (value << 16) | (value >> 16)
    }

    private static func readUInt32LE(_ bytes: [UInt8], offset: Int) -> UInt32 {
        UInt32(bytes[offset])
            | (UInt32(bytes[offset + 1]) << 8)
            | (UInt32(bytes[offset + 2]) << 16)
            | (UInt32(bytes[offset + 3]) << 24)
    }

    private static func writeUInt32LE(_ value: UInt32, into bytes: inout [UInt8], offset: Int) {
        bytes[offset] = UInt8(value & 0xFF)
        bytes[offset + 1] = UInt8((value >> 8) & 0xFF)
        bytes[offset + 2] = UInt8((value >> 16) & 0xFF)
        bytes[offset + 3] = UInt8((value >> 24) & 0xFF)
    }

    private static func toUpperHex(_ bytes: [UInt8]) -> String {
        bytes.map { String(format: "%02X", $0) }.joined()
    }

    private static func edgeTimestampString(now: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "EEE MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'"
        return formatter.string(from: now)
    }
}
