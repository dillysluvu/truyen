import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import {
  buildEdgeSsml,
  normalizeVietnameseForTTS,
  prepareTextForTikTok,
  splitChunksByUtf8Bytes,
  truncateAtWordBoundary,
} from "@/lib/tts/textNormalizer";
import {
  DEFAULT_VOICE_ID,
  resolveSupportedVoiceId,
  VIETNAMESE_NEURAL_VOICES,
  type NarrationStyleId,
  type TTSVoiceOption,
} from "@/types/novel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const preferredRegion = "sin1";

const VOICE_MAP = new Map<string, TTSVoiceOption>(
  VIETNAMESE_NEURAL_VOICES.map((v) => [v.id, v])
);

const DEFAULT_VOICE = DEFAULT_VOICE_ID;
const MAX_TEXT_LENGTH = 2000;
const CACHE_MAX_ENTRIES = 160;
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

type Mp3EngineId = "azure" | "edge" | "tiktok" | "gtranslate";

interface CachedPrimaryAudio {
  buffer: Buffer;
  engine: "azure" | "edge" | "tiktok";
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

// Lightweight LRU in-memory caches
const audioCache = new Map<string, CachedPrimaryAudio>();
const fallbackCache = new Map<string, CachedFallbackAudio>();

function getCachedAudio(key: string): CachedPrimaryAudio | undefined {
  const hit = audioCache.get(key);
  if (!hit) return undefined;
  audioCache.delete(key);
  audioCache.set(key, hit);
  return hit;
}

function setCachedAudio(key: string, entry: CachedPrimaryAudio): void {
  if (audioCache.has(key)) {
    audioCache.delete(key);
  } else if (audioCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey !== undefined) {
      audioCache.delete(oldestKey);
    }
  }
  audioCache.set(key, entry);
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
  const resolvedId = resolveSupportedVoiceId(
    typeof raw === "string" ? raw : undefined
  );
  return VOICE_MAP.get(resolvedId) ?? VOICE_MAP.get(DEFAULT_VOICE)!;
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
}): Promise<SynthesisResult> {
  const {
    text,
    rate,
    pitch,
    primaryCacheKey,
    fallbackCacheKey,
    steps,
    allowAzureFastPath,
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

const GEMINI_TTS_MODELS = [
  "gemini-3.8-flash-tts",
  "gemini-3.8-flash-lite-tts",
] as const;
const GEMINI_CACHE_MAX_ENTRIES = 64;
const geminiCache = new Map<string, { buffer: Buffer; model: string }>();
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

async function synthesizeGeminiRequest(
  model: string,
  text: string,
  voiceName: string,
  combinedStyle: string,
  apiKey: string,
  timeoutMs: number
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          model,
          input: [
            {
              type: "user_input",
              content: [
                {
                  type: "text",
                  text,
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
        }),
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

async function synthesizeGemini(
  text: string,
  voiceSpec: TTSVoiceOption,
  styleId: NarrationStyleId,
  apiKey: string
): Promise<{ buffer: Buffer; model: string }> {
  if (!apiKey) {
    throw new Error("Thiếu GEMINI_API_KEY trên máy chủ");
  }

  const key = `${voiceSpec.id}|${styleId}|${text}`;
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

  let lastError: unknown;
  let skippedDueToCooldown = false;

  for (const model of GEMINI_TTS_MODELS) {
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
        timeoutMs
      );
      const entry = { buffer, model };
      if (geminiCache.size >= GEMINI_CACHE_MAX_ENTRIES) {
        const oldest = geminiCache.keys().next().value;
        if (oldest !== undefined) geminiCache.delete(oldest);
      }
      geminiCache.set(key, entry);
      return entry;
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

  try {
    if (voiceSpec.engine === "gemini") {
      try {
        const { buffer: wav, model } = await synthesizeGemini(
          text,
          voiceSpec,
          styleId,
          apiKey
        );
        return buildAudioResponse(req, wav, "audio/wav", {
          "X-TTS-Engine": "gemini",
          "X-TTS-Model": model,
        });
      } catch {
        // Gemini lỗi/hết hạn mức 429: chuyển sang giọng neural cùng giới tính (Azure -> TikTok -> Edge)
        const fallbackKey = `gem-fb|${voiceSpec.gender}|${rate.toFixed(2)}|${text}`;
        const cachedFb = !azureSpeechKey
          ? getFreshFallbackCache(fallbackKey)
          : null;
        if (cachedFb) {
          return buildAudioResponse(req, cachedFb.buffer, "audio/mpeg", {
            "X-TTS-Engine": cachedFb.engine,
            "X-TTS-Fallback": cachedFb.fallbackHeader ?? "tiktok-tts",
          });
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
        });
        return buildAudioResponse(req, result.buffer, "audio/mpeg", {
          "X-TTS-Engine": result.engine,
          "X-TTS-Fallback":
            result.engine === "azure"
              ? "azure-tts"
              : (result.fallbackHeader ?? "tiktok-tts"),
        });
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
    });

    return buildAudioResponse(req, result.buffer, "audio/mpeg", {
      "X-TTS-Engine": result.engine,
      ...(result.fallbackHeader
        ? { "X-TTS-Fallback": result.fallbackHeader }
        : {}),
    });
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
  });
}
