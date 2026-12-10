/**
 * Shared Domain Models & Cross-Module Contracts for Truyện Âm PWA
 * Owned by Coordinator. Workers MUST treat this file as read-only unless
 * explicitly coordinated on the swarm board.
 */

// ---------------------------------------------------------------------------
// 1. Reader Themes & Typography
// ---------------------------------------------------------------------------

export type ReaderThemeId =
  | "sepia"
  | "matcha"
  | "warm-light"
  | "soft-dark"
  | "oled-black";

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
  border: string;
  accent: string;
  isDark: boolean;
}

export const READER_THEMES: Record<ReaderThemeId, ReaderThemeSpec> = {
  sepia: {
    id: "sepia",
    label: "Giấy cũ",
    description: "Tông giấy cổ ấm mắt, phù hợp đọc lâu ban ngày",
    bg: "#F4ECD8",
    text: "#433422",
    muted: "#7A664C",
    surface: "#ECE1C6",
    border: "#D9C9A5",
    accent: "#9A5B25",
    isDark: false,
  },
  matcha: {
    id: "matcha",
    label: "Xanh dịu mắt",
    description: "Sắc xanh matcha nhẹ giúp giảm mỏi điều tiết mắt",
    bg: "#E8F0E5",
    text: "#263326",
    muted: "#536954",
    surface: "#DCE7D8",
    border: "#C1D3BC",
    accent: "#2E6B42",
    isDark: false,
  },
  "warm-light": {
    id: "warm-light",
    label: "Sáng ấm",
    description: "Nền sáng tinh gọn không chói gắt",
    bg: "#FAF9F6",
    text: "#222222",
    muted: "#666560",
    surface: "#F1EFE9",
    border: "#E2DFD7",
    accent: "#B45309",
    isDark: false,
  },
  "soft-dark": {
    id: "soft-dark",
    label: "Tối dịu OLED",
    description: "Khuyến nghị ban đêm trên iPhone OLED, chống bóng mờ tím khi cuộn",
    bg: "#16171A",
    text: "#C4C8D0",
    muted: "#848B98",
    surface: "#1F2127",
    border: "#2E313B",
    accent: "#D99B52",
    isDark: true,
  },
  "oled-black": {
    id: "oled-black",
    label: "Tối sâu OLED",
    description: "Nền đen thuần tiết kiệm pin OLED, chữ xám dịu không lóa",
    bg: "#000000",
    text: "#9DA1A8",
    muted: "#696E77",
    surface: "#0F1013",
    border: "#202228",
    accent: "#C8914B",
    isDark: true,
  },
};

export interface ReaderSettings {
  id: "default";
  theme: ReaderThemeId;
  fontFamily: ReaderFontId;
  fontSize: number; // 14..32 px
  lineHeight: number; // 1.4..2.4
  paragraphSpacing: number; // 0.6..2.2 em
  pageMargin: number; // 12..48 px (mobile/tablet horizontal padding)
  contentWidth: number; // 640..1040 px (desktop reading column max-width)
  blueLightFilter: number; // 0..40 (% opacity of warm amber overlay)
  sidebarPinned: boolean; // Desktop TOC sidebar pin state
  geminiApiKey?: string; // Optional user-supplied Gemini API key (stored locally)
  tts: TTSSettings;
  updatedAt: number;
}

export const DEFAULT_TTS_SETTINGS: TTSSettings = {
  provider: "edge-tts",
  voiceId: "vi-VN-HoaiMyNeural",
  rate: 1.0,
  pitch: -2,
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
  contentWidth: 780,
  blueLightFilter: 0,
  sidebarPinned: false,
  geminiApiKey: "",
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
  status: "ongoing" | "completed";
  chapterCount: number;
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

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  appName: "Truyện Âm";
  novels: Novel[];
  chapters: Chapter[];
  progress: ReadingProgress[];
  bookmarks: Bookmark[];
  settings: ReaderSettings;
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

export interface TTSVoiceOption {
  id: string;
  name: string;
  gender: "female" | "male";
  locale: string;
  provider: TTSProviderId;
  badge?: string;
  description: string;
  /** Thông số đã tinh chỉnh riêng cho giọng này khi đọc truyện chữ */
  recommendedRate: number;
  recommendedPitch: number;
}

export const VIETNAMESE_NEURAL_VOICES: TTSVoiceOption[] = [
  {
    id: "vi-VN-HoaiMyNeural",
    name: "Hoài My (Nữ)",
    gender: "female",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Tiếng Việt",
    description: "Giọng nữ miền Bắc, rõ dấu, ấm và truyền cảm; hợp tiên hiệp, ngôn tình, đô thị",
    recommendedRate: 1.0,
    recommendedPitch: -2,
  },
  {
    id: "vi-VN-NamMinhNeural",
    name: "Nam Minh (Nam)",
    gender: "male",
    locale: "vi-VN",
    provider: "edge-tts",
    badge: "Tiếng Việt",
    description: "Giọng nam trầm ổn, rành mạch; hợp kiếm hiệp, huyền huyễn, kỳ ảo",
    recommendedRate: 1.05,
    recommendedPitch: -4,
  },
];

export const DEFAULT_VOICE_ID = VIETNAMESE_NEURAL_VOICES[0].id;

export function isSupportedVoiceId(id: string | undefined): boolean {
  return !!id && VIETNAMESE_NEURAL_VOICES.some((v) => v.id === id);
}

export interface TTSSettings {
  provider: TTSProviderId;
  voiceId: string;
  rate: number; // 0.75..2.5
  pitch: number; // -20..+20 (Hz / %)
  autoAdvanceChapter: boolean;
  autoScroll: boolean;
  keepAwake: boolean;
}

export interface TTSSentence {
  globalIndex: number;
  paragraphIndex: number;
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
  chapters: ParsedChapterInput[];
  removedSpamLines: number;
  sourceType: "txt" | "epub" | "json";
}

export type AIActionType =
  | "generate-metadata"
  | "summarize-chapter"
  | "explain-term"
  | "smooth-convert";

export interface AIRequestPayload {
  action: AIActionType;
  novelTitle?: string;
  chapterTitle?: string;
  content: string;
  term?: string; // Used when action === "explain-term"
}

export interface AIResponsePayload {
  ok: boolean;
  action: AIActionType;
  result?: string;
  metadata?: {
    title: string;
    author: string;
    genres: string[];
    description: string;
  };
  error?: string;
}
