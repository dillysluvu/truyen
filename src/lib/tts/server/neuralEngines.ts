import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import {
  buildEdgeSsml,
  prepareTextForTikTok,
  splitChunksByUtf8Bytes,
} from "@/lib/tts/textNormalizer";
import type { GoogleCloudTTSTier, TTSVoiceOption } from "@/types/novel";
import { synthesizeAzureSpeech, synthesizeGoogleCloudSpeech } from "./premiumEngines";
import {
  formatPitchProsody,
  formatRateProsody,
  getCachedAudio,
  getFreshFallbackCache,
  hashApiKey,
  setCachedAudio,
  setFallbackCacheEntry,
  type SynthesisResult,
} from "./ttsCache";

const EDGE_CONNECT_TIMEOUT_MS = 5000;
const EDGE_FIRST_BYTE_TIMEOUT_MS = 6000;
const EDGE_TOTAL_TIMEOUT_MS = 10000;
const EDGE_CHUNK_MAX_CHARS = 260;

const TIKTOK_MAX_UTF8_BYTES = 270;
const TIKTOK_CHUNK_TIMEOUT_MS = 10000;

const GTX_CHUNK_TIMEOUT_MS = 5000;
const GTX_EMERGENCY_CACHE_TTL_MS = 15 * 1000;
const NEURAL_FALLBACK_CACHE_TTL_MS = 60 * 1000;

export interface NeuralStep {
  kind: "tiktok" | "edge";
  voice: string;
  fallbackTag?: string;
}

