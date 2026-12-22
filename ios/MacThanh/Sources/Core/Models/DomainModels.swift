import Foundation

// MARK: - Epoch Timestamp Utility

public enum EpochMillis {
    public static func now() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000)
    }
}

// MARK: - Reader Themes & Typography Enums

public enum ReaderThemeId: String, Codable, Sendable, CaseIterable, Identifiable {
    case solarizedOsakaDark = "solarized-osaka-dark"
    case softDark = "soft-dark"
    case oledBlack = "oled-black"
    case everforestDark = "everforest-dark"
    case nord = "nord"
    case catppuccinMocha = "catppuccin-mocha"
    case solarizedOsakaLight = "solarized-osaka-light"
    case sepia = "sepia"
    case matcha = "matcha"
    case rosePineDawn = "rose-pine-dawn"
    case warmLight = "warm-light"

    public var id: String { rawValue }
}

public enum ReaderFontId: String, Codable, Sendable, CaseIterable, Identifiable {
    case literata = "literata"
    case lora = "lora"
    case merriweather = "merriweather"
    case beVietnamPro = "be-vietnam-pro"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .literata: return "Literata"
        case .lora: return "Lora"
        case .merriweather: return "Merriweather"
        case .beVietnamPro: return "Be Vietnam Pro"
        }
    }

    public var regularFontName: String {
        switch self {
        case .literata: return "Literata-Regular"
        case .lora: return "Lora-Regular"
        case .merriweather: return "Merriweather-Regular"
        case .beVietnamPro: return "BeVietnamPro-Regular"
        }
    }

    public var boldFontName: String {
        switch self {
        case .literata: return "Literata-Bold"
        case .lora: return "Lora-Bold"
        case .merriweather: return "Merriweather-Bold"
        case .beVietnamPro: return "BeVietnamPro-Bold"
        }
    }

    public var italicFontName: String {
        switch self {
        case .literata: return "Literata-Italic"
        case .lora: return "Lora-Italic"
        case .merriweather: return "Merriweather-Italic"
        case .beVietnamPro: return "BeVietnamPro-Regular"
        }
    }

    public var isSerif: Bool {
        self != .beVietnamPro
    }
}

public enum ReaderReadingMode: String, Codable, CaseIterable, Sendable, Identifiable {
    case scroll = "scroll"
    case paged = "paged"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .scroll: return "Cuộn dọc"
        case .paged: return "Lật trang ngang"
        }
    }
}

public enum CloudSyncProviderKind: String, Codable, CaseIterable, Sendable, Identifiable {
    case none = "none"
    case webdav = "webdav"
    case githubGist = "githubGist"
    case lanWebServer = "lanWebServer"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .none: return "Tắt"
        case .webdav: return "WebDAV"
        case .githubGist: return "GitHub Gist"
        case .lanWebServer: return "LAN Web Server"
        }
    }
}

public enum OfflineVoiceQualityTier: String, Codable, Sendable, CaseIterable {
    case premium = "premium"
    case enhanced = "enhanced"
    case standard = "standard"
    case unavailable = "unavailable"
}

// MARK: - Narration, Ambient & TTS Enums

public enum NarrationStyleId: String, Codable, Sendable, CaseIterable, Identifiable {
    case natural = "natural"
    case wuxia = "wuxia"
    case bedtime = "bedtime"
    case dramatic = "dramatic"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .natural: return "Tự nhiên"
        case .wuxia: return "Tiên hiệp / Kiếm hiệp"
        case .bedtime: return "Ru ngủ"
        case .dramatic: return "Kịch tính"
        }
    }
}

public enum AmbientSoundMode: String, Codable, Sendable, CaseIterable, Identifiable {
    case off = "off"
    case rain = "rain"
    case wind = "wind"
    case fireplace = "fireplace"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .off: return "Tắt"
        case .rain: return "Mưa rơi"
        case .wind: return "Gió núi"
        case .fireplace: return "Lò sưởi"
        }
    }
}

public enum TTSProviderId: String, Codable, Sendable, CaseIterable, Identifiable {
    case edgeTTS = "edge-tts"
    case webSpeech = "web-speech"
    case googleCloud = "google-cloud"
    case fptAI = "fpt-ai"
    case elevenlabs = "elevenlabs"

    public var id: String { rawValue }
}

public enum TTSVoiceEngine: String, Codable, Sendable, CaseIterable {
    case edge = "edge"
    case tiktok = "tiktok"
    case gemini = "gemini"
}

public enum TTSVoiceGender: String, Codable, Sendable, CaseIterable {
    case female = "female"
    case male = "male"
}

public enum SleepTimerMode: String, Codable, Sendable, CaseIterable {
    case off = "off"
    case duration = "duration"
    case endOfChapter = "end-of-chapter"
}

public enum AIActionType: String, Codable, Sendable, CaseIterable {
    case generateMetadata = "generate-metadata"
    case summarizeChapter = "summarize-chapter"
    case explainTerm = "explain-term"
    case smoothConvert = "smooth-convert"
}

public enum NovelStatus: String, Codable, Sendable, CaseIterable {
    case ongoing = "ongoing"
    case completed = "completed"
}

public enum ImportSourceType: String, Codable, Sendable, CaseIterable {
    case txt = "txt"
    case epub = "epub"
    case json = "json"
}

// MARK: - Curated Vietnamese Neural Voice Roster

