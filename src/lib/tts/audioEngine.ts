import {
  getVoiceEngineForId,
  type TTSSentence,
  type TTSSettings,
  type VoiceEngine,
} from "@/types/novel";
import { edgeTTSAdapter, getTTSAdapter, webSpeechFallbackAdapter } from "./adapters";
import { PcmStreamPlayer } from "./pcmStreamPlayer";

/**
 * Tiny valid silent MP3 frame (MPEG-1 Layer 3, 44.1kHz, ~26ms) used ONLY to
 * synchronously unlock the iOS WebKit audio session inside the first Play tap.
 */
const SILENT_MP3_DATA_URL =
  "data:audio/mpeg;base64,//uQxAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAACcQCA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAA8AAADhAAAACAAACcQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const DEFAULT_FALLBACK_ICON = "/icons/icon-512.png";
const EDGE_PREFETCH_AHEAD_COUNT = 2;
const GEMINI_PREFETCH_AHEAD_COUNT = 1;
const BLOB_LRU_MAX_ENTRIES = 20;
const PREVIEW_CACHE_MAX_ENTRIES = 8;
const PERSISTENT_CACHE_NAME = "truyen-am-tts-v3";
const LEGACY_PERSISTENT_CACHE_NAME = "truyen-am-tts-v2";
const PERSISTENT_CACHE_MAX_ENTRIES = 250;

/**
 * Deterministic compact 64-bit hex fingerprint (dual FNV-1a) for Cache API URLs.
 */
