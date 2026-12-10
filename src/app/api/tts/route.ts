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

const VOICE_MAP = new Map<string, TTSVoiceOption>(
  VIETNAMESE_NEURAL_VOICES.map((v) => [v.id, v])
);

// Nam Minh handles 96kbps reliably; Hoài My uses 48kbps first (more stable on Edge WS)
const PREFER_96K_VOICES = new Set(["vi-VN-NamMinhNeural"]);

const DEFAULT_VOICE = DEFAULT_VOICE_ID;
const MAX_TEXT_LENGTH = 2000;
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

const GEMINI_TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
] as const;
const GEMINI_CACHE_MAX_ENTRIES = 48;
const geminiCache = new Map<string, { buffer: Buffer; model: string }>();

function isGeminiVoice(voiceSpec: TTSVoiceOption): boolean {
  return voiceSpec.engine === "gemini";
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

async function synthesizeGeminiOnce(
  model: string,
  text: string,
  voiceSpec: TTSVoiceOption,
  styleId: NarrationStyleId,
  apiKey: string
): Promise<Buffer> {
  const voiceName =
    voiceSpec.geminiVoice ?? voiceSpec.id.replace(/^gemini-/, "");
  const combinedStyle = buildGeminiSpeechStyle(voiceSpec, styleId);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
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
    if (!res.ok) {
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
    // Refresh LRU order
    geminiCache.delete(key);
    geminiCache.set(key, hit);
    return hit;
  }

  let lastError: unknown;
  for (const model of GEMINI_TTS_MODELS) {
    try {
      const buffer = await synthesizeGeminiOnce(
        model,
        text,
        voiceSpec,
        styleId,
        apiKey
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
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Gemini TTS thất bại");
}

function buildAudioResponse(
  req: NextRequest,
  audioBuffer: Buffer,
  contentType = "audio/mpeg",
  extraHeaders: Record<string, string> = {}
): NextResponse {
  const totalLength = audioBuffer.length;
  const rangeHeader = req.headers.get("range");

  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600",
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
        // Gemini lỗi/quá hạn mức: tự chuyển sang giọng Edge cùng giới tính để không ngắt mạch nghe
        const fallbackVoice =
          voiceSpec.gender === "male"
            ? "vi-VN-NamMinhNeural"
            : "vi-VN-HoaiMyNeural";
        const fallback = await synthesizeEdgeTTS(
          text,
          fallbackVoice,
          rate,
          pitch
        );
        return buildAudioResponse(req, fallback, "audio/mpeg", {
          "X-TTS-Engine": "edge",
          "X-TTS-Fallback": "edge-tts",
        });
      }
    }
    const audioBuffer = await synthesizeEdgeTTS(text, voiceSpec.id, rate, pitch);
    return buildAudioResponse(req, audioBuffer, "audio/mpeg", {
      "X-TTS-Engine": "edge",
    });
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