public struct TTSVoiceOption: Identifiable, Codable, Sendable, Hashable {
    public let id: String
    public let name: String
    public let gender: TTSVoiceGender
    public let locale: String
    public let provider: TTSProviderId
    public let badge: String?
    public let description: String
    public let nativeVietnamese: Bool
    public let recommendedRate: Double
    public let recommendedPitch: Double
    public let engine: TTSVoiceEngine
    public let tiktokVoice: String?
    public let edgeVoice: String?
    public let geminiVoice: String?
    public let defaultStyle: String?

    public init(
        id: String,
        name: String,
        gender: TTSVoiceGender,
        locale: String,
        provider: TTSProviderId,
        badge: String? = nil,
        description: String,
        nativeVietnamese: Bool = true,
        recommendedRate: Double,
        recommendedPitch: Double,
        engine: TTSVoiceEngine,
        tiktokVoice: String? = nil,
        edgeVoice: String? = nil,
        geminiVoice: String? = nil,
        defaultStyle: String? = nil
    ) {
        self.id = id
        self.name = name
        self.gender = gender
        self.locale = locale
        self.provider = provider
        self.badge = badge
        self.description = description
        self.nativeVietnamese = nativeVietnamese
        self.recommendedRate = recommendedRate
        self.recommendedPitch = recommendedPitch
        self.engine = engine
        self.tiktokVoice = tiktokVoice
        self.edgeVoice = edgeVoice
        self.geminiVoice = geminiVoice
        self.defaultStyle = defaultStyle
    }
}

public enum VietnameseNeuralVoices: Sendable {
    public static let defaultVoiceId = "tiktok-huong"

    public static let all: [TTSVoiceOption] = [
        TTSVoiceOption(
            id: "tiktok-huong",
            name: "Nữ Bắc · Trầm Ấm",
            gender: .female,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: "Khuyên dùng",
            description: "Giọng nữ Bắc trầm ấm, kể chuyện tự nhiên như sách nói, miễn phí không giới hạn",
            nativeVietnamese: true,
            recommendedRate: 1.05,
            recommendedPitch: 0,
            engine: .tiktok,
            tiktokVoice: "vi_female_huong"
        ),
        TTSVoiceOption(
            id: "tiktok-bv074",
            name: "Nữ Bắc · Sáng Rõ",
            gender: .female,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: "Thuần Việt",
            description: "Giọng nữ miền Bắc sáng rõ, nhịp đọc linh hoạt, phát âm tiếng Việt chuẩn tự nhiên",
            nativeVietnamese: true,
            recommendedRate: 1.05,
            recommendedPitch: 0,
            engine: .tiktok,
            tiktokVoice: "BV074_streaming"
        ),
        TTSVoiceOption(
            id: "edge-emma",
            name: "Nữ · Tải Nhanh",
            gender: .female,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: "Mượt nhanh",
            description: "Giọng nữ mượt rõ, hỗ trợ chỉnh tốc độ & cao độ trực tiếp, miễn phí",
            nativeVietnamese: false,
            recommendedRate: 1.1,
            recommendedPitch: 0,
            engine: .edge,
            edgeVoice: "en-US-EmmaMultilingualNeural"
        ),
        TTSVoiceOption(
            id: "edge-ava",
            name: "Nữ · Trong Trẻo",
            gender: .female,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: "Biểu cảm",
            description: "Giọng nữ trong trẻo, sinh động, chỉnh được tốc độ & cao độ trực tiếp",
            nativeVietnamese: false,
            recommendedRate: 1.08,
            recommendedPitch: 0,
            engine: .edge,
            edgeVoice: "en-US-AvaMultilingualNeural"
        ),
        TTSVoiceOption(
            id: "pro-nu-bac-sang",
            name: "Nữ Bắc · Tự Nhiên AI",
            gender: .female,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: nil,
            description: "Giọng nữ Hà Nội phòng thu AI, biểu cảm hội thoại liền mạch như người đọc",
            nativeVietnamese: true,
            recommendedRate: 1.1,
            recommendedPitch: 0,
            engine: .gemini,
            geminiVoice: "vi-vn-training-5",
            defaultStyle: "warm clear northern Vietnamese female audiobook narrator, poised fluent storytelling at steady natural pace, crisp brief comma beats keeping long clauses connected, clean gentle downward sentence endings, subtle conversational lift on dialogue, smooth Sino-Vietnamese phrasing, clean studio audio with soft inaudible breaths, never theatrical or news-anchor stiff"
        ),
        TTSVoiceOption(
            id: "tiktok-bv560",
            name: "Nam Nam · Truyền Cảm",
            gender: .male,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: nil,
            description: "Giọng nam miền Nam ấm áp, truyền cảm, hợp nghe chuyện dài tập",
            nativeVietnamese: true,
            recommendedRate: 1.05,
            recommendedPitch: 0,
            engine: .tiktok,
            tiktokVoice: "BV560_streaming"
        ),
        TTSVoiceOption(
            id: "tiktok-bv075",
            name: "Nam Bắc · Trầm Rõ",
            gender: .male,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: nil,
            description: "Giọng nam miền Bắc trầm rõ, dứt khoát cho tiên hiệp và kiếm hiệp",
            nativeVietnamese: true,
            recommendedRate: 1.05,
            recommendedPitch: 0,
            engine: .tiktok,
            tiktokVoice: "BV075_streaming"
        ),
        TTSVoiceOption(
            id: "edge-brian",
            name: "Nam · Ấm Áp",
            gender: .male,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: "Biểu cảm",
            description: "Giọng nam ấm áp, kể chuyện tự nhiên, hỗ trợ chỉnh tốc độ & cao độ trực tiếp",
            nativeVietnamese: false,
            recommendedRate: 1.05,
            recommendedPitch: 0,
            engine: .edge,
            edgeVoice: "en-US-BrianMultilingualNeural"
        ),
        TTSVoiceOption(
            id: "pro-nam-bac-am",
            name: "Nam Bắc · Tự Nhiên AI",
            gender: .male,
            locale: "vi-VN",
            provider: .edgeTTS,
            badge: nil,
            description: "Giọng nam Bắc phòng thu AI, rõ chữ, kể chuyện mượt mà cho tiên hiệp và kiếm hiệp",
            recommendedRate: 1.1,
            recommendedPitch: 0,
            engine: .gemini,
            geminiVoice: "vi-vn-assistant-5",
            defaultStyle: "warm resonant northern Vietnamese male audiobook narrator, steady poised storytelling flow for wuxia and xianxia, crisp brief comma beats, clear sentence cadence, subtle natural character distinction in dialogue without overacting, smooth Sino-Vietnamese phrasing, not stiff or broadcaster style"
        ),
    ]

