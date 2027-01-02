import {
  isOpfsSupported,
  opfsDeleteFile,
  opfsHasFile,
  opfsReadBlob,
  opfsWriteBlob,
} from "@/lib/storage/opfsVault";

export const TINYASR_VI_MODEL_URL =
  "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/vi.tzf.gz";
export const TINYASR_MODEL_OPFS_KEY = "tinyasr-vi.tzf.gz";
export const TINYASR_CACHE_NAME = "mac-thanh-models-v1";
export const TINYASR_TARGET_SAMPLE_RATE = 16000;

export interface TinyAsrModelStatus {
  cached: boolean;
  bytes: number;
  storage: "opfs" | "cache" | "none";
}

export interface TinyAsrTranscript {
  text: string;
}

interface TinyAsrSessionLike {
  push: (pcm16k: Float32Array) => void;
  finish: () => TinyAsrTranscript | string;
}

interface TinyAsrModelLike {
  createSession: (options?: Record<string, unknown>) => TinyAsrSessionLike;
}

interface TinyAsrRuntimeModule {
  loadTinyAsrWasm?: (modelBytesOrUrl: Uint8Array | string) => Promise<TinyAsrModelLike>;
  default?: (modelBytesOrUrl?: unknown) => Promise<unknown>;
}

/**
 * Prepends silence padding to mitigate initial syllable clipping caused by
 * TinyASR's built-in Silero VAD when the speaker starts immediately.
 */
export function prependSilencePadding(
  pcm16k: Float32Array,
  paddingSeconds = 0.5,
  sampleRate = TINYASR_TARGET_SAMPLE_RATE
): Float32Array {
  const safeSeconds = Math.max(0, Math.min(2, paddingSeconds));
  const padSamples = Math.round(safeSeconds * sampleRate);
  if (padSamples <= 0) return pcm16k;
  const out = new Float32Array(padSamples + pcm16k.length);
  out.set(pcm16k, padSamples);
  return out;
}

/**
 * Linearly resamples mono PCM audio from `inputSampleRate` to 16 kHz for TinyASR.
 */
export function resampleTo16kMono(
  input: Float32Array,
  inputSampleRate: number
): Float32Array {
  if (
    input.length === 0 ||
    !Number.isFinite(inputSampleRate) ||
    inputSampleRate <= 0
  ) {
    return new Float32Array(0);
  }
  if (inputSampleRate === TINYASR_TARGET_SAMPLE_RATE) {
    return new Float32Array(input);
  }
  const ratio = inputSampleRate / TINYASR_TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    out[i] = input[i0] + (input[i1] - input[i0]) * frac;
  }
  return out;
}

function getCacheStorage(): CacheStorage | null {
  if (typeof window === "undefined" || !("caches" in window)) return null;
  return window.caches;
}

export async function getTinyAsrModelStatus(): Promise<TinyAsrModelStatus> {
  if (isOpfsSupported()) {
    const exists = await opfsHasFile("models", TINYASR_MODEL_OPFS_KEY);
    if (exists) {
      const blob = await opfsReadBlob("models", TINYASR_MODEL_OPFS_KEY);
      if (blob && blob.size > 0) {
        return { cached: true, bytes: blob.size, storage: "opfs" };
      }
    }
  }

  const cs = getCacheStorage();
  if (cs) {
    try {
      const cache = await cs.open(TINYASR_CACHE_NAME);
      const res = await cache.match(TINYASR_VI_MODEL_URL);
      if (res) {
        const lenHeader = Number(res.headers.get("content-length") ?? "0");
        const bytes =
          Number.isFinite(lenHeader) && lenHeader > 0
            ? lenHeader
            : (await res.clone().arrayBuffer()).byteLength;
        return { cached: true, bytes, storage: "cache" };
      }
    } catch {
      // ignore cache errors
    }
  }

  return { cached: false, bytes: 0, storage: "none" };
}

