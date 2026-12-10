import { NextRequest, NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { normalizeVietnameseForTTS } from "@/lib/tts/textNormalizer";
import { VIETNAMESE_NEURAL_VOICES } from "@/types/novel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_VOICES = new Set(VIETNAMESE_NEURAL_VOICES.map((v) => v.id));

// Voices that reliably deliver crisp 96kbps 24kHz mono MP3 on Edge TTS;
// all others use 48kbps directly and any 96kbps transient drop falls back to 48kbps.
const PREFER_96K_VOICES = new Set([
  "vi-VN-NamMinhNeural",
  "en-US-AvaMultilingualNeural",
  "en-US-EmmaMultilingualNeural",
  "en-US-BrianMultilingualNeural",
  "en-AU-WilliamMultilingualNeural",
]);

const DEFAULT_VOICE = "vi-VN-HoaiMyNeural";
const MAX_TEXT_LENGTH = 1500;
const CACHE_MAX_ENTRIES = 120;

// Lightweight LRU in-memory cache of recently synthesized MP3 buffers
const audioCache = new Map<string, Buffer>();

function getCachedAudio(key: string): Buffer | undefined {
  const hit = audioCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU order
  audioCache.delete(key);
  audioCache.set(key, hit);
  return hit;
}

function setCachedAudio(key: string, buf: Buffer): void {
  if (audioCache.has(key)) {
    audioCache.delete(key);
  } else if (audioCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey !== undefined) {
      audioCache.delete(oldestKey);
    }
  }
  audioCache.set(key, buf);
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

function normalizeVoice(raw: unknown): string {
  if (typeof raw === "string" && ALLOWED_VOICES.has(raw.trim())) {
    return raw.trim();
  }
  return DEFAULT_VOICE;
}

async function synthesizeEdgeTTSOnce(
  text: string,
  voice: string,
  rate: number,
  pitch: number,
  outputFormat: OUTPUT_FORMAT
): Promise<Buffer> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 10000,
    synthesisTimeoutMs: 25000,
  });

  try {
    await tts.setMetadata(voice, outputFormat);

    const { audioStream } = tts.toStream(text, {
      rate: formatRateProsody(rate),
      pitch: formatPitchProsody(pitch),
    });

    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve();
      };

      audioStream.on("data", (chunk: Buffer | Uint8Array) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      audioStream.on("end", () => done());
      audioStream.on("error", (err: Error) => done(err));
      audioStream.on("close", () => done());
    });

    const buffer = Buffer.concat(chunks);
    if (buffer.length === 0) {
      throw new Error("Edge TTS returned empty audio buffer");
    }

    return buffer;
  } finally {
    try {
      tts.close();
    } catch {
      // ignore close errors
    }
  }
}

async function synthesizeEdgeTTS(
  text: string,
  voice: string,
  rate: number,
  pitch: number
): Promise<Buffer> {
  const cacheKey = `${voice}|${rate.toFixed(2)}|${pitch}|${text}`;
  const cached = getCachedAudio(cacheKey);
  if (cached) {
    return cached;
  }

  const formats: OUTPUT_FORMAT[] = PREFER_96K_VOICES.has(voice)
    ? [
        OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
      ]
    : [
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
      ];

  let lastError: unknown;

  for (let attempt = 1; attempt <= formats.length; attempt++) {
    try {
      const buffer = await synthesizeEdgeTTSOnce(
        text,
        voice,
        rate,
        pitch,
        formats[attempt - 1]
      );
      setCachedAudio(cacheKey, buffer);
      return buffer;
    } catch (err) {
      lastError = err;
      if (attempt < formats.length) {
        await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Edge TTS synthesis failed after retries");
}

function buildAudioResponse(req: NextRequest, audioBuffer: Buffer): NextResponse {
  const totalLength = audioBuffer.length;
  const rangeHeader = req.headers.get("range");

  const baseHeaders: Record<string, string> = {
    "Content-Type": "audio/mpeg",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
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
  params: { text: unknown; voice?: unknown; rate?: unknown; pitch?: unknown }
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
  const voice = normalizeVoice(params.voice);
  const rate = clampRate(params.rate);
  const pitch = clampPitch(params.pitch);

  try {
    const audioBuffer = await synthesizeEdgeTTS(text, voice, rate, pitch);
    return buildAudioResponse(req, audioBuffer);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Lỗi kết nối máy chủ Edge TTS.";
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
  });
}
