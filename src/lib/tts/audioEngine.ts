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

interface PrefetchEntry {
  url: string;
  fellBackFromPro: boolean;
  promise: Promise<{ url: string; fellBackFromPro: boolean }>;
  controller: AbortController;
}

/**
 * Singleton-style engine managing the single persistent <audio playsInline>
 * element, blob prefetching, URL revocation, Media Session API, and Wake Lock.
 */
export class AudioEngine {
  private audioEl: HTMLAudioElement | null = null;
  private isUnlocked = false;
  private prefetchCache = new Map<string, PrefetchEntry>();
  private activeObjectUrl: string | null = null;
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
      if (this.prefetchCache.has(key)) continue;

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
          entry.url = res.url;
          entry.fellBackFromPro = res.fellBackFromPro;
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
      if (entry.url) {
        try {
          URL.revokeObjectURL(entry.url);
        } catch {
          // ignore
        }
      }
    }
    this.prefetchCache.clear();
  }

  private revokePreviousUrl(nextUrl?: string): void {
    if (this.activeObjectUrl && this.activeObjectUrl !== nextUrl) {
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

    this.cancelCurrentPlayback();
    this.isPlayingState = true;

    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;

    if (forceFallback || isOffline || settings.provider === "web-speech") {
      const notice = isOffline
        ? "Đang ngoại tuyến: tự động chuyển sang giọng đọc trình duyệt (Web Speech)."
        : "Đang dùng giọng đọc dự phòng của trình duyệt (Web Speech). Trên iOS, giữ màn hình sáng để đọc liên tục.";
      onFallbackActivated(notice);
      this.playWithWebSpeech(sentence.text, settings, onPlaying, onEnded, onError);
      return;
    }

    const audio = this.audioEl;
    if (!audio) {
      onError("Không tìm thấy phần tử phát âm thanh.");
      return;
    }

    const controller = new AbortController();
    this.currentAbort = controller;

    try {
      const key = this.buildCacheKey(sentence, settings);
      let fetched: { url: string; fellBackFromPro: boolean };

      const cached = this.prefetchCache.get(key);
      if (cached) {
        this.prefetchCache.delete(key);
        fetched = await cached.promise;
      } else {
        fetched = await this.fetchSentenceObjectUrl(
          sentence,
          settings,
          controller.signal
        );
      }

      const objectUrl = fetched.url;

      if (controller.signal.aborted) {
        URL.revokeObjectURL(objectUrl);
        return;
      }

      onProFallback?.(fetched.fellBackFromPro);
      this.revokePreviousUrl(objectUrl);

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

      audio.src = objectUrl;
      this.applyPlaybackRate(settings.voiceId, settings.rate);
      await audio.play();
      this.isUnlocked = true;
      this.setPlaybackState("playing");
      onPlaying?.();
    } catch (err) {
      if (controller.signal.aborted) return;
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
