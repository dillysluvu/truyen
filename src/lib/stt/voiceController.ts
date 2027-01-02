import {
  prependSilencePadding,
  resampleTo16kMono,
  tryLoadTinyAsrModel,
} from "@/lib/stt/tinyAsrEngine";

export type VoiceEngineUsed = "tinyasr-wasm" | "web-speech";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isWebSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export interface ListenOnceOptions {
  preferTinyAsr?: boolean;
  lang?: string;
  maxDurationMs?: number;
  onInterim?: (text: string) => void;
}

export interface ListenOnceResult {
  transcript: string;
  engine: VoiceEngineUsed;
}

async function captureViaTinyAsr(maxDurationMs: number): Promise<string | null> {
  const model = await tryLoadTinyAsrModel();
  if (!model) return null;
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    return null;
  }

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const chunks: Float32Array[] = [];
    const durationMs = Math.min(8000, Math.max(1500, maxDurationMs));

    // Prefer dedicated AudioWorkletNode; fallback to ScriptProcessorNode if unavailable
    let workletNode: AudioWorkletNode | null = null;
    let scriptNode: ScriptProcessorNode | null = null;
    if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      try {
        await ctx.audioWorklet.addModule("/worklets/mic-capture-processor.js");
        workletNode = new AudioWorkletNode(ctx, "mic-capture-processor", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
          if (event.data instanceof Float32Array) {
            chunks.push(event.data);
          }
        };
        source.connect(workletNode);
        workletNode.connect(ctx.destination);
      } catch {
        workletNode = null;
      }
    }

    if (!workletNode) {
      scriptNode = ctx.createScriptProcessor(4096, 1, 1);
      scriptNode.onaudioprocess = (event) => {
        chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
      };
      source.connect(scriptNode);
      scriptNode.connect(ctx.destination);
    }

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, durationMs);
    });

    if (workletNode) {
      workletNode.port.onmessage = null;
      workletNode.disconnect();
    }
    if (scriptNode) {
      scriptNode.disconnect();
    }
    source.disconnect();
    const sampleRate = ctx.sampleRate;
    await ctx.close();

    const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    const pcm16k = prependSilencePadding(resampleTo16kMono(merged, sampleRate), 0.5);
    const session = model.createSession({
      enablePunctuation: true,
    });
    session.push(pcm16k);
    const out = session.finish();
    return typeof out === "string" ? out.trim() : (out?.text ?? "").trim();
  } finally {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
}

export interface ActiveVoiceSession {
  promise: Promise<ListenOnceResult>;
  stop: () => void;
}

/**
 * Starts a one-shot Vietnamese voice command capture.
 * Uses Telegram TinyASR WASM when both the runtime and cached `vi.tzf.gz` model
 * are available, otherwise seamlessly uses Web Speech Recognition (`vi-VN`).
 */
export function startVietnameseVoiceCapture(options: ListenOnceOptions = {}): ActiveVoiceSession {
  const { preferTinyAsr = false, lang = "vi-VN", maxDurationMs = 5000, onInterim } = options;

  let stopImpl: () => void = () => {};

  const promise = (async (): Promise<ListenOnceResult> => {
    if (preferTinyAsr) {
      try {
        const tinyResult = await captureViaTinyAsr(maxDurationMs);
        if (tinyResult !== null) {
          return { transcript: tinyResult, engine: "tinyasr-wasm" };
        }
      } catch {
        // Fall through cleanly to Web Speech Recognition
      }
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      throw new Error(
        "Trình duyệt chưa hỗ trợ nhận diện giọng nói. Hãy dùng Chrome/Edge/Safari hoặc cài runtime TinyASR WASM."
      );
    }

    return new Promise<ListenOnceResult>((resolve, reject) => {
      const recognition = new Ctor();
      recognition.lang = lang;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.continuous = false;

      let finalTranscript = "";
      let latestInterim = "";
      let settled = false;

      const timer = window.setTimeout(() => {
        try {
          recognition.stop();
        } catch {
          // ignore
        }
      }, maxDurationMs + 1500);

      stopImpl = () => {
        try {
          recognition.stop();
        } catch {
          // ignore
        }
      };

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (err) {
          reject(err);
        } else {
          resolve({
            transcript: (finalTranscript || latestInterim).trim(),
            engine: "web-speech",
          });
        }
      };

      recognition.onresult = (event) => {
        let interim = "";
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? "";
          if (res.isFinal) {
            finalTranscript += `${text} `;
          } else {
            interim += text;
          }
        }
        latestInterim = interim;
        onInterim?.((finalTranscript + interim).trim());
      };

      recognition.onerror = (event) => {
        if (event.error === "no-speech" || event.error === "aborted") {
          finish();
          return;
        }
        finish(new Error(`Lỗi nhận diện giọng nói (${event.error}).`));
      };

      recognition.onend = () => {
        finish();
      };

      try {
        recognition.start();
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    });
  })();

  return {
    promise,
    stop: () => stopImpl(),
  };
}
