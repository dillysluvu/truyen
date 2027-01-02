import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AMBIENT_FADE_IN_MS,
  AMBIENT_FADE_OUT_MS,
  AMBIENT_MAX_VOLUME,
  AMBIENT_MIN_VOLUME,
  AmbientAudioController,
  clampAmbientVolume,
  DEFAULT_AMBIENT_VOLUME,
} from "@/lib/tts/ambientAudio";

interface MockAudioParam {
  value: number;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
}

function createMockAudioParam(initial = 0): MockAudioParam {
  return {
    value: initial,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  };
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  sampleRate = 44100;
  currentTime = 1.0;
  state: AudioContextState = "running";
  destination = { connect: vi.fn(), disconnect: vi.fn() };

  resume = vi.fn(async () => {
    this.state = "running";
  });
  suspend = vi.fn(async () => {
    this.state = "suspended";
  });
  close = vi.fn(async () => {
    this.state = "closed";
  });

  createdGains: Array<{
    gain: MockAudioParam;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  createdSources: Array<{
    buffer: AudioBuffer | null;
    loop: boolean;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }> = [];
  createdOscillators: Array<{
    type: OscillatorType;
    frequency: MockAudioParam;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }> = [];
  createdFilters: Array<{
    type: BiquadFilterType;
    frequency: MockAudioParam;
    Q: MockAudioParam;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  constructor() {
    MockAudioContext.instances.push(this);
  }

  createGain() {
    const node = {
      gain: createMockAudioParam(1),
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    this.createdGains.push(node);
    return node;
  }

  createBuffer(channels: number, length: number, sampleRate: number) {
    const channelData = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (ch: number) => channelData[ch],
    };
  }

  createBufferSource() {
    const node = {
      buffer: null as AudioBuffer | null,
      loop: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
    this.createdSources.push(node);
    return node;
  }

  createOscillator() {
    const node = {
      type: "sine" as OscillatorType,
      frequency: createMockAudioParam(440),
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
    this.createdOscillators.push(node);
    return node;
  }

  createBiquadFilter() {
    const node = {
      type: "lowpass" as BiquadFilterType,
      frequency: createMockAudioParam(350),
      Q: createMockAudioParam(1),
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    this.createdFilters.push(node);
    return node;
  }
}

describe("ambientAudio", () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    MockAudioContext.instances = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  it("clamps ambient volume to 5%-35% and handles non-finite values safely", () => {
    expect(clampAmbientVolume(0)).toBe(AMBIENT_MIN_VOLUME);
    expect(clampAmbientVolume(-1)).toBe(AMBIENT_MIN_VOLUME);
    expect(clampAmbientVolume(0.04)).toBe(AMBIENT_MIN_VOLUME);
    expect(clampAmbientVolume(0.15)).toBe(0.15);
    expect(clampAmbientVolume(0.35)).toBe(AMBIENT_MAX_VOLUME);
    expect(clampAmbientVolume(0.9)).toBe(AMBIENT_MAX_VOLUME);
    expect(clampAmbientVolume(Number.NaN)).toBe(DEFAULT_AMBIENT_VOLUME);
    expect(clampAmbientVolume(Number.POSITIVE_INFINITY)).toBe(DEFAULT_AMBIENT_VOLUME);
    expect(clampAmbientVolume(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_AMBIENT_VOLUME);
  });

  it("is completely SSR-safe when window is undefined", () => {
    Object.defineProperty(globalThis, "window", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const controller = new AmbientAudioController();
    expect(controller.getMode()).toBe("off");
    expect(controller.getVolume()).toBe(DEFAULT_AMBIENT_VOLUME);
    expect(controller.isActive()).toBe(false);

    expect(() => {
      controller.setVolume(0.25);
      controller.setMode("rain");
      controller.unlock();
      controller.start();
      controller.setMode("wind");
      controller.setMode("fireplace");
      controller.setMasterFactor(0.5);
      controller.pause();
      controller.sync({ mode: "rain", volume: 0.2, playing: true });
      controller.stop();
      controller.dispose();
    }).not.toThrow();

    expect(controller.getVolume()).toBe(0.2);
    expect(controller.isActive()).toBe(false);
  });

  it("handles state transitions and clamps volume on controller", () => {
    Object.defineProperty(globalThis, "window", {
      value: { AudioContext: MockAudioContext },
      configurable: true,
      writable: true,
    });

    const controller = new AmbientAudioController();
    // Stays lazy when mode is "off" even if start() is called
    controller.start();
    expect(controller.isActive()).toBe(false);
    expect(MockAudioContext.instances).toHaveLength(0);

    controller.setVolume(0.95);
    expect(controller.getVolume()).toBe(AMBIENT_MAX_VOLUME);
    controller.setVolume(0.01);
    expect(controller.getVolume()).toBe(AMBIENT_MIN_VOLUME);

    // Enable rain while playing -> lazily instantiates AudioContext & ramps in over 400ms
    controller.setMode("rain");
    expect(controller.isActive()).toBe(true);
    expect(MockAudioContext.instances).toHaveLength(1);

    const ctx = MockAudioContext.instances[0];
    const masterGain = ctx.createdGains[0];
    expect(ctx.createdSources).toHaveLength(1);
    expect(ctx.createdOscillators).toHaveLength(1);
    expect(masterGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      AMBIENT_MIN_VOLUME,
      ctx.currentTime + AMBIENT_FADE_IN_MS / 1000
    );

    // Switch to wind -> stops rain sources and starts wind graph
    const rainSrc = ctx.createdSources[0];
    controller.setMode("wind");
    expect(rainSrc.stop).toHaveBeenCalledTimes(1);
    expect(ctx.createdSources).toHaveLength(2);
    expect(ctx.createdFilters.some((f) => f.type === "bandpass")).toBe(true);

    // Switch to fireplace -> builds rumble + crackle dual buffer sources
    controller.setMode("fireplace");
    expect(ctx.createdSources).toHaveLength(4);

    // Pause -> fades out over 350ms and suspends AudioContext for zero idle CPU
    controller.pause();
    expect(controller.isActive()).toBe(false);
    expect(masterGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      0,
      ctx.currentTime + AMBIENT_FADE_OUT_MS / 1000
    );
    expect(ctx.suspend).not.toHaveBeenCalled();

    vi.advanceTimersByTime(AMBIENT_FADE_OUT_MS + 50);
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe("suspended");

    // Resume via sync -> resumes suspended AudioContext
    controller.sync({ mode: "rain", volume: 0.2, playing: true });
    expect(controller.isActive()).toBe(true);
    expect(ctx.resume).toHaveBeenCalledTimes(1);

    controller.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it("cancels pending suspend if playback resumes before fade-out finishes", () => {
    Object.defineProperty(globalThis, "window", {
      value: { AudioContext: MockAudioContext },
      configurable: true,
      writable: true,
    });

    const controller = new AmbientAudioController();
    controller.sync({ mode: "rain", volume: 0.18, playing: true });
    const ctx = MockAudioContext.instances[0];

    controller.pause();
    vi.advanceTimersByTime(150);
    // Resume before AMBIENT_FADE_OUT_MS elapses
    controller.start();

    vi.advanceTimersByTime(AMBIENT_FADE_OUT_MS + 100);
    expect(ctx.suspend).not.toHaveBeenCalled();
    expect(controller.isActive()).toBe(true);

    controller.dispose();
  });
});
