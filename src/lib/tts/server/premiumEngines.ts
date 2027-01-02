import { buildEdgeSsml } from "@/lib/tts/textNormalizer";
import type { GoogleCloudTTSTier } from "@/types/novel";
import { formatPitchProsody, formatRateProsody } from "./ttsCache";

export async function synthesizeAzureSpeech(
  text: string,
  gender: "female" | "male",
  rate: number,
  pitch: number,
  apiKey?: string,
  region?: string
): Promise<Buffer | null> {
  const key = apiKey?.trim() || process.env.AZURE_SPEECH_KEY?.trim();
  const rawRegion = region?.trim() || process.env.AZURE_SPEECH_REGION?.trim() || "southeastasia";
  if (!key || !rawRegion) return null;

  const safeRegion = /^[a-z0-9-]{2,32}$/.test(rawRegion.toLowerCase())
    ? rawRegion.toLowerCase()
    : "southeastasia";

  const voice = gender === "male" ? "vi-VN-NamMinhNeural" : "vi-VN-HoaiMyNeural";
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
      `https://${encodeURIComponent(safeRegion)}.tts.speech.microsoft.com/cognitiveservices/v1`,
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
  if (!isChirp3Hd) {
    audioConfig.pitch = Math.min(12, Math.max(-12, pitch * 0.5));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`,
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

export async function synthesizeGoogleCloudSpeech(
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

  const neural2Fallback = gender === "male" ? "vi-VN-Neural2-D" : "vi-VN-Neural2-A";
  const primaryVoice =
    tier === "neural2"
      ? neural2Fallback
      : explicitVoiceName ||
        (gender === "male" ? "vi-VN-Chirp3-HD-Charon" : "vi-VN-Chirp3-HD-Kore");

  try {
    return await requestGoogleCloudVoice(text, primaryVoice, rate, pitch, key);
  } catch (err) {
    if (primaryVoice.includes("Chirp3-HD")) {
      return await requestGoogleCloudVoice(text, neural2Fallback, rate, pitch, key);
    }
    throw err;
  }
}

export async function synthesizeElevenLabs(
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

export async function synthesizeFptAi(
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

export async function synthesizeVieNeuTTS(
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
