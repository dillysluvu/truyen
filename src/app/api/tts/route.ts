import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import {
  buildEdgeSsml,
  injectGeminiPauseTags,
  normalizeVietnameseForTTS,
  prepareTextForTikTok,
  splitChunksByUtf8Bytes,
  splitDialogueTurnsForMultiSpeaker,
  truncateAtWordBoundary,
  type DialogueTurn,
} from "@/lib/tts/textNormalizer";
import {
  DEFAULT_VOICE_ID,
  resolveVoiceSpec,
  VIETNAMESE_NEURAL_VOICES,
  type GeminiTTSModelMode,
  type GoogleCloudTTSTier,
  type NarrationStyleId,
  type TTSVoiceOption,
} from "@/types/novel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const preferredRegion = "sin1";

const DEFAULT_VOICE = DEFAULT_VOICE_ID;
const MAX_TEXT_LENGTH = 2000;
const CACHE_MAX_ENTRIES = 160;
const AUDIO_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const FALLBACK_CACHE_MAX_ENTRIES = 48;

// Edge Neural timeouts (en-US-Emma/Brian Multilingual: fb ~1.0-2.3s, total ~2.5-5.7s uncached)
const EDGE_CONNECT_TIMEOUT_MS = 5000;
const EDGE_FIRST_BYTE_TIMEOUT_MS = 6000;
const EDGE_TOTAL_TIMEOUT_MS = 10000;
const EDGE_CHUNK_MAX_CHARS = 260;

// TikTok Neural timeouts (vi_female_huong / BV560 / BV075: ~2.6-5.5s, 300 UTF-8 byte upstream limit)
const TIKTOK_MAX_UTF8_BYTES = 270;
const TIKTOK_CHUNK_TIMEOUT_MS = 10000;

// Emergency last-resort Google Translate gtx (NEVER raced against real neural engines!)
const GTX_CHUNK_TIMEOUT_MS = 5000;
const GTX_EMERGENCY_CACHE_TTL_MS = 15 * 1000;
const NEURAL_FALLBACK_CACHE_TTL_MS = 60 * 1000;

// Gemini 3.8 TTS timeouts & 429 cooldown
const GEMINI_429_COOLDOWN_MS = 5 * 60 * 1000;
const GEMINI_FLASH_TIMEOUT_MS = 14000;
const GEMINI_LITE_TIMEOUT_MS = 12000;

type Mp3EngineId =
  | "azure"
  | "gcloud"
  | "elevenlabs"
  | "fpt"
  | "vieneu"
  | "edge"
  | "tiktok"
  | "gtranslate";

interface CachedPrimaryAudio {
  buffer: Buffer;
  engine: "azure" | "gcloud" | "elevenlabs" | "fpt" | "vieneu" | "edge" | "tiktok";
}

interface CachedFallbackAudio {
  buffer: Buffer;
  engine: Mp3EngineId;
  fallbackHeader: string;
  expiresAt: number;
}

interface SynthesisResult {
  buffer: Buffer;
  engine: Mp3EngineId;
  fallbackHeader?: string;
}

interface SynthesizedPayload {
  buffer: Buffer;
  contentType: string;
  headers: Record<string, string>;
}

// Lightweight LRU in-memory caches with both entry and byte caps
const audioCache = new Map<string, CachedPrimaryAudio>();
let audioCacheBytes = 0;
const fallbackCache = new Map<string, CachedFallbackAudio>();
const inFlightSynthesis = new Map<string, Promise<SynthesizedPayload>>();

function getCachedAudio(key: string): CachedPrimaryAudio | undefined {
  const hit = audioCache.get(key);
  if (!hit) return undefined;
  audioCache.delete(key);
  audioCache.set(key, hit);
  return hit;
}

function setCachedAudio(key: string, entry: CachedPrimaryAudio): void {
  const existing = audioCache.get(key);
  if (existing) {
    audioCacheBytes -= existing.buffer.length;
    audioCache.delete(key);
  }
  audioCache.set(key, entry);
  audioCacheBytes += entry.buffer.length;

  while (
    audioCache.size > CACHE_MAX_ENTRIES ||
    (audioCacheBytes > AUDIO_CACHE_MAX_BYTES && audioCache.size > 1)
  ) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = audioCache.get(oldestKey);
    audioCache.delete(oldestKey);
    if (oldest) {
      audioCacheBytes -= oldest.buffer.length;
    }
  }
}

function getFreshFallbackCache(key: string): SynthesisResult | null {
  const hit = fallbackCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    fallbackCache.delete(key);
    return null;
  }
  return {
    buffer: hit.buffer,
    engine: hit.engine,
    fallbackHeader: hit.fallbackHeader,
  };
}

function setFallbackCacheEntry(
  key: string,
  buffer: Buffer,
  engine: Mp3EngineId,
  fallbackHeader: string,
  ttlMs: number
): void {
  if (fallbackCache.size >= FALLBACK_CACHE_MAX_ENTRIES) {
    const oldest = fallbackCache.keys().next().value;
    if (oldest !== undefined) fallbackCache.delete(oldest);
  }
  fallbackCache.set(key, {
    buffer,
    engine,
    fallbackHeader,
    expiresAt: Date.now() + ttlMs,
  });
}

function clampRate(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 1.0;
  return Math.min(2.5, Math.max(0.75, n));
}

function clampPitch(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.min(20, Math.max(-20, n)));
}

