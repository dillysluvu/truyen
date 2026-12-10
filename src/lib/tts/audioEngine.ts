import {
  VIETNAMESE_NEURAL_VOICES,
  type TTSSentence,
  type TTSSettings,
} from "@/types/novel";
import {
  edgeTTSAdapter,
  getTTSAdapter,
  webSpeechFallbackAdapter,
} from "./adapters";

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
const BLOB_LRU_MAX_ENTRIES = 12;

function isGeminiVoiceId(voiceId: string): boolean {
  return (
    VIETNAMESE_NEURAL_VOICES.find((v) => v.id === voiceId)?.engine === "gemini"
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
}

interface PrefetchEntry {
  url: string;
  fellBackFromPro: boolean;
  promise: Promise<CachedAudioEntry>;
  controller: AbortController;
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
  private currentAbort: AbortController | null = null;
  private stopSpeechFn: (() => void) | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private keepAwakeEnabled = false;
  private isPlayingState = false;
  private artworkCache = new Map<string, string>();
  private visibilityListenerBound = false;
  private geminiApiKey = "";

  setGeminiApiKey(key?: string): void {
    this.geminiApiKey = (key ?? "").trim();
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

  private ensureVisibilityListener(): void {
    if (
      this.visibilityListenerBound ||
      typeof document === "undefined"
    ) {
      return;
    }
    this.visibilityListenerBound = true;
    document.addEventListener("visibilitychange", () => {
      if (
        document.visibilityState === "visible" &&
        this.isPlayingState &&
        this.keepAwakeEnabled
      ) {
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
    if (!audio || this.isUnlocked) return;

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
   * Giọng Gemini không chỉnh tốc độ phía server, nên dùng playbackRate của
   * thẻ <audio> duy nhất (giữ nguyên cao độ). Giọng Edge đã áp tốc độ ở server.
   */
  applyPlaybackRate(voiceId: string, rate: number): void {
    const audio = this.audioEl;
    if (!audio) return;
    const isGemini = isGeminiVoiceId(voiceId);
    const effective = isGemini ? Math.max(0.5, Math.min(2.5, rate)) : 1;
    try {
      audio.defaultPlaybackRate = effective;
      audio.playbackRate = effective;
      (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    } catch {
      // ignore unsupported playbackRate
    }
  }

  setVolumeFactor(factor: number): void {
    const audio = this.audioEl;
    if (!audio) return;
    const clamped = Math.max(0, Math.min(1, factor));
    try {
      // iOS Safari makes audio.volume read-only; ignore errors silently
      audio.volume = clamped;
    } catch {
      // Ignore read-only volume on iOS
    }
  }

  private buildCacheKey(sentence: TTSSentence, settings: TTSSettings): string {
    const isGemini = isGeminiVoiceId(settings.voiceId);
    const tuning = isGemini
      ? `gem|${settings.narrationStyle ?? "natural"}`
      : `${settings.rate.toFixed(2)}|${settings.pitch}`;
    return `${settings.provider}|${settings.voiceId}|${tuning}|${sentence.globalIndex}|${sentence.text}`;
  }

  private async fetchSentenceObjectUrl(
    sentence: TTSSentence,
    settings: TTSSettings,
    signal: AbortSignal
  ): Promise<{ url: string; fellBackFromPro: boolean }> {
    const useEdge =
      settings.provider === "web-speech" || settings.provider === "edge-tts";
    let fellBackFromPro = false;
    const blob = useEdge
      ? await edgeTTSAdapter.synthesizeToBlob(sentence.text, settings, signal, {
          geminiApiKey: this.geminiApiKey,
          onResponseHeaders: (headers) => {
            fellBackFromPro = headers.get("x-tts-fallback") === "edge-tts";
          },
        })
      : await getTTSAdapter(settings.provider).synthesizeToBlob(
          sentence.text,
          settings,
          signal
        );
    return { url: URL.createObjectURL(blob), fellBackFromPro };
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
   * Prefetches the next 1-2 sentences into Blob ObjectURLs to prevent gaps
   * and keep iOS background playback alive between sentences.
   */
  prefetchUpcoming(
    sentences: TTSSentence[],
    currentIndex: number,
    settings: TTSSettings
  ): void {
    if (
      typeof navigator !== "undefined" &&
      navigator.onLine === false
    ) {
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
        controller,
        promise: this.fetchSentenceObjectUrl(
          sentence,
          settings,
          controller.signal
        ).then((res) => {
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

  clearPrefetchCache(): void {
    for (const [, entry] of this.prefetchCache) {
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
    }
    this.prefetchCache.clear();
    this.clearBlobLruCache(true);
    this.activeCacheKey = null;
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
    onFallbackActivated: (notice: string) => void;
    onProFallback?: (fellBack: boolean) => void;
    onError: (message: string) => void;
  }): Promise<void> {
    const {
      sentence,
      settings,
      forceFallback = false,
      onPlaying,
      onEnded,
      onFallbackActivated,
      onProFallback,
      onError,
    } = params;

    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;

    const audio = this.audioEl;
    const key = this.buildCacheKey(sentence, settings);

    // Fast path: resume the exact paused sentence in-place without refetching or re-decoding
    if (
      audio &&
      !forceFallback &&
      !isOffline &&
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

    if (forceFallback || isOffline || settings.provider === "web-speech") {
      const notice = isOffline
        ? "Đang ngoại tuyến: tự động chuyển sang giọng đọc trình duyệt (Web Speech)."
        : "Đang dùng giọng đọc dự phòng của trình duyệt (Web Speech). Trên iOS, giữ màn hình sáng để đọc liên tục.";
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

    try {
      let fetched: CachedAudioEntry;

      const lruHit = this.getCachedBlob(key);
      if (lruHit) {
        fetched = lruHit;
      } else {
        const inflight = this.prefetchCache.get(key);
        if (inflight) {
          fetched = await inflight.promise;
          if (!inflight.controller.signal.aborted && fetched.url) {
            this.putCachedBlob(key, fetched);
          }
        } else {
          fetched = await this.fetchSentenceObjectUrl(
            sentence,
            settings,
            controller.signal
          );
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
      this.revokePreviousUrl(objectUrl);
      this.activeCacheKey = key;
      this.activeFellBackFromPro = fetched.fellBackFromPro;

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
      this.applyPlaybackRate(settings.voiceId, settings.rate);
      await audio.play();
      if (controller.signal.aborted) return;
      // Re-apply after play() in case browser reset playbackRate during src transition
      this.applyPlaybackRate(settings.voiceId, settings.rate);
      this.isUnlocked = true;
      this.setPlaybackState("playing");
      onPlaying?.();
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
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
    this.isPlayingState = false;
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
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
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
      coverUrl.startsWith("data:image/svg+xml") ||
      coverUrl.toLowerCase().endsWith(".svg");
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

  async updateMediaSessionMetadata(
    input: MediaSessionMetadataInput
  ): Promise<void> {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }

    const artworkSrc = await this.resolvePngArtwork(input.coverUrl);

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: input.title,
        artist: input.artist,
        album: input.album ?? "Truyện Âm",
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

    const setHandler = (
      action: MediaSessionAction,
      fn: MediaSessionActionHandler | null
    ) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch {
        // Unsupported action on this browser
      }
    };

    setHandler("play", () => handlers.onPlay());
    setHandler("pause", () => handlers.onPause());
    setHandler(
      "previoustrack",
      handlers.onPrevChapter ? () => handlers.onPrevChapter?.() : null
    );
    setHandler(
      "nexttrack",
      handlers.onNextChapter ? () => handlers.onNextChapter?.() : null
    );
    setHandler(
      "seekbackward",
      handlers.onPrevParagraph ? () => handlers.onPrevParagraph?.() : null
    );
    setHandler(
      "seekforward",
      handlers.onNextParagraph ? () => handlers.onNextParagraph?.() : null
    );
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
    if (
      typeof navigator === "undefined" ||
      !("wakeLock" in navigator) ||
      this.wakeLockSentinel
    ) {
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
