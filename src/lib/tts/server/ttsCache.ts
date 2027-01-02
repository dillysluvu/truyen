import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export type Mp3EngineId =
  "azure" | "gcloud" | "elevenlabs" | "fpt" | "vieneu" | "edge" | "tiktok" | "gtranslate";

export interface CachedPrimaryAudio {
  buffer: Buffer;
  engine: "azure" | "gcloud" | "elevenlabs" | "fpt" | "vieneu" | "edge" | "tiktok";
}

export interface CachedFallbackAudio {
  buffer: Buffer;
  engine: Mp3EngineId;
  fallbackHeader: string;
  expiresAt: number;
}

export interface SynthesisResult {
  buffer: Buffer;
  engine: Mp3EngineId;
  fallbackHeader?: string;
}

export interface SynthesizedPayload {
  buffer: Buffer;
  contentType: string;
  headers: Record<string, string>;
}

const CACHE_MAX_ENTRIES = 160;
const AUDIO_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const FALLBACK_CACHE_MAX_ENTRIES = 48;
const GEMINI_CACHE_MAX_ENTRIES = 64;
const GEMINI_CACHE_MAX_BYTES = 48 * 1024 * 1024;

const audioCache = new Map<string, CachedPrimaryAudio>();
let audioCacheBytes = 0;

const fallbackCache = new Map<string, CachedFallbackAudio>();

export const geminiCache = new Map<string, { buffer: Buffer; model: string }>();
let geminiCacheBytes = 0;

export const geminiCooldownUntil = new Map<string, number>();
export const inFlightSynthesis = new Map<string, Promise<SynthesizedPayload>>();

export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
}

export function getCachedAudio(key: string): CachedPrimaryAudio | undefined {
  const hit = audioCache.get(key);
  if (!hit) return undefined;
  audioCache.delete(key);
  audioCache.set(key, hit);
  return hit;
}

export function setCachedAudio(key: string, entry: CachedPrimaryAudio): void {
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

export function getFreshFallbackCache(key: string): SynthesisResult | null {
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

export function setFallbackCacheEntry(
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

export function setGeminiCacheEntry(key: string, buffer: Buffer, model: string): void {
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

export function formatRateProsody(rate: number): string {
  const deltaPct = Math.round((rate - 1.0) * 100);
  return deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`;
}

export function formatPitchProsody(pitch: number): string {
  return pitch >= 0 ? `+${pitch}Hz` : `${pitch}Hz`;
}

export function buildAudioResponse(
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
