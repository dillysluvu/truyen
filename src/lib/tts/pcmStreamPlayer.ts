"use client";

/**
 * Packages raw signed 16-bit little-endian mono PCM bytes into a standard
 * RIFF/WAVE Blob so streamed audio can be cached cleanly for instant replay.
 */
export function pcm16ToWavBlob(
  pcmBytes: Uint8Array,
  sampleRate = 24000
): Blob {
  const evenLength = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeAscii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + evenLength, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk length
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, "data");
  view.setUint32(40, evenLength, true);

  const payload = pcmBytes.subarray(0, evenLength);
  const combined = new Uint8Array(44 + evenLength);
  combined.set(new Uint8Array(header), 0);
  combined.set(payload, 44);
  return new Blob([combined], { type: "audio/wav" });
}

export interface PcmStreamPlayerOptions {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  sampleRate?: number;
  rate?: number;
  volume?: number;
  signal?: AbortSignal;
  onPlaying?: () => void;
  onEnded?: () => void;
  onCompleteWavBlob?: (wavBlob: Blob) => void;
  onError?: (error: Error) => void;
}

const MAX_CACHEABLE_PCM_BYTES = 8 * 1024 * 1024;
const WORKLET_PROCESSOR_NAME = "pcm-ring-processor";
const WORKLET_MODULE_URL = "/worklets/pcm-ring-processor.js";

/**
 * Low-latency Web Audio API player for streaming headerless 16-bit LE mono PCM
 * chunks (e.g. Gemini 3.8 TTS stream:true output).
 * Uses a dedicated AudioWorklet ring buffer on a high-priority audio thread
 * when supported, with transparent fallback to AudioBufferSourceNode scheduling.
 */
export class PcmStreamPlayer {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletLoadPromise: Promise<boolean> | null = null;
  private workletLoaded = false;
  private workletUnavailable = false;
  private activeSources = new Set<AudioBufferSourceNode>();
  private currentReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private abortCleanup: (() => void) | null = null;
  private playbackRate = 1.0;
  private volume = 1.0;
  private nextStartTime = 0;
  private active = false;
  private paused = false;
  private streamDone = false;
  private startedNotified = false;
  private endedNotified = false;
  private sessionId = 0;