function formatRateProsody(rate: number): string {
  const deltaPct = Math.round((rate - 1.0) * 100);
  return deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`;
}

function formatPitchProsody(pitch: number): string {
  return pitch >= 0 ? `+${pitch}Hz` : `${pitch}Hz`;
}

function normalizeVoice(raw: unknown): TTSVoiceOption {
  const voiceId = typeof raw === "string" ? raw : DEFAULT_VOICE;
  return resolveVoiceSpec(voiceId);
}

function normalizeGoogleCloudTier(raw: unknown): GoogleCloudTTSTier {
  return raw === "neural2" ? "neural2" : "chirp3-hd";
}

const NARRATION_STYLE_PROMPTS: Record<NarrationStyleId, string> = {
  natural:
    "balanced brisk audiobook rhythm (~245 WPM), crisp short comma pauses (~0.3s), clean sentence breaks (~0.7s), natural paragraph breath (~1.0s), subtle conversational inflection inside quotes",
  wuxia:
    "poised heroic wuxia and xianxia storytelling tone, confident measured emphasis on martial arts and Sino-Vietnamese terms, crisp pacing without melodrama",
  bedtime:
    "soft gentle soothing late-night bedtime reading tone, slightly slower relaxed cadence, mellow low-energy warmth",
  dramatic:
    "expressive vivid emotional modulation for dialogue and tense action scenes, clear vocal contrast while staying natural and grounded",
};

function normalizeNarrationStyle(raw: unknown): NarrationStyleId {
  if (
    raw === "natural" ||
    raw === "wuxia" ||
    raw === "bedtime" ||
    raw === "dramatic"
  ) {
    return raw;
  }
  return "natural";
}

function normalizeGeminiModelMode(raw: unknown): GeminiTTSModelMode {
  if (raw === "auto" || raw === "flash" || raw === "flash-lite") {
    return raw;
  }
  return "auto";
}

function pickGeminiModelOrder(
  mode: GeminiTTSModelMode,
  textLength: number
): readonly string[] {
  if (mode === "flash") {
    return ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
  }
  if (mode === "flash-lite") {
    return ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"];
  }
  // "auto": prioritize Flash-Lite on short opening chunks (<=220 chars) for ~1.2s first audio
  return textLength <= 220
    ? ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"]
    : ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
}

function pickPairedDialogueVoice(voiceSpec: TTSVoiceOption): TTSVoiceOption {
  const targetGender = voiceSpec.gender === "female" ? "male" : "female";
  if (voiceSpec.engine === "gemini") {
    return (
      VIETNAMESE_NEURAL_VOICES.find(
        (v) => v.engine === "gemini" && v.gender === targetGender
      ) ?? voiceSpec
    );
  }
  if (voiceSpec.engine === "gcloud") {
    return (
      VIETNAMESE_NEURAL_VOICES.find(
        (v) => v.engine === "gcloud" && v.gender === targetGender
      ) ?? voiceSpec
    );
  }
  if (voiceSpec.engine === "elevenlabs") {
    return (
      VIETNAMESE_NEURAL_VOICES.find(
        (v) => v.engine === "elevenlabs" && v.gender === targetGender
      ) ?? voiceSpec
    );
  }
  if (voiceSpec.engine === "vieneu") {
    return (
      VIETNAMESE_NEURAL_VOICES.find(
        (v) => v.engine === "vieneu" && v.gender === targetGender
      ) ?? voiceSpec
    );
  }
  if (voiceSpec.engine === "fpt") {
    return (
      VIETNAMESE_NEURAL_VOICES.find(
        (v) => v.engine === "fpt" && v.gender === targetGender
      ) ?? voiceSpec
    );
  }
  if (voiceSpec.engine === "edge") {
    return (
      VIETNAMESE_NEURAL_VOICES.find(
        (v) => v.engine === "edge" && v.gender === targetGender
      ) ?? voiceSpec
    );
  }
  return (
    VIETNAMESE_NEURAL_VOICES.find(
      (v) => v.engine === "tiktok" && v.gender === targetGender
    ) ?? voiceSpec
  );
}

function splitShortChunks(text: string, maxChars: number): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  const chunks: string[] = [];
  let remaining = trimmed;
  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars + 1);
    let splitAt = -1;

    const punctMatch = /.*[.!?…;:,—–-]\s+/.exec(window);
    if (
      punctMatch &&
      punctMatch[0].trim().length >= Math.floor(maxChars * 0.35)
    ) {
      splitAt = punctMatch[0].length;
    }
    if (splitAt <= 0) {
      const lastSpace = window.lastIndexOf(" ");
      splitAt = lastSpace > 0 ? lastSpace + 1 : maxChars;
    }

    const head = remaining.slice(0, splitAt).trim();
    if (head) chunks.push(head);
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

// ---------------------------------------------------------------------------
// 1. Optional Azure Speech F0 Fast-Path (500k chars/mo free forever, <350ms)
// ---------------------------------------------------------------------------

async function synthesizeAzureSpeech(
  text: string,
  gender: "female" | "male",
  rate: number,
  pitch: number,
  apiKey?: string,
  region?: string
): Promise<Buffer | null> {
  const key = apiKey?.trim() || process.env.AZURE_SPEECH_KEY?.trim();
  const rawRegion =
    region?.trim() || process.env.AZURE_SPEECH_REGION?.trim() || "southeastasia";
  if (!key || !rawRegion) return null;

  const safeRegion = /^[a-z0-9-]{2,32}$/.test(rawRegion.toLowerCase())
    ? rawRegion.toLowerCase()
    : "southeastasia";

  const voice =
    gender === "male" ? "vi-VN-NamMinhNeural" : "vi-VN-HoaiMyNeural";
  const ssml = buildEdgeSsml({
    text,
    voice,
    rateProsody: formatRateProsody(rate),
    pitchProsody: formatPitchProsody(pitch),
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(
      `https://${encodeURIComponent(
        safeRegion
      )}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": key,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
          "User-Agent": "mac-thanh-pwa",
        },
        body: ssml,
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      throw new Error(`Azure Speech HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error("Azure Speech returned empty buffer");
    }
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 1b. Optional Google Cloud Chirp 3: HD & Neural2 Fast-Path (<250ms)
// ---------------------------------------------------------------------------

async function requestGoogleCloudVoice(
  text: string,
  voiceName: string,
  rate: number,
  pitch: number,
  key: string
): Promise<Buffer> {
  const isChirp3Hd = voiceName.includes("Chirp3-HD");
  const audioConfig: Record<string, unknown> = {
    audioEncoding: "MP3",
    speakingRate: Math.min(2.0, Math.max(0.5, rate)),
    sampleRateHertz: 24000,
  };
  // Chirp 3: HD voices reject `pitch` with HTTP 400 — only pass pitch on Neural2
  if (!isChirp3Hd) {
    audioConfig.pitch = Math.min(12, Math.max(-12, pitch * 0.5));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(
        key
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: { text: text.replace(/\n{2,}/g, "\n") },
          voice: {
            languageCode: "vi-VN",
            name: voiceName,
          },
          audioConfig,
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      throw new Error(`Google Cloud TTS HTTP ${res.status} (${voiceName})`);
    }
    const json = (await res.json()) as { audioContent?: string };
    if (!json.audioContent) {
      throw new Error("Google Cloud TTS empty audioContent");
    }
    const buf = Buffer.from(json.audioContent, "base64");
    if (buf.length === 0) {
      throw new Error("Google Cloud TTS empty buffer");
    }
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeGoogleCloudSpeech(
  text: string,
  gender: "female" | "male",
  rate: number,
  pitch: number,
  apiKey?: string,
  tier: GoogleCloudTTSTier = "chirp3-hd",
  explicitVoiceName?: string
): Promise<Buffer | null> {
  const key = apiKey?.trim() || process.env.GOOGLE_CLOUD_TTS_KEY?.trim();
  if (!key) return null;

  const neural2Fallback =
    gender === "male" ? "vi-VN-Neural2-D" : "vi-VN-Neural2-A";
  const primaryVoice =
    tier === "neural2"
      ? neural2Fallback
      : explicitVoiceName ||
        (gender === "male"
          ? "vi-VN-Chirp3-HD-Charon"
          : "vi-VN-Chirp3-HD-Kore");

  try {
    return await requestGoogleCloudVoice(text, primaryVoice, rate, pitch, key);
  } catch (err) {
    if (primaryVoice.includes("Chirp3-HD")) {
      // Automatically fall back to Neural2 when Chirp 3: HD is unavailable/errored
      return await requestGoogleCloudVoice(
        text,
        neural2Fallback,
        rate,
        pitch,
        key
      );
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// 1c. Optional ElevenLabs Multilingual v2 Engine
// ---------------------------------------------------------------------------

async function synthesizeElevenLabs(
  text: string,
  voiceId: string,
  apiKey?: string
): Promise<Buffer> {
  const key = apiKey?.trim() || process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) {
    throw new Error("Thiếu ELEVENLABS_API_KEY");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
        voiceId
      )}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: {
          "xi-api-key": key,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_multilingual_v2",
        }),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      throw new Error(`ElevenLabs TTS HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error("ElevenLabs TTS returned empty audio");
    }
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 1d. Optional FPT.AI Voices v5 Engine (SSRF-safe CDN polling)
// ---------------------------------------------------------------------------

function isSafeFptAudioUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "fpt.ai" || host.endsWith(".fpt.ai");
  } catch {
    return false;
  }
}

function mapRateToFptSpeed(rate: number): string {
  const delta = Math.round((rate - 1.0) * 6);
  return String(Math.max(-3, Math.min(3, delta)));
}

const FPT_POLL_DELAYS_MS = [350, 500, 700, 900, 1200, 1500];

async function synthesizeFptAi(
  text: string,
  voice: string,
  rate: number,
  apiKey?: string
): Promise<Buffer> {
  const key = apiKey?.trim() || process.env.FPT_AI_API_KEY?.trim();
  if (!key) {
    throw new Error("Thiếu FPT_AI_API_KEY");
  }

  const deadline = Date.now() + 10000;
  const initController = new AbortController();
  const initTimer = setTimeout(() => initController.abort(), 5000);
  let asyncUrl = "";
  try {
    const res = await fetch("https://api.fpt.ai/hmi/tts/v5", {
      method: "POST",
      headers: {
        "api-key": key,
        voice: voice || "banmai",
        speed: mapRateToFptSpeed(rate),
      },
      body: text,
      signal: initController.signal,
    });
    if (!res.ok) {
      throw new Error(`FPT.AI TTS HTTP ${res.status}`);
    }
    const payload = (await res.json()) as { async?: string; message?: string };
    asyncUrl = typeof payload.async === "string" ? payload.async.trim() : "";
  } finally {
    clearTimeout(initTimer);
  }

  if (!asyncUrl || !isSafeFptAudioUrl(asyncUrl)) {
    throw new Error("FPT.AI trả về URL âm thanh không hợp lệ hoặc không an toàn");
  }

  for (let attempt = 0; attempt < FPT_POLL_DELAYS_MS.length; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 100) break;
    const waitMs = Math.min(FPT_POLL_DELAYS_MS[attempt], remaining - 50);
    if (waitMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
    }

    const pollController = new AbortController();
    const pollTimer = setTimeout(
      () => pollController.abort(),
      Math.max(500, Math.min(3500, deadline - Date.now()))
    );
    try {
      const audioRes = await fetch(asyncUrl, {
        method: "GET",
        redirect: "error",
        signal: pollController.signal,
      });
      if (audioRes.status === 404 || audioRes.status === 202) {
        continue;
      }
      if (!audioRes.ok) {
        throw new Error(`FPT.AI CDN HTTP ${audioRes.status}`);
      }
      const buf = Buffer.from(await audioRes.arrayBuffer());
      if (buf.length > 0) {
        return buf;
      }
    } catch (err) {
      if (attempt === FPT_POLL_DELAYS_MS.length - 1) {
        throw err;
      }
    } finally {
      clearTimeout(pollTimer);
    }
  }

  throw new Error("FPT.AI chưa hoàn tất tạo âm thanh kịp thời");
}

// ---------------------------------------------------------------------------
// 1e. VieNeu-TTS v3 Turbo (Local / Self-hosted OpenAI-compatible 48kHz)
// ---------------------------------------------------------------------------