    public static let legacyVoiceMap: [String: String] = [
        // Legacy Edge vi-VN & raw upstream voice IDs mapped to curated roster
        "vi-VN-HoaiMyNeural": "tiktok-huong",
        "vi-VN-NamMinhNeural": "tiktok-bv075",
        "vi_female_huong": "tiktok-huong",
        "en-US-EmmaMultilingualNeural": "edge-emma",
        "en-US-AvaMultilingualNeural": "edge-ava",
        "en-US-BrianMultilingualNeural": "edge-brian",
        "BV560_streaming": "tiktok-bv560",
        "BV075_streaming": "tiktok-bv075",
        "BV074_streaming": "tiktok-bv074",
        // Pruned / redundant voices mapped to closest ear-verified acoustic match
        "pro-nu-bac-am": "tiktok-huong",
        "pro-nu-bac-em": "tiktok-huong",
        "pro-nam-bac-diem": "tiktok-bv560",
        "pro-nam-bac-nhe": "tiktok-bv560",
        // Older Gemini voice IDs
        "gemini-vi-vn-csagent-3": "tiktok-huong",
        "gemini-vi-vn-advisor-4": "tiktok-huong",
        "gemini-vi-vn-advisor-6": "pro-nu-bac-sang",
        "gemini-vi-vn-assistant-8": "pro-nu-bac-sang",
        "gemini-vi-vn-advisor-2": "pro-nam-bac-am",
        "gemini-vi-vn-assistant-5": "pro-nam-bac-am",
        "gemini-vi-vn-training-2": "pro-nam-bac-am",
        "gemini-vi-vn-tutor-7": "pro-nam-bac-am",
        "gemini-Kore": "tiktok-huong",
        "gemini-Aoede": "tiktok-huong",
        "gemini-Leda": "pro-nu-bac-sang",
        "gemini-Charon": "pro-nam-bac-am",
        "gemini-Orus": "pro-nam-bac-am",
        "gemini-Puck": "pro-nam-bac-am",
    ]

    public static func isSupportedVoiceId(_ id: String?) -> Bool {
        guard let id, !id.isEmpty else { return false }
        return all.contains { $0.id == id }
    }

    public static func resolveSupportedVoiceId(_ id: String?) -> String {
        guard let trimmed = id?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty else {
            return defaultVoiceId
        }
        if isSupportedVoiceId(trimmed) {
            return trimmed
        }
        if let mapped = legacyVoiceMap[trimmed], isSupportedVoiceId(mapped) {
            return mapped
        }
        return defaultVoiceId
    }

    public static func voice(for id: String?) -> TTSVoiceOption {
        let resolvedId = resolveSupportedVoiceId(id)
        return all.first { $0.id == resolvedId } ?? all[0]
    }
}

// MARK: - Settings DTOs

public struct TTSSettings: Codable, Sendable, Equatable {
    public var provider: TTSProviderId
    public var voiceId: String
    public var rate: Double
    public var pitch: Double
    public var narrationStyle: NarrationStyleId?
    public var ambientMode: AmbientSoundMode?
    public var ambientVolume: Double?
    public var autoAdvanceChapter: Bool
    public var autoScroll: Bool
    public var keepAwake: Bool

    public static let `default` = TTSSettings(
        provider: .edgeTTS,
        voiceId: VietnameseNeuralVoices.defaultVoiceId,
        rate: 1.05,
        pitch: 0,
        narrationStyle: .natural,
        ambientMode: .off,
        ambientVolume: 0.15,
        autoAdvanceChapter: true,
        autoScroll: true,
        keepAwake: true
    )