  static isSupported(): boolean {
    if (typeof window === "undefined") return false;
    const win = window as Window & {
      webkitAudioContext?: typeof AudioContext;
    };
    return Boolean(window.AudioContext || win.webkitAudioContext);
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === "closed") {
      const win = window as Window & {
        webkitAudioContext?: typeof AudioContext;
      };
      const AudioCtx = window.AudioContext || win.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.workletLoaded = false;
      this.workletLoadPromise = null;
      this.workletNode = null;
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.volume;
      this.gainNode.connect(this.ctx.destination);
    } else if (!this.gainNode) {
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.volume;
      this.gainNode.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private async ensureWorkletReady(ctx: AudioContext): Promise<boolean> {
    if (this.workletLoaded) return true;
    if (this.workletUnavailable) return false;
    if (
      typeof AudioWorkletNode === "undefined" ||
      !ctx.audioWorklet ||
      typeof ctx.audioWorklet.addModule !== "function"
    ) {
      this.workletUnavailable = true;
      return false;
    }
    if (!this.workletLoadPromise) {
      this.workletLoadPromise = ctx.audioWorklet
        .addModule(WORKLET_MODULE_URL)
        .then(() => {
          this.workletLoaded = true;
          return true;
        })
        .catch(() => {
          this.workletUnavailable = true;
          return false;
        });
    }
    return this.workletLoadPromise;
  }

  isActive(): boolean {
    return this.active;
  }

  isPaused(): boolean {
    return this.active && this.paused;
  }

  isUsingWorklet(): boolean {
    return this.workletNode !== null;
  }

  setVolume(factor: number): void {
    this.volume = Math.max(0, Math.min(1, factor));
    if (this.gainNode && this.ctx && this.ctx.state !== "closed") {
      try {
        this.gainNode.gain.setValueAtTime(this.volume, this.ctx.currentTime);
      } catch {
        this.gainNode.gain.value = this.volume;
      }
    }
  }

  setPlaybackRate(rate: number): void {
    const clamped = Math.max(0.5, Math.min(2.5, rate));
    this.playbackRate = clamped;
    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: "rate", value: clamped });
      } catch {
        // ignore closed port
      }
    }
    for (const src of this.activeSources) {
      try {
        src.playbackRate.value = clamped;
      } catch {
        // ignore ended sources
      }
    }
  }

  async pause(): Promise<void> {
    if (!this.active || this.paused) return;
    this.paused = true;
    if (this.ctx && this.ctx.state === "running") {
      try {
        await this.ctx.suspend();
      } catch {
        // ignore
      }
    }
  }

  async resume(): Promise<void> {
    if (!this.active || !this.paused) return;
    this.paused = false;
    if (this.ctx && this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch {
        // ignore
      }
    }
  }

  stop(): void {
    this.sessionId += 1;
    this.active = false;
    this.paused = false;
    this.streamDone = true;
    this.nextStartTime = 0;

    if (this.abortCleanup) {
      this.abortCleanup();
      this.abortCleanup = null;
    }

    if (this.currentReader) {
      const reader = this.currentReader;
      this.currentReader = null;
      void reader.cancel().catch(() => {});
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.port.postMessage({ type: "reset" });
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }

    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
  }

  async play(options: PcmStreamPlayerOptions): Promise<void> {
    const {
      reader,
      sampleRate = 24000,
      rate = 1.0,
      volume = 1.0,
      signal,
      onPlaying,
      onEnded,
      onCompleteWavBlob,
      onError,
    } = options;

    this.stop();

    if (signal?.aborted) {
      void reader.cancel().catch(() => {});
      return;
    }

    const mySession = this.sessionId;
    this.active = true;
    this.paused = false;
    this.streamDone = false;
    this.startedNotified = false;
    this.endedNotified = false;
    this.currentReader = reader;
    this.playbackRate = Math.max(0.5, Math.min(2.5, rate));
    this.volume = Math.max(0, Math.min(1, volume));

    let ctx: AudioContext;
    try {
      ctx = this.ensureContext();
      this.setVolume(this.volume);
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
    } catch (err) {
      if (this.sessionId === mySession) {
        this.stop();
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
      return;
    }

    if (this.sessionId !== mySession || signal?.aborted) {
      void reader.cancel().catch(() => {});
      return;
    }

    const onAbort = () => {
      if (this.sessionId === mySession) {
        this.stop();
      }
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
      this.abortCleanup = () => signal.removeEventListener("abort", onAbort);
    }

    const finishSession = () => {
      if (this.sessionId === mySession && !this.endedNotified) {
        this.endedNotified = true;
        this.active = false;
        this.paused = false;
        if (this.workletNode) {
          try {
            this.workletNode.port.onmessage = null;
            this.workletNode.disconnect();
          } catch {
            // ignore
          }
          this.workletNode = null;
        }
        if (this.abortCleanup) {
          this.abortCleanup();
          this.abortCleanup = null;
        }
        onEnded?.();
      }
    };

    const maybeFinishLegacy = () => {
      if (this.streamDone && this.activeSources.size === 0) {
        finishSession();
      }
    };

    // Try attaching dedicated AudioWorklet ring-buffer node for jank-free 144Hz playback
    let workletNode: AudioWorkletNode | null = null;
    const canUseWorklet = await this.ensureWorkletReady(ctx);
    if (this.sessionId !== mySession || signal?.aborted) {
      void reader.cancel().catch(() => {});
      return;
    }
    if (canUseWorklet) {
      try {
        workletNode = new AudioWorkletNode(ctx, WORKLET_PROCESSOR_NAME, {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        workletNode.port.postMessage({ type: "rate", value: this.playbackRate });
        workletNode.port.onmessage = (event: MessageEvent<{ type?: string }>) => {
          if (event.data?.type === "drained") {
            finishSession();
          }
        };
        workletNode.connect(this.gainNode!);
        this.workletNode = workletNode;
      } catch {
        workletNode = null;
        this.workletNode = null;
      }
    }

    if (!workletNode) {
      this.nextStartTime = ctx.currentTime + 0.03;
    }

    const collected: Uint8Array[] = [];
    let collectedBytes = 0;
    let cacheOverflowed = false;
    let carryByte: number | null = null;

    try {
      while (this.sessionId === mySession && !signal?.aborted) {
        const { done, value } = await reader.read();
        if (this.sessionId !== mySession || signal?.aborted) {
          return;
        }
        if (done) {
          this.streamDone = true;
          this.currentReader = null;
          if (!cacheOverflowed && collectedBytes >= 2) {
            const merged = new Uint8Array(collectedBytes);
            let offset = 0;
            for (const part of collected) {
              merged.set(part, offset);
              offset += part.byteLength;
            }
            onCompleteWavBlob?.(pcm16ToWavBlob(merged, sampleRate));
          }
          if (workletNode) {
            try {
              workletNode.port.postMessage({ type: "eof" });
            } catch {
              finishSession();
            }
          } else {
            maybeFinishLegacy();
          }
          return;
        }
        if (!value || value.byteLength === 0) continue;

        if (!cacheOverflowed) {
          if (collectedBytes + value.byteLength <= MAX_CACHEABLE_PCM_BYTES) {
            const copy = new Uint8Array(value.byteLength);
            copy.set(value);
            collected.push(copy);
            collectedBytes += copy.byteLength;
          } else {
            cacheOverflowed = true;
            collected.length = 0;
          }
        }

        // Reconcile odd trailing byte boundary across network chunks
        let aligned: Uint8Array;
        if (carryByte !== null) {
          aligned = new Uint8Array(value.byteLength + 1);
          aligned[0] = carryByte;
          aligned.set(value, 1);
          carryByte = null;
        } else {
          aligned = value;
        }
        if (aligned.byteLength % 2 === 1) {
          carryByte = aligned[aligned.byteLength - 1];
          aligned = aligned.subarray(0, aligned.byteLength - 1);
        }
        const sampleCount = aligned.byteLength >> 1;
        if (sampleCount === 0) continue;

        const view = new DataView(
          aligned.buffer,
          aligned.byteOffset,
          aligned.byteLength
        );

        if (workletNode) {
          const samples = new Float32Array(sampleCount);
          for (let i = 0; i < sampleCount; i++) {
            samples[i] = view.getInt16(i * 2, true) / 32768;
          }
          workletNode.port.postMessage(
            { type: "push", samples, sourceRate: sampleRate },
            [samples.buffer]
          );
        } else {
          const audioBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
          const channel = audioBuffer.getChannelData(0);
          for (let i = 0; i < sampleCount; i++) {
            channel[i] = view.getInt16(i * 2, true) / 32768;
          }

          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          source.playbackRate.value = this.playbackRate;
          source.connect(this.gainNode!);

          const startAt = Math.max(ctx.currentTime + 0.03, this.nextStartTime);
          source.start(startAt);
          const effectiveDuration = audioBuffer.duration / this.playbackRate;
          this.nextStartTime = startAt + effectiveDuration;

          this.activeSources.add(source);
          source.onended = () => {
            this.activeSources.delete(source);
            try {
              source.disconnect();
            } catch {
              // ignore
            }
            maybeFinishLegacy();
          };
        }

        if (!this.startedNotified) {
          this.startedNotified = true;
          onPlaying?.();
        }
      }
    } catch (err) {
      if (this.sessionId !== mySession || signal?.aborted) {
        return;
      }
      this.stop();
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }
}
