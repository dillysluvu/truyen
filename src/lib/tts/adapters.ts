import type { TTSProviderId, TTSSettings } from "@/types/novel";
import { normalizeVietnameseForTTS } from "./textNormalizer";

export interface TTSAdapter {
  readonly id: TTSProviderId;
  readonly label: string;
  synthesizeToBlob(
    text: string,
    settings: TTSSettings,
    signal?: AbortSignal
  ): Promise<Blob>;
}

export interface ExternalTTSAdapterConfig {
  apiKey?: string;
  endpoint?: string;
}

export interface EdgeTTSExtraOptions {
  geminiApiKey?: string;
  googleCloudApiKey?: string;
  azureSpeechKey?: string;
  azureSpeechRegion?: string;
  elevenLabsApiKey?: string;
  fptAiApiKey?: string;
  stream?: boolean;
  onResponseHeaders?: (headers: Headers) => void;
}

export interface EdgeTTSStreamResult {
  response: Response;
  isPcmStream: boolean;
  headers: Headers;
}

export class EdgeTTSAdapter implements TTSAdapter {
  readonly id: TTSProviderId = "edge-tts";
  readonly label = "Microsoft Edge Neural TTS";

  private buildHeaders(extra?: EdgeTTSExtraOptions): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (extra?.geminiApiKey?.trim()) {
      headers["x-gemini-api-key"] = extra.geminiApiKey.trim();
    }
    if (extra?.googleCloudApiKey?.trim()) {
      headers["x-google-tts-key"] = extra.googleCloudApiKey.trim();
    }
    if (extra?.azureSpeechKey?.trim()) {
      headers["x-azure-speech-key"] = extra.azureSpeechKey.trim();
    }
    if (extra?.azureSpeechRegion?.trim()) {
      headers["x-azure-speech-region"] = extra.azureSpeechRegion.trim();
    }
    if (extra?.elevenLabsApiKey?.trim()) {
      headers["x-elevenlabs-api-key"] = extra.elevenLabsApiKey.trim();
    }
    if (extra?.fptAiApiKey?.trim()) {
      headers["x-fpt-ai-key"] = extra.fptAiApiKey.trim();
    }
    return headers;
  }

  private buildBody(
    text: string,
    settings: TTSSettings,
    stream: boolean
  ): string {
    return JSON.stringify({
      text,
      voice: settings.voiceId,
      rate: settings.rate,
      pitch: settings.pitch,
      style: settings.narrationStyle ?? "natural",
      dialogue: Boolean(settings.dialogueMode),
      geminiModel: settings.geminiModelMode ?? "auto",
      googleCloudTier: settings.googleCloudTier ?? "chirp3-hd",
      ...(stream ? { stream: true } : {}),
    });
  }

  async synthesizeStream(
    text: string,
    settings: TTSSettings,
    signal?: AbortSignal,
    extra?: EdgeTTSExtraOptions
  ): Promise<EdgeTTSStreamResult> {
    const response = await fetch("/api/tts", {
      method: "POST",
      headers: this.buildHeaders(extra),
      body: this.buildBody(text, settings, Boolean(extra?.stream)),
      signal,
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { error?: string };
        if (errJson?.error) {
          detail = errJson.error;
        }
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(detail);
    }

    const isPcmStream =
      response.headers.get("x-tts-stream") === "1" ||
      (response.headers.get("content-type") ?? "")
        .toLowerCase()
        .includes("audio/l16");

    extra?.onResponseHeaders?.(response.headers);
    return {
      response,
      isPcmStream,
      headers: response.headers,
    };
  }

  async synthesizeToBlob(
    text: string,
    settings: TTSSettings,
    signal?: AbortSignal,
    extra?: EdgeTTSExtraOptions
  ): Promise<Blob> {
    const response = await fetch("/api/tts", {
      method: "POST",
      headers: this.buildHeaders(extra),
      body: this.buildBody(text, settings, false),
      signal,
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { error?: string };
        if (errJson?.error) {
          detail = errJson.error;
        }
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(detail);
    }

    extra?.onResponseHeaders?.(response.headers);

    const blob = await response.blob();
    if (blob.size === 0) {
      throw new Error("Tệp âm thanh trả về rỗng.");
    }
    return blob;
  }
}

export interface WebSpeechCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (error: Error) => void;
}

export class WebSpeechFallbackAdapter implements TTSAdapter {
  readonly id: TTSProviderId = "web-speech";
  readonly label = "Web Speech API (Offline Fallback)";

  isSupported(): boolean {
    return typeof window !== "undefined" && "speechSynthesis" in window;
  }

  async synthesizeToBlob(): Promise<Blob> {
    throw new Error(
      "Web Speech API phát trực tiếp qua trình duyệt, không tạo tệp Blob MP3."
    );
  }

  private pickVietnameseVoice(preferredVoiceId?: string): SpeechSynthesisVoice | null {
    if (!this.isSupported()) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return null;

    if (preferredVoiceId) {
      const exact = voices.find((v) => v.name === preferredVoiceId);
      if (exact) return exact;
    }

    const viVoice = voices.find((v) =>
      v.lang.toLowerCase().startsWith("vi")
    );
    return viVoice ?? null;
  }