    public init(
        provider: TTSProviderId = .edgeTTS,
        voiceId: String = VietnameseNeuralVoices.defaultVoiceId,
        rate: Double = 1.05,
        pitch: Double = 0,
        narrationStyle: NarrationStyleId? = .natural,
        ambientMode: AmbientSoundMode? = .off,
        ambientVolume: Double? = 0.15,
        autoAdvanceChapter: Bool = true,
        autoScroll: Bool = true,
        keepAwake: Bool = true
    ) {
        self.provider = provider
        self.voiceId = voiceId
        self.rate = rate
        self.pitch = pitch
        self.narrationStyle = narrationStyle
        self.ambientMode = ambientMode
        self.ambientVolume = ambientVolume
        self.autoAdvanceChapter = autoAdvanceChapter
        self.autoScroll = autoScroll
        self.keepAwake = keepAwake
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let def = TTSSettings.default
        self.provider = try container.decodeIfPresent(TTSProviderId.self, forKey: .provider) ?? def.provider
        let rawVoiceId = try container.decodeIfPresent(String.self, forKey: .voiceId)
        self.voiceId = VietnameseNeuralVoices.resolveSupportedVoiceId(rawVoiceId)
        self.rate = try container.decodeIfPresent(Double.self, forKey: .rate) ?? def.rate
        self.pitch = try container.decodeIfPresent(Double.self, forKey: .pitch) ?? def.pitch
        self.narrationStyle = try container.decodeIfPresent(NarrationStyleId.self, forKey: .narrationStyle) ?? def.narrationStyle
        self.ambientMode = try container.decodeIfPresent(AmbientSoundMode.self, forKey: .ambientMode) ?? def.ambientMode
        self.ambientVolume = try container.decodeIfPresent(Double.self, forKey: .ambientVolume) ?? def.ambientVolume
        self.autoAdvanceChapter = try container.decodeIfPresent(Bool.self, forKey: .autoAdvanceChapter) ?? def.autoAdvanceChapter
        self.autoScroll = try container.decodeIfPresent(Bool.self, forKey: .autoScroll) ?? def.autoScroll
        self.keepAwake = try container.decodeIfPresent(Bool.self, forKey: .keepAwake) ?? def.keepAwake
    }
}

public struct ReaderSettings: Codable, Sendable, Equatable {
    public var id: String
    public var theme: ReaderThemeId
    public var fontFamily: ReaderFontId
    public var fontSize: Double
    public var lineHeight: Double
    public var paragraphSpacing: Double
    public var pageMargin: Double
    public var contentWidth: Double
    public var blueLightFilter: Double
    public var sidebarPinned: Bool
    /// Optional secret keys decoded from inbound web backups for Keychain migration; omitted when encoding.
    public var geminiApiKey: String?
    public var azureSpeechKey: String?
    public var azureSpeechRegion: String?
    public var tts: TTSSettings
    public var updatedAt: Int64
    public var readingMode: ReaderReadingMode
    public var autoScrollSpeed: Double

    public static let `default` = ReaderSettings(
        id: "default",
        theme: .softDark,
        fontFamily: .literata,
        fontSize: 19,
        lineHeight: 1.8,
        paragraphSpacing: 1.15,
        pageMargin: 20,
        contentWidth: 960,
        blueLightFilter: 0,
        sidebarPinned: false,
        geminiApiKey: nil,
        azureSpeechKey: nil,
        azureSpeechRegion: nil,
        tts: .default,
        updatedAt: 0,
        readingMode: .scroll,
        autoScrollSpeed: 1.0
    )

    private enum CodingKeys: String, CodingKey {
        case id
        case theme
        case fontFamily
        case fontSize
        case lineHeight
        case paragraphSpacing
        case pageMargin
        case contentWidth
        case blueLightFilter
        case sidebarPinned
        case geminiApiKey
        case azureSpeechKey
        case azureSpeechRegion
        case tts
        case updatedAt
        case readingMode
        case autoScrollSpeed
    }

    public init(
        id: String = "default",
        theme: ReaderThemeId = .softDark,
        fontFamily: ReaderFontId = .literata,
        fontSize: Double = 19,
        lineHeight: Double = 1.8,
        paragraphSpacing: Double = 1.15,
        pageMargin: Double = 20,
        contentWidth: Double = 960,
        blueLightFilter: Double = 0,
        sidebarPinned: Bool = false,
        geminiApiKey: String? = nil,
        azureSpeechKey: String? = nil,
        azureSpeechRegion: String? = nil,
        tts: TTSSettings = .default,
        updatedAt: Int64 = 0,
        readingMode: ReaderReadingMode = .scroll,
        autoScrollSpeed: Double = 1.0
    ) {
        self.id = id
        self.theme = theme
        self.fontFamily = fontFamily
        self.fontSize = fontSize
        self.lineHeight = lineHeight
        self.paragraphSpacing = paragraphSpacing
        self.pageMargin = pageMargin
        self.contentWidth = contentWidth
        self.blueLightFilter = blueLightFilter
        self.sidebarPinned = sidebarPinned
        self.geminiApiKey = geminiApiKey
        self.azureSpeechKey = azureSpeechKey
        self.azureSpeechRegion = azureSpeechRegion
        self.tts = tts
        self.updatedAt = updatedAt
        self.readingMode = readingMode
        self.autoScrollSpeed = min(3.0, max(0.5, autoScrollSpeed))
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let def = ReaderSettings.default
        self.id = try container.decodeIfPresent(String.self, forKey: .id) ?? def.id
        self.theme = try container.decodeIfPresent(ReaderThemeId.self, forKey: .theme) ?? def.theme
        self.fontFamily = try container.decodeIfPresent(ReaderFontId.self, forKey: .fontFamily) ?? def.fontFamily
        self.fontSize = try container.decodeIfPresent(Double.self, forKey: .fontSize) ?? def.fontSize
        self.lineHeight = try container.decodeIfPresent(Double.self, forKey: .lineHeight) ?? def.lineHeight
        self.paragraphSpacing = try container.decodeIfPresent(Double.self, forKey: .paragraphSpacing) ?? def.paragraphSpacing
        self.pageMargin = try container.decodeIfPresent(Double.self, forKey: .pageMargin) ?? def.pageMargin
        self.contentWidth = try container.decodeIfPresent(Double.self, forKey: .contentWidth) ?? def.contentWidth
        self.blueLightFilter = try container.decodeIfPresent(Double.self, forKey: .blueLightFilter) ?? def.blueLightFilter
        self.sidebarPinned = try container.decodeIfPresent(Bool.self, forKey: .sidebarPinned) ?? def.sidebarPinned
        self.geminiApiKey = try container.decodeIfPresent(String.self, forKey: .geminiApiKey)
        self.azureSpeechKey = try container.decodeIfPresent(String.self, forKey: .azureSpeechKey)
        self.azureSpeechRegion = try container.decodeIfPresent(String.self, forKey: .azureSpeechRegion)
        self.tts = try container.decodeIfPresent(TTSSettings.self, forKey: .tts) ?? def.tts
        self.updatedAt = try container.decodeIfPresent(Int64.self, forKey: .updatedAt) ?? def.updatedAt
        self.readingMode = try container.decodeIfPresent(ReaderReadingMode.self, forKey: .readingMode) ?? def.readingMode
        let decodedScrollSpeed = try container.decodeIfPresent(Double.self, forKey: .autoScrollSpeed) ?? def.autoScrollSpeed
        self.autoScrollSpeed = min(3.0, max(0.5, decodedScrollSpeed))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(theme, forKey: .theme)
        try container.encode(fontFamily, forKey: .fontFamily)
        try container.encode(fontSize, forKey: .fontSize)
        try container.encode(lineHeight, forKey: .lineHeight)
        try container.encode(paragraphSpacing, forKey: .paragraphSpacing)
        try container.encode(pageMargin, forKey: .pageMargin)
        try container.encode(contentWidth, forKey: .contentWidth)
        try container.encode(blueLightFilter, forKey: .blueLightFilter)
        try container.encode(sidebarPinned, forKey: .sidebarPinned)
        // Secret keys are intentionally omitted from encoded wire payloads.
        try container.encode(tts, forKey: .tts)
        try container.encode(updatedAt, forKey: .updatedAt)
        try container.encode(readingMode, forKey: .readingMode)
        try container.encode(autoScrollSpeed, forKey: .autoScrollSpeed)
    }