export function splitShortChunks(text: string, maxChars: number): string[] {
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
        await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
        if (settled || signal.aborted) return;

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

export async function synthesizeEdgeTTS(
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

interface EdgeFirstByteHandle {
  initialChunks: Buffer[];
  subscribe: (handlers: {
    onData: (chunk: Buffer) => void;
    onEnd: () => void;
    onError: (err: Error) => void;
  }) => void;
  abort: () => void;
}

/**
 * Starts a 2-way hedged Edge TTS stream for a single chunk and resolves as soon
 * as either leg receives its FIRST MP3 byte, immediately aborting the loser.
 */
function startEdgeChunkHedgedFirstByte(
  chunk: string,
  voice: string,
  rate: number,
  pitch: number
): Promise<EdgeFirstByteHandle> {
  return new Promise<EdgeFirstByteHandle>((resolveFirst, rejectFirst) => {
    let won = false;
    let failures = 0;
    const legsAbort = [new AbortController(), new AbortController()];

    const launchLeg = (legIdx: number) => {
      const signal = legsAbort[legIdx].signal;
      const otherIdx = legIdx === 0 ? 1 : 0;
      const tts = new MsEdgeTTS({
        connectionTimeoutMs: EDGE_CONNECT_TIMEOUT_MS,
        synthesisTimeoutMs: EDGE_TOTAL_TIMEOUT_MS,
      });

      const safeClose = () => {
        try {
          tts.close();
        } catch {
          // ignore
        }
      };

      let legDone = false;
      let isWinner = false;
      let firstByteTimer: ReturnType<typeof setTimeout> | null = null;
      let totalTimer: ReturnType<typeof setTimeout> | null = null;
      const pendingChunks: Buffer[] = [];
      let downstream: {
        onData: (chunk: Buffer) => void;
        onEnd: () => void;
        onError: (err: Error) => void;
      } | null = null;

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

      const failLeg = (err: Error) => {
        if (legDone) return;
        legDone = true;
        clearTimers();
        signal.removeEventListener("abort", onAbort);
        safeClose();
        if (isWinner) {
          downstream?.onError(err);
          return;
        }
        if (!won) {
          failures += 1;
          if (failures >= legsAbort.length) {
            rejectFirst(err);
          }
        }
      };

      const finishLeg = () => {
        if (legDone) return;
        legDone = true;
        clearTimers();
        signal.removeEventListener("abort", onAbort);
        safeClose();
        if (isWinner) {
          downstream?.onEnd();
        }
      };

      const onAbort = () => {
        failLeg(new Error("Edge stream leg aborted"));
      };
      signal.addEventListener("abort", onAbort, { once: true });

      firstByteTimer = setTimeout(() => {
        failLeg(new Error("Edge TTS first-byte timeout"));
      }, EDGE_FIRST_BYTE_TIMEOUT_MS);

      totalTimer = setTimeout(() => {
        failLeg(new Error("Edge TTS total timeout"));
      }, EDGE_TOTAL_TIMEOUT_MS);

      void (async () => {
        try {
          await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
          if (legDone || signal.aborted) return;

          const ssml = buildEdgeSsml({
            text: chunk,
            voice,
            rateProsody: formatRateProsody(rate),
            pitchProsody: formatPitchProsody(pitch),
          });
          const { audioStream } = tts.rawToStream(ssml);

          audioStream.on("data", (raw: Buffer | Uint8Array) => {
            if (legDone || signal.aborted) return;
            const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
            if (buf.length === 0) return;

            if (!won) {
              won = true;
              isWinner = true;
              if (firstByteTimer) {
                clearTimeout(firstByteTimer);
                firstByteTimer = null;
              }
              legsAbort[otherIdx].abort();
              pendingChunks.push(buf);
              resolveFirst({
                initialChunks: pendingChunks.splice(0, pendingChunks.length),
                subscribe: (handlers) => {
                  downstream = handlers;
                  while (pendingChunks.length > 0) {
                    const next = pendingChunks.shift()!;
                    downstream.onData(next);
                  }
                  if (legDone) {
                    downstream.onEnd();
                  }
                },
                abort: () => {
                  legsAbort[legIdx].abort();
                },
              });
              return;
            }

            if (isWinner) {
              if (downstream) {
                downstream.onData(buf);
              } else {
                pendingChunks.push(buf);
              }
            }
          });

          audioStream.on("end", () => {
            if (isWinner || pendingChunks.length > 0) {
              finishLeg();
            } else {
              failLeg(new Error("Edge TTS stream closed without data"));
            }
          });
          audioStream.on("error", (err: Error) => {
            failLeg(err instanceof Error ? err : new Error(String(err)));
          });
          audioStream.on("close", () => {
            if (isWinner) {
              finishLeg();
            } else if (!legDone) {
              failLeg(new Error("Edge TTS stream closed without data"));
            }
          });
        } catch (err) {
          failLeg(err instanceof Error ? err : new Error(String(err)));
        }
      })();
    };

    launchLeg(0);
    launchLeg(1);
  });
}

/**
 * Opens a progressive MP3 stream for Microsoft Edge Neural TTS.
 * Waits for the FIRST MP3 packet of chunk 0 before committing to HTTP 200 so
 * upstream failures fall back cleanly to `runNeuralChain`.
 * Synthesizes subsequent chunks with bounded concurrency (2) and populates
 * `audioCache` once all chunks complete.
 */
export async function openEdgeMp3Stream(params: {
  text: string;
  voice: string;
  rate: number;
  pitch: number;
  primaryCacheKey: string;
}): Promise<
  { kind: "cached"; buffer: Buffer } | { kind: "stream"; stream: ReadableStream<Uint8Array> }
> {
  const { text, voice, rate, pitch, primaryCacheKey } = params;
  const cached = getCachedAudio(primaryCacheKey);
  if (cached) {
    return { kind: "cached", buffer: cached.buffer };
  }

  const chunks = splitShortChunks(text, EDGE_CHUNK_MAX_CHARS);
  if (chunks.length === 0) {
    throw new Error("Edge TTS empty text");
  }

  // Wait for the very first MP3 chunk of chunk[0] before returning HTTP 200
  const firstHandle = await startEdgeChunkHedgedFirstByte(chunks[0], voice, rate, pitch);

  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const collected: Buffer[] = [];
      const enqueue = (buf: Buffer) => {
        if (cancelled || buf.length === 0) return;
        collected.push(buf);
        controller.enqueue(new Uint8Array(buf));
      };

      try {
        // Kick off remaining chunks with bounded concurrency (max 2 in flight)
        const remainingPromises: Array<Promise<Buffer>> = new Array(Math.max(0, chunks.length - 1));
        let nextToLaunch = 1;
        const launchNext = () => {
          if (cancelled || nextToLaunch >= chunks.length) return;
          const idx = nextToLaunch++;
          remainingPromises[idx - 1] = synthesizeEdgeChunkHedged(chunks[idx], voice, rate, pitch);
        };
        launchNext();
        launchNext();

        // Stream chunk 0 to completion first
        await new Promise<void>((resolveChunk0, rejectChunk0) => {
          for (const initBuf of firstHandle.initialChunks) {
            enqueue(initBuf);
          }
          firstHandle.subscribe({
            onData: (buf) => {
              enqueue(buf);
            },
            onEnd: () => resolveChunk0(),
            onError: (err) => rejectChunk0(err),
          });
        });

        // Stream chunks 1..N in order while keeping up to 2 in flight
        for (let i = 1; i < chunks.length; i += 1) {
          if (cancelled) return;
          const promise = remainingPromises[i - 1];
          const buf = await promise;
          enqueue(buf);
          launchNext();
        }

        if (!cancelled && collected.length > 0) {
          setCachedAudio(primaryCacheKey, {
            buffer: Buffer.concat(collected),
            engine: "edge",
          });
        }
        if (!cancelled) {
          controller.close();
        }
      } catch (err) {
        if (!cancelled) {
          controller.error(err);
        }
      }
    },
    cancel() {
      cancelled = true;
      firstHandle.abort();
    },
  });

  return { kind: "stream", stream };
}

