/**
 * Shared Domain Models & Cross-Module Contracts for Mặc Thanh PWA
 * Owned by Coordinator. Workers MUST treat this file as read-only unless
 * explicitly coordinated on the swarm board.
 */

// ---------------------------------------------------------------------------
// 1. Reader Themes & Typography
// ---------------------------------------------------------------------------

export type ReaderThemeId =
  | "solarized-osaka-dark"
  | "solarized-osaka-light"
  | "soft-dark"
  | "oled-black"
  | "everforest-dark"
  | "nord"
  | "catppuccin-mocha"
  | "sepia"
  | "matcha"
  | "rose-pine-dawn"
  | "warm-light";

export type ReaderFontId =
  | "literata"
  | "lora"
  | "merriweather"
  | "be-vietnam-pro";

export interface ReaderThemeSpec {
  id: ReaderThemeId;
  label: string;
  description: string;
  bg: string;
  text: string;
  muted: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  accent: string;
  onAccent: string;
  isDark: boolean;
}

export const READER_THEMES: Record<ReaderThemeId, ReaderThemeSpec> = {
  "solarized-osaka-dark": {
    id: "solarized-osaka-dark",
    label: "Osaka Đêm",
    description:
      "Solarized Osaka tối sâu xanh đại dương, dịu mắt tuyệt đối khi đọc đêm",
    bg: "#001820",
    text: "#A3B6BA",
    muted: "#637D85",
    surface: "#04242E",
    surfaceElevated: "#093340",
    border: "#114251",
    accent: "#2AA198",
    onAccent: "#001820",
    isDark: true,
  },
  "solarized-osaka-light": {
    id: "solarized-osaka-light",
    label: "Osaka Sáng",
    description:
      "Solarized Osaka nền kem ấm cổ điển, sắc chữ xanh phiến sắc nét không chói",
    bg: "#FDF6E3",
    text: "#2E444B",
    muted: "#586E75",
    surface: "#EEE8D5",
    surfaceElevated: "#F6F0DE",
    border: "#D8D0B8",
    accent: "#1D837B",
    onAccent: "#FFFFFF",
    isDark: false,
  },
  "soft-dark": {
    id: "soft-dark",
    label: "Mực Đêm",
    description:
      "Khuyến nghị ban đêm trên iPhone OLED, chống bóng mờ tím khi cuộn",
    bg: "#121418",
    text: "#D4D7DF",
    muted: "#8A909E",
    surface: "#1A1D24",
    surfaceElevated: "#222630",
    border: "#2A2F3A",
    accent: "#CFA25F",
    onAccent: "#121418",
    isDark: true,
  },
  "oled-black": {
    id: "oled-black",
    label: "Huyền Mặc OLED",
    description: "Nền đen thuần tiết kiệm pin OLED, chữ xám dịu không lóa",
    bg: "#000000",
    text: "#A7ACB5",
    muted: "#6E7480",
    surface: "#0D0E12",
    surfaceElevated: "#15171E",
    border: "#1F222A",
    accent: "#C69956",
    onAccent: "#000000",
    isDark: true,
  },
  "everforest-dark": {
    id: "everforest-dark",
    label: "Rừng Sâu",
    description:
      "Everforest tối tông rêu ấm và chữ giấy ngà, giảm mỏi mắt khi đọc dài",
    bg: "#232A2E",
    text: "#D3C6AA",
    muted: "#859289",
    surface: "#2D353B",
    surfaceElevated: "#343F44",
    border: "#475258",
    accent: "#A7C080",
    onAccent: "#1E2428",
    isDark: true,
  },
  nord: {
    id: "nord",
    label: "Bắc Âu",
    description: "Bảng màu Nord xanh băng Bắc Cực, êm mắt và thanh thoát",
    bg: "#242933",
    text: "#D8DEE9",
    muted: "#8893A6",
    surface: "#2E3440",
    surfaceElevated: "#3B4252",
    border: "#434C5E",
    accent: "#88C0D0",
    onAccent: "#1E232C",
    isDark: true,
  },
  "catppuccin-mocha": {
    id: "catppuccin-mocha",
    label: "Mocha Đêm",
    description: "Catppuccin Mocha tông trầm pastel oải hương nhẹ nhàng ban đêm",
    bg: "#1E1E2E",
    text: "#CDD6F4",
    muted: "#9399B2",
    surface: "#252538",
    surfaceElevated: "#313244",
    border: "#45475A",
    accent: "#CBA6F7",
    onAccent: "#1E1E2E",
    isDark: true,
  },
  sepia: {
    id: "sepia",
    label: "Giấy Cổ",
    description: "Tông giấy cổ ấm mắt, phù hợp đọc lâu ban ngày",
    bg: "#F3EBD8",
    text: "#3C2F1E",
    muted: "#78654C",
    surface: "#E9DEC4",
    surfaceElevated: "#F8F2E4",
    border: "#D7C7A3",
    accent: "#8F5422",
    onAccent: "#FFFFFF",
    isDark: false,
  },
  matcha: {
    id: "matcha",
    label: "Trúc Diệp",
    description: "Sắc xanh trúc dịu nhẹ giúp giảm mỏi điều tiết mắt",
    bg: "#E7EFE5",
    text: "#233024",
    muted: "#506652",
    surface: "#DAE6D7",
    surfaceElevated: "#EFF5ED",
    border: "#BFD1BA",
    accent: "#2C6B49",
    onAccent: "#FFFFFF",
    isDark: false,
  },
  "rose-pine-dawn": {
    id: "rose-pine-dawn",
    label: "Hồng Mai",
    description:
      "Rosé Pine Dawn giấy kem ánh hồng cổ điển, dịu dàng cho ngôn tình & văn học",
    bg: "#FAF4ED",
    text: "#46415C",
    muted: "#797593",
    surface: "#F2E9E1",
    surfaceElevated: "#FFFAF3",
    border: "#DFD5CD",
    accent: "#B4637A",
    onAccent: "#FFFFFF",
    isDark: false,
  },
  "warm-light": {
    id: "warm-light",
    label: "Giấy Sáng",
    description: "Nền giấy sáng tinh gọn, tương phản thanh lịch không chói gắt",
    bg: "#FAF8F4",
    text: "#1F1E1C",
    muted: "#68655E",
    surface: "#F0EDE6",
    surfaceElevated: "#FFFFFF",
    border: "#E2DDD3",
    accent: "#9E5A1A",
    onAccent: "#FFFFFF",
    isDark: false,
  },
};