    public func sanitizedForSync() -> SyncSettingsDTO {
        SyncSettingsDTO(
            theme: theme,
            fontFamily: fontFamily,
            fontSize: fontSize,
            lineHeight: lineHeight,
            paragraphSpacing: paragraphSpacing,
            pageMargin: pageMargin,
            contentWidth: contentWidth,
            blueLightFilter: blueLightFilter,
            sidebarPinned: sidebarPinned,
            tts: tts,
            readingMode: readingMode,
            autoScrollSpeed: autoScrollSpeed
        )
    }

    public mutating func applySyncSettings(_ sync: SyncSettingsDTO) {
        if let theme = sync.theme { self.theme = theme }
        if let fontFamily = sync.fontFamily { self.fontFamily = fontFamily }
        if let fontSize = sync.fontSize { self.fontSize = fontSize }
        if let lineHeight = sync.lineHeight { self.lineHeight = lineHeight }
        if let paragraphSpacing = sync.paragraphSpacing { self.paragraphSpacing = paragraphSpacing }
        if let pageMargin = sync.pageMargin { self.pageMargin = pageMargin }
        if let contentWidth = sync.contentWidth { self.contentWidth = contentWidth }
        if let blueLightFilter = sync.blueLightFilter { self.blueLightFilter = blueLightFilter }
        if let sidebarPinned = sync.sidebarPinned { self.sidebarPinned = sidebarPinned }
        if let tts = sync.tts {
            var resolved = tts
            resolved.voiceId = VietnameseNeuralVoices.resolveSupportedVoiceId(tts.voiceId)
            self.tts = resolved
        }
        if let readingMode = sync.readingMode { self.readingMode = readingMode }
        if let autoScrollSpeed = sync.autoScrollSpeed {
            self.autoScrollSpeed = min(3.0, max(0.5, autoScrollSpeed))
        }
        self.updatedAt = EpochMillis.now()
    }
}

/// Secret-free partial settings payload matching web `Partial<SyncSafeSettings>` in `syncCode.ts`.
public struct SyncSettingsDTO: Codable, Sendable, Equatable {
    public var theme: ReaderThemeId?
    public var fontFamily: ReaderFontId?
    public var fontSize: Double?
    public var lineHeight: Double?
    public var paragraphSpacing: Double?
    public var pageMargin: Double?
    public var contentWidth: Double?
    public var blueLightFilter: Double?
    public var sidebarPinned: Bool?
    public var tts: TTSSettings?
    public var readingMode: ReaderReadingMode?
    public var autoScrollSpeed: Double?

    public init(
        theme: ReaderThemeId? = nil,
        fontFamily: ReaderFontId? = nil,
        fontSize: Double? = nil,
        lineHeight: Double? = nil,
        paragraphSpacing: Double? = nil,
        pageMargin: Double? = nil,
        contentWidth: Double? = nil,
        blueLightFilter: Double? = nil,
        sidebarPinned: Bool? = nil,
        tts: TTSSettings? = nil,
        readingMode: ReaderReadingMode? = nil,
        autoScrollSpeed: Double? = nil
    ) {
        self.theme = theme
        self.fontFamily = fontFamily
        self.fontSize = fontSize
        self.lineHeight = lineHeight
        self.paragraphSpacing = paragraphSpacing
        self.pageMargin = pageMargin
        self.contentWidth = contentWidth
        self.blueLightFilter = blueLightFilter
        self.sidebarPinned = sidebarPinned
        self.tts = tts
        self.readingMode = readingMode
        self.autoScrollSpeed = autoScrollSpeed
    }
}

// MARK: - Core Library & Reader Wire DTOs

