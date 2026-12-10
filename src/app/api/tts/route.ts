import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { normalizeVietnameseForTTS } from "@/lib/tts/textNormalizer";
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
const EDGE_FIRST_BYTE_TIMEOUT_MS = 3200;
const EDGE_TOTAL_TIMEOUT_MS = 9000;
const EDGE_TIKTOK_HEDGE_DELAY_MS = 650;
const TIKTOK_CHUNK_TIMEOUT_MS = 3500;
const TIKTOK_GTX_HEDGE_DELAY_MS = 2500;
const GTX_CHUNK_TIMEOUT_MS = 4000;
const EDGE_FAILURE_COOLDOWN_MS = 60 * 1000;
const GEMINI_429_COOLDOWN_MS = 5 * 60 * 1000;
const GEMINI_LITE_TIMEOUT_MS = 15000;
const GEMINI_FLASH_TIMEOUT_MS = 4500;

interface CachedPrimaryAudio {
  buffer: Buffer;
  engine: "azure" | "edge";
}

interface CachedFallbackAudio {
  buffer: Buffer;
  engine: "tiktok" | "gtranslate";
  fallbackHeader: string;
  expiresAt: number;
}

// Lightweight LRU in-memory cache of recently synthesized primary MP3 buffers
const audioCache = new Map<string, CachedPrimaryAudio>();
const fallbackCache = new Map<string, CachedFallbackAudio>();
let edgeCooldownUntil = 0;

