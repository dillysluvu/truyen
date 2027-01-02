import { NextRequest, NextResponse } from "next/server";
import {
  openGeminiPcmStream,
  pickPairedDialogueVoice,
  synthesizeGemini,
} from "@/lib/tts/server/geminiEngine";
import {
  buildGeminiFallbackSteps,
  buildStepsForVoice,
  openEdgeMp3Stream,
  runNeuralChain,
} from "@/lib/tts/server/neuralEngines";
import {
  synthesizeElevenLabs,
  synthesizeFptAi,
  synthesizeGoogleCloudSpeech,
  synthesizeVieNeuTTS,
} from "@/lib/tts/server/premiumEngines";
import {
  buildAudioResponse,
  getCachedAudio,
  getFreshFallbackCache,
  hashApiKey,
  inFlightSynthesis,
  setCachedAudio,
  type SynthesisResult,
  type SynthesizedPayload,
} from "@/lib/tts/server/ttsCache";
import {
  normalizeVietnameseForTTS,
  splitDialogueTurnsForMultiSpeaker,
  truncateAtWordBoundary,
} from "@/lib/tts/textNormalizer";
import {
  DEFAULT_VOICE_ID,
  resolveVoiceSpec,
  type GeminiTTSModelMode,
  type GoogleCloudTTSTier,
  type NarrationStyleId,
  type TTSVoiceOption,
} from "@/types/novel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const preferredRegion = "sin1";

const MAX_TEXT_LENGTH = 2000;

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

function normalizeVoice(raw: unknown): TTSVoiceOption {
  const voiceId = typeof raw === "string" ? raw : DEFAULT_VOICE_ID;
  return resolveVoiceSpec(voiceId);
}

function normalizeGoogleCloudTier(raw: unknown): GoogleCloudTTSTier {
  return raw === "neural2" ? "neural2" : "chirp3-hd";
}

function normalizeNarrationStyle(raw: unknown): NarrationStyleId {
  if (raw === "natural" || raw === "wuxia" || raw === "bedtime" || raw === "dramatic") {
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
    params.dialogue === true || params.dialogue === "1" || params.dialogue === "true";
  const wantStream = params.stream === true || params.stream === "1" || params.stream === "true";
  const geminiModelMode = normalizeGeminiModelMode(params.geminiModel);
  const googleCloudTier = normalizeGoogleCloudTier(params.googleCloudTier);
  const rate = clampRate(params.rate);
  const pitch = clampPitch(params.pitch);
  const apiKey =
    req.headers.get("x-gemini-api-key")?.trim() || process.env.GEMINI_API_KEY?.trim() || "";
  const azureSpeechKey =
    req.headers.get("x-azure-speech-key")?.trim() || process.env.AZURE_SPEECH_KEY?.trim() || "";
  const azureSpeechRegion =
    req.headers.get("x-azure-speech-region")?.trim() ||
    process.env.AZURE_SPEECH_REGION?.trim() ||
    "southeastasia";
  const googleCloudKey =
    req.headers.get("x-google-tts-key")?.trim() || process.env.GOOGLE_CLOUD_TTS_KEY?.trim() || "";
  const elevenLabsKey =
    req.headers.get("x-elevenlabs-api-key")?.trim() || process.env.ELEVENLABS_API_KEY?.trim() || "";
  const fptAiKey =
    req.headers.get("x-fpt-ai-key")?.trim() || process.env.FPT_AI_API_KEY?.trim() || "";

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
      return { ...res, fallbackHeader: res.fallbackHeader ?? "tiktok-tts" };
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
      return { ...res, fallbackHeader: res.fallbackHeader ?? "tiktok-tts" };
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
      return { ...res, fallbackHeader: res.fallbackHeader ?? "tiktok-tts" };
    }

    if (fptAiKey && turnVoice.fptVoice) {
      const fptKey = `fpt|${hashApiKey(fptAiKey)}|${turnVoice.fptVoice}|${rate.toFixed(2)}|${turnText}`;
      const hit = getCachedAudio(fptKey);
      if (hit) return { buffer: hit.buffer, engine: hit.engine };
      try {
        const buf = await synthesizeFptAi(turnText, turnVoice.fptVoice, rate, fptAiKey);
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
    return { ...res, fallbackHeader: res.fallbackHeader ?? "tiktok-tts" };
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
      // Failed before first PCM chunk -> fall through smoothly to non-stream fallback
    }
  }

  // Progressive MP3 streaming path for standard Microsoft Edge Neural TTS
  if (
    wantStream &&
    voiceSpec.engine === "edge" &&
    !dialogueMode &&
    !azureSpeechKey &&
    !googleCloudKey
  ) {
    const primaryCacheKey = `edge|${voiceSpec.id}|${rate.toFixed(2)}|${pitch}|${text}`;
    try {
      const edgeStream = await openEdgeMp3Stream({
        text,
        voice: voiceSpec.edgeVoice ?? "en-US-EmmaMultilingualNeural",
        rate,
        pitch,
        primaryCacheKey,
      });
      if (edgeStream.kind === "cached") {
        return buildAudioResponse(req, edgeStream.buffer, "audio/mpeg", {
          "X-TTS-Engine": "edge",
        });
      }
      return new NextResponse(edgeStream.stream, {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-TTS-Engine": "edge",
          "X-TTS-Stream": "1",
        },
      });
    } catch {
      // Failed before first MP3 byte -> fall through to standard neural chain fallback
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
            const fallbackKey = `gem-fb|${voiceSpec.gender}|${rate.toFixed(2)}|${text}`;
            const cachedFb =
              !azureSpeechKey && !googleCloudKey ? getFreshFallbackCache(fallbackKey) : null;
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

          const result = await synthesizeDirectPremiumTurn(text, voiceSpec);
          return {
            buffer: result.buffer,
            contentType: "audio/mpeg",
            headers: {
              "X-TTS-Engine": result.engine,
              ...(result.fallbackHeader ? { "X-TTS-Fallback": result.fallbackHeader } : {}),
            },
          };
        }

        if (dialogueMode) {
          const turns = splitDialogueTurnsForMultiSpeaker(text);
          if (turns.length > 1 && turns.some((t) => t.role === "dialogue")) {
            const pairedVoice = pickPairedDialogueVoice(voiceSpec);
            const turnResults = await Promise.all(
              turns.map((turn) => {
                const turnVoice = turn.role === "dialogue" ? pairedVoice : voiceSpec;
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
            ...(result.fallbackHeader ? { "X-TTS-Fallback": result.fallbackHeader } : {}),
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
    const message = err instanceof Error ? err.message : "Lỗi kết nối máy chủ TTS.";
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
    return NextResponse.json({ ok: false, error: "Payload JSON không hợp lệ." }, { status: 400 });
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