public struct NovelDTO: Identifiable, Codable, Sendable, Equatable {
    public var id: String
    public var title: String
    public var author: String
    public var genres: [String]
    public var description: String
    public var coverUrl: String
    public var coverAccent: String
    public var status: NovelStatus
    public var chapterCount: Int
    public var isSeeded: Bool?
    public var createdAt: Int64
    public var updatedAt: Int64
    public var sourceURL: String?
    /// Illustration / ornament data URLs keyed by the marker key used in chapter paragraphs.
    public var images: [String: String]?

    public init(
        id: String,
        title: String,
        author: String,
        genres: [String] = [],
        description: String = "",
        coverUrl: String = "",
        coverAccent: String = "#CFA25F",
        status: NovelStatus = .ongoing,
        chapterCount: Int = 0,
        isSeeded: Bool? = nil,
        createdAt: Int64 = EpochMillis.now(),
        updatedAt: Int64 = EpochMillis.now(),
        sourceURL: String? = nil,
        images: [String: String]? = nil
    ) {
        self.id = id
        self.title = title
        self.author = author
        self.genres = genres
        self.description = description
        self.coverUrl = coverUrl
        self.coverAccent = coverAccent
        self.status = status
        self.chapterCount = chapterCount
        self.isSeeded = isSeeded
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.sourceURL = sourceURL
        self.images = images
    }
}

public struct ChapterDTO: Identifiable, Codable, Sendable, Equatable {
    public var id: String
    public var novelId: String
    public var index: Int
    public var title: String
    public var paragraphs: [String]
    public var wordCount: Int
    public var createdAt: Int64
    public var updatedAt: Int64

