import {
  isSupportedVoiceId,
  type CustomGeminiVoice,
} from "@/types/novel";

export const FAVORITE_VOICES_STORAGE_KEY = "mac-thanh-favorite-voices";
export const RECENT_VOICES_STORAGE_KEY = "mac-thanh-recent-voices";
export const NOVEL_VOICE_BINDINGS_STORAGE_KEY = "mac-thanh-novel-voices";
export const CUSTOM_GEMINI_VOICES_STORAGE_KEY = "mac-thanh-custom-gemini-voices";

const MAX_RECENT_VOICES = 4;

/**
 * Normalizes Vietnamese text into lowercase ASCII for accent-insensitive search
 * (e.g. "Nữ Bắc · Trầm Ấm" -> "nu bac tram am").
 */
export function foldVietnameseForSearch(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readLocalJson(key: string): unknown {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / Safari private mode errors
  }
}

export function loadFavoriteVoices(): string[] {
  const parsed = readLocalJson(FAVORITE_VOICES_STORAGE_KEY);
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of parsed) {
    if (
      typeof item === "string" &&
      isSupportedVoiceId(item) &&
      !seen.has(item)
    ) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

export function saveFavoriteVoices(ids: Iterable<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (isSupportedVoiceId(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  writeLocalJson(FAVORITE_VOICES_STORAGE_KEY, out);
  return out;
}

export function loadRecentVoices(): string[] {
  const parsed = readLocalJson(RECENT_VOICES_STORAGE_KEY);
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of parsed) {
    if (
      typeof item === "string" &&
      isSupportedVoiceId(item) &&
      !seen.has(item)
    ) {
      seen.add(item);
      out.push(item);
      if (out.length >= MAX_RECENT_VOICES) break;
    }
  }
  return out;
}

export function recordRecentVoice(voiceId: string): string[] {
  if (!isSupportedVoiceId(voiceId)) return loadRecentVoices();
  const current = loadRecentVoices().filter((id) => id !== voiceId);
  const next = [voiceId, ...current].slice(0, MAX_RECENT_VOICES);
  writeLocalJson(RECENT_VOICES_STORAGE_KEY, next);
  return next;
}

export function loadNovelVoiceMap(): Record<string, string> {
  const parsed = readLocalJson(NOVEL_VOICE_BINDINGS_STORAGE_KEY);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [novelId, voiceId] of Object.entries(
    parsed as Record<string, unknown>
  )) {
    if (
      typeof novelId === "string" &&
      novelId.trim().length > 0 &&
      typeof voiceId === "string" &&
      isSupportedVoiceId(voiceId)
    ) {
      result[novelId] = voiceId;
    }
  }
  return result;
}

function emitCustomVoicesUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("truyenam:custom-voices-updated"));
  }
}

export function loadCustomGeminiVoices(): CustomGeminiVoice[] {
  const parsed = readLocalJson(CUSTOM_GEMINI_VOICES_STORAGE_KEY);
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: CustomGeminiVoice[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<CustomGeminiVoice>;
    if (
      typeof raw.id !== "string" ||
      typeof raw.upstreamId !== "string" ||
      typeof raw.name !== "string" ||
      !isSupportedVoiceId(raw.id) ||
      seen.has(raw.id)
    ) {
      continue;
    }
    seen.add(raw.id);
    out.push({
      id: raw.id,
      upstreamId: raw.upstreamId,
      name: raw.name,
      gender: raw.gender === "male" ? "male" : "female",
      voiceType:
        raw.voiceType === "replicated" || raw.voiceType === "prompted"
          ? raw.voiceType
          : "prebuilt",
      description: typeof raw.description === "string" ? raw.description : "",
      baseVoice: typeof raw.baseVoice === "string" ? raw.baseVoice : undefined,
      languageCode:
        typeof raw.languageCode === "string" ? raw.languageCode : "vi-VN",
      createdAt:
        typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt)
          ? raw.createdAt
          : Date.now(),
    });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function saveCustomGeminiVoices(
  voices: CustomGeminiVoice[]
): CustomGeminiVoice[] {
  const seen = new Set<string>();
  const sanitized = voices
    .filter((v) => {
      if (!v || !isSupportedVoiceId(v.id) || seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    })
    .slice(0, 100);
  writeLocalJson(CUSTOM_GEMINI_VOICES_STORAGE_KEY, sanitized);
  emitCustomVoicesUpdated();
  return sanitized;
}

export function upsertCustomGeminiVoice(
  voice: CustomGeminiVoice
): CustomGeminiVoice[] {
  const current = loadCustomGeminiVoices().filter((v) => v.id !== voice.id);
  return saveCustomGeminiVoices([voice, ...current]);
}

export function removeCustomGeminiVoice(voiceId: string): CustomGeminiVoice[] {
  const current = loadCustomGeminiVoices().filter((v) => v.id !== voiceId);
  return saveCustomGeminiVoices(current);
}

export function getNovelVoiceBinding(novelId: string): string | null {
  if (!novelId) return null;
  const map = loadNovelVoiceMap();
  return map[novelId] ?? null;
}

export function setNovelVoiceBinding(
  novelId: string,
  voiceId: string | null
): Record<string, string> {
  const map = loadNovelVoiceMap();
  if (!novelId) return map;
  if (voiceId && isSupportedVoiceId(voiceId)) {
    map[novelId] = voiceId;
  } else {
    delete map[novelId];
  }
  writeLocalJson(NOVEL_VOICE_BINDINGS_STORAGE_KEY, map);
  return map;
}