async function synthesizeVieNeuTTS(
  text: string,
  voiceName: string,
  rate: number,
  baseUrl: string,
  apiKey?: string
): Promise<Buffer> {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/v1/audio/speech`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey?.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: "vieneu-tts-v3-turbo",
        input: text,
        voice: voiceName,
        speed: Math.max(0.5, Math.min(2.0, rate)),
        response_format: "mp3",
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`VieNeu-TTS HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error("VieNeu-TTS trả về âm thanh rỗng");
    }
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 2. Microsoft Edge Neural TTS (Proper XML Escaping, volume="+0%", 2-way Hedge)
// ---------------------------------------------------------------------------

async function synthesizeEdgeTTSLeg(
  text: string,
  voice: string,
  rate: number,
  pitch: number,
  signal: AbortSignal
): Promise<Buffer> {
  if (signal.aborted) {
    throw new Error("Edge TTS leg aborted");
  }

  const tts = new MsEdgeTTS({
    connectionTimeoutMs: EDGE_CONNECT_TIMEOUT_MS,
    synthesisTimeoutMs: EDGE_TOTAL_TIMEOUT_MS,
  });

  const safeClose = () => {
    try {
      tts.close();
    } catch {
      // ignore close errors
    }
  };

  let settled = false;
  let firstByteTimer: ReturnType<typeof setTimeout> | null = null;
  let totalTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (firstByteTimer) {
      clearTimeout(firstByteTimer);
      firstByteTimer = null;
    }
    if (totalTimer) {
      clearTimeout(totalTimer);
      totalTimer = null;
    }
  };

  return await new Promise<Buffer>((resolve, reject) => {
    const finish = (err?: Error, result?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimers();
      signal.removeEventListener("abort", onAbort);
      safeClose();
      if (err) reject(err);
      else if (result && result.length > 0) resolve(result);
      else reject(new Error("Edge TTS returned empty audio buffer"));
    };

    const onAbort = () => {
      finish(new Error("Edge TTS leg aborted"));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    firstByteTimer = setTimeout(() => {
      finish(new Error("Edge TTS first-byte timeout"));
    }, EDGE_FIRST_BYTE_TIMEOUT_MS);

    totalTimer = setTimeout(() => {
      finish(new Error("Edge TTS total timeout"));
    }, EDGE_TOTAL_TIMEOUT_MS);

    void (async () => {
      try {
        await tts.setMetadata(
          voice,
          OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
        );
        if (settled || signal.aborted) return;

        // Use explicit XML-escaped SSML with volume="+0%", preserved raw quotes,
        // and no <lang> tag (which Edge WS rejects with close 1007).
        const ssml = buildEdgeSsml({
          text,
          voice,
          rateProsody: formatRateProsody(rate),
          pitchProsody: formatPitchProsody(pitch),
        });
        const { audioStream } = tts.rawToStream(ssml);

        const chunks: Buffer[] = [];
        let gotFirstByte = false;

        audioStream.on("data", (chunk: Buffer | Uint8Array) => {
          if (settled) return;
          if (!gotFirstByte) {
            gotFirstByte = true;
            if (firstByteTimer) {
              clearTimeout(firstByteTimer);
              firstByteTimer = null;
            }
          }
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        audioStream.on("end", () => {
          finish(undefined, Buffer.concat(chunks));
        });
        audioStream.on("error", (err: Error) => {
          finish(err instanceof Error ? err : new Error(String(err)));
        });
        audioStream.on("close", () => {
          if (chunks.length > 0) {
            finish(undefined, Buffer.concat(chunks));
          } else {
            finish(new Error("Edge TTS stream closed without data"));
          }
        });
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    })();
  });
}

async function synthesizeEdgeChunkHedged(
  chunk: string,
  voice: string,
  rate: number,
  pitch: number
): Promise<Buffer> {
  const waveController = new AbortController();
  const legs = Array.from({ length: 2 }, () =>
    synthesizeEdgeTTSLeg(chunk, voice, rate, pitch, waveController.signal)
  );
  try {
    const winner = await Promise.any(legs);
    waveController.abort();
    return winner;
  } catch (err) {
    waveController.abort();
    if (err instanceof AggregateError && err.errors.length > 0) {
      const first = err.errors[0];
      throw first instanceof Error ? first : new Error(String(first));
    }
    throw err instanceof Error ? err : new Error("Edge TTS failed");
  }
}

async function synthesizeEdgeTTS(
  text: string,
  voice: string,
  rate: number,
  pitch: number
): Promise<Buffer> {
  const chunks = splitShortChunks(text, EDGE_CHUNK_MAX_CHARS);
  if (chunks.length === 0) {
    throw new Error("Edge TTS empty text");
  }
  const buffers = await Promise.all(
    chunks.map((chunk) => synthesizeEdgeChunkHedged(chunk, voice, rate, pitch))
  );
  const combined = Buffer.concat(buffers);
  if (combined.length === 0) {
    throw new Error("Edge TTS returned empty audio");
  }
  return combined;
}

// ---------------------------------------------------------------------------
// 3. TikTok Native Vietnamese Neural TTS (Strict <= 270 UTF-8 Byte Chunks)
// ---------------------------------------------------------------------------

async function synthesizeTikTokChunkOnce(
  chunk: string,
  voice: string
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIKTOK_CHUNK_TIMEOUT_MS);
  try {
    const res = await fetch(
      "https://tiktok-tts.weilnet.workers.dev/api/generation",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: chunk, voice }),
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      throw new Error(`TikTok TTS HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      success?: boolean;
      data?: string;
      error?: string;
    };
    if (!json.data) {
      throw new Error(json.error || "TikTok TTS empty payload");
    }
    const buf = Buffer.from(json.data, "base64");
    if (buf.length === 0) {
      throw new Error("TikTok TTS empty decoded buffer");
    }
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeTikTokChunkWithRetry(
  chunk: string,
  voice: string
): Promise<Buffer> {
  try {
    return await synthesizeTikTokChunkOnce(chunk, voice);
  } catch {
    // One clean retry on transient worker/network blip before falling back
    return await synthesizeTikTokChunkOnce(chunk, voice);
  }
}

async function synthesizeTikTokTTS(
  text: string,
  voice: string
): Promise<Buffer> {
  const tiktokText = prepareTextForTikTok(text);
  const chunks = splitChunksByUtf8Bytes(tiktokText, TIKTOK_MAX_UTF8_BYTES);
  if (chunks.length === 0) {
    throw new Error("TikTok TTS empty text");
  }
  const buffers = await Promise.all(
    chunks.map((chunk) => synthesizeTikTokChunkWithRetry(chunk, voice))
  );
  const combined = Buffer.concat(buffers);
  if (combined.length === 0) {
    throw new Error("TikTok TTS returned empty audio");
  }
  return combined;
}

// ---------------------------------------------------------------------------
// 4. Emergency Last-Resort Google Translate gtx (ONLY if ALL real neural fail)
// ---------------------------------------------------------------------------

async function synthesizeGoogleTranslateChunk(chunk: string): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GTX_CHUNK_TIMEOUT_MS);
  try {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=gtx&tl=vi&q=${encodeURIComponent(
      chunk
    )}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Google Translate TTS HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error("Google Translate TTS empty audio");
    }
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeGoogleTranslateTTS(text: string): Promise<Buffer> {
  const chunks = splitShortChunks(text, 180);
  if (chunks.length === 0) {
    throw new Error("Google Translate TTS empty audio");
  }
  const buffers = await Promise.all(
    chunks.map((chunk) => synthesizeGoogleTranslateChunk(chunk))
  );
  return Buffer.concat(buffers);
}

// ---------------------------------------------------------------------------
// 5. Neural Orchestration Chains (Gender-Matched, ZERO Premature gtx Race)
// ---------------------------------------------------------------------------

interface NeuralStep {
  kind: "tiktok" | "edge";
  voice: string;
  fallbackTag?: string;
}

async function runNeuralChain(params: {
  text: string;
  rate: number;
  pitch: number;
  primaryCacheKey: string;
  fallbackCacheKey: string;
  steps: NeuralStep[];
  allowAzureFastPath?: {
    gender: "female" | "male";
    apiKey?: string;
    region?: string;
  };
  allowGoogleFastPath?: {
    gender: "female" | "male";
    apiKey?: string;
    tier?: GoogleCloudTTSTier;
    voiceName?: string;
  };
}): Promise<SynthesisResult> {
  const {
    text,
    rate,
    pitch,
    primaryCacheKey,
    fallbackCacheKey,
    steps,
    allowAzureFastPath,
    allowGoogleFastPath,
  } = params;

  if (allowAzureFastPath) {
    const azureKey =
      allowAzureFastPath.apiKey?.trim() || process.env.AZURE_SPEECH_KEY?.trim();
    const azureRegion =
      allowAzureFastPath.region?.trim() ||
      process.env.AZURE_SPEECH_REGION?.trim() ||
      "southeastasia";
    if (azureKey) {
      const azureCacheKey = `azure|${hashApiKey(azureKey)}|${azureRegion.toLowerCase()}|${allowAzureFastPath.gender}|${rate.toFixed(2)}|${pitch}|${text}`;
      const azureHit = getCachedAudio(azureCacheKey);
      if (azureHit) {
        return { buffer: azureHit.buffer, engine: azureHit.engine };
      }
      try {
        const azureBuf = await synthesizeAzureSpeech(
          text,
          allowAzureFastPath.gender,
          rate,
          pitch,
          azureKey,
          azureRegion
        );
        if (azureBuf) {
          setCachedAudio(azureCacheKey, { buffer: azureBuf, engine: "azure" });
          return { buffer: azureBuf, engine: "azure" };
        }
      } catch {
        // Fall through cleanly to Google Cloud or primary neural step
      }
    }
  }

  if (allowGoogleFastPath) {
    const googleKey =
      allowGoogleFastPath.apiKey?.trim() ||
      process.env.GOOGLE_CLOUD_TTS_KEY?.trim();
    if (googleKey) {
      const gcTier: GoogleCloudTTSTier = allowGoogleFastPath.tier ?? "chirp3-hd";
      const googleCacheKey = `gcloud|${hashApiKey(googleKey)}|${gcTier}|${allowGoogleFastPath.voiceName ?? allowGoogleFastPath.gender}|${rate.toFixed(2)}|${pitch}|${text}`;
      const googleHit = getCachedAudio(googleCacheKey);
      if (googleHit) {
        return { buffer: googleHit.buffer, engine: googleHit.engine };
      }
      try {
        const googleBuf = await synthesizeGoogleCloudSpeech(
          text,
          allowGoogleFastPath.gender,
          rate,
          pitch,
          googleKey,
          gcTier,
          allowGoogleFastPath.voiceName
        );
        if (googleBuf) {
          setCachedAudio(googleCacheKey, { buffer: googleBuf, engine: "gcloud" });
          return { buffer: googleBuf, engine: "gcloud" };
        }
      } catch {
        // Fall through cleanly to primary neural step
      }
    }
  }

  const primaryHit = getCachedAudio(primaryCacheKey);
  if (primaryHit) {
    return { buffer: primaryHit.buffer, engine: primaryHit.engine };
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const isPrimary = !step.fallbackTag;
    if (!isPrimary) {
      const cachedBackup = getFreshFallbackCache(fallbackCacheKey);
      if (cachedBackup && cachedBackup.engine !== "gtranslate") {
        return cachedBackup;
      }
    }
    try {
      const buf =
        step.kind === "tiktok"
          ? await synthesizeTikTokTTS(text, step.voice)
          : await synthesizeEdgeTTS(text, step.voice, rate, pitch);

      if (isPrimary) {
        setCachedAudio(primaryCacheKey, { buffer: buf, engine: step.kind });
        return { buffer: buf, engine: step.kind };
      }
      setFallbackCacheEntry(
        fallbackCacheKey,
        buf,
        step.kind,
        step.fallbackTag!,
        NEURAL_FALLBACK_CACHE_TTL_MS
      );
      return {
        buffer: buf,
        engine: step.kind,
        fallbackHeader: step.fallbackTag,
      };
    } catch {
      // Continue strictly to the next real neural engine in the gender-matched chain
    }
  }

  // Emergency last-resort Google Translate gtx — ONLY reachable if EVERY real neural
  // engine in the chain genuinely failed! Never cached for more than 15 seconds.
  const cachedEmergency = getFreshFallbackCache(`gtx|${fallbackCacheKey}`);
  if (cachedEmergency) {
    return cachedEmergency;
  }

  const gtxBuf = await synthesizeGoogleTranslateTTS(text);
  setFallbackCacheEntry(
    `gtx|${fallbackCacheKey}`,
    gtxBuf,
    "gtranslate",
    "gtranslate-tts",
    GTX_EMERGENCY_CACHE_TTL_MS
  );
  return {
    buffer: gtxBuf,
    engine: "gtranslate",
    fallbackHeader: "gtranslate-tts",
  };
}

function buildStepsForVoice(voiceSpec: TTSVoiceOption): NeuralStep[] {
  if (voiceSpec.engine === "edge") {
    const primaryEdge =
      voiceSpec.edgeVoice ?? "en-US-EmmaMultilingualNeural";
    if (voiceSpec.gender === "male") {
      return [
        { kind: "edge", voice: primaryEdge },
        { kind: "tiktok", voice: "BV075_streaming", fallbackTag: "tiktok-tts" },
        { kind: "tiktok", voice: "BV560_streaming", fallbackTag: "tiktok-alt" },
      ];
    }
    const altFemaleEdge =
      primaryEdge === "en-US-AvaMultilingualNeural"
        ? "en-US-EmmaMultilingualNeural"
        : "en-US-AvaMultilingualNeural";
    return [
      { kind: "edge", voice: primaryEdge },
      { kind: "tiktok", voice: "vi_female_huong", fallbackTag: "tiktok-tts" },
      {
        kind: "edge",
        voice: altFemaleEdge,
        fallbackTag: "edge-alt",
      },
    ];
  }

  // TikTok native Vietnamese primary voices
  const primaryTikTok =
    voiceSpec.tiktokVoice ??
    (voiceSpec.gender === "male" ? "BV560_streaming" : "vi_female_huong");

  if (voiceSpec.gender === "male") {
    const secondaryMale =
      primaryTikTok === "BV560_streaming"
        ? "BV075_streaming"
        : "BV560_streaming";
    return [
      { kind: "tiktok", voice: primaryTikTok },
      { kind: "tiktok", voice: secondaryMale, fallbackTag: "tiktok-alt" },
      {
        kind: "edge",
        voice: "en-US-BrianMultilingualNeural",
        fallbackTag: "edge-tts",
      },
    ];
  }

  const secondaryFemale =
    primaryTikTok === "vi_female_huong"
      ? "BV074_streaming"
      : "vi_female_huong";

  return [
    { kind: "tiktok", voice: primaryTikTok },
    { kind: "tiktok", voice: secondaryFemale, fallbackTag: "tiktok-alt" },
    {
      kind: "edge",
      voice: "en-US-EmmaMultilingualNeural",
      fallbackTag: "edge-tts",
    },
  ];
}

function buildGeminiFallbackSteps(gender: "female" | "male"): NeuralStep[] {
  if (gender === "male") {
    return [
      { kind: "tiktok", voice: "BV560_streaming", fallbackTag: "tiktok-tts" },
      { kind: "tiktok", voice: "BV075_streaming", fallbackTag: "tiktok-alt" },
      {
        kind: "edge",
        voice: "en-US-BrianMultilingualNeural",
        fallbackTag: "edge-tts",
      },
    ];
  }
  return [
    { kind: "tiktok", voice: "vi_female_huong", fallbackTag: "tiktok-tts" },
    {
      kind: "edge",
      voice: "en-US-EmmaMultilingualNeural",
      fallbackTag: "edge-tts",
    },
    { kind: "tiktok", voice: "BV074_streaming", fallbackTag: "tiktok-alt" },
  ];
}

// ---------------------------------------------------------------------------
// 6. Gemini 3.8 Studio TTS (No sample_rate 400 bug, 14s timeout, 429 Cooldown)
// ---------------------------------------------------------------------------

const GEMINI_CACHE_MAX_ENTRIES = 64;
const GEMINI_CACHE_MAX_BYTES = 48 * 1024 * 1024;
const geminiCache = new Map<string, { buffer: Buffer; model: string }>();
let geminiCacheBytes = 0;
const geminiCooldownUntil = new Map<string, number>();

function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
}

function pcm16ToWav(pcm: Buffer, sampleRate = 24000): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function buildGeminiSpeechStyle(
  voiceSpec: TTSVoiceOption,
  styleId: NarrationStyleId
): string {
  const base =
    voiceSpec.defaultStyle ??
    "warm, natural Vietnamese audiobook narrator, clear pronunciation";
  const extra = NARRATION_STYLE_PROMPTS[styleId];
  return extra ? `${base}, ${extra}` : base;
}

class GeminiQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiQuotaError";
  }
}

function setGeminiCacheEntry(key: string, buffer: Buffer, model: string): void {
  const entry = { buffer, model };
  const existingGem = geminiCache.get(key);
  if (existingGem) {
    geminiCacheBytes -= existingGem.buffer.length;
    geminiCache.delete(key);
  }
  geminiCache.set(key, entry);
  geminiCacheBytes += buffer.length;
  while (
    geminiCache.size > GEMINI_CACHE_MAX_ENTRIES ||
    (geminiCacheBytes > GEMINI_CACHE_MAX_BYTES && geminiCache.size > 1)
  ) {
    const oldest = geminiCache.keys().next().value;
    if (oldest === undefined) break;
    const oldEntry = geminiCache.get(oldest);
    geminiCache.delete(oldest);
    if (oldEntry) {
      geminiCacheBytes -= oldEntry.buffer.length;
    }
  }
}

function buildGeminiRequestBody(params: {
  model: string;
  text: string;
  voiceName: string;
  combinedStyle: string;
  stream?: boolean;
  dialogueTurns?: DialogueTurn[];
  dialogueVoiceSpec?: TTSVoiceOption;
  styleId?: NarrationStyleId;
}): Record<string, unknown> {
  const {
    model,
    text,
    voiceName,
    combinedStyle,
    stream = false,
    dialogueTurns,
    dialogueVoiceSpec,
    styleId,
  } = params;
  const useMultiSpeaker = Boolean(
    dialogueTurns &&
      dialogueTurns.length > 1 &&
      dialogueTurns.some((t) => t.role === "dialogue") &&
      dialogueVoiceSpec?.geminiVoice &&
      dialogueVoiceSpec.geminiVoice !== voiceName
  );
  const base = useMultiSpeaker
    ? {
        model,
        store: false,
        input: [
          {
            type: "user_input",
            content: dialogueTurns!.map((turn) => ({
              type: "text",
              text: turn.text,
              annotations: [
                {
                  type: "speech_metadata",
                  speaker: turn.role === "dialogue" ? "Dialogue" : "Narrator",
                  style:
                    turn.role === "dialogue"
                      ? buildGeminiSpeechStyle(
                          dialogueVoiceSpec!,
                          styleId ?? "natural"
                        ) + ", expressive natural spoken dialogue"
                      : combinedStyle,
                },
              ],
            })),
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: {
            speakers: [
              { speaker: "Narrator", voice: voiceName },
              { speaker: "Dialogue", voice: dialogueVoiceSpec!.geminiVoice! },
            ],
          },
        },
      }
    : {
        model,
        store: false,
        input: [
          {
            type: "user_input",
            content: [
              {
                type: "text",
                text: injectGeminiPauseTags(text),
                annotations: [
                  {
                    type: "speech_metadata",
                    style: combinedStyle,
                  },
                ],
              },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [{ voice: voiceName }],
        },
      };
  return stream ? { ...base, stream: true } : base;
}

async function synthesizeGeminiRequest(
  model: string,
  text: string,
  voiceName: string,
  combinedStyle: string,
  apiKey: string,
  timeoutMs: number,
  dialogueTurns?: DialogueTurn[],
  dialogueVoiceSpec?: TTSVoiceOption,
  styleId?: NarrationStyleId
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const requestBody = buildGeminiRequestBody({
    model,
    text,
    voiceName,
    combinedStyle,
    dialogueTurns,
    dialogueVoiceSpec,
    styleId,
  });

  try {
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      }
    );

    if (res.status === 429) {
      throw new GeminiQuotaError(`Gemini TTS HTTP 429 (${model})`);
    }
    if (!res.ok) {
      let bodyText = "";
      try {
        bodyText = await res.text();
      } catch {
        // ignore
      }
      if (/RESOURCE_EXHAUSTED|quota|limit/i.test(bodyText)) {
        throw new GeminiQuotaError(`Gemini TTS quota exhausted (${model})`);
      }
      throw new Error(`Gemini TTS HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      output_audio?: { data?: string; mime_type?: string };
      steps?: Array<{
        type?: string;
        content?: Array<{ type?: string; data?: string; mime_type?: string }>;
      }>;
    };

    const stepAudio = json.steps
      ?.find((s) => s.type === "model_output")
      ?.content?.find((c) => c.type === "audio");
    const audioData = json.output_audio?.data ?? stepAudio?.data;
    const mime = (
      json.output_audio?.mime_type ??
      stepAudio?.mime_type ??
      ""
    ).toLowerCase();

    if (!audioData) {
      throw new Error("Gemini TTS không trả về âm thanh");
    }

    const raw = Buffer.from(audioData, "base64");
    if (mime.includes("wav") || raw.subarray(0, 4).toString() === "RIFF") {
      return raw;
    }
    const rateMatch = /rate=(\d+)/.exec(mime);
    return pcm16ToWav(raw, rateMatch ? Number(rateMatch[1]) : 24000);
  } finally {
    clearTimeout(timer);
  }
}

const GEMINI_STREAM_MAX_CACHE_BYTES = 8 * 1024 * 1024;

function extractAudioFromSseDataLine(rawLine: string): Buffer | null {
  const line = rawLine.trim();
  if (!line.startsWith("data:")) return null;
  const jsonStr = line.slice(5).trim();
  if (!jsonStr || jsonStr === "[DONE]") return null;
  try {
    const event = JSON.parse(jsonStr) as {
      event_type?: string;
      delta?: { type?: string; data?: string };
    };
    if (
      event.event_type === "step.delta" &&
      event.delta?.type === "audio" &&
      typeof event.delta.data === "string" &&
      event.delta.data.length > 0
    ) {
      return Buffer.from(event.delta.data, "base64");
    }
  } catch {
    // Ignore keepalive/partial non-JSON lines
  }
  return null;
}

async function openGeminiPcmStream(
  text: string,
  voiceSpec: TTSVoiceOption,
  styleId: NarrationStyleId,
  apiKey: string,
  modelMode: GeminiTTSModelMode,
  dialogueMode: boolean
): Promise<
  | { kind: "cached"; buffer: Buffer; model: string }
  | { kind: "stream"; model: string; stream: ReadableStream<Uint8Array> }
> {
  if (!apiKey) {
    throw new Error("Thiếu GEMINI_API_KEY trên máy chủ");
  }

  const cacheKey = `${voiceSpec.id}|${styleId}|${modelMode}|${dialogueMode ? "dlg" : "one"}|${text}`;
  const hit = geminiCache.get(cacheKey);
  if (hit) {
    geminiCache.delete(cacheKey);
    geminiCache.set(cacheKey, hit);
    return { kind: "cached", buffer: hit.buffer, model: hit.model };
  }

  const keyHash = hashApiKey(apiKey);
  const now = Date.now();
  const voiceName =
    voiceSpec.geminiVoice ?? voiceSpec.id.replace(/^gemini-/, "");
  const combinedStyle = buildGeminiSpeechStyle(voiceSpec, styleId);
  const dialogueTurns = dialogueMode
    ? splitDialogueTurnsForMultiSpeaker(text)
    : undefined;
  const dialogueVoiceSpec = dialogueMode
    ? pickPairedDialogueVoice(voiceSpec)
    : undefined;
  const candidateModels = pickGeminiModelOrder(modelMode, text.length);

  let lastError: unknown;
  let skippedDueToCooldown = false;

  for (const model of candidateModels) {
    const cooldownKey = `${model}|${keyHash}`;
    const until = geminiCooldownUntil.get(cooldownKey) ?? 0;
    if (until > now) {
      skippedDueToCooldown = true;
      continue;
    }

    const controller = new AbortController();
    const firstChunkTimer = setTimeout(
      () => controller.abort(),
      model === "gemini-3.8-flash-tts"
        ? GEMINI_FLASH_TIMEOUT_MS
        : GEMINI_LITE_TIMEOUT_MS
    );

    try {
      const requestBody = buildGeminiRequestBody({
        model,
        text,
        voiceName,
        combinedStyle,
        stream: true,
        dialogueTurns,
        dialogueVoiceSpec,
        styleId,
      });

      const res = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        }
      );

      if (res.status === 429) {
        clearTimeout(firstChunkTimer);
        throw new GeminiQuotaError(`Gemini TTS HTTP 429 (${model})`);
      }
      if (!res.ok || !res.body) {
        clearTimeout(firstChunkTimer);
        const bodyText = await res.text().catch(() => "");
        if (/RESOURCE_EXHAUSTED|quota|limit/i.test(bodyText)) {
          throw new GeminiQuotaError(`Gemini TTS quota exhausted (${model})`);
        }
        throw new Error(`Gemini TTS stream HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let lineBuf = "";
      let firstChunk: Buffer | null = null;
      const queuedAfterFirst: Buffer[] = [];

      // Wait for the FIRST valid PCM chunk BEFORE committing to HTTP 200 streaming
      while (!firstChunk) {
        const { done, value } = await reader.read();
        if (done) {
          if (lineBuf.trim()) {
            firstChunk = extractAudioFromSseDataLine(lineBuf);
            lineBuf = "";
          }
          break;
        }
        lineBuf += decoder.decode(value, { stream: true });
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? "";
        for (let i = 0; i < lines.length; i++) {
          const chunk = extractAudioFromSseDataLine(lines[i]);
          if (chunk && chunk.length > 0) {
            if (!firstChunk) {
              firstChunk = chunk;
            } else {
              queuedAfterFirst.push(chunk);
            }
          }
        }
      }

      clearTimeout(firstChunkTimer);

      if (!firstChunk) {
        void reader.cancel().catch(() => {});
        throw new Error("Gemini TTS stream kết thúc trước khi có dữ liệu âm thanh");
      }

      const pendingLines = lineBuf;
      const pcmFirstChunk = firstChunk;
      const extraInitialChunks = queuedAfterFirst;
      const stream = new ReadableStream<Uint8Array>({
        async start(streamController) {
          const collected: Buffer[] = [pcmFirstChunk];
          let collectedBytes = pcmFirstChunk.length;
          let overflowed = collectedBytes > GEMINI_STREAM_MAX_CACHE_BYTES;
          let sseRemainder = pendingLines;

          try {
            streamController.enqueue(new Uint8Array(pcmFirstChunk));
            for (const extra of extraInitialChunks) {
              streamController.enqueue(new Uint8Array(extra));
              if (!overflowed) {
                if (
                  collectedBytes + extra.length <=
                  GEMINI_STREAM_MAX_CACHE_BYTES
                ) {
                  collected.push(extra);
                  collectedBytes += extra.length;
                } else {
                  overflowed = true;
                  collected.length = 0;
                }
              }
            }

            while (true) {
              const { done, value } = await reader.read();
              if (done) {
                const tailChunk = sseRemainder.trim()
                  ? extractAudioFromSseDataLine(sseRemainder)
                  : null;
                if (tailChunk && tailChunk.length > 0) {
                  streamController.enqueue(new Uint8Array(tailChunk));
                  if (!overflowed) {
                    if (
                      collectedBytes + tailChunk.length <=
                      GEMINI_STREAM_MAX_CACHE_BYTES
                    ) {
                      collected.push(tailChunk);
                      collectedBytes += tailChunk.length;
                    } else {
                      overflowed = true;
                    }
                  }
                }
                break;
              }

              sseRemainder += decoder.decode(value, { stream: true });
              const lines = sseRemainder.split(/\r?\n/);
              sseRemainder = lines.pop() ?? "";
              for (const line of lines) {
                const pcmChunk = extractAudioFromSseDataLine(line);
                if (!pcmChunk || pcmChunk.length === 0) continue;
                streamController.enqueue(new Uint8Array(pcmChunk));
                if (!overflowed) {
                  if (
                    collectedBytes + pcmChunk.length <=
                    GEMINI_STREAM_MAX_CACHE_BYTES
                  ) {
                    collected.push(pcmChunk);
                    collectedBytes += pcmChunk.length;
                  } else {
                    overflowed = true;
                    collected.length = 0;
                  }
                }
              }
            }

            if (!overflowed && collected.length > 0) {
              const wav = pcm16ToWav(Buffer.concat(collected), 24000);
              setGeminiCacheEntry(cacheKey, wav, model);
            }
            streamController.close();
          } catch (err) {
            streamController.error(err);
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // ignore
            }
          }
        },
        cancel() {
          controller.abort();
          void reader.cancel().catch(() => {});
        },
      });

      return { kind: "stream", model, stream };
    } catch (err) {
      clearTimeout(firstChunkTimer);
      controller.abort();
      lastError = err;
      if (err instanceof GeminiQuotaError) {
        geminiCooldownUntil.set(
          cooldownKey,
          Date.now() + GEMINI_429_COOLDOWN_MS
        );
      }
    }
  }

  if (lastError instanceof Error) {
    throw lastError;
  }
  if (skippedDueToCooldown) {
    throw new GeminiQuotaError("Gemini TTS tạm nghỉ do chạm hạn mức 429");
  }
  throw new Error("Gemini TTS stream thất bại");
}

async function synthesizeGemini(
  text: string,
  voiceSpec: TTSVoiceOption,
  styleId: NarrationStyleId,
  apiKey: string,
  modelMode: GeminiTTSModelMode = "auto",
  dialogueMode = false
): Promise<{ buffer: Buffer; model: string }> {
  if (!apiKey) {
    throw new Error("Thiếu GEMINI_API_KEY trên máy chủ");
  }

  const key = `${voiceSpec.id}|${styleId}|${modelMode}|${dialogueMode ? "dlg" : "one"}|${text}`;
  const hit = geminiCache.get(key);
  if (hit) {
    geminiCache.delete(key);
    geminiCache.set(key, hit);
    return hit;
  }

  const keyHash = hashApiKey(apiKey);
  const now = Date.now();
  const voiceName =
    voiceSpec.geminiVoice ?? voiceSpec.id.replace(/^gemini-/, "");
  const combinedStyle = buildGeminiSpeechStyle(voiceSpec, styleId);
  const dialogueTurns = dialogueMode
    ? splitDialogueTurnsForMultiSpeaker(text)
    : undefined;
  const dialogueVoiceSpec = dialogueMode
    ? pickPairedDialogueVoice(voiceSpec)
    : undefined;
  const candidateModels = pickGeminiModelOrder(modelMode, text.length);

  let lastError: unknown;
  let skippedDueToCooldown = false;

  for (const model of candidateModels) {
    const cooldownKey = `${model}|${keyHash}`;
    const until = geminiCooldownUntil.get(cooldownKey) ?? 0;
    if (until > now) {
      skippedDueToCooldown = true;
      continue;
    }

    const timeoutMs =
      model === "gemini-3.8-flash-tts"
        ? GEMINI_FLASH_TIMEOUT_MS
        : GEMINI_LITE_TIMEOUT_MS;

    try {
      const buffer = await synthesizeGeminiRequest(
        model,
        text,
        voiceName,
        combinedStyle,
        apiKey,
        timeoutMs,
        dialogueTurns,
        dialogueVoiceSpec,
        styleId
      );
      setGeminiCacheEntry(key, buffer, model);
      return { buffer, model };
    } catch (err) {
      lastError = err;
      if (err instanceof GeminiQuotaError) {
        geminiCooldownUntil.set(
          cooldownKey,
          Date.now() + GEMINI_429_COOLDOWN_MS
        );
      }
    }
  }

  if (lastError instanceof Error) {
    throw lastError;
  }
  if (skippedDueToCooldown) {
    throw new GeminiQuotaError("Gemini TTS tạm nghỉ do chạm hạn mức 429");
  }
  throw new Error("Gemini TTS thất bại");
}

// ---------------------------------------------------------------------------
// 7. HTTP Response Builder (Range support + Smart Cache-Control)
// ---------------------------------------------------------------------------

function buildAudioResponse(
  req: NextRequest,
  audioBuffer: Buffer,
  contentType = "audio/mpeg",
  extraHeaders: Record<string, string> = {}
): NextResponse {
  const totalLength = audioBuffer.length;
  const rangeHeader = req.headers.get("range");
  const isEmergencyGtx = extraHeaders["X-TTS-Engine"] === "gtranslate";
  const isFallback = Boolean(extraHeaders["X-TTS-Fallback"]);

  const cacheControl = isEmergencyGtx
    ? "no-store"
    : isFallback
      ? "public, max-age=300"
      : "public, max-age=86400, s-maxage=86400";

  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  };

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (match) {
      const startStr = match[1];
      const endStr = match[2];

      let start = startStr ? parseInt(startStr, 10) : 0;
      let end = endStr ? parseInt(endStr, 10) : totalLength - 1;

      if (!startStr && endStr) {
        const suffixLen = parseInt(endStr, 10);
        start = Math.max(0, totalLength - suffixLen);
        end = totalLength - 1;
      }

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        start >= totalLength ||
        end < start
      ) {
        return new NextResponse(null, {
          status: 416,
          headers: {
            ...baseHeaders,
            "Content-Range": `bytes */${totalLength}`,
          },
        });
      }

      end = Math.min(end, totalLength - 1);
      const slice = audioBuffer.subarray(start, end + 1);

      return new NextResponse(new Uint8Array(slice), {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Length": String(slice.length),
          "Content-Range": `bytes ${start}-${end}/${totalLength}`,
        },
      });
    }
  }

  return new NextResponse(new Uint8Array(audioBuffer), {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(totalLength),
    },
  });
}

async function handleTTSRequest(
  req: NextRequest,
  params: {
    text: unknown;
    voice?: unknown;
    rate?: unknown;
    pitch?: unknown;
    style?: unknown;
    dialogue?: unknown;
    geminiModel?: unknown;
    googleCloudTier?: unknown;
    stream?: unknown;
  }
): Promise<NextResponse> {
  const rawText = typeof params.text === "string" ? params.text.trim() : "";
  if (!rawText) {
    return NextResponse.json(
      { ok: false, error: "Thiếu nội dung văn bản (text) để tổng hợp giọng nói." },
      { status: 400 }
    );
  }

  const normalized = normalizeVietnameseForTTS(rawText) || rawText;
  const text = truncateAtWordBoundary(normalized, MAX_TEXT_LENGTH);
  const voiceSpec = normalizeVoice(params.voice);
  const styleId = normalizeNarrationStyle(params.style);
  const dialogueMode =
    params.dialogue === true ||
    params.dialogue === "1" ||
    params.dialogue === "true";
  const wantStream =
    params.stream === true ||
    params.stream === "1" ||
    params.stream === "true";
  const geminiModelMode = normalizeGeminiModelMode(params.geminiModel);
  const googleCloudTier = normalizeGoogleCloudTier(params.googleCloudTier);
  const rate = clampRate(params.rate);
  const pitch = clampPitch(params.pitch);
  const apiKey =
    req.headers.get("x-gemini-api-key")?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    "";
  const azureSpeechKey =
    req.headers.get("x-azure-speech-key")?.trim() ||
    process.env.AZURE_SPEECH_KEY?.trim() ||
    "";
  const azureSpeechRegion =
    req.headers.get("x-azure-speech-region")?.trim() ||
    process.env.AZURE_SPEECH_REGION?.trim() ||
    "southeastasia";
  const googleCloudKey =
    req.headers.get("x-google-tts-key")?.trim() ||
    process.env.GOOGLE_CLOUD_TTS_KEY?.trim() ||
    "";
  const elevenLabsKey =
    req.headers.get("x-elevenlabs-api-key")?.trim() ||
    process.env.ELEVENLABS_API_KEY?.trim() ||
    "";
  const fptAiKey =
    req.headers.get("x-fpt-ai-key")?.trim() ||
    process.env.FPT_AI_API_KEY?.trim() ||
    "";

  // Helper to synthesize a single voice turn for direct premium engines (gcloud / elevenlabs / fpt)
  const synthesizeDirectPremiumTurn = async (
    turnText: string,
    turnVoice: TTSVoiceOption
  ): Promise<SynthesisResult> => {
    if (turnVoice.engine === "gcloud") {
      if (googleCloudKey) {
        const voiceName =
          googleCloudTier === "neural2"
            ? turnVoice.gender === "male"
              ? "vi-VN-Neural2-D"
              : "vi-VN-Neural2-A"
            : turnVoice.gcloudVoice;
        const gcKey = `gcloud-direct|${hashApiKey(googleCloudKey)}|${googleCloudTier}|${voiceName ?? turnVoice.gender}|${rate.toFixed(2)}|${pitch}|${turnText}`;
        const hit = getCachedAudio(gcKey);
        if (hit) return { buffer: hit.buffer, engine: hit.engine };
        try {
          const buf = await synthesizeGoogleCloudSpeech(
            turnText,
            turnVoice.gender,
            rate,
            pitch,
            googleCloudKey,
            googleCloudTier,
            voiceName
          );
          if (buf) {
            setCachedAudio(gcKey, { buffer: buf, engine: "gcloud" });
            return { buffer: buf, engine: "gcloud" };
          }
        } catch {
          // Fall through cleanly to gender-matched free neural fallback
        }
      }
      const fbKey = `gc-fb|${turnVoice.gender}|${rate.toFixed(2)}|${turnText}`;
      const res = await runNeuralChain({
        text: turnText,
        rate,
        pitch: 0,
        primaryCacheKey: `gc-never|${fbKey}`,
        fallbackCacheKey: fbKey,
        steps: buildGeminiFallbackSteps(turnVoice.gender),
      });
      return {
        ...res,
        fallbackHeader: res.fallbackHeader ?? "tiktok-tts",
      };
    }

    if (turnVoice.engine === "elevenlabs") {
      if (elevenLabsKey && turnVoice.elevenLabsVoiceId) {
        const elKey = `elevenlabs|${hashApiKey(elevenLabsKey)}|${turnVoice.elevenLabsVoiceId}|${turnText}`;
        const hit = getCachedAudio(elKey);
        if (hit) return { buffer: hit.buffer, engine: hit.engine };
        try {
          const buf = await synthesizeElevenLabs(
            turnText,
            turnVoice.elevenLabsVoiceId,
            elevenLabsKey
          );
          setCachedAudio(elKey, { buffer: buf, engine: "elevenlabs" });
          return { buffer: buf, engine: "elevenlabs" };
        } catch {
          // Fall through cleanly to gender-matched free neural fallback
        }
      }
      const fbKey = `el-fb|${turnVoice.gender}|${rate.toFixed(2)}|${turnText}`;
      const res = await runNeuralChain({
        text: turnText,
        rate,
        pitch: 0,
        primaryCacheKey: `el-never|${fbKey}`,
        fallbackCacheKey: fbKey,
        steps: buildGeminiFallbackSteps(turnVoice.gender),
      });
      return {
        ...res,
        fallbackHeader: res.fallbackHeader ?? "tiktok-tts",
      };
    }

    if (turnVoice.engine === "vieneu") {
      const vieneuUrl = process.env.VIENEU_TTS_URL?.trim() || "";
      const vieneuKey = process.env.VIENEU_API_KEY?.trim() || "";
      if (vieneuUrl && turnVoice.vieneuVoice) {
        const vnKey = `vieneu|${turnVoice.vieneuVoice}|${rate.toFixed(2)}|${turnText}`;
        const hit = getCachedAudio(vnKey);
        if (hit) return { buffer: hit.buffer, engine: hit.engine };
        try {
          const buf = await synthesizeVieNeuTTS(
            turnText,
            turnVoice.vieneuVoice,
            rate,
            vieneuUrl,
            vieneuKey
          );
          setCachedAudio(vnKey, { buffer: buf, engine: "vieneu" });
          return { buffer: buf, engine: "vieneu" };
        } catch {
          // Fall through cleanly to gender-matched free neural fallback
        }
      }
      const fbKey = `vieneu-fb|${turnVoice.gender}|${rate.toFixed(2)}|${turnText}`;
      const res = await runNeuralChain({
        text: turnText,
        rate,
        pitch: 0,
        primaryCacheKey: `vieneu-never|${fbKey}`,
        fallbackCacheKey: fbKey,
        steps: buildGeminiFallbackSteps(turnVoice.gender),
      });
      return {
        ...res,
        fallbackHeader: res.fallbackHeader ?? "tiktok-tts",
      };
    }

    // fpt
    if (fptAiKey && turnVoice.fptVoice) {
      const fptKey = `fpt|${hashApiKey(fptAiKey)}|${turnVoice.fptVoice}|${rate.toFixed(2)}|${turnText}`;
      const hit = getCachedAudio(fptKey);
      if (hit) return { buffer: hit.buffer, engine: hit.engine };
      try {
        const buf = await synthesizeFptAi(
          turnText,
          turnVoice.fptVoice,
          rate,
          fptAiKey
        );
        setCachedAudio(fptKey, { buffer: buf, engine: "fpt" });
        return { buffer: buf, engine: "fpt" };
      } catch {
        // Fall through cleanly to gender-matched free neural fallback
      }
    }
    const fbKey = `fpt-fb|${turnVoice.gender}|${rate.toFixed(2)}|${turnText}`;
    const res = await runNeuralChain({
      text: turnText,
      rate,
      pitch: 0,
      primaryCacheKey: `fpt-never|${fbKey}`,
      fallbackCacheKey: fbKey,
      steps: buildGeminiFallbackSteps(turnVoice.gender),
    });
    return {
      ...res,
      fallbackHeader: res.fallbackHeader ?? "tiktok-tts",
    };
  };

  // True low-latency Gemini 3.8 PCM streaming path
  if (wantStream && voiceSpec.engine === "gemini" && apiKey) {
    try {
      const streamResult = await openGeminiPcmStream(
        text,
        voiceSpec,
        styleId,
        apiKey,
        geminiModelMode,
        dialogueMode
      );
      if (streamResult.kind === "cached") {
        return buildAudioResponse(req, streamResult.buffer, "audio/wav", {
          "X-TTS-Engine": "gemini",
          "X-TTS-Model": streamResult.model,
          ...(dialogueMode ? { "X-TTS-Dialogue": "1" } : {}),
        });
      }
      return new NextResponse(streamResult.stream, {
        status: 200,
        headers: {
          "Content-Type": "audio/l16; rate=24000; channels=1",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-TTS-Engine": "gemini",
          "X-TTS-Model": streamResult.model,
          "X-TTS-Stream": "1",
          ...(dialogueMode ? { "X-TTS-Dialogue": "1" } : {}),
        },
      });
    } catch {
      // Failed before first PCM chunk (e.g. 429 quota) -> fall through smoothly to non-stream fallback!
    }
  }

  const inflightKey = [
    voiceSpec.id,
    styleId,
    dialogueMode ? "dlg" : "one",
    geminiModelMode,
    googleCloudTier,
    rate.toFixed(2),
    String(pitch),
    apiKey ? hashApiKey(apiKey) : "",
    azureSpeechKey ? hashApiKey(azureSpeechKey) : "",
    azureSpeechRegion.toLowerCase(),
    googleCloudKey ? hashApiKey(googleCloudKey) : "",
    elevenLabsKey ? hashApiKey(elevenLabsKey) : "",
    fptAiKey ? hashApiKey(fptAiKey) : "",
    text,
  ].join("|");

  try {
    let pending = inFlightSynthesis.get(inflightKey);
    if (!pending) {
      pending = (async (): Promise<SynthesizedPayload> => {
        if (voiceSpec.engine === "gemini") {
          try {
            const { buffer: wav, model } = await synthesizeGemini(
              text,
              voiceSpec,
              styleId,
              apiKey,
              geminiModelMode,
              dialogueMode
            );
            return {
              buffer: wav,
              contentType: "audio/wav",
              headers: {
                "X-TTS-Engine": "gemini",
                "X-TTS-Model": model,
                ...(dialogueMode ? { "X-TTS-Dialogue": "1" } : {}),
              },
            };
          } catch {
            // Gemini lỗi/hết hạn mức 429: chuyển sang giọng neural cùng giới tính (Azure -> Google -> TikTok -> Edge)
            const fallbackKey = `gem-fb|${voiceSpec.gender}|${rate.toFixed(2)}|${text}`;
            const cachedFb =
              !azureSpeechKey && !googleCloudKey
                ? getFreshFallbackCache(fallbackKey)
                : null;
            if (cachedFb) {
              return {
                buffer: cachedFb.buffer,
                contentType: "audio/mpeg",
                headers: {
                  "X-TTS-Engine": cachedFb.engine,
                  "X-TTS-Fallback": cachedFb.fallbackHeader ?? "tiktok-tts",
                },
              };
            }

            const result = await runNeuralChain({
              text,
              rate,
              pitch: 0,
              primaryCacheKey: `gem-never-primary|${fallbackKey}`,
              fallbackCacheKey: fallbackKey,
              steps: buildGeminiFallbackSteps(voiceSpec.gender),
              allowAzureFastPath: azureSpeechKey
                ? {
                    gender: voiceSpec.gender,
                    apiKey: azureSpeechKey,
                    region: azureSpeechRegion,
                  }
                : undefined,
              allowGoogleFastPath: googleCloudKey
                ? {
                    gender: voiceSpec.gender,
                    apiKey: googleCloudKey,
                    tier: googleCloudTier,
                  }
                : undefined,
            });
            return {
              buffer: result.buffer,
              contentType: "audio/mpeg",
              headers: {
                "X-TTS-Engine": result.engine,
                "X-TTS-Fallback":
                  result.engine === "azure"
                    ? "azure-tts"
                    : result.engine === "gcloud"
                      ? "gcloud-tts"
                      : (result.fallbackHeader ?? "tiktok-tts"),
              },
            };
          }
        }

        // Direct premium engines: Google Cloud Chirp 3 HD / Neural2, ElevenLabs, FPT.AI
        if (
          voiceSpec.engine === "gcloud" ||
          voiceSpec.engine === "elevenlabs" ||
          voiceSpec.engine === "fpt" ||
          voiceSpec.engine === "vieneu"
        ) {
          if (dialogueMode) {
            const turns = splitDialogueTurnsForMultiSpeaker(text);
            if (turns.length > 1 && turns.some((t) => t.role === "dialogue")) {
              const pairedVoice = pickPairedDialogueVoice(voiceSpec);
              const turnResults = await Promise.all(
                turns.map((turn) =>
                  synthesizeDirectPremiumTurn(
                    turn.text,
                    turn.role === "dialogue" ? pairedVoice : voiceSpec
                  )
                )
              );
              const combined = Buffer.concat(turnResults.map((r) => r.buffer));
              const firstFallback = turnResults.find(
                (r) => r.fallbackHeader
              )?.fallbackHeader;
              return {
                buffer: combined,
                contentType: "audio/mpeg",
                headers: {
                  "X-TTS-Engine": turnResults[0].engine,
                  "X-TTS-Dialogue": "1",
                  ...(firstFallback ? { "X-TTS-Fallback": firstFallback } : {}),
                },
              };
            }
          }

          const result = await synthesizeDirectPremiumTurn(text, voiceSpec);
          return {
            buffer: result.buffer,
            contentType: "audio/mpeg",
            headers: {
              "X-TTS-Engine": result.engine,
              ...(result.fallbackHeader
                ? { "X-TTS-Fallback": result.fallbackHeader }
                : {}),
            },
          };
        }

        // Neural MP3 2-voice dialogue mode (synthesizes narrator & dialogue turns separately and concatenates MP3)
        if (dialogueMode) {
          const turns = splitDialogueTurnsForMultiSpeaker(text);
          if (turns.length > 1 && turns.some((t) => t.role === "dialogue")) {
            const pairedVoice = pickPairedDialogueVoice(voiceSpec);
            const turnResults = await Promise.all(
              turns.map((turn) => {
                const turnVoice =
                  turn.role === "dialogue" ? pairedVoice : voiceSpec;
                const turnPrimaryKey =
                  turnVoice.engine === "edge"
                    ? `edge|${turnVoice.id}|${rate.toFixed(2)}|${pitch}|${turn.text}`
                    : `tiktok|${turnVoice.id}|${turn.text}`;
                const turnFallbackKey = `fb|${turnVoice.id}|${rate.toFixed(2)}|${pitch}|${turn.text}`;
                return runNeuralChain({
                  text: turn.text,
                  rate,
                  pitch,
                  primaryCacheKey: turnPrimaryKey,
                  fallbackCacheKey: turnFallbackKey,
                  steps: buildStepsForVoice(turnVoice),
                  allowAzureFastPath: azureSpeechKey
                    ? {
                        gender: turnVoice.gender,
                        apiKey: azureSpeechKey,
                        region: azureSpeechRegion,
                      }
                    : undefined,
                  allowGoogleFastPath: googleCloudKey
                    ? {
                        gender: turnVoice.gender,
                        apiKey: googleCloudKey,
                        tier: googleCloudTier,
                      }
                    : undefined,
                });
              })
            );
            const combined = Buffer.concat(turnResults.map((r) => r.buffer));
            const firstFallback = turnResults.find((r) => r.fallbackHeader)?.fallbackHeader;
            return {
              buffer: combined,
              contentType: "audio/mpeg",
              headers: {
                "X-TTS-Engine": turnResults[0].engine,
                "X-TTS-Dialogue": "1",
                ...(firstFallback ? { "X-TTS-Fallback": firstFallback } : {}),
              },
            };
          }
        }

        const primaryCacheKey =
          voiceSpec.engine === "edge"
            ? `edge|${voiceSpec.id}|${rate.toFixed(2)}|${pitch}|${text}`
            : `tiktok|${voiceSpec.id}|${text}`;
        const fallbackCacheKey = `fb|${voiceSpec.id}|${rate.toFixed(2)}|${pitch}|${text}`;

        const result = await runNeuralChain({
          text,
          rate,
          pitch,
          primaryCacheKey,
          fallbackCacheKey,
          steps: buildStepsForVoice(voiceSpec),
          allowAzureFastPath: azureSpeechKey
            ? {
                gender: voiceSpec.gender,
                apiKey: azureSpeechKey,
                region: azureSpeechRegion,
              }
            : undefined,
          allowGoogleFastPath: googleCloudKey
            ? {
                gender: voiceSpec.gender,
                apiKey: googleCloudKey,
                tier: googleCloudTier,
              }
            : undefined,
        });

        return {
          buffer: result.buffer,
          contentType: "audio/mpeg",
          headers: {
            "X-TTS-Engine": result.engine,
            ...(result.fallbackHeader
              ? { "X-TTS-Fallback": result.fallbackHeader }
              : {}),
          },
        };
      })().finally(() => {
        if (inFlightSynthesis.get(inflightKey) === pending) {
          inFlightSynthesis.delete(inflightKey);
        }
      });
      inFlightSynthesis.set(inflightKey, pending);
    }

    const synthesized = await pending;
    return buildAudioResponse(
      req,
      synthesized.buffer,
      synthesized.contentType,
      synthesized.headers
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Lỗi kết nối máy chủ TTS.";
    return NextResponse.json(
      {
        ok: false,
        error: `Không thể tổng hợp giọng đọc trực tuyến: ${message}`,
      },
      { status: 502 }
    );
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  return handleTTSRequest(req, {
    text: searchParams.get("text") ?? "",
    voice: searchParams.get("voice"),
    rate: searchParams.get("rate"),
    pitch: searchParams.get("pitch"),
    style: searchParams.get("style"),
    dialogue: searchParams.get("dialogue"),
    geminiModel: searchParams.get("geminiModel"),
    googleCloudTier: searchParams.get("googleCloudTier"),
    stream: searchParams.get("stream"),
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload JSON không hợp lệ." },
      { status: 400 }
    );
  }

  return handleTTSRequest(req, {
    text: body.text,
    voice: body.voice,
    rate: body.rate,
    pitch: body.pitch,
    style: body.style,
    dialogue: body.dialogue,
    geminiModel: body.geminiModel,
    googleCloudTier: body.googleCloudTier,
    stream: body.stream,
  });
}