function getCachedAudio(key: string): CachedPrimaryAudio | undefined {
  const hit = audioCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU order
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

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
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

/**
 * Splits text into short chunks <= maxChars at natural punctuation/whitespace
 * boundaries for fallback endpoints with strict per-request character limits.
 */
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
    if (punctMatch && punctMatch[0].trim().length >= Math.floor(maxChars * 0.35)) {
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
  voice: string,
  rate: number,
  pitch: number
): Promise<Buffer | null> {
  const key = process.env.AZURE_SPEECH_KEY?.trim();
  const region = process.env.AZURE_SPEECH_REGION?.trim();
  if (!key || !region) return null;

  const ssml = `<speak version='1.0' xml:lang='vi-VN'><voice xml:lang='vi-VN' name='${escapeXml(
    voice
  )}'><prosody rate='${formatRateProsody(rate)}' pitch='${formatPitchProsody(
    pitch
  )}'>${escapeXml(text)}</prosody></voice></speak>`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(
      `https://${encodeURIComponent(
        region
      )}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": key,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
          "User-Agent": "truyen-am-pwa",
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
// 2. Hedged Parallel Edge Neural TTS (2-way race -> 3-way fallback wave, 48k MP3)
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
    connectionTimeoutMs: EDGE_FIRST_BYTE_TIMEOUT_MS,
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

        const { audioStream } = tts.toStream(text, {
          rate: formatRateProsody(rate),
          pitch: formatPitchProsody(pitch),
        });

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

async function runHedgedEdgeWave(
  text: string,
  voice: string,
  rate: number,
  pitch: number,
  concurrency: number,
  externalSignal?: AbortSignal
): Promise<Buffer> {
  if (externalSignal?.aborted) {
    throw new Error("Hedged Edge TTS aborted");
  }
  const waveController = new AbortController();
  const onExternalAbort = () => waveController.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  const legs = Array.from({ length: concurrency }, () =>
    synthesizeEdgeTTSLeg(text, voice, rate, pitch, waveController.signal)
  );
  try {
    const winner = await Promise.any(legs);
    // Abort and close losing sockets immediately once winner finishes
    waveController.abort();
    return winner;
  } catch (err) {
    waveController.abort();
    if (err instanceof AggregateError && err.errors.length > 0) {
      const first = err.errors[0];
      throw first instanceof Error ? first : new Error(String(first));
    }
    throw err instanceof Error ? err : new Error("Hedged Edge TTS failed");
  } finally {
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

async function synthesizeEdgeTTSHedged(
  text: string,
  voice: string,
  rate: number,
  pitch: number,
  externalSignal?: AbortSignal
): Promise<Buffer> {
  // Single 3-way parallel hedged wave with 3.2s first-byte cutoff:
  // ~600-900ms when healthy, <=3.2s worst-case cold fail during Edge WS drop storms
  return await runHedgedEdgeWave(text, voice, rate, pitch, 3, externalSignal);
}

// ---------------------------------------------------------------------------
// 3. Server Fallback Tiers: TikTok TTS (BV074/BV075) -> Google Translate gtx
// ---------------------------------------------------------------------------

async function synthesizeTikTokChunk(
  chunk: string,
  voice: string,
  externalSignal?: AbortSignal
): Promise<Buffer> {
  if (externalSignal?.aborted) {
    throw new Error("TikTok TTS aborted");
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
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
    return Buffer.from(json.data, "base64");
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

async function synthesizeTikTokTTS(
  text: string,
  gender: "female" | "male",
  externalSignal?: AbortSignal
): Promise<Buffer> {
  const voice = gender === "male" ? "BV075_streaming" : "BV074_streaming";
  const chunks = splitShortChunks(text, 200);
  if (chunks.length === 0) {
    throw new Error("TikTok TTS returned empty audio");
  }

  // Synthesize all short sub-chunks concurrently (preserving order) for 1-RTT latency
  const buffers = await Promise.all(
    chunks.map((chunk) =>
      synthesizeTikTokChunk(chunk, voice, externalSignal)
    )
  );

  const combined = Buffer.concat(buffers);
  if (combined.length === 0) {
    throw new Error("TikTok TTS returned empty audio");
  }
  return combined;
}

async function synthesizeGoogleTranslateChunk(
  chunk: string,
  externalSignal?: AbortSignal
): Promise<Buffer> {
  if (externalSignal?.aborted) {
    throw new Error("Google Translate TTS aborted");
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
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
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

async function synthesizeGoogleTranslateTTS(
  text: string,
  externalSignal?: AbortSignal
): Promise<Buffer> {
  const chunks = splitShortChunks(text, 180);
  if (chunks.length === 0) {
    throw new Error("Google Translate TTS empty audio");
  }
  const buffers = await Promise.all(
    chunks.map((chunk) => synthesizeGoogleTranslateChunk(chunk, externalSignal))
  );
  return Buffer.concat(buffers);
}

interface EdgeChainResult {
  buffer: Buffer;
  engine: "azure" | "edge" | "tiktok" | "gtranslate";
  fallbackHeader?: string;
}

function getFreshFallbackCache(key: string): EdgeChainResult | null {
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
  engine: "tiktok" | "gtranslate",
  fallbackHeader: string
): void {
  if (fallbackCache.size >= 48) {
    const oldest = fallbackCache.keys().next().value;
    if (oldest !== undefined) fallbackCache.delete(oldest);
  }
  fallbackCache.set(key, {
    buffer,
    engine,
    fallbackHeader,
    expiresAt: Date.now() + EDGE_FAILURE_COOLDOWN_MS,
  });
}

/**
 * Races TikTok TTS against fast Google Translate gtx (~288ms):
 * TikTok starts at t=0 with strict 3.5s per-chunk timeout; if TikTok stalls
 * past 2.5s or fails early, Google Translate gtx starts immediately in parallel
 * so tail latency never stretches to 4-6s.
 */
async function synthesizeTikTokWithGtxHedge(
  text: string,
  gender: "female" | "male",
  fallbackKey: string,
  externalSignal?: AbortSignal
): Promise<EdgeChainResult> {
  if (externalSignal?.aborted) {
    throw new Error("Fallback TTS aborted");
  }

  const cachedFallback = getFreshFallbackCache(fallbackKey);
  if (cachedFallback) {
    return cachedFallback;
  }

  const tiktokController = new AbortController();
  const gtxController = new AbortController();
  let delayTimer: ReturnType<typeof setTimeout> | null = null;
  let triggerGtxNow: (() => void) | null = null;

  const clearDelayTimer = () => {
    if (delayTimer) {
      clearTimeout(delayTimer);
      delayTimer = null;
    }
  };

  const onExternalAbort = () => {
    clearDelayTimer();
    tiktokController.abort();
    gtxController.abort();
  };
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  const tiktokPromise: Promise<EdgeChainResult> = synthesizeTikTokTTS(
    text,
    gender,
    tiktokController.signal
  ).then(
    (tiktokBuf) => {
      setFallbackCacheEntry(fallbackKey, tiktokBuf, "tiktok", "tiktok-tts");
      return {
        buffer: tiktokBuf,
        engine: "tiktok" as const,
        fallbackHeader: "tiktok-tts",
      };
    },
    (err) => {
      triggerGtxNow?.();
      throw err;
    }
  );

  const gtxStaggeredPromise: Promise<EdgeChainResult> = new Promise<void>(
    (resolve, reject) => {
      const onAbort = () => reject(new Error("Google Translate leg aborted"));
      if (gtxController.signal.aborted) {
        onAbort();
        return;
      }
      gtxController.signal.addEventListener("abort", onAbort, { once: true });
      triggerGtxNow = () => {
        clearDelayTimer();
        gtxController.signal.removeEventListener("abort", onAbort);
        resolve();
      };
      delayTimer = setTimeout(() => {
        delayTimer = null;
        gtxController.signal.removeEventListener("abort", onAbort);
        resolve();
      }, TIKTOK_GTX_HEDGE_DELAY_MS);
    }
  ).then(async () => {
    if (gtxController.signal.aborted) {
      throw new Error("Google Translate leg aborted");
    }
    const gtxBuf = await synthesizeGoogleTranslateTTS(
      text,
      gtxController.signal
    );
    setFallbackCacheEntry(fallbackKey, gtxBuf, "gtranslate", "gtranslate-tts");
    return {
      buffer: gtxBuf,
      engine: "gtranslate" as const,
      fallbackHeader: "gtranslate-tts",
    };
  });

  tiktokPromise.catch(() => {});
  gtxStaggeredPromise.catch(() => {});

  try {
    const winner = await Promise.any([tiktokPromise, gtxStaggeredPromise]);
    clearDelayTimer();
    if (winner.engine === "tiktok") {
      gtxController.abort();
    } else {
      tiktokController.abort();
    }
    return winner;
  } catch (err) {
    clearDelayTimer();
    tiktokController.abort();
    gtxController.abort();
    throw err;
  } finally {
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

async function synthesizeEdgeStaggeredWithTikTok(
  text: string,
  voice: string,
  gender: "female" | "male",
  rate: number,
  pitch: number,
  cacheKey: string,
  fallbackKey: string
): Promise<EdgeChainResult> {
  const edgeController = new AbortController();
  const fallbackController = new AbortController();
  let edgeAbortedByWinner = false;
  let delayTimer: ReturnType<typeof setTimeout> | null = null;
  let triggerFallbackNow: (() => void) | null = null;

  const clearDelayTimer = () => {
    if (delayTimer) {
      clearTimeout(delayTimer);
      delayTimer = null;
    }
  };

  // Start 3-way Edge WS race immediately at t=0
  const edgePromise: Promise<EdgeChainResult> = synthesizeEdgeTTSHedged(
    text,
    voice,
    rate,
    pitch,
    edgeController.signal
  ).then(
    (edgeBuf) => {
      edgeCooldownUntil = 0;
      setCachedAudio(cacheKey, { buffer: edgeBuf, engine: "edge" });
      return { buffer: edgeBuf, engine: "edge" as const };
    },
    (err) => {
      // Trip 60s circuit breaker when all 3 Edge legs fail on their own
      if (!edgeAbortedByWinner) {
        edgeCooldownUntil = Date.now() + EDGE_FAILURE_COOLDOWN_MS;
      }
      // If Edge fails before 650ms, wake the TikTok+gtx fallback race immediately
      triggerFallbackNow?.();
      throw err;
    }
  );

  // Staggered fallback leg: starts after 650ms (or immediately if Edge already failed)
  const fallbackStaggeredPromise: Promise<EdgeChainResult> = new Promise<void>(
    (resolve, reject) => {
      const onAbort = () => reject(new Error("Fallback leg aborted"));
      if (fallbackController.signal.aborted) {
        onAbort();
        return;
      }
      fallbackController.signal.addEventListener("abort", onAbort, {
        once: true,
      });
      triggerFallbackNow = () => {
        clearDelayTimer();
        fallbackController.signal.removeEventListener("abort", onAbort);
        resolve();
      };
      delayTimer = setTimeout(() => {
        delayTimer = null;
        fallbackController.signal.removeEventListener("abort", onAbort);
        resolve();
      }, EDGE_TIKTOK_HEDGE_DELAY_MS);
    }
  ).then(async () => {
    if (fallbackController.signal.aborted) {
      throw new Error("Fallback leg aborted");
    }
    return await synthesizeTikTokWithGtxHedge(
      text,
      gender,
      fallbackKey,
      fallbackController.signal
    );
  });

  // Prevent unhandled rejection from the losing leg after Promise.any settles
  edgePromise.catch(() => {});
  fallbackStaggeredPromise.catch(() => {});

  try {
    const winner = await Promise.any([edgePromise, fallbackStaggeredPromise]);
    clearDelayTimer();
    if (winner.engine === "edge") {
      fallbackController.abort();
    } else {
      // Cleanly close losing Edge WS sockets when TikTok/gtx wins first
      edgeAbortedByWinner = true;
      edgeController.abort();
    }
    return winner;
  } catch (err) {
    clearDelayTimer();
    edgeController.abort();
    fallbackController.abort();
    throw err;
  }
}

async function synthesizeFastEdgeChain(
  text: string,
  voice: string,
  gender: "female" | "male",
  rate: number,
  pitch: number
): Promise<EdgeChainResult> {
  const cacheKey = `${voice}|${rate.toFixed(2)}|${pitch}|${text}`;
  const cached = getCachedAudio(cacheKey);
  if (cached) {
    return { buffer: cached.buffer, engine: cached.engine };
  }

  // Tier 0: Optional Azure Speech F0 (<350ms, 500k chars/mo free)
  try {
    const azureBuf = await synthesizeAzureSpeech(text, voice, rate, pitch);
    if (azureBuf) {
      setCachedAudio(cacheKey, { buffer: azureBuf, engine: "azure" });
      return { buffer: azureBuf, engine: "azure" };
    }
  } catch {
    // Fall through to Staggered Edge + TikTok/gtx race
  }

  const fallbackKey = `${gender}|${text}`;

  // Tier 1 + Staggered Tier 2/3: Start 3-way Edge WS at t=0; if not resolved in 650ms,
  // launch TikTok (hedged with Google Translate gtx at 2500ms) in parallel.
  const now = Date.now();
  if (now >= edgeCooldownUntil) {
    try {
      return await synthesizeEdgeStaggeredWithTikTok(
        text,
        voice,
        gender,
        rate,
        pitch,
        cacheKey,
        fallbackKey
      );
    } catch {
      // Edge, TikTok, and hedged gtx failed -> final emergency gtx attempt
    }
  } else {
    // Edge cooldown active (60s): check short-TTL fallback cache then TikTok+gtx race directly
    try {
      return await synthesizeTikTokWithGtxHedge(text, gender, fallbackKey);
    } catch {
      // Fall through to final emergency Google Translate gtx
    }
  }

  // Tier 3: Emergency Google Translate gtx (<300ms)
  const gtxBuf = await synthesizeGoogleTranslateTTS(text);
  setFallbackCacheEntry(fallbackKey, gtxBuf, "gtranslate", "gtranslate-tts");
  return {
    buffer: gtxBuf,
    engine: "gtranslate",
    fallbackHeader: "gtranslate-tts",
  };
}

// ---------------------------------------------------------------------------
// 4. Gemini Studio TTS with 429 5-Minute Circuit Breaker & 16kHz WAV Payload
// ---------------------------------------------------------------------------

const GEMINI_TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
] as const;
const GEMINI_CACHE_MAX_ENTRIES = 64;
const geminiCache = new Map<string, { buffer: Buffer; model: string }>();
const geminiCooldownUntil = new Map<string, number>();

function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
}

function isGeminiVoice(voiceSpec: TTSVoiceOption): boolean {
  return voiceSpec.engine === "gemini";
}

function pcm16ToWav(pcm: Buffer, sampleRate = 16000): Buffer {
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
  includeSampleRate: boolean,
  timeoutMs: number
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const responseFormat = includeSampleRate
      ? { type: "audio", sample_rate: 16000 }
      : { type: "audio" };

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
          response_format: responseFormat,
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
      const err = new Error(`Gemini TTS HTTP ${res.status}`);
      (err as Error & { status?: number }).status = res.status;
      throw err;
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
    const defaultRate = includeSampleRate ? 16000 : 24000;
    return pcm16ToWav(raw, rateMatch ? Number(rateMatch[1]) : defaultRate);
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeGeminiOnce(
  model: string,
  text: string,
  voiceSpec: TTSVoiceOption,
  styleId: NarrationStyleId,
  apiKey: string,
  timeoutMs: number
): Promise<Buffer> {
  const voiceName =
    voiceSpec.geminiVoice ?? voiceSpec.id.replace(/^gemini-/, "");
  const combinedStyle = buildGeminiSpeechStyle(voiceSpec, styleId);

  try {
    return await synthesizeGeminiRequest(
      model,
      text,
      voiceName,
      combinedStyle,
      apiKey,
      true,
      timeoutMs
    );
  } catch (err) {
    // If endpoint rejects sample_rate parameter with 400, retry once with default sample rate
    if (
      err instanceof Error &&
      (err as Error & { status?: number }).status === 400
    ) {
      return await synthesizeGeminiRequest(
        model,
        text,
        voiceName,
        combinedStyle,
        apiKey,
        false,
        timeoutMs
      );
    }
    throw err;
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
    // Refresh LRU order
    geminiCache.delete(key);
    geminiCache.set(key, hit);
    return hit;
  }

  const keyHash = hashApiKey(apiKey);
  const now = Date.now();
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
      const buffer = await synthesizeGeminiOnce(
        model,
        text,
        voiceSpec,
        styleId,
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
        const cooldownExpiry = Date.now() + GEMINI_429_COOLDOWN_MS;
        geminiCooldownUntil.set(cooldownKey, cooldownExpiry);
        // When fallback flash-tts also 429s, set cooldown on BOTH models so subsequent
        // requests skip Gemini in 0ms and jump straight to the fast Edge/TikTok/gtx chain.
        if (model === "gemini-3.8-flash-tts") {
          for (const m of GEMINI_TTS_MODELS) {
            geminiCooldownUntil.set(`${m}|${keyHash}`, cooldownExpiry);
          }
        }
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
// 5. HTTP Response Builder (Range support + Smart Cache-Control)
// ---------------------------------------------------------------------------

function buildAudioResponse(
  req: NextRequest,
  audioBuffer: Buffer,
  contentType = "audio/mpeg",
  extraHeaders: Record<string, string> = {}
): NextResponse {
  const totalLength = audioBuffer.length;
  const rangeHeader = req.headers.get("range");
  const isFallback = Boolean(extraHeaders["X-TTS-Fallback"]);

  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": isFallback
      ? "public, max-age=300"
      : "public, max-age=86400, s-maxage=86400",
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
        // Suffix byte range: bytes=-500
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
  const text =
    normalized.length > MAX_TEXT_LENGTH
      ? normalized.slice(0, MAX_TEXT_LENGTH)
      : normalized;
  const voiceSpec = normalizeVoice(params.voice);
  const styleId = normalizeNarrationStyle(params.style);
  const rate = clampRate(params.rate);
  const pitch = clampPitch(params.pitch);
  const apiKey =
    req.headers.get("x-gemini-api-key")?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    "";

  try {
    if (isGeminiVoice(voiceSpec)) {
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
        // Gemini lỗi/quá hạn mức 429: lập tức chuyển sang chuỗi Edge tốc độ cao cùng giới tính
        const fallbackVoice =
          voiceSpec.gender === "male"
            ? "vi-VN-NamMinhNeural"
            : "vi-VN-HoaiMyNeural";
        const fallbackPitch = -4;
        const result = await synthesizeFastEdgeChain(
          text,
          fallbackVoice,
          voiceSpec.gender,
          rate,
          fallbackPitch
        );
        return buildAudioResponse(req, result.buffer, "audio/mpeg", {
          "X-TTS-Engine": result.engine,
          "X-TTS-Fallback": result.fallbackHeader ?? "edge-tts",
        });
      }
    }

    const result = await synthesizeFastEdgeChain(
      text,
      voiceSpec.id,
      voiceSpec.gender,
      rate,
      pitch
    );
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
