import {
  injectGeminiPauseTags,
  splitDialogueTurnsForMultiSpeaker,
  type DialogueTurn,
} from "@/lib/tts/textNormalizer";
import {
  VIETNAMESE_NEURAL_VOICES,
  type GeminiTTSModelMode,
  type NarrationStyleId,
  type TTSVoiceOption,
} from "@/types/novel";
import { geminiCache, geminiCooldownUntil, hashApiKey, setGeminiCacheEntry } from "./ttsCache";

const GEMINI_429_COOLDOWN_MS = 5 * 60 * 1000;
const GEMINI_FLASH_TIMEOUT_MS = 14000;
const GEMINI_LITE_TIMEOUT_MS = 12000;
const GEMINI_STREAM_MAX_CACHE_BYTES = 8 * 1024 * 1024;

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

function pickGeminiModelOrder(mode: GeminiTTSModelMode, textLength: number): readonly string[] {
  if (mode === "flash") {
    return ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
  }
  if (mode === "flash-lite") {
    return ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"];
  }
  return textLength <= 220
    ? ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"]
    : ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"];
}

export function pickPairedDialogueVoice(voiceSpec: TTSVoiceOption): TTSVoiceOption {
  const targetGender = voiceSpec.gender === "female" ? "male" : "female";
  if (voiceSpec.engine === "gemini") {
    return (
      VIETNAMESE_NEURAL_VOICES.find((v) => v.engine === "gemini" && v.gender === targetGender) ??
      voiceSpec
    );
  }
  if (voiceSpec.engine === "gcloud") {
    return (
      VIETNAMESE_NEURAL_VOICES.find((v) => v.engine === "gcloud" && v.gender === targetGender) ??
      voiceSpec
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
      VIETNAMESE_NEURAL_VOICES.find((v) => v.engine === "vieneu" && v.gender === targetGender) ??
      voiceSpec
    );
  }
  if (voiceSpec.engine === "fpt") {
    return (
      VIETNAMESE_NEURAL_VOICES.find((v) => v.engine === "fpt" && v.gender === targetGender) ??
      voiceSpec
    );
  }
  if (voiceSpec.engine === "edge") {
    return (
      VIETNAMESE_NEURAL_VOICES.find((v) => v.engine === "edge" && v.gender === targetGender) ??
      voiceSpec
    );
  }
  return (
    VIETNAMESE_NEURAL_VOICES.find((v) => v.engine === "tiktok" && v.gender === targetGender) ??
    voiceSpec
  );
}

export function pcm16ToWav(pcm: Buffer, sampleRate = 24000): Buffer {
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

function buildGeminiSpeechStyle(voiceSpec: TTSVoiceOption, styleId: NarrationStyleId): string {
  const base =
    voiceSpec.defaultStyle ?? "warm, natural Vietnamese audiobook narrator, clear pronunciation";
  const extra = NARRATION_STYLE_PROMPTS[styleId];
  return extra ? `${base}, ${extra}` : base;
}

class GeminiQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiQuotaError";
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
                      ? buildGeminiSpeechStyle(dialogueVoiceSpec!, styleId ?? "natural") +
                        ", expressive natural spoken dialogue"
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
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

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
    const mime = (json.output_audio?.mime_type ?? stepAudio?.mime_type ?? "").toLowerCase();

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

export async function openGeminiPcmStream(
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
  const voiceName = voiceSpec.geminiVoice ?? voiceSpec.id.replace(/^gemini-/, "");
  const combinedStyle = buildGeminiSpeechStyle(voiceSpec, styleId);
  const dialogueTurns = dialogueMode ? splitDialogueTurnsForMultiSpeaker(text) : undefined;
  const dialogueVoiceSpec = dialogueMode ? pickPairedDialogueVoice(voiceSpec) : undefined;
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
      model === "gemini-3.8-flash-tts" ? GEMINI_FLASH_TIMEOUT_MS : GEMINI_LITE_TIMEOUT_MS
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

      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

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
                if (collectedBytes + extra.length <= GEMINI_STREAM_MAX_CACHE_BYTES) {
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
                    if (collectedBytes + tailChunk.length <= GEMINI_STREAM_MAX_CACHE_BYTES) {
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
                  if (collectedBytes + pcmChunk.length <= GEMINI_STREAM_MAX_CACHE_BYTES) {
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
        geminiCooldownUntil.set(cooldownKey, Date.now() + GEMINI_429_COOLDOWN_MS);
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

export async function synthesizeGemini(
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
  const voiceName = voiceSpec.geminiVoice ?? voiceSpec.id.replace(/^gemini-/, "");
  const combinedStyle = buildGeminiSpeechStyle(voiceSpec, styleId);
  const dialogueTurns = dialogueMode ? splitDialogueTurnsForMultiSpeaker(text) : undefined;
  const dialogueVoiceSpec = dialogueMode ? pickPairedDialogueVoice(voiceSpec) : undefined;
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
      model === "gemini-3.8-flash-tts" ? GEMINI_FLASH_TIMEOUT_MS : GEMINI_LITE_TIMEOUT_MS;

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
        geminiCooldownUntil.set(cooldownKey, Date.now() + GEMINI_429_COOLDOWN_MS);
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