async function synthesizeTikTokChunkOnce(chunk: string, voice: string): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIKTOK_CHUNK_TIMEOUT_MS);
  try {
    const res = await fetch("https://tiktok-tts.weilnet.workers.dev/api/generation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: chunk, voice }),
      signal: controller.signal,
    });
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

async function synthesizeTikTokChunkWithRetry(chunk: string, voice: string): Promise<Buffer> {
  try {
    return await synthesizeTikTokChunkOnce(chunk, voice);
  } catch {
    return await synthesizeTikTokChunkOnce(chunk, voice);
  }
}

export async function synthesizeTikTokTTS(text: string, voice: string): Promise<Buffer> {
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

export async function synthesizeGoogleTranslateTTS(text: string): Promise<Buffer> {
  const chunks = splitShortChunks(text, 180);
  if (chunks.length === 0) {
    throw new Error("Google Translate TTS empty audio");
  }
  const buffers = await Promise.all(chunks.map((chunk) => synthesizeGoogleTranslateChunk(chunk)));
  return Buffer.concat(buffers);
}

export async function runNeuralChain(params: {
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
    const azureKey = allowAzureFastPath.apiKey?.trim() || process.env.AZURE_SPEECH_KEY?.trim();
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
      allowGoogleFastPath.apiKey?.trim() || process.env.GOOGLE_CLOUD_TTS_KEY?.trim();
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

export function buildStepsForVoice(voiceSpec: TTSVoiceOption): NeuralStep[] {
  if (voiceSpec.engine === "edge") {
    const primaryEdge = voiceSpec.edgeVoice ?? "en-US-EmmaMultilingualNeural";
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

  const primaryTikTok =
    voiceSpec.tiktokVoice ?? (voiceSpec.gender === "male" ? "BV560_streaming" : "vi_female_huong");

  if (voiceSpec.gender === "male") {
    const secondaryMale =
      primaryTikTok === "BV560_streaming" ? "BV075_streaming" : "BV560_streaming";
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
    primaryTikTok === "vi_female_huong" ? "BV074_streaming" : "vi_female_huong";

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

export function buildGeminiFallbackSteps(gender: "female" | "male"): NeuralStep[] {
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
