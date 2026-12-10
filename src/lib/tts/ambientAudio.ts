import type { AmbientSoundMode } from "@/types/novel";

export const AMBIENT_MIN_VOLUME = 0.05;
export const AMBIENT_MAX_VOLUME = 0.35;
export const DEFAULT_AMBIENT_VOLUME = 0.15;
export const AMBIENT_FADE_IN_MS = 400;
export const AMBIENT_FADE_OUT_MS = 350;

export function clampAmbientVolume(volume: number): number {
  if (!Number.isFinite(volume)) return DEFAULT_AMBIENT_VOLUME;
  return Math.min(AMBIENT_MAX_VOLUME, Math.max(AMBIENT_MIN_VOLUME, volume));
}

function clampUnitFactor(factor: number): number {
  if (!Number.isFinite(factor)) return 1;
  return Math.min(1, Math.max(0, factor));
}

type AudioContextCtor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Crossfades the tail of a noise buffer into its head so looping is seamless
 * with zero audible clicks or pops.
 */
function applyLoopCrossfade(data: Float32Array, fadeSamples: number): void {
  const len = data.length;
  const count = Math.min(fadeSamples, Math.floor(len / 4));
  if (count <= 0) return;
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const headIdx = i;
    const tailIdx = len - count + i;
    const mixed = data[headIdx] * t + data[tailIdx] * (1 - t);
    data[headIdx] = mixed;
    data[tailIdx] = mixed;
  }
}

function createPinkBrownBuffer(
  ctx: AudioContext,
  durationSec: number,
  brownWeight: number
): AudioBuffer {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  // Paul Kellet's pink noise filter + leaky brown integrator
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let brown = 0;

  let peak = 0.001;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;

    brown = (brown + 0.02 * white) / 1.02;
    const sample = pink * (1 - brownWeight) + brown * 3.2 * brownWeight;
    data[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }

  const norm = 0.85 / peak;
  for (let i = 0; i < length; i++) {
    data[i] *= norm;
  }

  applyLoopCrossfade(data, Math.floor(sampleRate * 0.15));
  return buffer;
}

function createFireplaceCrackleBuffer(
  ctx: AudioContext,
  durationSec: number
): AudioBuffer {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  // Sparse soft crackle micro-bursts (~4-6 pops/sec)
  let i = 0;
  while (i < length) {
    const gap = Math.floor(sampleRate * (0.08 + Math.random() * 0.32));
    i += gap;
    if (i >= length) break;

    const burstLen = Math.floor(sampleRate * (0.0012 + Math.random() * 0.0028));
    const amp = 0.25 + Math.random() * 0.55;
    for (let j = 0; j < burstLen && i + j < length; j++) {
      const decay = Math.exp((-6 * j) / Math.max(1, burstLen));
      data[i + j] += (Math.random() * 2 - 1) * amp * decay;
    }
    i += burstLen;
  }

  applyLoopCrossfade(data, Math.floor(sampleRate * 0.1));
  return buffer;
}

interface ActiveGraph {
  mode: Exclude<AmbientSoundMode, "off">;
  stoppers: Array<() => void>;
  nodes: AudioNode[];
}

export interface AmbientSyncState {
  mode: AmbientSoundMode;
  volume?: number;
  playing: boolean;
}

/**
 * Procedural zero-asset Web Audio ambient BGM controller (rain, mountain wind, fireplace).
 * Runs entirely in-browser with 0 network bandwidth, smooth gain fades, and full
 * AudioContext.suspend() when paused/stopped for zero idle CPU.
 * Never interacts with any <audio playsInline> element.
 */
export class AmbientAudioController {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeGraph: ActiveGraph | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;

  private mode: AmbientSoundMode = "off";
  private volume: number = DEFAULT_AMBIENT_VOLUME;
  private masterFactor = 1;
  private playbackActive = false;

  getMode(): AmbientSoundMode {
    return this.mode;
  }

  getVolume(): number {
    return this.volume;
  }

  getMasterFactor(): number {
    return this.masterFactor;
  }

  isActive(): boolean {
    return this.playbackActive && this.mode !== "off";
  }

  private getEffectiveGain(): number {
    return clampAmbientVolume(this.volume) * clampUnitFactor(this.masterFactor);
  }