    public init(
        id: String? = nil,
        novelId: String,
        index: Int,
        title: String,
        paragraphs: [String],
        wordCount: Int,
        createdAt: Int64 = EpochMillis.now(),
        updatedAt: Int64 = EpochMillis.now()
    ) {
        self.id = id ?? "\(novelId)::\(index)"
        self.novelId = novelId
        self.index = index
        self.title = title
        self.paragraphs = paragraphs
        self.wordCount = wordCount
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct ReadingProgressDTO: Codable, Sendable, Equatable {
    public var novelId: String
    public var chapterIndex: Int
    public var paragraphIndex: Int
    public var scrollPercent: Double
    public var lastReadAt: Int64

    public init(
        novelId: String,
        chapterIndex: Int,
        paragraphIndex: Int = 0,
        scrollPercent: Double = 0,
        lastReadAt: Int64 = EpochMillis.now()
    ) {
        self.novelId = novelId
        self.chapterIndex = chapterIndex
        self.paragraphIndex = paragraphIndex
        self.scrollPercent = scrollPercent
        self.lastReadAt = lastReadAt
    }
}

public struct BookmarkDTO: Identifiable, Codable, Sendable, Equatable {
    public var id: String
    public var novelId: String
    public var chapterIndex: Int
    public var chapterTitle: String
    public var paragraphIndex: Int
    public var excerpt: String
    public var note: String
    public var createdAt: Int64

    public init(
        id: String = UUID().uuidString,
        novelId: String,
        chapterIndex: Int,
        chapterTitle: String,
        paragraphIndex: Int,
        excerpt: String,
        note: String = "",
        createdAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.chapterIndex = chapterIndex
        self.chapterTitle = chapterTitle
        self.paragraphIndex = paragraphIndex
        self.excerpt = excerpt
        self.note = note
        self.createdAt = createdAt
    }
}

// MARK: - Backup & Cross-Device Sync Payloads

public struct BackupPayload: Codable, Sendable, Equatable {
    public var version: Int
    public var exportedAt: Int64
    public var appName: String
    public var novels: [NovelDTO]
    public var chapters: [ChapterDTO]
    public var progress: [ReadingProgressDTO]
    public var bookmarks: [BookmarkDTO]
    public var settings: ReaderSettings

    public static let supportedAppNames: Set<String> = ["Mặc Thanh", "Truyện Âm"]

    public init(
        version: Int = 1,
        exportedAt: Int64 = EpochMillis.now(),
        appName: String = "Mặc Thanh",
        novels: [NovelDTO],
        chapters: [ChapterDTO],
        progress: [ReadingProgressDTO],
        bookmarks: [BookmarkDTO],
        settings: ReaderSettings
    ) {
        self.version = version
        self.exportedAt = exportedAt
        self.appName = appName
        self.novels = novels
        self.chapters = chapters
        self.progress = progress
        self.bookmarks = bookmarks
        self.settings = settings
    }
}

public struct SyncPayload: Codable, Sendable, Equatable {
    public var v: Int
    public var exportedAt: Int64
    public var progress: [ReadingProgressDTO]
    public var bookmarks: [BookmarkDTO]
    public var settings: SyncSettingsDTO?

    public init(
        v: Int = 1,
        exportedAt: Int64 = EpochMillis.now(),
        progress: [ReadingProgressDTO],
        bookmarks: [BookmarkDTO],
        settings: SyncSettingsDTO? = nil
    ) {
        self.v = v
        self.exportedAt = exportedAt
        self.progress = progress
        self.bookmarks = bookmarks
        self.settings = settings
    }
}

public struct SyncMergeResult: Codable, Sendable, Equatable {
    public var progressMerged: Int
    public var progressSkippedOlder: Int
    public var bookmarksAdded: Int
    public var bookmarksSkippedDuplicate: Int
    public var settingsUpdated: Bool

    public init(
        progressMerged: Int = 0,
        progressSkippedOlder: Int = 0,
        bookmarksAdded: Int = 0,
        bookmarksSkippedDuplicate: Int = 0,
        settingsUpdated: Bool = false
    ) {
        self.progressMerged = progressMerged
        self.progressSkippedOlder = progressSkippedOlder
        self.bookmarksAdded = bookmarksAdded
        self.bookmarksSkippedDuplicate = bookmarksSkippedDuplicate
        self.settingsUpdated = settingsUpdated
    }
}

// MARK: - TTS Sentence & Sleep Timer Contracts

public struct TTSParagraphSpan: Codable, Sendable, Equatable {
    public var paragraphIndex: Int
    public var charOffset: Int
    public var charLength: Int
    public var paragraphStartRatio: Double
    public var paragraphEndRatio: Double

    public init(
        paragraphIndex: Int,
        charOffset: Int,
        charLength: Int,
        paragraphStartRatio: Double,
        paragraphEndRatio: Double
    ) {
        self.paragraphIndex = paragraphIndex
        self.charOffset = charOffset
        self.charLength = charLength
        self.paragraphStartRatio = paragraphStartRatio
        self.paragraphEndRatio = paragraphEndRatio
    }
}

public struct TTSSentence: Identifiable, Codable, Sendable, Equatable {
    public var id: Int { globalIndex }
    public var globalIndex: Int
    public var paragraphIndex: Int
    public var endParagraphIndex: Int?
    public var paragraphStartRatio: Double?
    public var paragraphEndRatio: Double?
    public var paragraphSpans: [TTSParagraphSpan]?
    public var sentenceIndex: Int
    public var text: String

    public init(
        globalIndex: Int,
        paragraphIndex: Int,
        endParagraphIndex: Int? = nil,
        paragraphStartRatio: Double? = nil,
        paragraphEndRatio: Double? = nil,
        paragraphSpans: [TTSParagraphSpan]? = nil,
        sentenceIndex: Int,
        text: String
    ) {
        self.globalIndex = globalIndex
        self.paragraphIndex = paragraphIndex
        self.endParagraphIndex = endParagraphIndex
        self.paragraphStartRatio = paragraphStartRatio
        self.paragraphEndRatio = paragraphEndRatio
        self.paragraphSpans = paragraphSpans
        self.sentenceIndex = sentenceIndex
        self.text = text
    }
}

public struct SleepTimerState: Codable, Sendable, Equatable {
    public var mode: SleepTimerMode
    public var totalSeconds: Int
    public var remainingSeconds: Int
    public var endTimestamp: Int64?
    public var isFadingOut: Bool
    public var volumeFactor: Double

    public static let initial = SleepTimerState(
        mode: .off,
        totalSeconds: 0,
        remainingSeconds: 0,
        endTimestamp: nil,
        isFadingOut: false,
        volumeFactor: 1.0
    )

    public init(
        mode: SleepTimerMode = .off,
        totalSeconds: Int = 0,
        remainingSeconds: Int = 0,
        endTimestamp: Int64? = nil,
        isFadingOut: Bool = false,
        volumeFactor: Double = 1.0
    ) {
        self.mode = mode
        self.totalSeconds = totalSeconds
        self.remainingSeconds = remainingSeconds
        self.endTimestamp = endTimestamp
        self.isFadingOut = isFadingOut
        self.volumeFactor = volumeFactor
    }
}

// MARK: - Import & AI Studio Contracts

public struct ParsedChapterInput: Codable, Sendable, Equatable {
    public var index: Int
    public var title: String
    public var paragraphs: [String]
    public var wordCount: Int

    public init(index: Int, title: String, paragraphs: [String], wordCount: Int) {
        self.index = index
        self.title = title
        self.paragraphs = paragraphs
        self.wordCount = wordCount
    }
}

public struct ParsedImportResult: Codable, Sendable, Equatable {
    public var suggestedTitle: String
    public var suggestedAuthor: String?
    public var suggestedDescription: String?
    public var suggestedCoverUrl: String?
    public var chapters: [ParsedChapterInput]
    public var removedSpamLines: Int
    public var sourceType: ImportSourceType
    /// Illustration / ornament data URLs keyed by the marker key used in chapter paragraphs.
    public var images: [String: String]?

    public init(
        suggestedTitle: String,
        suggestedAuthor: String? = nil,
        suggestedDescription: String? = nil,
        suggestedCoverUrl: String? = nil,
        chapters: [ParsedChapterInput],
        removedSpamLines: Int,
        sourceType: ImportSourceType,
        images: [String: String]? = nil
    ) {
        self.suggestedTitle = suggestedTitle
        self.suggestedAuthor = suggestedAuthor
        self.suggestedDescription = suggestedDescription
        self.suggestedCoverUrl = suggestedCoverUrl
        self.chapters = chapters
        self.removedSpamLines = removedSpamLines
        self.sourceType = sourceType
        self.images = images
    }
}

public struct AIRequestPayload: Codable, Sendable, Equatable {
    public var action: AIActionType
    public var novelTitle: String?
    public var chapterTitle: String?
    public var content: String
    public var term: String?

    public init(
        action: AIActionType,
        novelTitle: String? = nil,
        chapterTitle: String? = nil,
        content: String,
        term: String? = nil
    ) {
        self.action = action
        self.novelTitle = novelTitle
        self.chapterTitle = chapterTitle
        self.content = content
        self.term = term
    }
}

public struct AIMetadataResult: Codable, Sendable, Equatable {
    public var title: String
    public var author: String
    public var genres: [String]
    public var description: String

    public init(title: String, author: String, genres: [String], description: String) {
        self.title = title
        self.author = author
        self.genres = genres
        self.description = description
    }
}

public struct AIResponsePayload: Codable, Sendable, Equatable {
    public var ok: Bool
    public var action: AIActionType
    public var result: String?
    public var metadata: AIMetadataResult?
    public var error: String?

    public init(
        ok: Bool,
        action: AIActionType,
        result: String? = nil,
        metadata: AIMetadataResult? = nil,
        error: String? = nil
    ) {
        self.ok = ok
        self.action = action
        self.result = result
        self.metadata = metadata
        self.error = error
    }
}

// MARK: - Pronunciation Rules, Character Lore & AI Cache

public struct PronunciationRuleDTO: Identifiable, Codable, Sendable, Equatable {
    public var id: String
    public var novelId: String?
    public var pattern: String
    public var replacement: String
    public var isRegex: Bool
    public var isCaseSensitive: Bool
    public var isEnabled: Bool
    public var createdAt: Int64
    public var updatedAt: Int64

    public init(
        id: String = UUID().uuidString,
        novelId: String? = nil,
        pattern: String,
        replacement: String,
        isRegex: Bool = false,
        isCaseSensitive: Bool = false,
        isEnabled: Bool = true,
        createdAt: Int64 = EpochMillis.now(),
        updatedAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.pattern = pattern
        self.replacement = replacement
        self.isRegex = isRegex
        self.isCaseSensitive = isCaseSensitive
        self.isEnabled = isEnabled
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct CharacterLoreDTO: Identifiable, Codable, Sendable, Equatable {
    public var id: String
    public var novelId: String
    public var name: String
    public var aliases: [String]
    public var role: String
    public var realmOrTitle: String
    public var summary: String
    public var firstSeenChapterIndex: Int?
    public var createdAt: Int64
    public var updatedAt: Int64

    public init(
        id: String = UUID().uuidString,
        novelId: String,
        name: String,
        aliases: [String] = [],
        role: String = "",
        realmOrTitle: String = "",
        summary: String = "",
        firstSeenChapterIndex: Int? = nil,
        createdAt: Int64 = EpochMillis.now(),
        updatedAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.name = name
        self.aliases = aliases
        self.role = role
        self.realmOrTitle = realmOrTitle
        self.summary = summary
        self.firstSeenChapterIndex = firstSeenChapterIndex
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct AICacheEntryDTO: Identifiable, Codable, Sendable, Equatable {
    public var id: String
    public var novelId: String
    public var kind: String
    public var chapterIndex: Int?
    public var term: String?
    public var result: String
    public var updatedAt: Int64

    public init(
        id: String,
        novelId: String,
        kind: String,
        chapterIndex: Int? = nil,
        term: String? = nil,
        result: String,
        updatedAt: Int64 = EpochMillis.now()
    ) {
        self.id = id
        self.novelId = novelId
        self.kind = kind
        self.chapterIndex = chapterIndex
        self.term = term
        self.result = result
        self.updatedAt = updatedAt
    }
}

// MARK: - Cloud/LAN Auto-Sync, Web Scraper & Offline Voice Contracts

/// Secret-free Cloud/LAN sync configuration. Passwords and personal access tokens stay in Keychain.
public struct CloudSyncConfig: Codable, Sendable, Equatable {
    public var provider: CloudSyncProviderKind
    public var autoSyncEnabled: Bool
    public var endpointURL: String
    public var username: String
    public var gistId: String
    public var lastSyncedAt: Int64?

    public static let `default` = CloudSyncConfig(
        provider: .none,
        autoSyncEnabled: false,
        endpointURL: "",
        username: "",
        gistId: "",
        lastSyncedAt: nil
    )

    public init(
        provider: CloudSyncProviderKind = .none,
        autoSyncEnabled: Bool = false,
        endpointURL: String = "",
        username: String = "",
        gistId: String = "",
        lastSyncedAt: Int64? = nil
    ) {
        self.provider = provider
        self.autoSyncEnabled = autoSyncEnabled
        self.endpointURL = endpointURL
        self.username = username
        self.gistId = gistId
        self.lastSyncedAt = lastSyncedAt
    }
}

public struct WebChapterLink: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var index: Int
    public var title: String
    public var url: String

    public init(
        id: String = UUID().uuidString,
        index: Int,
        title: String,
        url: String
    ) {
        self.id = id
        self.index = index
        self.title = title
        self.url = url
    }
}

public struct WebNovelPreview: Codable, Sendable, Equatable {
    public var sourceURL: String
    public var title: String
    public var author: String
    public var description: String
    public var coverURL: String?
    public var chapters: [WebChapterLink]
    public var isSingleChapter: Bool

    public init(
        sourceURL: String,
        title: String,
        author: String = "",
        description: String = "",
        coverURL: String? = nil,
        chapters: [WebChapterLink] = [],
        isSingleChapter: Bool = false
    ) {
        self.sourceURL = sourceURL
        self.title = title
        self.author = author
        self.description = description
        self.coverURL = coverURL
        self.chapters = chapters
        self.isSingleChapter = isSingleChapter
    }
}

public struct OfflineVoicePackInfo: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var name: String
    public var description: String
    public var sizeMB: Double
    public var downloadURL: String
    public var configURL: String
    public var isInstalled: Bool

    public init(
        id: String,
        name: String,
        description: String = "",
        sizeMB: Double,
        downloadURL: String,
        configURL: String,
        isInstalled: Bool = false
    ) {
        self.id = id
        self.name = name
        self.description = description
        self.sizeMB = sizeMB
        self.downloadURL = downloadURL
        self.configURL = configURL
        self.isInstalled = isInstalled
    }
}