export const THEME_ORDER: ReaderThemeId[] = [
  "solarized-osaka-dark",
  "soft-dark",
  "oled-black",
  "everforest-dark",
  "nord",
  "catppuccin-mocha",
  "solarized-osaka-light",
  "sepia",
  "matcha",
  "rose-pine-dawn",
  "warm-light",
];

export function isSupportedThemeId(
  id: string | undefined
): id is ReaderThemeId {
  return !!id && Object.prototype.hasOwnProperty.call(READER_THEMES, id);
}

export function resolveSupportedThemeId(
  id: string | undefined
): ReaderThemeId {
  if (isSupportedThemeId(id)) return id;
  return "soft-dark";
}

export interface ReaderSettings {
  id: "default";
  theme: ReaderThemeId;
  fontFamily: ReaderFontId;
  fontSize: number; // 14..32 px
  lineHeight: number; // 1.4..2.4
  paragraphSpacing: number; // 0.6..2.2 em
  pageMargin: number; // 12..48 px (mobile/tablet horizontal padding)
  contentWidth: number; // 680..1280 px (desktop reading column max-width)
  blueLightFilter: number; // 0..40 (% opacity of warm amber overlay)
  sidebarPinned: boolean; // Desktop TOC sidebar pin state
  readingMode?: "scroll" | "paged";
  autoScrollSpeed?: number;
  geminiApiKey?: string; // Optional user-supplied Gemini API key (stored locally)
  googleCloudApiKey?: string; // Optional user-supplied Google Cloud TTS key (stored locally)
  azureSpeechKey?: string; // Optional user-supplied Azure Speech F0 key (stored locally)
  azureSpeechRegion?: string; // Optional Azure Speech region (default "southeastasia")
  elevenLabsApiKey?: string; // Optional user-supplied ElevenLabs API key (stored locally)
  fptAiApiKey?: string; // Optional user-supplied FPT.AI API key (stored locally)
  tts: TTSSettings;
  updatedAt: number;
}

export type NarrationStyleId = "natural" | "wuxia" | "bedtime" | "dramatic";

export type AmbientSoundMode = "off" | "rain" | "wind" | "fireplace";

export type GeminiTTSModelMode = "auto" | "flash" | "flash-lite";

export type GoogleCloudTTSTier = "chirp3-hd" | "neural2";

export const DEFAULT_TTS_SETTINGS: TTSSettings = {
  provider: "edge-tts",
  voiceId: "tiktok-huong",
  rate: 1.05,
  pitch: 0,
  narrationStyle: "natural",
  dialogueMode: false,
  geminiModelMode: "auto",
  geminiStreaming: true,
  googleCloudTier: "chirp3-hd",
  ambientMode: "off",
  ambientVolume: 0.15,
  autoAdvanceChapter: true,
  autoScroll: true,
  keepAwake: true,
};

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  id: "default",
  theme: "soft-dark",
  fontFamily: "literata",
  fontSize: 19,
  lineHeight: 1.8,
  paragraphSpacing: 1.15,
  pageMargin: 20,
  contentWidth: 960,
  blueLightFilter: 0,
  sidebarPinned: false,
  readingMode: "scroll",
  autoScrollSpeed: 1.0,
  geminiApiKey: "",
  googleCloudApiKey: "",
  azureSpeechKey: "",
  azureSpeechRegion: "southeastasia",
  elevenLabsApiKey: "",
  fptAiApiKey: "",
  tts: DEFAULT_TTS_SETTINGS,
  updatedAt: 0,
};

