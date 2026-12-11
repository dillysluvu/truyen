import Foundation

public enum BundledPersonalSecrets: Sendable {
    private static let obfuscationMask: UInt8 = 0x5A
    private static let geminiApiKeyBytes: [UInt8] = []
    private static let azureSpeechKeyBytes: [UInt8] = []
    private static let azureSpeechRegionBytes: [UInt8] = []

    public static func decodeObfuscated(_ bytes: [UInt8], mask: UInt8) -> String {
        guard !bytes.isEmpty else { return "" }
        let decoded = bytes.map { $0 ^ mask }
        return String(decoding: decoded, as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static var geminiApiKey: String {
        decodeObfuscated(geminiApiKeyBytes, mask: obfuscationMask)
    }

    public static var azureSpeechKey: String {
        decodeObfuscated(azureSpeechKeyBytes, mask: obfuscationMask)
    }

    public static var azureSpeechRegion: String {
        decodeObfuscated(azureSpeechRegionBytes, mask: obfuscationMask)
    }
}