  private clearSuspendTimer(): void {
    if (this.suspendTimer !== null) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const masterGain = ctx.createGain();
      masterGain.gain.value = 0;
      masterGain.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = masterGain;
      return ctx;
    } catch {
      return null;
    }
  }

  /**
   * Optionally unlocks AudioContext inside a user gesture when ambient mode is enabled.
   * No-op when mode === "off" so zero AudioContext resources are allocated when unused.
   */
  unlock(): void {
    if (this.mode === "off") return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      try {
        void ctx.resume().catch(() => {});
      } catch {
        // ignore resume failures in restricted environments
      }
    }
  }

  private teardownGraph(): void {
    if (!this.activeGraph) return;
    for (const stopFn of this.activeGraph.stoppers) {
      try {
        stopFn();
      } catch {
        // ignore already-stopped nodes
      }
    }
    for (const node of this.activeGraph.nodes) {
      try {
        node.disconnect();
      } catch {
        // ignore disconnect errors
      }
    }
    this.activeGraph = null;
  }

  private buildGraph(
    ctx: AudioContext,
    destination: AudioNode,
    mode: Exclude<AmbientSoundMode, "off">
  ): ActiveGraph {
    const stoppers: Array<() => void> = [];
    const nodes: AudioNode[] = [];

    const registerSource = (src: AudioBufferSourceNode | OscillatorNode) => {
      nodes.push(src);
      stoppers.push(() => {
        try {
          src.stop();
        } catch {
          // ignore
        }
      });
    };

    if (mode === "rain") {
      // Warm low-pass filtered pink/brown noise + gentle slow rain envelope
      const src = ctx.createBufferSource();
      src.buffer = createPinkBrownBuffer(ctx, 4.0, 0.35);
      src.loop = true;

      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 180;
      hp.Q.value = 0.7;

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 1100;
      lp.Q.value = 0.65;

      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 0.08;

      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 160;

      const voiceGain = ctx.createGain();
      voiceGain.gain.value = 0.9;

      lfo.connect(lfoGain);
      lfoGain.connect(lp.frequency);

      src.connect(hp);
      hp.connect(lp);
      lp.connect(voiceGain);
      voiceGain.connect(destination);

      src.start();
      lfo.start();

      registerSource(src);
      registerSource(lfo);
      nodes.push(hp, lp, lfoGain, voiceGain);
    } else if (mode === "wind") {
      // Slow LFO-modulated bandpass mountain breeze + gentle low bed
      const src = ctx.createBufferSource();
      src.buffer = createPinkBrownBuffer(ctx, 4.5, 0.25);
      src.loop = true;

      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 430;
      bp.Q.value = 2.5;

      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 0.11;

      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 210;

      const breezeGain = ctx.createGain();
      breezeGain.gain.value = 0.85;

      const bedLp = ctx.createBiquadFilter();
      bedLp.type = "lowpass";
      bedLp.frequency.value = 220;
      bedLp.Q.value = 0.7;

      const bedGain = ctx.createGain();
      bedGain.gain.value = 0.28;

      lfo.connect(lfoGain);
      lfoGain.connect(bp.frequency);

      src.connect(bp);
      bp.connect(breezeGain);
      breezeGain.connect(destination);

      src.connect(bedLp);
      bedLp.connect(bedGain);
      bedGain.connect(destination);

      src.start();
      lfo.start();

      registerSource(src);
      registerSource(lfo);
      nodes.push(bp, lfoGain, breezeGain, bedLp, bedGain);
    } else {
      // Fireplace: deep warm brown noise + subtle soft crackle impulses
      const rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = createPinkBrownBuffer(ctx, 4.0, 0.88);
      rumbleSrc.loop = true;

      const rumbleLp = ctx.createBiquadFilter();
      rumbleLp.type = "lowpass";
      rumbleLp.frequency.value = 260;
      rumbleLp.Q.value = 0.8;

      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.9;

      const crackleSrc = ctx.createBufferSource();
      crackleSrc.buffer = createFireplaceCrackleBuffer(ctx, 5.0);
      crackleSrc.loop = true;

      const crackleHp = ctx.createBiquadFilter();
      crackleHp.type = "highpass";
      crackleHp.frequency.value = 900;

      const crackleBp = ctx.createBiquadFilter();
      crackleBp.type = "bandpass";
      crackleBp.frequency.value = 2400;
      crackleBp.Q.value = 1.4;

      const crackleGain = ctx.createGain();
      crackleGain.gain.value = 0.22;

      rumbleSrc.connect(rumbleLp);
      rumbleLp.connect(rumbleGain);
      rumbleGain.connect(destination);

      crackleSrc.connect(crackleHp);
      crackleHp.connect(crackleBp);
      crackleBp.connect(crackleGain);
      crackleGain.connect(destination);

      rumbleSrc.start();
      crackleSrc.start();

      registerSource(rumbleSrc);
      registerSource(crackleSrc);
      nodes.push(rumbleLp, rumbleGain, crackleHp, crackleBp, crackleGain);
    }

    return { mode, stoppers, nodes };
  }

  private rampGain(target: number, durationMs: number): void {
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    if (!ctx || !masterGain) return;

    const now = ctx.currentTime;
    const safeTarget = Math.max(0, Math.min(1, target));
    try {
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(masterGain.gain.value, now);
      if (durationMs <= 0) {
        masterGain.gain.setValueAtTime(safeTarget, now);
      } else {
        masterGain.gain.linearRampToValueAtTime(
          safeTarget,
          now + durationMs / 1000
        );
      }
    } catch {
      masterGain.gain.value = safeTarget;
    }
  }

  private engage(): void {
    if (this.mode === "off") {
      this.disengage();
      return;
    }

    this.clearSuspendTimer();
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (ctx.state === "suspended") {
      try {
        void ctx.resume().catch(() => {});
      } catch {
        // ignore
      }
    }

    const needsRebuild =
      !this.activeGraph || this.activeGraph.mode !== this.mode;
    if (needsRebuild) {
      this.teardownGraph();
      this.activeGraph = this.buildGraph(ctx, this.masterGain, this.mode);
    }

    this.rampGain(this.getEffectiveGain(), AMBIENT_FADE_IN_MS);
  }

  private disengage(): void {
    this.clearSuspendTimer();
    const ctx = this.ctx;
    if (!ctx) {
      this.teardownGraph();
      return;
    }

    if (!this.activeGraph && ctx.state === "suspended") {
      return;
    }

    this.rampGain(0, AMBIENT_FADE_OUT_MS);
    this.suspendTimer = setTimeout(() => {
      this.suspendTimer = null;
      if (this.isActive()) return;
      this.teardownGraph();
      if (this.ctx && this.ctx.state === "running") {
        try {
          void this.ctx.suspend().catch(() => {});
        } catch {
          // ignore
        }
      }
    }, AMBIENT_FADE_OUT_MS + 25);
  }

  setMode(mode: AmbientSoundMode): void {
    this.mode = mode;
    if (this.isActive()) {
      this.engage();
    } else {
      this.disengage();
    }
  }

  setVolume(volume: number): void {
    this.volume = clampAmbientVolume(volume);
    if (this.isActive() && this.ctx && this.masterGain) {
      this.rampGain(this.getEffectiveGain(), 80);
    }
  }

  setMasterFactor(factor: number): void {
    this.masterFactor = clampUnitFactor(factor);
    if (this.isActive() && this.ctx && this.masterGain) {
      this.rampGain(this.getEffectiveGain(), 120);
    }
  }

  start(): void {
    this.playbackActive = true;
    if (this.mode !== "off") {
      this.engage();
    }
  }

  pause(): void {
    this.playbackActive = false;
    this.disengage();
  }

  stop(): void {
    this.playbackActive = false;
    this.masterFactor = 1;
    this.disengage();
  }

  sync(state: AmbientSyncState): void {
    if (state.volume !== undefined) {
      this.volume = clampAmbientVolume(state.volume);
    }
    const modeChanged = this.mode !== state.mode;
    this.mode = state.mode;
    this.playbackActive = state.playing;

    if (this.isActive()) {
      if (modeChanged || !this.activeGraph || this.ctx?.state !== "running") {
        this.engage();
      } else {
        this.rampGain(this.getEffectiveGain(), 80);
      }
    } else {
      this.disengage();
    }
  }

  dispose(): void {
    this.clearSuspendTimer();
    this.playbackActive = false;
    this.teardownGraph();
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // ignore
      }
      this.masterGain = null;
    }
    if (this.ctx) {
      const ctxToClose = this.ctx;
      this.ctx = null;
      try {
        void ctxToClose.close().catch(() => {});
      } catch {
        // ignore
      }
    }
  }
}

export const ambientAudio = new AmbientAudioController();