  speak(
    text: string,
    settings: TTSSettings,
    callbacks: WebSpeechCallbacks = {}
  ): () => void {
    if (!this.isSupported()) {
      callbacks.onError?.(
        new Error("Trình duyệt không hỗ trợ Web Speech API.")
      );
      return () => {};
    }

    window.speechSynthesis.cancel();

    const normalizedText = normalizeVietnameseForTTS(text) || text.trim();
    if (!normalizedText) {
      callbacks.onError?.(new Error("Văn bản đọc bị rỗng."));
      return () => {};
    }

    const utterance = new SpeechSynthesisUtterance(normalizedText);
    utterance.lang = "vi-VN";
    utterance.rate = Math.min(2.0, Math.max(0.5, settings.rate));
    // Map -20..+20 Hz roughly to 0.8..1.2 pitch scale
    utterance.pitch = Math.min(1.5, Math.max(0.5, 1 + settings.pitch / 100));

    const viVoice = this.pickVietnameseVoice();
    if (viVoice) {
      utterance.voice = viVoice;
    }

    let cancelled = false;

    utterance.onstart = () => {
      if (!cancelled) callbacks.onStart?.();
    };
    utterance.onend = () => {
      if (!cancelled) callbacks.onEnd?.();
    };
    utterance.onerror = (event) => {
      if (cancelled) return;
      if (event.error === "interrupted" || event.error === "canceled") return;
      callbacks.onError?.(new Error(`Lỗi Web Speech: ${event.error}`));
    };

    window.speechSynthesis.speak(utterance);

    return () => {
      cancelled = true;
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    };
  }

  stop(): void {
    if (!this.isSupported()) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export class GoogleCloudTTSAdapter implements TTSAdapter {
  readonly id: TTSProviderId = "google-cloud";
  readonly label = "Google Cloud Text-to-Speech";

  constructor(private readonly config: ExternalTTSAdapterConfig = {}) {}

  async synthesizeToBlob(
    text: string,
    settings: TTSSettings,
    signal?: AbortSignal
  ): Promise<Blob> {
    if (!this.config.apiKey && !this.config.endpoint) {
      throw new Error(
        "Google Cloud TTS chưa được cấu hình API key hoặc endpoint."
      );
    }

    const endpoint =
      this.config.endpoint ??
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(
        this.config.apiKey ?? ""
      )}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: "vi-VN", name: settings.voiceId },
        audioConfig: {
          audioEncoding: "MP3",
          speakingRate: settings.rate,
          pitch: settings.pitch,
        },
      }),
      signal,
    });

    if (!res.ok) {
      throw new Error(`Google Cloud TTS lỗi HTTP ${res.status}`);
    }

    const data = (await res.json()) as { audioContent?: string };
    if (!data.audioContent) {
      throw new Error("Google Cloud TTS không trả về dữ liệu âm thanh.");
    }

    const binary = atob(data.audioContent);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: "audio/mpeg" });
  }
}

export class FptAiTTSAdapter implements TTSAdapter {
  readonly id: TTSProviderId = "fpt-ai";
  readonly label = "FPT.AI Voices";

  constructor(private readonly config: ExternalTTSAdapterConfig = {}) {}

  async synthesizeToBlob(
    text: string,
    settings: TTSSettings,
    signal?: AbortSignal
  ): Promise<Blob> {
    if (!this.config.apiKey) {
      throw new Error("FPT.AI TTS chưa được cấu hình API key.");
    }

    const endpoint =
      this.config.endpoint ?? "https://api.fpt.ai/hmi/tts/v5";

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "api-key": this.config.apiKey,
        voice: settings.voiceId || "banmai",
        speed: String(settings.rate),
      },
      body: text,
      signal,
    });

    if (!res.ok) {
      throw new Error(`FPT.AI TTS lỗi HTTP ${res.status}`);
    }

    const payload = (await res.json()) as { async?: string };
    if (!payload.async) {
      throw new Error("FPT.AI TTS không trả về URL âm thanh.");
    }

    const audioRes = await fetch(payload.async, { signal });
    if (!audioRes.ok) {
      throw new Error(`Không thể tải âm thanh FPT.AI (${audioRes.status})`);
    }
    return audioRes.blob();
  }
}

export class ElevenLabsTTSAdapter implements TTSAdapter {
  readonly id: TTSProviderId = "elevenlabs";
  readonly label = "ElevenLabs Multilingual";

  constructor(private readonly config: ExternalTTSAdapterConfig = {}) {}

  async synthesizeToBlob(
    text: string,
    settings: TTSSettings,
    signal?: AbortSignal
  ): Promise<Blob> {
    if (!this.config.apiKey) {
      throw new Error("ElevenLabs TTS chưa được cấu hình API key.");
    }

    const voiceId = settings.voiceId || "21m00Tcm4TlvDq8ikWAM";
    const endpoint =
      this.config.endpoint ??
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
        voiceId
      )}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "xi-api-key": this.config.apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: "eleven_multilingual_v2",
      }),
      signal,
    });

    if (!res.ok) {
      throw new Error(`ElevenLabs TTS lỗi HTTP ${res.status}`);
    }

    return res.blob();
  }
}

export const edgeTTSAdapter = new EdgeTTSAdapter();
export const webSpeechFallbackAdapter = new WebSpeechFallbackAdapter();

export const TTS_ADAPTER_REGISTRY: Record<TTSProviderId, TTSAdapter> = {
  "edge-tts": edgeTTSAdapter,
  "web-speech": webSpeechFallbackAdapter,
  "google-cloud": new GoogleCloudTTSAdapter(),
  "fpt-ai": new FptAiTTSAdapter(),
  elevenlabs: new ElevenLabsTTSAdapter(),
};

export function getTTSAdapter(providerId: TTSProviderId): TTSAdapter {
  return TTS_ADAPTER_REGISTRY[providerId] ?? edgeTTSAdapter;
}