export async function downloadTinyAsrVietnameseModel(
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal
): Promise<{ bytes: number; storage: "opfs" | "cache" }> {
  const res = await fetch(TINYASR_VI_MODEL_URL, { signal });
  if (!res.ok) {
    throw new Error(`Không thể tải mô hình TinyASR (HTTP ${res.status}).`);
  }

  const total = Number(res.headers.get("content-length") ?? "0") || 36 * 1024 * 1024;
  let merged: Uint8Array;

  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        onProgress?.(loaded, total);
      }
    }
    merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    const buf = await res.arrayBuffer();
    merged = new Uint8Array(buf);
    onProgress?.(merged.byteLength, merged.byteLength);
  }

  const blob = new Blob([merged.buffer as ArrayBuffer], {
    type: "application/gzip",
  });

  if (isOpfsSupported()) {
    const ok = await opfsWriteBlob("models", TINYASR_MODEL_OPFS_KEY, blob);
    if (ok) {
      return { bytes: merged.byteLength, storage: "opfs" };
    }
  }

  const cs = getCacheStorage();
  if (cs) {
    const cache = await cs.open(TINYASR_CACHE_NAME);
    await cache.put(
      TINYASR_VI_MODEL_URL,
      new Response(blob, {
        headers: {
          "Content-Type": "application/gzip",
          "Content-Length": String(merged.byteLength),
        },
      })
    );
    return { bytes: merged.byteLength, storage: "cache" };
  }

  throw new Error("Trình duyệt không hỗ trợ OPFS hoặc Cache Storage để lưu mô hình.");
}

export async function clearTinyAsrVietnameseModel(): Promise<void> {
  if (isOpfsSupported()) {
    await opfsDeleteFile("models", TINYASR_MODEL_OPFS_KEY);
  }
  const cs = getCacheStorage();
  if (cs) {
    try {
      const cache = await cs.open(TINYASR_CACHE_NAME);
      await cache.delete(TINYASR_VI_MODEL_URL);
    } catch {
      // ignore
    }
  }
}

export async function readCachedTinyAsrModelBytes(): Promise<Uint8Array | null> {
  if (isOpfsSupported()) {
    const blob = await opfsReadBlob("models", TINYASR_MODEL_OPFS_KEY);
    if (blob && blob.size > 0) {
      return new Uint8Array(await blob.arrayBuffer());
    }
  }
  const cs = getCacheStorage();
  if (cs) {
    try {
      const cache = await cs.open(TINYASR_CACHE_NAME);
      const res = await cache.match(TINYASR_VI_MODEL_URL);
      if (res) {
        return new Uint8Array(await res.arrayBuffer());
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function getConfiguredTinyAsrRuntimeUrl(): string {
  if (typeof process !== "undefined" && process.env?.NEXT_PUBLIC_TINYASR_WASM_URL) {
    return process.env.NEXT_PUBLIC_TINYASR_WASM_URL;
  }
  return "/wasm/tinyasr/tinyasr.js";
}

/**
 * Optionally loads an external Telegram TinyASR WASM runtime (when hosted at
 * `NEXT_PUBLIC_TINYASR_WASM_URL` or `/wasm/tinyasr/tinyasr.js`) and initializes
 * it with the cached `vi.tzf.gz` weights. Returns `null` cleanly if not installed.
 */
export async function tryLoadTinyAsrModel(): Promise<TinyAsrModelLike | null> {
  if (typeof window === "undefined") return null;
  const runtimeUrl = getConfiguredTinyAsrRuntimeUrl();
  try {
    const head = await fetch(runtimeUrl, { method: "HEAD" });
    if (!head.ok) return null;
    const dynamicImport = new Function("u", "return import(u)") as (
      u: string
    ) => Promise<TinyAsrRuntimeModule>;
    const mod = await dynamicImport(runtimeUrl);
    if (typeof mod.loadTinyAsrWasm !== "function") return null;
    const cachedBytes = await readCachedTinyAsrModelBytes();
    if (!cachedBytes) return null;
    return await mod.loadTinyAsrWasm(cachedBytes);
  } catch {
    return null;
  }
}