function hashCacheString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0)
    .toString(16)
    .padStart(8, "0")}-${input.length}`;
}

function getVoiceEngine(voiceId: string): VoiceEngine {
  return getVoiceEngineForId(voiceId);
}

function isGeminiVoiceId(voiceId: string): boolean {
  return getVoiceEngine(voiceId) === "gemini";
}

function isClientSideRateVoiceId(voiceId: string): boolean {
  const engine = getVoiceEngine(voiceId);
  return engine === "gemini" || engine === "tiktok" || engine === "elevenlabs";
}

function isNotAllowedError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "NotAllowedError") ||
    (err instanceof Error && err.name === "NotAllowedError")
  );
}

export interface MediaSessionMetadataInput {
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string;
}

export interface MediaSessionHandlers {
  onPlay: () => void;
  onPause: () => void;
  onPrevChapter?: () => void;
  onNextChapter?: () => void;
  onPrevParagraph?: () => void;
  onNextParagraph?: () => void;
}

interface CachedAudioEntry {
  url: string;
  fellBackFromPro: boolean;
  serverFallback: string | null;
  clientSideRate: boolean;
}

export interface PreparedAudio extends CachedAudioEntry {
  key: string;
}

interface PrefetchEntry {
  url: string;
  fellBackFromPro: boolean;
  serverFallback: string | null;
  clientSideRate: boolean;
  promise: Promise<CachedAudioEntry>;
  controller: AbortController;
}

interface CachedPreviewEntry {
  url: string;
  clientSideRate: boolean;
}

/**
 * Singleton-style engine managing the single persistent <audio playsInline>
 * element, LRU blob caching, prefetching, URL revocation, Media Session API, and Wake Lock.
 */
export class AudioEngine {
  private audioEl: HTMLAudioElement | null = null;
  private isUnlocked = false;
  private prefetchCache = new Map<string, PrefetchEntry>();
  private blobLruCache = new Map<string, CachedAudioEntry>();
  private activeObjectUrl: string | null = null;
  private activeCacheKey: string | null = null;
  private activeFellBackFromPro = false;
  private activeServerFallback: string | null = null;
  private activeClientSideRate: boolean | null = null;
  private currentAbort: AbortController | null = null;
  private previewAbort: AbortController | null = null;
  private previewActive = false;
  private previewOnFinished: (() => void) | null = null;
  private previewCache = new Map<string, CachedPreviewEntry>();
  private targetVolumeFactor = 1;
  private stopSpeechFn: (() => void) | null = null;
  private pendingAutoplayRetryCleanup: (() => void) | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private keepAwakeEnabled = false;
  private isPlayingState = false;
  private artworkCache = new Map<string, string>();
  private visibilityListenerBound = false;
  private legacyCacheCleared = false;
  private geminiApiKey = "";
  private googleCloudApiKey = "";
  private azureSpeechKey = "";
  private azureSpeechRegion = "southeastasia";
  private elevenLabsApiKey = "";
  private fptAiApiKey = "";
  private pcmPlayer = new PcmStreamPlayer();
  private activeStreamCacheKey: string | null = null;

  setGeminiApiKey(key?: string): void {
    this.geminiApiKey = (key ?? "").trim();
  }

  setGoogleCloudApiKey(key?: string): void {
    const nextKey = (key ?? "").trim();
    const changed = nextKey !== this.googleCloudApiKey;
    this.googleCloudApiKey = nextKey;
    if (changed) {
      this.clearPrefetchCache();
    }
  }

  hasGoogleCloudKey(): boolean {
    return this.googleCloudApiKey.length > 0;
  }

  setAzureSpeechConfig(key?: string, region?: string): void {
    const nextKey = (key ?? "").trim();
    const nextRegion = (region ?? "").trim() || "southeastasia";
    const changed = nextKey !== this.azureSpeechKey || nextRegion !== this.azureSpeechRegion;
    this.azureSpeechKey = nextKey;
    this.azureSpeechRegion = nextRegion;
    if (changed) {
      this.clearPrefetchCache();
    }
  }

  hasAzureSpeechKey(): boolean {
    return this.azureSpeechKey.length > 0;
  }

  setElevenLabsApiKey(key?: string): void {
    const nextKey = (key ?? "").trim();
    const changed = nextKey !== this.elevenLabsApiKey;
    this.elevenLabsApiKey = nextKey;
    if (changed) {
      this.clearPrefetchCache();
    }
  }

  setFptAiApiKey(key?: string): void {
    const nextKey = (key ?? "").trim();
    const changed = nextKey !== this.fptAiApiKey;
    this.fptAiApiKey = nextKey;
    if (changed) {
      this.clearPrefetchCache();
    }
  }

  attachAudioElement(el: HTMLAudioElement | null): void {
    this.audioEl = el;
    if (el) {
      el.setAttribute("playsinline", "");
      el.setAttribute("webkit-playsinline", "");
      el.preload = "auto";
    }
    this.ensureVisibilityListener();
  }

  getAudioElement(): HTMLAudioElement | null {
    return this.audioEl;
  }

  isAudioPlaying(): boolean {
    if (this.pcmPlayer.isActive() && !this.pcmPlayer.isPaused()) {
      return true;
    }
    return Boolean(this.audioEl && !this.audioEl.paused && !this.audioEl.ended);
  }

  private clearPendingAutoplayRetry(): void {
    if (this.pendingAutoplayRetryCleanup) {
      this.pendingAutoplayRetryCleanup();
      this.pendingAutoplayRetryCleanup = null;
    }
  }

  private scheduleAutoplayRetry(
    audio: HTMLAudioElement,
    controller: AbortController,
    settings: TTSSettings,
    clientSideRate: boolean,
    onPlaying?: () => void
  ): void {
    this.clearPendingAutoplayRetry();
    if (typeof window === "undefined") return;

    const cleanup = () => {
      window.removeEventListener("pointerdown", retryHandler, true);
      window.removeEventListener("keydown", retryHandler, true);
      if (this.pendingAutoplayRetryCleanup === cleanup) {
        this.pendingAutoplayRetryCleanup = null;
      }
    };

    const retryHandler = () => {
      cleanup();
      if (controller.signal.aborted || this.currentAbort !== controller) {
        return;
      }
      this.applyPlaybackRate(settings.voiceId, settings.rate, clientSideRate);
      const p = audio.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (controller.signal.aborted || this.currentAbort !== controller) {
            return;
          }
          this.applyPlaybackRate(settings.voiceId, settings.rate, clientSideRate);
          this.isUnlocked = true;
          this.isPlayingState = true;
          this.setPlaybackState("playing");
          onPlaying?.();
        }).catch(() => {
          // Will require explicit Play button tap if still blocked
        });
      }
    };

    window.addEventListener("pointerdown", retryHandler, true);
    window.addEventListener("keydown", retryHandler, true);
    this.pendingAutoplayRetryCleanup = cleanup;
  }

  abortPendingFetchWithoutPause(): void {
    this.clearPendingAutoplayRetry();
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
    this.stopPreviewInternal();
    if (this.stopSpeechFn) {
      this.stopSpeechFn();
      this.stopSpeechFn = null;
    }
  }

  private ensureVisibilityListener(): void {
    if (this.visibilityListenerBound || typeof document === "undefined") {
      return;
    }
    this.visibilityListenerBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.isPlayingState && this.keepAwakeEnabled) {
        void this.acquireWakeLock();
      }
    });
  }

  /**
   * Must be called synchronously inside the user's Play click/tap handler
   * so iOS Safari / PWA grants background audio playback for this tab.
   */
  unlockAudioSession(): void {
    const audio = this.audioEl;
    if (!audio) return;

    // Never disrupt an actively playing <audio> element
    if (!audio.paused && !audio.ended) {
      this.isUnlocked = true;
      return;
    }
    if (this.isUnlocked) return;

    try {
      if (!audio.src || audio.src === window.location.href) {
        audio.src = SILENT_MP3_DATA_URL;
      }
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            this.isUnlocked = true;
          })
          .catch(() => {
            // Will retry on next user gesture if blocked
          });
      } else {
        this.isUnlocked = true;
      }
    } catch {
      // Ignore synchronous unlock errors
    }
  }

  /**
   * Giọng Gemini / TikTok / Google gtx không chỉnh tốc độ phía server, nên dùng
   * playbackRate của thẻ <audio> duy nhất (giữ nguyên cao độ). Giọng Edge/Azure
   * đã áp tốc độ phía server nên đặt playbackRate = 1 để tránh nhân đôi tốc độ.
   */
  applyPlaybackRate(voiceId: string, rate: number, forceClientSideRate?: boolean): void {
    const audio = this.audioEl;
    if (!audio) return;
    const useClientRate =
      forceClientSideRate !== undefined
        ? forceClientSideRate
        : (this.activeClientSideRate ?? isClientSideRateVoiceId(voiceId));
    const effective = useClientRate ? Math.max(0.5, Math.min(2.5, rate)) : 1;
    if (this.pcmPlayer.isActive()) {
      this.pcmPlayer.setPlaybackRate(effective);
    }
    try {
      audio.defaultPlaybackRate = effective;
      audio.playbackRate = effective;
      (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    } catch {
      // ignore unsupported playbackRate
    }
  }

  setVolumeFactor(factor: number): void {
    const clamped = Math.max(0, Math.min(1, factor));
    this.targetVolumeFactor = clamped;
    this.pcmPlayer.setVolume(clamped);
    const audio = this.audioEl;
    if (!audio) return;
    try {
      // iOS Safari makes audio.volume read-only; ignore errors silently
      audio.volume = clamped;
    } catch {
      // Ignore read-only volume on iOS
    }
  }

  private async fadeVolume(
    audio: HTMLAudioElement,
    from: number,
    to: number,
    durationMs: number,
    signal?: AbortSignal
  ): Promise<void> {
    const startVal = Math.max(0, Math.min(1, from));
    const endVal = Math.max(0, Math.min(1, to));
    if (durationMs <= 0) {
      try {
        audio.volume = endVal;
      } catch {
        // Ignore read-only volume on iOS
      }
      return;
    }

    const steps = 5;
    const stepMs = Math.max(12, Math.round(durationMs / steps));
    for (let i = 1; i <= steps; i++) {
      if (signal?.aborted) return;
      const next = startVal + ((endVal - startVal) * i) / steps;
      const clamped = Math.max(0, Math.min(1, next));
      try {
        audio.volume = clamped;
        // On iOS Safari audio.volume stays pinned at 1; bail immediately to avoid pointless delay
        if (i === 1 && Math.abs(audio.volume - clamped) > 0.05) {
          return;
        }
      } catch {
        return;
      }
      if (i < steps) {
        await new Promise<void>((resolve) => setTimeout(resolve, stepMs));
      }
    }
  }

  private buildCacheTuningTag(settings: TTSSettings): string {
    const engine = getVoiceEngine(settings.voiceId);
    const dlgTag = settings.dialogueMode ? "dlg" : "one";
    const gcTier = settings.googleCloudTier ?? "chirp3-hd";
    if (engine === "gemini") {
      return `gem|${settings.narrationStyle ?? "natural"}|${settings.geminiModelMode ?? "auto"}|${dlgTag}`;
    }
    if (engine === "gcloud") {
      return `gcloud-direct|${gcTier}|${settings.rate.toFixed(2)}|${settings.pitch}|${dlgTag}`;
    }
    if (engine === "elevenlabs") {
      return `el|${dlgTag}`;
    }
    if (engine === "fpt") {
      return `fpt|${settings.rate.toFixed(2)}|${dlgTag}`;
    }
    if (this.azureSpeechKey) {
      return `azure|${this.azureSpeechRegion}|${settings.rate.toFixed(2)}|${settings.pitch}|${dlgTag}`;
    }
    if (this.googleCloudApiKey) {
      return `gcloud|${gcTier}|${settings.rate.toFixed(2)}|${settings.pitch}|${dlgTag}`;
    }
    if (engine === "tiktok") {
      return `tiktok|${dlgTag}`;
    }
    return `${settings.rate.toFixed(2)}|${settings.pitch}|${dlgTag}`;
  }

  private buildCacheKey(sentence: TTSSentence, settings: TTSSettings): string {
    const tuning = this.buildCacheTuningTag(settings);
    return `${settings.provider}|${settings.voiceId}|${tuning}|${sentence.globalIndex}|${sentence.text}`;
  }

  private buildPersistentCacheUrl(sentence: TTSSentence, settings: TTSSettings): string {
    const tuning = this.buildCacheTuningTag(settings);
    const raw = `${settings.provider}|${settings.voiceId}|${tuning}|${sentence.text}`;
    return `/__tts_cache__/v3/${hashCacheString(raw)}`;
  }

  private async openPersistentCache(): Promise<Cache | null> {
    if (
      typeof window === "undefined" ||
      !("caches" in window) ||
      typeof window.caches?.open !== "function"
    ) {
      return null;
    }
    if (!this.legacyCacheCleared) {
      this.legacyCacheCleared = true;
      if (typeof window.caches.delete === "function") {
        void window.caches.delete(LEGACY_PERSISTENT_CACHE_NAME).catch(() => {});
      }
    }
    try {
      return await window.caches.open(PERSISTENT_CACHE_NAME);
    } catch {
      // Safari Private Mode or restricted contexts throw SecurityError
      return null;
    }
  }

  private async readPersistentCache(
    sentence: TTSSentence,
    settings: TTSSettings
  ): Promise<CachedAudioEntry | null> {
    try {
      const cache = await this.openPersistentCache();
      if (!cache) return null;
      const cacheUrl = this.buildPersistentCacheUrl(sentence, settings);
      const res = await cache.match(cacheUrl);
      if (!res) return null;
      const blob = await res.blob();
      if (blob.size === 0) return null;
      const fellBackFromPro = res.headers.get("X-TTS-Fell-Back-Pro") === "1";
      const serverFallback = res.headers.get("X-TTS-Server-Fallback") || null;
      const clientSideRateHeader = res.headers.get("X-TTS-Client-Rate");
      const clientSideRate =
        clientSideRateHeader !== null
          ? clientSideRateHeader === "1"
          : isClientSideRateVoiceId(settings.voiceId);
      return {
        url: URL.createObjectURL(blob),
        fellBackFromPro,
        serverFallback,
        clientSideRate,
      };
    } catch {
      return null;
    }
  }

  private async writePersistentCache(
    sentence: TTSSentence,
    settings: TTSSettings,
    blob: Blob,
    meta: {
      fellBackFromPro: boolean;
      serverFallback: string | null;
      clientSideRate: boolean;
    }
  ): Promise<void> {
    if (blob.size === 0) return;
    try {
      const cache = await this.openPersistentCache();
      if (!cache) return;
      const cacheUrl = this.buildPersistentCacheUrl(sentence, settings);
      const response = new Response(blob, {
        headers: {
          "Content-Type": blob.type || "audio/mpeg",
          "X-TTS-Fell-Back-Pro": meta.fellBackFromPro ? "1" : "0",
          "X-TTS-Server-Fallback": meta.serverFallback ?? "",
          "X-TTS-Client-Rate": meta.clientSideRate ? "1" : "0",
        },
      });
      await cache.put(cacheUrl, response);

      // Cap persistent Cache API store at PERSISTENT_CACHE_MAX_ENTRIES (250)
      const keys = await cache.keys();
      if (keys.length > PERSISTENT_CACHE_MAX_ENTRIES) {
        const overflow = keys.length - PERSISTENT_CACHE_MAX_ENTRIES;
        await Promise.all(keys.slice(0, overflow).map((req) => cache.delete(req)));
      }
    } catch {
      // Ignore quota / Safari private mode errors
    }
  }

  private async fetchSentenceObjectUrl(
    sentence: TTSSentence,
    settings: TTSSettings,
    signal: AbortSignal
  ): Promise<CachedAudioEntry> {
    // 1. Check browser Cache API first (0ms across chapter revisits & page reloads)
    const diskHit = await this.readPersistentCache(sentence, settings);
    if (diskHit) {
      if (signal.aborted) {
        try {
          URL.revokeObjectURL(diskHit.url);
        } catch {
          // ignore
        }
        throw new DOMException("Aborted", "AbortError");
      }
      return diskHit;
    }

    const useEdge = settings.provider === "web-speech" || settings.provider === "edge-tts";
    let fellBackFromPro = false;
    let serverFallback: string | null = null;
    let responseEngine = "";
    let clientSideRate = isClientSideRateVoiceId(settings.voiceId);
    const blob = useEdge
      ? await edgeTTSAdapter.synthesizeToBlob(sentence.text, settings, signal, {
          geminiApiKey: this.geminiApiKey,
          googleCloudApiKey: this.googleCloudApiKey,
          azureSpeechKey: this.azureSpeechKey,
          azureSpeechRegion: this.azureSpeechRegion,
          elevenLabsApiKey: this.elevenLabsApiKey,
          fptAiApiKey: this.fptAiApiKey,
          onResponseHeaders: (headers) => {
            const engine = (headers.get("x-tts-engine") ?? "").toLowerCase();
            const fallback = headers.get("x-tts-fallback");
            responseEngine = engine;
            serverFallback = fallback ? fallback.trim() : null;
            fellBackFromPro = Boolean(serverFallback) && isGeminiVoiceId(settings.voiceId);
            if (
              engine === "edge" ||
              engine === "azure" ||
              engine === "gcloud" ||
              engine === "fpt"
            ) {
              clientSideRate = false;
            } else if (
              engine === "gemini" ||
              engine === "tiktok" ||
              engine === "elevenlabs" ||
              engine === "gtranslate"
            ) {
              clientSideRate = true;
            }
          },
        })
      : await getTTSAdapter(settings.provider).synthesizeToBlob(sentence.text, settings, signal);

    // 2. Persist real neural audio blobs to Cache API (never persist emergency gtranslate)
    if (!signal.aborted && responseEngine !== "gtranslate") {
      await this.writePersistentCache(sentence, settings, blob, {
        fellBackFromPro,
        serverFallback,
        clientSideRate,
      });
    }

    return {
      url: URL.createObjectURL(blob),
      fellBackFromPro,
      serverFallback,
      clientSideRate,
    };
  }

  private getCachedBlob(key: string): CachedAudioEntry | undefined {
    const entry = this.blobLruCache.get(key);
    if (!entry) return undefined;
    // Refresh recency (MRU)
    this.blobLruCache.delete(key);
    this.blobLruCache.set(key, entry);
    return entry;
  }

  private putCachedBlob(key: string, entry: CachedAudioEntry): void {
    const existing = this.blobLruCache.get(key);
    if (existing) {
      this.blobLruCache.delete(key);
      if (existing.url !== entry.url && existing.url !== this.activeObjectUrl) {
        try {
          URL.revokeObjectURL(existing.url);
        } catch {
          // ignore
        }
      }
    }
    this.blobLruCache.set(key, entry);

    // Evict oldest non-active entries beyond LRU capacity
    if (this.blobLruCache.size > BLOB_LRU_MAX_ENTRIES) {
      for (const [oldKey, oldEntry] of this.blobLruCache) {
        if (this.blobLruCache.size <= BLOB_LRU_MAX_ENTRIES) break;
        if (oldKey === key || oldEntry.url === this.activeObjectUrl) continue;
        this.blobLruCache.delete(oldKey);
        try {
          URL.revokeObjectURL(oldEntry.url);
        } catch {
          // ignore
        }
      }
    }
  }

  private isUrlInLru(url: string): boolean {
    for (const entry of this.blobLruCache.values()) {
      if (entry.url === url) return true;
    }
    return false;
  }

  private clearBlobLruCache(preserveActiveUrl = false): void {
    for (const [key, entry] of this.blobLruCache) {
      if (preserveActiveUrl && entry.url === this.activeObjectUrl) {
        continue;
      }
      this.blobLruCache.delete(key);
      if (entry.url !== this.activeObjectUrl) {
        try {
          URL.revokeObjectURL(entry.url);
        } catch {
          // ignore
        }
      }
    }
  }

  /**
   * Synchronous check whether the given sentence already has a ready Blob URL
   * in memory (LRU cache or resolved prefetch), allowing instant handoff with
   * zero loading-spinner flicker.
   */
  hasReadyAudio(sentence: TTSSentence, settings: TTSSettings): boolean {
    const key = this.buildCacheKey(sentence, settings);
    if (this.blobLruCache.has(key)) return true;
    const prefetched = this.prefetchCache.get(key);
    return Boolean(prefetched && prefetched.url);
  }

  /**
   * Silently pre-warms a single sentence into both the in-memory Blob LRU cache
   * and browser Cache API without touching <audio> or altering playback state.
   * Joining prefetchCache ensures pressing Play mid-prewarm reuses the in-flight request.
   */
  async prewarmSentence(
    sentence: TTSSentence,
    settings: TTSSettings,
    signal?: AbortSignal
  ): Promise<void> {
    if (signal?.aborted) {
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return;
    }
    if (settings.provider === "web-speech") {
      return;
    }

    const key = this.buildCacheKey(sentence, settings);
    if (this.blobLruCache.has(key)) {
      return;
    }

    const existingPrefetch = this.prefetchCache.get(key);
    if (existingPrefetch) {
      try {
        await existingPrefetch.promise;
      } catch {
        // ignore
      }
      return;
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener("abort", onExternalAbort, { once: true });

    const entry: PrefetchEntry = {
      url: "",
      fellBackFromPro: false,
      serverFallback: null,
      clientSideRate: isClientSideRateVoiceId(settings.voiceId),
      controller,
      promise: this.fetchSentenceObjectUrl(sentence, settings, controller.signal).then((res) => {
        this.prefetchCache.delete(key);
        if (controller.signal.aborted) {
          try {
            URL.revokeObjectURL(res.url);
          } catch {
            // ignore
          }
          return res;
        }
        entry.url = res.url;
        entry.fellBackFromPro = res.fellBackFromPro;
        entry.serverFallback = res.serverFallback;
        entry.clientSideRate = res.clientSideRate;
        this.putCachedBlob(key, res);
        return res;
      }),
    };

    this.prefetchCache.set(key, entry);
    try {
      await entry.promise;
    } catch {
      this.prefetchCache.delete(key);
    } finally {
      signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  /**
   * Prefetches the next 1-2 sentences into Blob ObjectURLs to prevent gaps
   * and keep iOS background playback alive between sentences.
   */
  prefetchUpcoming(sentences: TTSSentence[], currentIndex: number, settings: TTSSettings): void {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return;
    }

    const aheadCount = isGeminiVoiceId(settings.voiceId)
      ? GEMINI_PREFETCH_AHEAD_COUNT
      : EDGE_PREFETCH_AHEAD_COUNT;
    const start = currentIndex + 1;
    const end = Math.min(sentences.length - 1, currentIndex + aheadCount);

    for (let i = start; i <= end; i++) {
      const sentence = sentences[i];
      if (!sentence) continue;
      const key = this.buildCacheKey(sentence, settings);
      if (this.blobLruCache.has(key) || this.prefetchCache.has(key)) continue;

      const controller = new AbortController();
      const entry: PrefetchEntry = {
        url: "",
        fellBackFromPro: false,
        serverFallback: null,
        clientSideRate: isClientSideRateVoiceId(settings.voiceId),
        controller,
        promise: this.fetchSentenceObjectUrl(sentence, settings, controller.signal).then((res) => {
          this.prefetchCache.delete(key);
          if (controller.signal.aborted) {
            try {
              URL.revokeObjectURL(res.url);
            } catch {
              // ignore
            }
            return res;
          }
          entry.url = res.url;
          entry.fellBackFromPro = res.fellBackFromPro;
          entry.serverFallback = res.serverFallback;
          entry.clientSideRate = res.clientSideRate;
          this.putCachedBlob(key, res);
          return res;
        }),
      };

      // Prevent unhandled rejection if prefetch is cancelled or fails offline
      entry.promise.catch(() => {
        this.prefetchCache.delete(key);
      });

      this.prefetchCache.set(key, entry);
    }
  }

  /**
   * Aborts only in-flight upcoming prefetches while preserving blobLruCache
   * and the currently playing audio (for seamless voice switching & A/B toggling).
   * Optionally keeps one matching in-flight entry alive (e.g. a pre-warmed target
   * voice the user just clicked) so prepareSentence joins it with zero wasted work.
   */
  clearPendingPrefetches(preserve?: { sentence: TTSSentence; settings: TTSSettings }): void {
    const preserveKey = preserve ? this.buildCacheKey(preserve.sentence, preserve.settings) : null;

    for (const [key, entry] of this.prefetchCache) {
      if (preserveKey && key === preserveKey) {
        continue;
      }
      try {
        entry.controller.abort();
      } catch {
        // ignore
      }
      if (entry.url && !this.isUrlInLru(entry.url) && entry.url !== this.activeObjectUrl) {
        try {
          URL.revokeObjectURL(entry.url);
        } catch {
          // ignore
        }
      }
      this.prefetchCache.delete(key);
    }
  }

  clearPrefetchCache(): void {
    this.clearPendingPrefetches();
    this.clearBlobLruCache(true);
    this.activeCacheKey = null;
  }

  /**
   * Pre-fetches a target sentence into the blob LRU cache WITHOUT interrupting
   * or pausing currently playing audio. Used for butter-smooth voice switching.
   */
  async prepareSentence(
    sentence: TTSSentence,
    settings: TTSSettings,
    signal?: AbortSignal
  ): Promise<PreparedAudio> {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const key = this.buildCacheKey(sentence, settings);
    const lruHit = this.getCachedBlob(key);
    if (lruHit) {
      return { key, ...lruHit };
    }

    const inflight = this.prefetchCache.get(key);
    if (inflight) {
      const fetched = await new Promise<CachedAudioEntry>((resolve, reject) => {
        const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        inflight.promise.then(
          (res) => {
            signal?.removeEventListener("abort", onAbort);
            resolve(res);
          },
          (err) => {
            signal?.removeEventListener("abort", onAbort);
            reject(err);
          }
        );
      });
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (fetched.url) {
        this.putCachedBlob(key, fetched);
      }
      return { key, ...fetched };
    }

    const localController = new AbortController();
    const onExternalAbort = () => localController.abort();
    signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const fetched = await this.fetchSentenceObjectUrl(sentence, settings, localController.signal);
      if (signal?.aborted || localController.signal.aborted) {
        try {
          URL.revokeObjectURL(fetched.url);
        } catch {
          // ignore
        }
        throw new DOMException("Aborted", "AbortError");
      }
      this.putCachedBlob(key, fetched);
      return { key, ...fetched };
    } finally {
      signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  /**
   * Smoothly hands off playback from the currently playing audio to a prepared
   * Blob URL (short ~150ms fade-down if volume is writable, seamless src swap,
   * playbackRate application, and smooth restore).
   */
  async handoffPreparedSentence(params: {
    sentence: TTSSentence;
    settings: TTSSettings;
    prepared: PreparedAudio;
    signal?: AbortSignal;
    fadeOutMs?: number;
    onPlaying?: () => void;
    onEnded: () => void;
    onAutoplayBlocked?: () => void;
    onFallbackActivated: (notice: string) => void;
    onProFallback?: (fellBack: boolean) => void;
    onServerFallback?: (fallback: string | null) => void;
    onError: (message: string) => void;
  }): Promise<void> {
    const {
      sentence,
      settings,
      prepared,
      signal,
      fadeOutMs = 100,
      onPlaying,
      onEnded,
      onAutoplayBlocked,
      onFallbackActivated,
      onProFallback,
      onServerFallback,
      onError,
    } = params;

    const audio = this.audioEl;
    if (!audio) {
      onError("Không tìm thấy phần tử phát âm thanh.");
      return;
    }
    if (signal?.aborted) return;

    // Gentle fade-out on currently playing voice before swapping src
    const wasAudible = !audio.paused && !audio.ended;
    if (wasAudible && fadeOutMs > 0) {
      await this.fadeVolume(audio, this.targetVolumeFactor, 0.05, fadeOutMs, signal);
      if (signal?.aborted) {
        this.setVolumeFactor(this.targetVolumeFactor);
        return;
      }
    }

    // Cancel any previous playback controller without disrupting audio element readiness
    this.clearPendingAutoplayRetry();
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
    this.stopPreviewInternal();
    if (this.stopSpeechFn) {
      this.stopSpeechFn();
      this.stopSpeechFn = null;
    }

    const controller = new AbortController();
    this.currentAbort = controller;
    this.isPlayingState = true;

    try {
      onProFallback?.(prepared.fellBackFromPro);
      onServerFallback?.(prepared.serverFallback);
      this.revokePreviousUrl(prepared.url);
      this.activeCacheKey = prepared.key;
      this.activeFellBackFromPro = prepared.fellBackFromPro;
      this.activeServerFallback = prepared.serverFallback;
      this.activeClientSideRate = prepared.clientSideRate;

      audio.onended = () => {
        if (controller.signal.aborted) return;
        onEnded();
      };
      audio.onerror = () => {
        if (controller.signal.aborted) return;
        this.setVolumeFactor(this.targetVolumeFactor);
        onFallbackActivated(
          "Không thể phát luồng âm thanh, chuyển sang giọng đọc dự phòng của trình duyệt."
        );
        this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
      };

      if (audio.src === prepared.url) {
        audio.currentTime = 0;
      } else {
        audio.src = prepared.url;
      }
      this.applyPlaybackRate(settings.voiceId, settings.rate, prepared.clientSideRate);
      await audio.play();
      if (controller.signal.aborted) return;
      this.applyPlaybackRate(settings.voiceId, settings.rate, prepared.clientSideRate);
      if (wasAudible && fadeOutMs > 0) {
        void this.fadeVolume(audio, 0.15, this.targetVolumeFactor, 60, controller.signal);
      } else {
        this.setVolumeFactor(this.targetVolumeFactor);
      }
      this.isUnlocked = true;
      this.setPlaybackState("playing");
      onPlaying?.();
    } catch (err) {
      this.setVolumeFactor(this.targetVolumeFactor);
      if (
        controller.signal.aborted ||
        signal?.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }
      if (isNotAllowedError(err)) {
        this.isUnlocked = false;
        this.isPlayingState = false;
        this.setPlaybackState("paused");
        this.scheduleAutoplayRetry(audio, controller, settings, prepared.clientSideRate, onPlaying);
        onAutoplayBlocked?.();
        return;
      }
      const reason = err instanceof Error ? err.message : "Lỗi kết nối TTS";
      onFallbackActivated(
        `Giọng đọc trực tuyến tạm gián đoạn (${reason}). Đã chuyển sang giọng đọc trình duyệt.`
      );
      this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
    }
  }

  /**
   * Plays a voice preview smoothly, aborting any previous preview request cleanly
   * and caching recent previews so repeated clicks respond immediately.
   */
  stopPreviewInternal(notify = true): void {
    if (this.previewAbort) {
      this.previewAbort.abort();
      this.previewAbort = null;
    }
    const finish = this.previewOnFinished;
    this.previewOnFinished = null;
    if (this.previewActive) {
      const audio = this.audioEl;
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
        if (!audio.paused) {
          try {
            audio.pause();
          } catch {
            // ignore
          }
        }
      }
      this.setPlaybackState("paused");
    }
    this.previewActive = false;
    if (notify) finish?.();
  }

  stopPreview(): void {
    this.stopPreviewInternal();
  }

  async playPreview(
    sampleText: string,
    settings: TTSSettings,
    onPausedMain?: () => void,
    onFinished?: () => void
  ): Promise<void> {
    this.stopPreviewInternal();
    const controller = new AbortController();
    this.previewAbort = controller;
    let finished = false;
    const finishOnce = () => {
      if (finished) return;
      finished = true;
      if (this.previewOnFinished === finishOnce) {
        this.previewOnFinished = null;
      }
      this.previewActive = false;
      onFinished?.();
    };
    this.previewOnFinished = finishOnce;

    const voiceEngine = getVoiceEngine(settings.voiceId);
    const dlgTag = settings.dialogueMode ? "dlg" : "one";
    const cacheKey =
      voiceEngine === "gemini"
        ? `${settings.voiceId}|${settings.narrationStyle ?? "natural"}|${settings.geminiModelMode ?? "auto"}|${dlgTag}|${sampleText}`
        : this.azureSpeechKey
          ? `${settings.voiceId}|azure|${this.azureSpeechRegion}|${settings.rate.toFixed(2)}|${settings.pitch}|${dlgTag}|${sampleText}`
          : this.googleCloudApiKey
            ? `${settings.voiceId}|gcloud|${settings.rate.toFixed(2)}|${settings.pitch}|${dlgTag}|${sampleText}`
            : voiceEngine === "tiktok"
              ? `${settings.voiceId}|tiktok|${dlgTag}|${sampleText}`
              : `${settings.voiceId}|${settings.rate.toFixed(2)}|${settings.pitch}|${dlgTag}|${sampleText}`;

    try {
      let cached = this.previewCache.get(cacheKey);
      if (!cached) {
        let clientSideRate = isClientSideRateVoiceId(settings.voiceId);
        const blob = await edgeTTSAdapter.synthesizeToBlob(
          sampleText,
          settings,
          controller.signal,
          {
            geminiApiKey: this.geminiApiKey,
            googleCloudApiKey: this.googleCloudApiKey,
            azureSpeechKey: this.azureSpeechKey,
            azureSpeechRegion: this.azureSpeechRegion,
            elevenLabsApiKey: this.elevenLabsApiKey,
            fptAiApiKey: this.fptAiApiKey,
            onResponseHeaders: (headers) => {
              const engine = (headers.get("x-tts-engine") ?? "").toLowerCase();
              if (
                engine === "edge" ||
                engine === "azure" ||
                engine === "gcloud" ||
                engine === "fpt"
              ) {
                clientSideRate = false;
              } else if (
                engine === "gemini" ||
                engine === "tiktok" ||
                engine === "elevenlabs" ||
                engine === "gtranslate"
              ) {
                clientSideRate = true;
              }
            },
          }
        );
        if (controller.signal.aborted) return;
        const url = URL.createObjectURL(blob);
        cached = { url, clientSideRate };
        if (this.previewCache.size >= PREVIEW_CACHE_MAX_ENTRIES) {
          const oldest = this.previewCache.keys().next().value;
          if (oldest !== undefined) {
            const oldEntry = this.previewCache.get(oldest);
            this.previewCache.delete(oldest);
            if (oldEntry && oldEntry.url !== this.activeObjectUrl) {
              try {
                URL.revokeObjectURL(oldEntry.url);
              } catch {
                // ignore
              }
            }
          }
        }
        this.previewCache.set(cacheKey, cached);
      } else {
        // Refresh LRU position
        this.previewCache.delete(cacheKey);
        this.previewCache.set(cacheKey, cached);
      }

      if (controller.signal.aborted) {
        finishOnce();
        return;
      }

      const audio = this.audioEl;
      if (!audio) {
        finishOnce();
        return;
      }

      if (!audio.paused && !audio.ended) {
        await this.fadeVolume(audio, this.targetVolumeFactor, 0.05, 80, controller.signal);
        if (controller.signal.aborted) {
          this.setVolumeFactor(this.targetVolumeFactor);
          finishOnce();
          return;
        }
      }

      // Pause main playback cleanly right before handoff to preview
      this.pause();
      onPausedMain?.();
      this.setVolumeFactor(this.targetVolumeFactor);
      this.activeCacheKey = null;
      this.activeClientSideRate = cached.clientSideRate;

      audio.onended = () => {
        if (controller.signal.aborted) return;
        this.setPlaybackState("paused");
        finishOnce();
      };
      audio.onerror = null;
      if (audio.src === cached.url) {
        audio.currentTime = 0;
      } else {
        audio.src = cached.url;
      }
      this.applyPlaybackRate(settings.voiceId, settings.rate, cached.clientSideRate);
      await audio.play();
      if (controller.signal.aborted) {
        finishOnce();
        return;
      }
      this.applyPlaybackRate(settings.voiceId, settings.rate, cached.clientSideRate);
      this.previewActive = true;
      this.isUnlocked = true;
    } catch (err) {
      this.setVolumeFactor(this.targetVolumeFactor);
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        finishOnce();
        return;
      }
      webSpeechFallbackAdapter.speak(sampleText, settings);
      finishOnce();
    } finally {
      if (this.previewAbort === controller) {
        this.previewAbort = null;
      }
    }
  }

  private revokePreviousUrl(nextUrl?: string): void {
    if (
      this.activeObjectUrl &&
      this.activeObjectUrl !== nextUrl &&
      !this.isUrlInLru(this.activeObjectUrl)
    ) {
      try {
        URL.revokeObjectURL(this.activeObjectUrl);
      } catch {
        // ignore
      }
    }
    this.activeObjectUrl = nextUrl ?? null;
  }

  /**
   * Plays a single sentence using the persistent <audio> element (Edge TTS /
   * Blob URL) or falls back to Web Speech API if offline or API fails.
   */
  async playSentence(params: {
    sentence: TTSSentence;
    settings: TTSSettings;
    forceFallback?: boolean;
    onPlaying?: () => void;
    onEnded: () => void;
    onAutoplayBlocked?: () => void;
    onFallbackActivated: (notice: string) => void;
    onProFallback?: (fellBack: boolean) => void;
    onServerFallback?: (fallback: string | null) => void;
    onError: (message: string) => void;
  }): Promise<void> {
    const {
      sentence,
      settings,
      forceFallback = false,
      onPlaying,
      onEnded,
      onAutoplayBlocked,
      onFallbackActivated,
      onProFallback,
      onServerFallback,
      onError,
    } = params;

    // Starting main narration always cancels a voice preview cleanly.
    if (this.previewActive || this.previewAbort || this.previewOnFinished) {
      this.stopPreviewInternal();
    }

    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;

    const audio = this.audioEl;
    const key = this.buildCacheKey(sentence, settings);

    // Fast path: resume a paused Gemini PCM stream in-place
    if (!forceFallback && this.pcmPlayer.isPaused() && this.activeStreamCacheKey === key) {
      this.isPlayingState = true;
      this.pcmPlayer.setPlaybackRate(settings.rate);
      this.pcmPlayer.setVolume(this.targetVolumeFactor);
      await this.pcmPlayer.resume();
      this.setPlaybackState("playing");
      onPlaying?.();
      return;
    }

    // Fast path: resume the exact paused sentence in-place without refetching or re-decoding
    if (
      audio &&
      !forceFallback &&
      settings.provider !== "web-speech" &&
      this.activeCacheKey === key &&
      this.activeObjectUrl &&
      audio.src === this.activeObjectUrl &&
      audio.paused &&
      !audio.ended &&
      audio.readyState >= 2 &&
      audio.currentTime > 0 &&
      (!Number.isFinite(audio.duration) || audio.currentTime < audio.duration - 0.05)
    ) {
      if (this.currentAbort) {
        this.currentAbort.abort();
      }
      const resumeController = new AbortController();
      this.currentAbort = resumeController;
      this.isPlayingState = true;

      audio.onended = () => {
        if (resumeController.signal.aborted) return;
        onEnded();
      };
      audio.onerror = () => {
        if (resumeController.signal.aborted) return;
        onFallbackActivated(
          "Không thể phát luồng MP3, chuyển sang giọng đọc dự phòng của trình duyệt."
        );
        this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
      };

      try {
        onProFallback?.(this.activeFellBackFromPro);
        onServerFallback?.(this.activeServerFallback);
        this.applyPlaybackRate(settings.voiceId, settings.rate);
        await audio.play();
        if (resumeController.signal.aborted) return;
        this.applyPlaybackRate(settings.voiceId, settings.rate);
        this.isUnlocked = true;
        this.setPlaybackState("playing");
        onPlaying?.();
        return;
      } catch (err) {
        if (
          resumeController.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        // Fall through to full play path if in-place resume fails
      }
    }

    this.cancelCurrentPlayback();
    this.isPlayingState = true;

    if (forceFallback || settings.provider === "web-speech") {
      const notice =
        "Đang dùng giọng đọc dự phòng của trình duyệt (Web Speech). Trên iOS, giữ màn hình sáng để đọc liên tục.";
      onFallbackActivated(notice);
      this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
      return;
    }

    if (!audio) {
      onError("Không tìm thấy phần tử phát âm thanh.");
      return;
    }

    const controller = new AbortController();
    this.currentAbort = controller;

    // Low-latency Web Audio PCM streaming path for uncached Gemini 3.8 TTS at 1.0x.
    // When rate != 1.0x, prefer <audio> WAV playback which supports preservesPitch=true
    // (AudioBufferSourceNode.playbackRate shifts pitch and distorts voice timbre).
    const wantsGeminiStream =
      !isOffline &&
      isGeminiVoiceId(settings.voiceId) &&
      settings.geminiStreaming !== false &&
      Math.abs(settings.rate - 1.0) < 0.01 &&
      PcmStreamPlayer.isSupported() &&
      !this.getCachedBlob(key) &&
      !this.prefetchCache.has(key);

    if (wantsGeminiStream) {
      try {
        const diskHit = await this.readPersistentCache(sentence, settings);
        if (controller.signal.aborted) {
          if (diskHit) {
            try {
              URL.revokeObjectURL(diskHit.url);
            } catch {
              // ignore
            }
          }
          return;
        }
        if (diskHit) {
          this.putCachedBlob(key, diskHit);
          onProFallback?.(diskHit.fellBackFromPro);
          onServerFallback?.(diskHit.serverFallback);
          this.revokePreviousUrl(diskHit.url);
          this.activeCacheKey = key;
          this.activeFellBackFromPro = diskHit.fellBackFromPro;
          this.activeServerFallback = diskHit.serverFallback;
          this.activeClientSideRate = diskHit.clientSideRate;
          audio.onended = () => {
            if (controller.signal.aborted) return;
            onEnded();
          };
          audio.onerror = () => {
            if (controller.signal.aborted) return;
            onFallbackActivated(
              "Không thể phát luồng âm thanh, chuyển sang giọng đọc dự phòng của trình duyệt."
            );
            this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
          };
          audio.src = diskHit.url;
          this.applyPlaybackRate(settings.voiceId, settings.rate, diskHit.clientSideRate);
          await audio.play();
          if (controller.signal.aborted) return;
          this.isUnlocked = true;
          this.setPlaybackState("playing");
          onPlaying?.();
          return;
        }

        let responseEngine = "";
        let serverFallback: string | null = null;
        let fellBackFromPro = false;
        let clientSideRate = true;

        const streamRes = await edgeTTSAdapter.synthesizeStream(
          sentence.text,
          settings,
          controller.signal,
          {
            geminiApiKey: this.geminiApiKey,
            googleCloudApiKey: this.googleCloudApiKey,
            azureSpeechKey: this.azureSpeechKey,
            azureSpeechRegion: this.azureSpeechRegion,
            elevenLabsApiKey: this.elevenLabsApiKey,
            fptAiApiKey: this.fptAiApiKey,
            stream: true,
            onResponseHeaders: (headers) => {
              const engine = (headers.get("x-tts-engine") ?? "").toLowerCase();
              const fallback = headers.get("x-tts-fallback");
              responseEngine = engine;
              serverFallback = fallback ? fallback.trim() : null;
              fellBackFromPro = Boolean(serverFallback);
              if (
                engine === "edge" ||
                engine === "azure" ||
                engine === "gcloud" ||
                engine === "fpt"
              ) {
                clientSideRate = false;
              } else {
                clientSideRate = true;
              }
            },
          }
        );

        if (controller.signal.aborted) return;

        if (streamRes.isPcmStream && streamRes.response.body) {
          onProFallback?.(false);
          onServerFallback?.(null);
          this.activeCacheKey = null;
          this.activeStreamCacheKey = key;
          this.activeFellBackFromPro = false;
          this.activeServerFallback = null;
          this.activeClientSideRate = true;

          await this.pcmPlayer.play({
            reader: streamRes.response.body.getReader(),
            sampleRate: 24000,
            rate: settings.rate,
            volume: this.targetVolumeFactor,
            signal: controller.signal,
            onPlaying: () => {
              if (controller.signal.aborted) return;
              this.isUnlocked = true;
              this.setPlaybackState("playing");
              onPlaying?.();
            },
            onCompleteWavBlob: (wavBlob) => {
              const cachedEntry: CachedAudioEntry = {
                url: URL.createObjectURL(wavBlob),
                fellBackFromPro: false,
                serverFallback: null,
                clientSideRate: true,
              };
              this.putCachedBlob(key, cachedEntry);
              void this.writePersistentCache(sentence, settings, wavBlob, {
                fellBackFromPro: false,
                serverFallback: null,
                clientSideRate: true,
              });
            },
            onEnded: () => {
              if (controller.signal.aborted) return;
              this.activeStreamCacheKey = null;
              onEnded();
            },
            onError: (err) => {
              if (controller.signal.aborted) return;
              this.activeStreamCacheKey = null;
              onFallbackActivated(
                `Luồng Gemini tạm gián đoạn (${err.message}). Đã chuyển sang giọng đọc trình duyệt.`
              );
              this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
            },
          });
          return;
        }

        // Server returned cached WAV or non-stream fallback MP3 -> play via <audio>
        const blob = await streamRes.response.blob();
        if (controller.signal.aborted) return;
        if (responseEngine !== "gtranslate" && blob.size > 0) {
          void this.writePersistentCache(sentence, settings, blob, {
            fellBackFromPro,
            serverFallback,
            clientSideRate,
          });
        }
        const entry: CachedAudioEntry = {
          url: URL.createObjectURL(blob),
          fellBackFromPro,
          serverFallback,
          clientSideRate,
        };
        this.putCachedBlob(key, entry);
        onProFallback?.(fellBackFromPro);
        onServerFallback?.(serverFallback);
        this.revokePreviousUrl(entry.url);
        this.activeCacheKey = key;
        this.activeFellBackFromPro = fellBackFromPro;
        this.activeServerFallback = serverFallback;
        this.activeClientSideRate = clientSideRate;
        audio.onended = () => {
          if (controller.signal.aborted) return;
          onEnded();
        };
        audio.onerror = () => {
          if (controller.signal.aborted) return;
          onFallbackActivated(
            "Không thể phát luồng MP3, chuyển sang giọng đọc dự phòng của trình duyệt."
          );
          this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
        };
        audio.src = entry.url;
        this.applyPlaybackRate(settings.voiceId, settings.rate, clientSideRate);
        await audio.play();
        if (controller.signal.aborted) return;
        this.isUnlocked = true;
        this.setPlaybackState("playing");
        onPlaying?.();
        return;
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        // Fall through to standard blob/fallback path below
      }
    }

    try {
      let fetched: CachedAudioEntry;

      const lruHit = this.getCachedBlob(key);
      if (lruHit) {
        fetched = lruHit;
      } else if (isOffline) {
        // Offline playback: serve pre-downloaded neural audio from Browser Cache API if present
        const diskHit = await this.readPersistentCache(sentence, settings);
        if (controller.signal.aborted) {
          if (diskHit) {
            try {
              URL.revokeObjectURL(diskHit.url);
            } catch {
              // ignore
            }
          }
          return;
        }
        if (!diskHit) {
          onFallbackActivated(
            "Đang ngoại tuyến (chưa tải sẵn đoạn này): tự động chuyển sang giọng đọc trình duyệt (Web Speech)."
          );
          this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
          return;
        }
        this.putCachedBlob(key, diskHit);
        fetched = diskHit;
      } else {
        const inflight = this.prefetchCache.get(key);
        if (inflight) {
          fetched = await inflight.promise;
          if (!inflight.controller.signal.aborted && fetched.url) {
            this.putCachedBlob(key, fetched);
          }
        } else {
          const canStreamEdgeDirect =
            getVoiceEngine(settings.voiceId) === "edge" &&
            !settings.dialogueMode &&
            !this.azureSpeechKey &&
            !this.googleCloudApiKey;

          let streamedEdge = false;
          if (canStreamEdgeDirect) {
            const diskHit = await this.readPersistentCache(sentence, settings);
            if (controller.signal.aborted) {
              if (diskHit) {
                try {
                  URL.revokeObjectURL(diskHit.url);
                } catch {
                  // ignore
                }
              }
              return;
            }
            if (diskHit) {
              this.putCachedBlob(key, diskHit);
              fetched = diskHit;
              streamedEdge = false;
            } else {
              const streamParams = new URLSearchParams({
                stream: "1",
                voice: settings.voiceId,
                rate: settings.rate.toFixed(2),
                pitch: String(settings.pitch),
                text: sentence.text,
              });
              const streamUrl = `/api/tts?${streamParams.toString()}`;
              if (streamUrl.length <= 1800) {
                onProFallback?.(false);
                onServerFallback?.(null);
                this.revokePreviousUrl(undefined);
                this.activeCacheKey = key;
                this.activeFellBackFromPro = false;
                this.activeServerFallback = null;
                this.activeClientSideRate = false;
                audio.onended = () => {
                  if (controller.signal.aborted) return;
                  onEnded();
                };
                audio.onerror = () => {
                  if (controller.signal.aborted) return;
                  onFallbackActivated(
                    "Không thể phát luồng MP3 trực tiếp, chuyển sang giọng đọc dự phòng của trình duyệt."
                  );
                  this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
                };
                audio.src = streamUrl;
                this.applyPlaybackRate(settings.voiceId, settings.rate, false);
                await audio.play();
                if (controller.signal.aborted) return;
                this.isUnlocked = true;
                this.setPlaybackState("playing");
                onPlaying?.();
                streamedEdge = true;
                return;
              }
            }
          }

          if (streamedEdge) return;
          fetched = await this.fetchSentenceObjectUrl(sentence, settings, controller.signal);
          if (!controller.signal.aborted) {
            this.putCachedBlob(key, fetched);
          } else {
            try {
              URL.revokeObjectURL(fetched.url);
            } catch {
              // ignore
            }
            return;
          }
        }
      }

      if (controller.signal.aborted) {
        return;
      }

      const objectUrl = fetched.url;
      onProFallback?.(fetched.fellBackFromPro);
      onServerFallback?.(fetched.serverFallback);
      this.revokePreviousUrl(objectUrl);
      this.activeCacheKey = key;
      this.activeFellBackFromPro = fetched.fellBackFromPro;
      this.activeServerFallback = fetched.serverFallback;
      this.activeClientSideRate = fetched.clientSideRate;

      audio.onended = () => {
        if (controller.signal.aborted) return;
        onEnded();
      };
      audio.onerror = () => {
        if (controller.signal.aborted) return;
        onFallbackActivated(
          "Không thể phát luồng MP3, chuyển sang giọng đọc dự phòng của trình duyệt."
        );
        this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
      };

      // Clean, jank-free handoff: reuse decoded buffer if replaying the same URL
      if (audio.src === objectUrl) {
        audio.currentTime = 0;
      } else {
        audio.src = objectUrl;
      }
      this.applyPlaybackRate(settings.voiceId, settings.rate, fetched.clientSideRate);
      await audio.play();
      if (controller.signal.aborted) return;
      // Re-apply after play() in case browser reset playbackRate during src transition
      this.applyPlaybackRate(settings.voiceId, settings.rate, fetched.clientSideRate);
      this.isUnlocked = true;
      this.setPlaybackState("playing");
      onPlaying?.();
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        return;
      }
      if (isNotAllowedError(err)) {
        this.isUnlocked = false;
        this.isPlayingState = false;
        this.setPlaybackState("paused");
        const clientSideRate =
          this.activeClientSideRate ?? isClientSideRateVoiceId(settings.voiceId);
        this.scheduleAutoplayRetry(audio, controller, settings, clientSideRate, onPlaying);
        onAutoplayBlocked?.();
        return;
      }
      const reason = err instanceof Error ? err.message : "Lỗi kết nối TTS";
      onFallbackActivated(
        `Giọng Neural tạm gián đoạn (${reason}). Đã chuyển sang giọng đọc trình duyệt; trên iOS nên bật giữ sáng màn hình.`
      );
      this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
    }
  }

  private playWithWebSpeech(
    text: string,
    settings: TTSSettings,
    onPlaying: (() => void) | undefined,
    onEnded: () => void,
    onError: (message: string) => void
  ): void {
    this.setPlaybackState("playing");
    this.stopSpeechFn = webSpeechFallbackAdapter.speak(text, settings, {
      onStart: () => onPlaying?.(),
      onEnd: () => onEnded(),
      onError: (err) => onError(err.message),
    });
    // Ensure UI leaves loading state immediately on Safari where onstart can lag
    onPlaying?.();
  }

  pause(): void {
    this.clearPendingAutoplayRetry();
    this.isPlayingState = false;
    if (this.pcmPlayer.isActive() && !this.pcmPlayer.isPaused()) {
      void this.pcmPlayer.pause();
      this.setPlaybackState("paused");
      void this.releaseWakeLock();
      return;
    }
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
    if (this.stopSpeechFn) {
      this.stopSpeechFn();
      this.stopSpeechFn = null;
    }
    const audio = this.audioEl;
    if (audio && !audio.paused) {
      try {
        audio.pause();
      } catch {
        // ignore
      }
    }
    this.setPlaybackState("paused");
    void this.releaseWakeLock();
  }

  cancelCurrentPlayback(): void {
    this.clearPendingAutoplayRetry();
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
    if (this.pcmPlayer.isActive()) {
      this.pcmPlayer.stop();
    }
    this.activeStreamCacheKey = null;
    this.stopPreviewInternal();
    if (this.stopSpeechFn) {
      this.stopSpeechFn();
      this.stopSpeechFn = null;
    }
    const audio = this.audioEl;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      if (!audio.paused) {
        try {
          audio.pause();
        } catch {
          // ignore
        }
      }
    }
  }

  stop(): void {
    this.isPlayingState = false;
    this.cancelCurrentPlayback();
    this.clearPrefetchCache();
    this.activeCacheKey = null;
    this.clearBlobLruCache(false);
    this.revokePreviousUrl(undefined);
    this.setVolumeFactor(1);
    this.setPlaybackState("none");
    void this.releaseWakeLock();
  }

  // -------------------------------------------------------------------------
  // Media Session API (Lock Screen & Dynamic Island)
  // -------------------------------------------------------------------------

  private async resolvePngArtwork(coverUrl?: string): Promise<string> {
    if (!coverUrl) return DEFAULT_FALLBACK_ICON;
    const cached = this.artworkCache.get(coverUrl);
    if (cached) return cached;

    // Non-SVG URLs (PNG/JPEG/WebP) can be used directly
    const isSvg =
      coverUrl.startsWith("data:image/svg+xml") || coverUrl.toLowerCase().endsWith(".svg");
    if (!isSvg) {
      return coverUrl;
    }

    if (typeof document === "undefined") {
      return DEFAULT_FALLBACK_ICON;
    }

    try {
      const pngUrl = await new Promise<string>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = 512;
            canvas.height = 512;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              reject(new Error("No 2D context"));
              return;
            }
            ctx.drawImage(img, 0, 0, 512, 512);
            resolve(canvas.toDataURL("image/png"));
          } catch (e) {
            reject(e);
          }
        };
        img.onerror = () => reject(new Error("SVG load failed"));
        img.src = coverUrl;
      });
      this.artworkCache.set(coverUrl, pngUrl);
      return pngUrl;
    } catch {
      return DEFAULT_FALLBACK_ICON;
    }
  }

  async updateMediaSessionMetadata(input: MediaSessionMetadataInput): Promise<void> {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }

    const artworkSrc = await this.resolvePngArtwork(input.coverUrl);

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: input.title,
        artist: input.artist,
        album: input.album ?? "Mặc Thanh",
        artwork: [
          {
            src: artworkSrc,
            sizes: "512x512",
            type: "image/png",
          },
        ],
      });
    } catch {
      // Ignore browsers that reject MediaMetadata construction
    }
  }

  registerMediaSessionHandlers(handlers: MediaSessionHandlers): void {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }

    const setHandler = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch {
        // Unsupported action on this browser
      }
    };

    setHandler("play", () => handlers.onPlay());
    setHandler("pause", () => handlers.onPause());
    setHandler("previoustrack", handlers.onPrevChapter ? () => handlers.onPrevChapter?.() : null);
    setHandler("nexttrack", handlers.onNextChapter ? () => handlers.onNextChapter?.() : null);
    setHandler(
      "seekbackward",
      handlers.onPrevParagraph ? () => handlers.onPrevParagraph?.() : null
    );
    setHandler("seekforward", handlers.onNextParagraph ? () => handlers.onNextParagraph?.() : null);
  }

  setPlaybackState(state: MediaSessionPlaybackState): void {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }
    try {
      navigator.mediaSession.playbackState = state;
    } catch {
      // ignore
    }
  }

  // -------------------------------------------------------------------------
  // Screen Wake Lock API
  // -------------------------------------------------------------------------

  async setKeepAwake(enabled: boolean): Promise<void> {
    this.keepAwakeEnabled = enabled;
    if (enabled && this.isPlayingState) {
      await this.acquireWakeLock();
    } else if (!enabled) {
      await this.releaseWakeLock();
    }
  }

  async acquireWakeLock(): Promise<void> {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator) || this.wakeLockSentinel) {
      return;
    }
    try {
      this.wakeLockSentinel = await navigator.wakeLock.request("screen");
      this.wakeLockSentinel.addEventListener("release", () => {
        this.wakeLockSentinel = null;
      });
    } catch {
      // Wake Lock may be denied by battery saver or unsupported iOS state
      this.wakeLockSentinel = null;
    }
  }

  async releaseWakeLock(): Promise<void> {
    if (!this.wakeLockSentinel) return;
    try {
      await this.wakeLockSentinel.release();
    } catch {
      // ignore
    } finally {
      this.wakeLockSentinel = null;
    }
  }
}

export const audioEngine = new AudioEngine();