// ---------------------------------------------------------------------------
// 2. Novels, Chapters, Progress & Bookmarks (Dexie.js schema)
// ---------------------------------------------------------------------------

export interface Novel {
  id: string; // URL-safe slug, e.g. "muc-than-ky"
  title: string;
  author: string;
  genres: string[];
  description: string;
  coverUrl: string; // Data URL (SVG or PNG) or /covers/... path
  coverAccent: string; // Hex accent for cards & fallback cover
  /** Shared chapter illustrations keyed by EPUB path, referenced by [[img:role:key]] paragraphs */
  images?: Record<string, string>;
  status: "ongoing" | "completed";
  chapterCount: number;
  sourceUrl?: string;
  isSeeded?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Chapter {
  id: string; // `${novelId}::${index}`
  novelId: string;
  index: number; // 1-based chapter order
  title: string;
  paragraphs: string[]; // Clean paragraphs (no empty/ad lines)
  wordCount: number;
  createdAt: number;
  updatedAt: number;
}

export type ChapterSummary = Omit<Chapter, "paragraphs">;

export interface ReadingProgress {
  novelId: string; // Primary key
  chapterIndex: number; // 1-based
  paragraphIndex: number; // 0-based paragraph inside chapter
  scrollPercent: number; // 0..100
  lastReadAt: number;
}

export interface Bookmark {
  id: string; // UUID or timestamp-based key
  novelId: string;
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  excerpt: string; // Short snippet of bookmarked paragraph
  note: string;
  createdAt: number;
}

export interface PronunciationRule {
  id: string;
  novelId?: string; // Undefined = global across all novels
  pattern: string;
  replacement: string;
  isRegex?: boolean;
  isCaseSensitive?: boolean;
  isEnabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export type CharacterLoreCategory = "character" | "realm" | "faction";

export interface CharacterLoreEntry {
  id: string;
  novelId: string;
  name: string;
  aliases: string[];
  category: CharacterLoreCategory;
  role: string;
  realmOrTitle?: string;
  summary: string;
  firstSeenChapterIndex: number;
  updatedAt: number;
}

export interface NovelSearchMatch {
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  before: string;
  match: string;
  after: string;
}

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  appName: "Mặc Thanh" | "Truyện Âm";
  novels: Novel[];
  chapters: Chapter[];
  progress: ReadingProgress[];
  bookmarks: Bookmark[];
  settings: ReaderSettings;
  pronunciationRules?: PronunciationRule[];
  characterLore?: CharacterLoreEntry[];
}

// ---------------------------------------------------------------------------
// 3. Text-to-Speech & Sleep Timer
// ---------------------------------------------------------------------------

export type TTSProviderId =
  | "edge-tts"
  | "web-speech"
  | "google-cloud"
  | "fpt-ai"
  | "elevenlabs";

export type VoiceRegion = "bac" | "trung" | "nam" | "quoc-te";

export type VoiceEngine =
  | "edge"
  | "tiktok"
  | "gemini"
  | "gcloud"
  | "elevenlabs"
  | "fpt"
  | "vieneu";

export interface CustomGeminiVoice {
  /** Local app ID: "gemini-custom:<voice_...>" or "gemini-ext:<upstream_id>" */
  id: string;
  /** Upstream Gemini Voices API ID */
  upstreamId: string;
  name: string;
  gender: "female" | "male";
  voiceType: "prebuilt" | "prompted" | "replicated";
  description: string;
  baseVoice?: string;
  languageCode?: string;
  createdAt: number;
}

export interface TTSVoiceOption {
  id: string;
  name: string;
  gender: "female" | "male";
  /** Vùng giọng đọc: miền Bắc / miền Trung / miền Nam / giọng quốc tế đọc tiếng Việt */
  region?: VoiceRegion;
  locale: string;
  provider: TTSProviderId;
  badge?: string;
  description: string;
  /** True với các giọng thuần Việt (TikTok Native VN / Gemini AI Studio / FPT.AI) */
  nativeVietnamese: boolean;
  /** Thể loại truyện gợi ý cho giọng đọc này */
  recommendedGenres?: string[];
  /** Thông số đã tinh chỉnh riêng cho giọng này khi đọc truyện chữ */
  recommendedRate: number;
  recommendedPitch: number;
  /** Engine backend: edge, tiktok, gemini, gcloud (Chirp 3 HD / Neural2), elevenlabs, fpt */
  engine: VoiceEngine;
  /** Exact TikTok neural voice ID when engine === "tiktok" */
  tiktokVoice?: string;
  /** Exact Microsoft Edge Neural voice ShortName when engine === "edge" */
  edgeVoice?: string;
  /** Exact Google Extended Voice Library ID / custom voice_... when engine === "gemini" */
  geminiVoice?: string;
  /** Exact Google Cloud TTS voice name (e.g. vi-VN-Chirp3-HD-Kore) when engine === "gcloud" */
  gcloudVoice?: string;
  /** Exact ElevenLabs voice ID when engine === "elevenlabs" */
  elevenLabsVoiceId?: string;
  /** Exact FPT.AI voice slug (e.g. banmai) when engine === "fpt" */
  fptVoice?: string;
  /** Exact VieNeu-TTS v3 Turbo voice ID (e.g. Ngoc, Binh) when engine === "vieneu" */
  vieneuVoice?: string;
  /** True for user-created or saved Extended Library Gemini voices */
  isCustom?: boolean;
  /** Gemini Voices API origin type */
  voiceType?: "prebuilt" | "prompted" | "replicated";
  /** Baseline Vietnamese audiobook speech_metadata.style prompt */
  defaultStyle?: string;
}

export const VIETNAMESE_NEURAL_VOICES: TTSVoiceOption[] = [
  {
    id: "tiktok-huong",
    name: "Nữ Bắc · Trầm Ấm",
    gender: "female",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Khuyên dùng",
    description: "Giọng nữ Bắc trầm ấm, kể chuyện tự nhiên như sách nói, miễn phí không giới hạn",
    nativeVietnamese: true,
    recommendedGenres: ["Ngôn tình", "Đêm khuya"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "tiktok",
    tiktokVoice: "vi_female_huong",
  },
  {
    id: "tiktok-bv074",
    name: "Nữ Bắc · Sáng Rõ",
    gender: "female",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Thuần Việt",
    description: "Giọng nữ miền Bắc sáng rõ, nhịp đọc linh hoạt, phát âm tiếng Việt chuẩn tự nhiên",
    nativeVietnamese: true,
    recommendedGenres: ["Đô thị", "Ngôn tình", "Huyền huyễn"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "tiktok",
    tiktokVoice: "BV074_streaming",
  },
  {
    id: "edge-emma",
    name: "Nữ · Tải Nhanh",
    gender: "female",
    region: "quoc-te",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Mượt nhanh",
    description: "Giọng nữ mượt rõ, hỗ trợ chỉnh tốc độ & cao độ trực tiếp, miễn phí",
    nativeVietnamese: false,
    recommendedGenres: ["Đô thị", "Khoa huyễn"],
    recommendedRate: 1.1,
    recommendedPitch: 0,
    engine: "edge",
    edgeVoice: "en-US-EmmaMultilingualNeural",
  },
  {
    id: "edge-ava",
    name: "Nữ · Trong Trẻo",
    gender: "female",
    region: "quoc-te",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Biểu cảm",
    description: "Giọng nữ trong trẻo, sinh động, chỉnh được tốc độ & cao độ trực tiếp",
    nativeVietnamese: false,
    recommendedGenres: ["Ngôn tình", "Học đường"],
    recommendedRate: 1.08,
    recommendedPitch: 0,
    engine: "edge",
    edgeVoice: "en-US-AvaMultilingualNeural",
  },
  {
    id: "pro-nu-bac-sang",
    name: "Nữ Bắc · Tự Nhiên AI",
    gender: "female",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "AI Studio",
    description: "Giọng nữ Hà Nội phòng thu AI, biểu cảm hội thoại liền mạch như người đọc (có thể tự chuyển giọng dự phòng khi hết lượt)",
    nativeVietnamese: true,
    recommendedGenres: ["Ngôn tình", "Văn học"],
    recommendedRate: 1.1,
    recommendedPitch: 0,
    engine: "gemini",
    geminiVoice: "vi-vn-training-5",
    defaultStyle:
      "warm clear northern Vietnamese female audiobook narrator, poised fluent storytelling at steady natural pace, crisp brief comma beats keeping long clauses connected, clean gentle downward sentence endings, subtle conversational lift on dialogue, smooth Sino-Vietnamese phrasing, clean studio audio with soft inaudible breaths, never theatrical or news-anchor stiff",
  },
  {
    id: "tiktok-bv560",
    name: "Nam Nam · Truyền Cảm",
    gender: "male",
    region: "nam",
    locale: "vi-VN",
    provider: "edge-tts",
    description: "Giọng nam miền Nam ấm áp, truyền cảm, hợp nghe chuyện dài tập",
    nativeVietnamese: true,
    recommendedGenres: ["Đô thị", "Đời thường"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "tiktok",
    tiktokVoice: "BV560_streaming",
  },
  {
    id: "tiktok-bv075",
    name: "Nam Bắc · Trầm Rõ",
    gender: "male",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    description: "Giọng nam miền Bắc trầm rõ, dứt khoát cho tiên hiệp và kiếm hiệp",
    nativeVietnamese: true,
    recommendedGenres: ["Tiên hiệp", "Kiếm hiệp"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "tiktok",
    tiktokVoice: "BV075_streaming",
  },
  {
    id: "edge-brian",
    name: "Nam · Ấm Áp",
    gender: "male",
    region: "quoc-te",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Biểu cảm",
    description: "Giọng nam ấm áp, kể chuyện tự nhiên, hỗ trợ chỉnh tốc độ & cao độ trực tiếp",
    nativeVietnamese: false,
    recommendedGenres: ["Khoa huyễn", "Tiên hiệp"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "edge",
    edgeVoice: "en-US-BrianMultilingualNeural",
  },
  {
    id: "pro-nam-bac-am",
    name: "Nam Bắc · Tự Nhiên AI",
    gender: "male",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "AI Studio",
    description: "Giọng nam Bắc phòng thu AI, rõ chữ, kể chuyện mượt mà cho tiên hiệp và kiếm hiệp (có thể tự chuyển giọng dự phòng khi hết lượt)",
    nativeVietnamese: true,
    recommendedGenres: ["Tiên hiệp", "Kiếm hiệp", "Huyền huyễn"],
    recommendedRate: 1.1,
    recommendedPitch: 0,
    engine: "gemini",
    geminiVoice: "vi-vn-assistant-5",
    defaultStyle:
      "warm resonant northern Vietnamese male audiobook narrator, steady poised storytelling flow for wuxia and xianxia, crisp brief comma beats, clear sentence cadence, subtle natural character distinction in dialogue without overacting, smooth Sino-Vietnamese phrasing, not stiff or broadcaster style",
  },
  // +4 Gemini 3.8 Studio prebuilt voices
  {
    id: "gemini-sulafat",
    name: "Nữ Bắc · Ấm Dịu AI",
    gender: "female",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "AI Studio",
    description: "Giọng nữ Sulafat ấm dịu, sâu lắng của Gemini 3.8 TTS, hợp văn học & ngôn tình đêm khuya",
    nativeVietnamese: true,
    recommendedGenres: ["Ngôn tình", "Đêm khuya"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "gemini",
    geminiVoice: "Sulafat",
    voiceType: "prebuilt",
    defaultStyle:
      "warm gentle Vietnamese female audiobook narrator, soothing steady phrasing, natural soft sentence endings, smooth Sino-Vietnamese diction, intimate studio quality",
  },
  {
    id: "gemini-vindemiatrix",
    name: "Nữ Nam · Nhẹ Nhàng AI",
    gender: "female",
    region: "nam",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "AI Studio",
    description: "Giọng nữ Vindemiatrix mềm mại, tinh tế của Gemini 3.8 TTS, giàu cảm xúc hội thoại",
    nativeVietnamese: true,
    recommendedGenres: ["Ngôn tình", "Cổ trang"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "gemini",
    geminiVoice: "Vindemiatrix",
    voiceType: "prebuilt",
    defaultStyle:
      "soft delicate southern Vietnamese female audiobook narrator, fluid conversational grace, crisp brief comma pauses, gentle expressive nuance on dialogue",
  },
  {
    id: "gemini-charon",
    name: "Nam Bắc · Đĩnh Đạc AI",
    gender: "male",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "AI Studio",
    description: "Giọng nam Charon rõ nét, đĩnh đạc của Gemini 3.8 TTS, chuẩn sắc thái kể chuyện kiếm hiệp",
    nativeVietnamese: true,
    recommendedGenres: ["Kiếm hiệp", "Lịch sử"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "gemini",
    geminiVoice: "Charon",
    voiceType: "prebuilt",
    defaultStyle:
      "poised informative northern Vietnamese male audiobook narrator, dignified measured pacing, clear authoritative Sino-Vietnamese articulation, crisp punctuation cadence",
  },
  {
    id: "gemini-enceladus",
    name: "Nam Nam · Truyền Thần AI",
    gender: "male",
    region: "nam",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "AI Studio",
    description: "Giọng nam Enceladus hơi thở nhẹ tự nhiên của Gemini 3.8 TTS, rất cuốn cho tiên hiệp dài tập",
    nativeVietnamese: true,
    recommendedGenres: ["Tiên hiệp", "Huyền huyễn"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "gemini",
    geminiVoice: "Enceladus",
    voiceType: "prebuilt",
    defaultStyle:
      "breathy expressive southern Vietnamese male audiobook narrator, immersive atmospheric storytelling, fluid emotional phrasing for long xianxia chapters",
  },
  // +4 Google Cloud Chirp 3: HD voices
  {
    id: "gcloud-chirp3-kore",
    name: "Nữ Bắc · Chirp 3 HD",
    gender: "female",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Chirp 3 HD",
    description: "Google Cloud Chirp 3: HD sắc nét, tự nhiên vượt trội so với Neural2 (tự dự phòng Neural2 nếu lỗi)",
    nativeVietnamese: true,
    recommendedGenres: ["Đô thị", "Ngôn tình"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "gcloud",
    gcloudVoice: "vi-VN-Chirp3-HD-Kore",
  },
  {
    id: "gcloud-chirp3-aoede",
    name: "Nữ Nam · Chirp 3 HD",
    gender: "female",
    region: "nam",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Chirp 3 HD",
    description: "Google Cloud Chirp 3: HD giọng nữ thoáng sáng, tự nhiên mượt mà cho truyện dài",
    nativeVietnamese: true,
    recommendedGenres: ["Ngôn tình", "Đời thường"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "gcloud",
    gcloudVoice: "vi-VN-Chirp3-HD-Aoede",
  },
  {
    id: "gcloud-chirp3-charon",
    name: "Nam Bắc · Chirp 3 HD",
    gender: "male",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Chirp 3 HD",
    description: "Google Cloud Chirp 3: HD giọng nam rõ ràng, dày dặn, rất hợp tiên hiệp & kiếm hiệp",
    nativeVietnamese: true,
    recommendedGenres: ["Tiên hiệp", "Kiếm hiệp"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "gcloud",
    gcloudVoice: "vi-VN-Chirp3-HD-Charon",
  },
  {
    id: "gcloud-chirp3-orus",
    name: "Nam Bắc · Dứt Khoát HD",
    gender: "male",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Chirp 3 HD",
    description: "Google Cloud Chirp 3: HD giọng nam Orus rắn rỏi, dứt khoát cho cảnh giao chiến kịch tính",
    nativeVietnamese: true,
    recommendedGenres: ["Huyền huyễn", "Hành động"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "gcloud",
    gcloudVoice: "vi-VN-Chirp3-HD-Orus",
  },
  // +4 FPT.AI Voices (Thuần Việt)
  {
    id: "fpt-banmai",
    name: "Ban Mai · Nữ Bắc",
    gender: "female",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "FPT.AI",
    description: "Giọng nữ miền Bắc kinh điển của FPT.AI, phát âm Hán-Việt chuẩn xác (cần khóa FPT.AI)",
    nativeVietnamese: true,
    recommendedGenres: ["Ngôn tình", "Văn học"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "fpt",
    fptVoice: "banmai",
  },
  {
    id: "fpt-linhsan",
    name: "Linh San · Nữ Nam",
    gender: "female",
    region: "nam",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "FPT.AI",
    description: "Giọng nữ miền Nam ngọt dịu của FPT.AI, dễ nghe nhiều giờ liền (cần khóa FPT.AI)",
    nativeVietnamese: true,
    recommendedGenres: ["Ngôn tình", "Đô thị"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "fpt",
    fptVoice: "linhsan",
  },
  {
    id: "fpt-leminh",
    name: "Lê Minh · Nam Bắc",
    gender: "male",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "FPT.AI",
    description: "Giọng nam miền Bắc trầm tĩnh của FPT.AI, hợp tiên hiệp & kiếm hiệp (cần khóa FPT.AI)",
    nativeVietnamese: true,
    recommendedGenres: ["Tiên hiệp", "Kiếm hiệp"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "fpt",
    fptVoice: "leminh",
  },
  {
    id: "fpt-giahao",
    name: "Gia Hào · Nam Nam",
    gender: "male",
    region: "nam",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "FPT.AI",
    description: "Giọng nam miền Nam ấm sáng của FPT.AI, kể chuyện tự nhiên (cần khóa FPT.AI)",
    nativeVietnamese: true,
    recommendedGenres: ["Đô thị", "Đời thường"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "fpt",
    fptVoice: "giahao",
  },
  // +2 VieNeu-TTS v3 Turbo voices (Local / Self-hosted OpenAI-compatible 48kHz Vietnamese)
  {
    id: "vieneu-ngoc-bac",
    name: "Ngọc · VieNeu 48kHz",
    gender: "female",
    region: "bac",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Local AI",
    description:
      "VieNeu-TTS v3 Turbo tiếng Việt 48kHz chạy máy local/LAN (cần biến VIENEU_TTS_URL, tự fallback nếu tắt)",
    nativeVietnamese: true,
    recommendedGenres: ["Ngôn tình", "Văn học", "Tiên hiệp"],
    recommendedRate: 1.0,
    recommendedPitch: 0,
    engine: "vieneu",
    vieneuVoice: "Ngoc",
  },
  {
    id: "vieneu-binh-nam",
    name: "Bình · VieNeu 48kHz",
    gender: "male",
    region: "nam",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Local AI",
    description:
      "VieNeu-TTS v3 Turbo giọng nam 48kHz chạy máy local/LAN (cần biến VIENEU_TTS_URL, tự fallback nếu tắt)",
    nativeVietnamese: true,
    recommendedGenres: ["Tiên hiệp", "Kiếm hiệp", "Đô thị"],
    recommendedRate: 1.0,
    recommendedPitch: 0,
    engine: "vieneu",
    vieneuVoice: "Binh",
  },
  // +2 ElevenLabs Multilingual v2 voices
  {
    id: "elevenlabs-rachel",
    name: "Rachel · Đa Ngôn Ngữ",
    gender: "female",
    region: "quoc-te",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "ElevenLabs",
    description: "ElevenLabs Multilingual v2 giọng nữ mịn ấm, giàu biểu cảm điện ảnh (cần khóa ElevenLabs)",
    nativeVietnamese: false,
    recommendedGenres: ["Văn học", "Ngôn tình"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "elevenlabs",
    elevenLabsVoiceId: "21m00Tcm4TlvDq8ikWAM",
  },
  {
    id: "elevenlabs-adam",
    name: "Adam · Đa Ngôn Ngữ",
    gender: "male",
    region: "quoc-te",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "ElevenLabs",
    description: "ElevenLabs Multilingual v2 giọng nam trầm vang kiểu audiobook quốc tế (cần khóa ElevenLabs)",
    nativeVietnamese: false,
    recommendedGenres: ["Kiếm hiệp", "Khoa huyễn"],
    recommendedRate: 1.05,
    recommendedPitch: 0,
    engine: "elevenlabs",
    elevenLabsVoiceId: "pNInz6obpgDQGcFmaJgB",
  },
];

export const DEFAULT_VOICE_ID = "tiktok-huong";

export const LEGACY_VOICE_MAP: Record<string, string> = {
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
};

const DYNAMIC_GEMINI_VOICE_RE = /^gemini-(?:custom|ext):[A-Za-z0-9_.:-]{2,128}$/;

export function isDynamicGeminiVoiceId(id: string | undefined): boolean {
  return !!id && DYNAMIC_GEMINI_VOICE_RE.test(id.trim());
}

export function extractDynamicGeminiUpstreamId(id: string): string | null {
  const trimmed = id.trim();
  if (!DYNAMIC_GEMINI_VOICE_RE.test(trimmed)) return null;
  const idx = trimmed.indexOf(":");
  return idx >= 0 ? trimmed.slice(idx + 1) : null;
}

export function getVoiceEngineForId(voiceId: string): VoiceEngine {
  if (isDynamicGeminiVoiceId(voiceId)) return "gemini";
  return (
    VIETNAMESE_NEURAL_VOICES.find((v) => v.id === voiceId)?.engine ?? "tiktok"
  );
}

export function resolveVoiceSpec(
  voiceId: string,
  customVoices?: CustomGeminiVoice[]
): TTSVoiceOption {
  const trimmed = voiceId.trim();
  const staticMatch = VIETNAMESE_NEURAL_VOICES.find((v) => v.id === trimmed);
  if (staticMatch) return staticMatch;

  const customMatch = customVoices?.find((v) => v.id === trimmed);
  if (customMatch) {
    return {
      id: customMatch.id,
      name: customMatch.name,
      gender: customMatch.gender,
      region: customMatch.languageCode?.toLowerCase().startsWith("vi")
        ? "bac"
        : "quoc-te",
      locale: customMatch.languageCode || "vi-VN",
      provider: "edge-tts",
      badge:
        customMatch.voiceType === "replicated"
          ? "Nhân bản"
          : customMatch.voiceType === "prompted"
            ? "Tự tạo"
            : "Mở rộng",
      description:
        customMatch.description ||
        "Giọng Gemini 3.8 tùy chỉnh từ Phòng thu giọng AI",
      nativeVietnamese: true,
      recommendedRate: 1.05,
      recommendedPitch: 0,
      engine: "gemini",
      geminiVoice: customMatch.upstreamId,
      isCustom: true,
      voiceType: customMatch.voiceType,
      defaultStyle:
        "warm natural Vietnamese audiobook narrator, clear diction, poised storytelling cadence",
    };
  }

  const upstreamId = extractDynamicGeminiUpstreamId(trimmed);
  if (upstreamId) {
    const isCustom = trimmed.startsWith("gemini-custom:");
    return {
      id: trimmed,
      name: isCustom ? "Giọng AI tùy chỉnh" : `Gemini · ${upstreamId}`,
      gender: "female",
      region: "bac",
      locale: "vi-VN",
      provider: "edge-tts",
      badge: isCustom ? "Tự tạo" : "Mở rộng",
      description: "Giọng Gemini 3.8 tùy chỉnh / Kho giọng mở rộng",
      nativeVietnamese: true,
      recommendedRate: 1.05,
      recommendedPitch: 0,
      engine: "gemini",
      geminiVoice: upstreamId,
      isCustom: true,
      voiceType: isCustom ? "prompted" : "prebuilt",
      defaultStyle:
        "warm natural Vietnamese audiobook narrator, clear diction, poised storytelling cadence",
    };
  }

  const mapped = LEGACY_VOICE_MAP[trimmed];
  if (mapped) {
    const mappedMatch = VIETNAMESE_NEURAL_VOICES.find((v) => v.id === mapped);
    if (mappedMatch) return mappedMatch;
  }

  return VIETNAMESE_NEURAL_VOICES.find((v) => v.id === DEFAULT_VOICE_ID)!;
}

export function isSupportedVoiceId(id: string | undefined): boolean {
  if (!id) return false;
  const trimmed = id.trim();
  return (
    isDynamicGeminiVoiceId(trimmed) ||
    VIETNAMESE_NEURAL_VOICES.some((v) => v.id === trimmed)
  );
}

export function resolveSupportedVoiceId(id: string | undefined): string {
  if (!id) return DEFAULT_VOICE_ID;
  const trimmed = id.trim();
  if (isSupportedVoiceId(trimmed)) return trimmed;
  const mapped = LEGACY_VOICE_MAP[trimmed];
  if (mapped && isSupportedVoiceId(mapped)) return mapped;
  return DEFAULT_VOICE_ID;
}

export interface TTSSettings {
  provider: TTSProviderId;
  voiceId: string;
  rate: number; // 0.75..2.5
  pitch: number; // -20..+20 (Hz / %)
  narrationStyle?: NarrationStyleId;
  dialogueMode?: boolean;
  geminiModelMode?: GeminiTTSModelMode;
  geminiStreaming?: boolean;
  googleCloudTier?: GoogleCloudTTSTier;
  ambientMode?: AmbientSoundMode;
  ambientVolume?: number; // 0.05..0.35
  autoAdvanceChapter: boolean;
  autoScroll: boolean;
  keepAwake: boolean;
}

export interface TTSParagraphSpan {
  paragraphIndex: number;
  /** Character offset of this paragraph slice inside TTSSentence.text */
  charOffset: number;
  /** Character length of this paragraph slice inside TTSSentence.text */
  charLength: number;
  /** Normalized start ratio (0..1) within its source paragraph */
  paragraphStartRatio: number;
  /** Normalized end ratio (0..1) within its source paragraph */
  paragraphEndRatio: number;
}

export interface TTSSentence {
  globalIndex: number;
  paragraphIndex: number;
  /** Last paragraph index covered by this chunk (equals paragraphIndex for single-paragraph chunks) */
  endParagraphIndex?: number;
  /** Normalized start ratio (0..1) within paragraphIndex when a long paragraph is split across chunks */
  paragraphStartRatio?: number;
  /** Normalized end ratio (0..1) within endParagraphIndex ?? paragraphIndex */
  paragraphEndRatio?: number;
  /** Ordered spans covering every paragraph slice contained in text */
  paragraphSpans?: TTSParagraphSpan[];
  sentenceIndex: number;
  text: string;
}

export type SleepTimerMode = "off" | "duration" | "end-of-chapter";

export interface SleepTimerState {
  mode: SleepTimerMode;
  totalSeconds: number;
  remainingSeconds: number;
  endTimestamp: number | null; // epoch ms when mode === 'duration'
  isFadingOut: boolean;
  volumeFactor: number; // 0..1 computed for final 10 seconds
}

// ---------------------------------------------------------------------------
// 4. Import & AI Studio Contracts
// ---------------------------------------------------------------------------

export interface ParsedChapterInput {
  index: number;
  title: string;
  paragraphs: string[];
  wordCount: number;
}

export interface ParsedImportResult {
  suggestedTitle: string;
  suggestedAuthor?: string;
  suggestedDescription?: string;
  suggestedCoverUrl?: string;
  /** Shared chapter illustrations keyed by EPUB path */
  images?: Record<string, string>;
  chapters: ParsedChapterInput[];
  removedSpamLines: number;
  sourceType: "txt" | "epub" | "json";
}

export type AIActionType =
  | "generate-metadata"
  | "summarize-chapter"
  | "explain-term"
  | "smooth-convert"
  | "extract-lore";

export interface AIRequestPayload {
  action: AIActionType;
  novelTitle?: string;
  chapterTitle?: string;
  content: string;
  term?: string; // Used when action === "explain-term"
  maxChapterIndex?: number; // Anti-spoiler upper bound for "extract-lore"
}

export interface AIResponsePayload {
  ok: boolean;
  action: AIActionType;
  result?: string;
  modelUsed?: string;
  metadata?: {
    title: string;
    author: string;
    genres: string[];
    description: string;
  };
  lore?: Array<Omit<CharacterLoreEntry, "id" | "novelId" | "updatedAt">>;
  error?: string;
}
