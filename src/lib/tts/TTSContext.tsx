"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_TTS_SETTINGS,
  VIETNAMESE_NEURAL_VOICES,
  type Chapter,
  type Novel,
  type ReaderSettings,
  type SleepTimerState,
  type TTSSentence,
  type TTSSettings,
} from "@/types/novel";
import { getSettings, saveSettings } from "@/lib/db/database";
import {
  groupSentencesForProTTS,
  groupSentencesForTTS,
  splitVietnameseSentences,
} from "./sentenceSplitter";
import {
  createInitialSleepTimer,
  shouldStopOnChapterEnd,
  startDurationTimer,
  startEndOfChapterTimer,
  tickSleepTimer,
} from "./sleepTimer";
import { audioEngine } from "./audioEngine";
import { edgeTTSAdapter, webSpeechFallbackAdapter } from "./adapters";

export type ChapterChangeRequester = (
  nextIndex: number
) => Promise<Chapter | null>;

export interface TTSContextValue {
  // State
  isPlaying: boolean;
  isLoading: boolean;
  isActive: boolean;
  isFallbackMode: boolean;
  isProFallback: boolean;
  fallbackNotice: string | null;
  error: string | null;
  activeNovel: Novel | null;
  activeChapter: Chapter | null;
  sentences: TTSSentence[];
  currentSentenceIndex: number;
  currentParagraphIndex: number;
  settings: TTSSettings;
  sleepTimer: SleepTimerState;
  isExpanded: boolean;

  // Actions
  loadChapterForTTS: (
    novel: Novel,
    chapter: Chapter,
    onRequestChapterChange?: ChapterChangeRequester
  ) => void;
  playFromParagraph: (paragraphIndex?: number) => Promise<void>;
  togglePlay: () => Promise<void>;
  pause: () => void;
  stop: () => void;
  nextSentence: () => Promise<void>;
  prevSentence: () => Promise<void>;
  jumpToParagraph: (paragraphIndex: number) => Promise<void>;
  nextChapter: () => Promise<void>;
  prevChapter: () => Promise<void>;
  updateSettings: (partial: Partial<TTSSettings>) => Promise<void>;
  setSleepTimerDuration: (minutes: number) => void;
  setSleepTimerEndOfChapter: () => void;
  cancelSleepTimer: () => void;
  setExpanded: (expanded: boolean) => void;
  previewVoice: (voiceId: string, rate?: number, pitch?: number) => Promise<void>;
}

function isGeminiVoice(voiceId: string): boolean {
  return (
    VIETNAMESE_NEURAL_VOICES.find((v) => v.id === voiceId)?.engine === "gemini"
  );
}

function buildChunksForChapter(chapter: Chapter, voiceId: string): TTSSentence[] {
  const base = splitVietnameseSentences(chapter.paragraphs);
  return isGeminiVoice(voiceId)
    ? groupSentencesForProTTS(base, 900)
    : groupSentencesForTTS(base, 260);
}

function findChunkIndexForParagraph(
  list: TTSSentence[],
  paragraphIndex: number
): number {
  if (list.length === 0) return 0;
  // Prefer exact or enclosing chunk (last chunk whose starting paragraphIndex <= target)
  let enclosingIdx = -1;
  for (let i = 0; i < list.length; i++) {
    if (list[i].paragraphIndex <= paragraphIndex) {
      enclosingIdx = i;
    } else {
      break;
    }
  }
  if (enclosingIdx >= 0) return enclosingIdx;
  const nextIdx = list.findIndex((s) => s.paragraphIndex >= paragraphIndex);
  return nextIdx >= 0 ? nextIdx : 0;
}

export type TTSCoreContextValue = Omit<TTSContextValue, "sleepTimer">;

export interface TTSReaderStateValue {
  isActive: boolean;
  activeChapterId: string | null;
  currentSentenceIndex: number;
  sentenceCount: number;
  currentParagraphIndex: number;
  autoScroll: boolean;
  loadChapterForTTS: TTSContextValue["loadChapterForTTS"];
  playFromParagraph: TTSContextValue["playFromParagraph"];
  togglePlay: TTSContextValue["togglePlay"];
}

export interface TTSReaderControlsValue {
  isActive: boolean;
  loadChapterForTTS: TTSContextValue["loadChapterForTTS"];
  playFromParagraph: TTSContextValue["playFromParagraph"];
  togglePlay: TTSContextValue["togglePlay"];
}

const TTSCoreContext = createContext<TTSCoreContextValue | null>(null);
const TTSSleepTimerContext = createContext<SleepTimerState | null>(null);
const TTSReaderStateContext = createContext<TTSReaderStateValue | null>(null);
const TTSReaderControlsContext = createContext<TTSReaderControlsValue | null>(null);

export function TTSProvider({ children }: { children: React.ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isActive, setIsActive] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);
  const [isProFallback, setIsProFallback] = useState(false);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [activeNovel, setActiveNovel] = useState<Novel | null>(null);
  const [activeChapter, setActiveChapter] = useState<Chapter | null>(null);
  const [sentences, setSentences] = useState<TTSSentence[]>([]);
  const [currentSentenceIndex, setCurrentSentenceIndex] = useState(0);
  const [settings, setSettings] = useState<TTSSettings>(DEFAULT_TTS_SETTINGS);
  const [sleepTimer, setSleepTimer] = useState<SleepTimerState>(() =>
    createInitialSleepTimer()
  );
  const [isExpanded, setExpanded] = useState(false);

  // Refs for synchronous access inside audio callbacks without stale closures
  const chapterChangeRef = useRef<ChapterChangeRequester | null>(null);
  const sentencesRef = useRef<TTSSentence[]>([]);
  const sentenceIndexRef = useRef(0);
  const settingsRef = useRef<TTSSettings>(DEFAULT_TTS_SETTINGS);
  const activeNovelRef = useRef<Novel | null>(null);
  const activeChapterRef = useRef<Chapter | null>(null);
  const sleepTimerRef = useRef<SleepTimerState>(sleepTimer);
  const isPlayingRef = useRef(false);
  const isFallbackRef = useRef(false);
  const playSentenceAtIndexRef = useRef<(idx: number) => Promise<void>>(
    async () => {}
  );

  useEffect(() => {
    sentencesRef.current = sentences;
    sentenceIndexRef.current = currentSentenceIndex;
    settingsRef.current = settings;
    activeNovelRef.current = activeNovel;
    activeChapterRef.current = activeChapter;
    sleepTimerRef.current = sleepTimer;
    isPlayingRef.current = isPlaying;
    isFallbackRef.current = isFallbackMode;
  }, [
    sentences,
    currentSentenceIndex,
    settings,
    activeNovel,
    activeChapter,
    sleepTimer,
    isPlaying,
    isFallbackMode,
  ]);

  const currentParagraphIndex = useMemo(() => {
    const s = sentences[currentSentenceIndex];
    return s ? s.paragraphIndex : 0;
  }, [sentences, currentSentenceIndex]);

  // Attach persistent <audio> element once on mount
  useEffect(() => {
    audioEngine.attachAudioElement(audioRef.current);
    return () => {
      audioEngine.stop();
    };
  }, []);

  const geminiApiKeyRef = useRef<string>("");

  // Load persisted TTS settings & optional Gemini key from IndexedDB
  useEffect(() => {
    let mounted = true;
    getSettings()
      .then((readerSettings) => {
        if (!mounted || !readerSettings) return;
        geminiApiKeyRef.current = readerSettings.geminiApiKey ?? "";
        audioEngine.setGeminiApiKey(geminiApiKeyRef.current);
        if (readerSettings.tts) {
          setSettings(readerSettings.tts);
          void audioEngine.setKeepAwake(readerSettings.tts.keepAwake);
        }
      })
      .catch(() => {
        // Use defaults if DB unavailable
      });

    const onSettingsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<ReaderSettings>).detail;
      if (!detail) return;
      geminiApiKeyRef.current = detail.geminiApiKey ?? "";
      audioEngine.setGeminiApiKey(geminiApiKeyRef.current);
      if (detail.tts) {
        setSettings(detail.tts);
      }
    };

    window.addEventListener("truyenam:settings-updated", onSettingsUpdated);
    return () => {
      mounted = false;
      window.removeEventListener("truyenam:settings-updated", onSettingsUpdated);
    };
  }, []);

  // Sync Media Session metadata whenever active novel/chapter changes
  useEffect(() => {
    if (!activeNovel || !activeChapter) return;
    void audioEngine.updateMediaSessionMetadata({
      title: activeChapter.title,
      artist: activeNovel.author || "Truyện Âm",
      album: activeNovel.title,
      coverUrl: activeNovel.coverUrl,
    });
  }, [activeNovel, activeChapter]);

  const stop = useCallback(() => {
    audioEngine.stop();
    setIsPlaying(false);
    setIsLoading(false);
    setIsActive(false);
    setExpanded(false);
    setSleepTimer(createInitialSleepTimer());
  }, []);

  const pause = useCallback(() => {
    audioEngine.pause();
    setIsPlaying(false);
    setIsLoading(false);
  }, []);

  // Sleep Timer 1-second tick interval
  useEffect(() => {
    if (sleepTimer.mode !== "duration") return;

    const timer = window.setInterval(() => {
      const { state: nextState, shouldStop } = tickSleepTimer(
        sleepTimerRef.current,
        Date.now()
      );
      setSleepTimer(nextState);
      audioEngine.setVolumeFactor(nextState.volumeFactor);

      if (shouldStop) {
        audioEngine.pause();
        audioEngine.setVolumeFactor(1);
        setIsPlaying(false);
        setIsLoading(false);
      }
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [sleepTimer.mode]);

  const loadChapterState = useCallback(
    (novel: Novel, chapter: Chapter, voiceId?: string): TTSSentence[] => {
      const nextSentences = buildChunksForChapter(
        chapter,
        voiceId ?? settingsRef.current.voiceId
      );
      setActiveNovel(novel);
      setActiveChapter(chapter);
      setSentences(nextSentences);
      setCurrentSentenceIndex(0);
      setError(null);
      sentencesRef.current = nextSentences;
      sentenceIndexRef.current = 0;
      activeNovelRef.current = novel;
      activeChapterRef.current = chapter;
      return nextSentences;
    },
    []
  );

  const handleChapterFinished = useCallback(async () => {
    if (shouldStopOnChapterEnd(sleepTimerRef.current)) {
      audioEngine.pause();
      setIsPlaying(false);
      setIsLoading(false);
      setSleepTimer(createInitialSleepTimer());
      return;
    }

    const currentChapter = activeChapterRef.current;
    const currentNovel = activeNovelRef.current;
    const requester = chapterChangeRef.current;

    if (
      settingsRef.current.autoAdvanceChapter &&
      requester &&
      currentChapter &&
      currentNovel
    ) {
      setIsLoading(true);
      try {
        const nextChap = await requester(currentChapter.index + 1);
        if (nextChap) {
          audioEngine.clearPrefetchCache();
          const nextSentences = loadChapterState(currentNovel, nextChap);
          if (nextSentences.length > 0) {
            await playSentenceAtIndexRef.current(0);
            return;
          }
        }
      } catch {
        // Fall through to clean stop if next chapter cannot be loaded
      }
    }

    audioEngine.pause();
    setIsPlaying(false);
    setIsLoading(false);
  }, [loadChapterState]);

  const playSentenceAtIndex = useCallback(
    async (idx: number) => {
      const list = sentencesRef.current;
      if (list.length === 0) {
        setError("Chương này không có nội dung văn bản để đọc.");
        setIsPlaying(false);
        setIsLoading(false);
        return;
      }

      if (idx < 0) idx = 0;
      if (idx >= list.length) {
        await handleChapterFinished();
        return;
      }

      const sentence = list[idx];
      sentenceIndexRef.current = idx;
      setCurrentSentenceIndex(idx);
      setIsActive(true);
      const hasReady =
        !isFallbackRef.current &&
        audioEngine.hasReadyAudio(sentence, settingsRef.current);
      if (!hasReady) {
        setIsLoading(true);
      }
      setError(null);

      if (settingsRef.current.keepAwake) {
        void audioEngine.setKeepAwake(true);
      }

      const isPro = isGeminiVoice(settingsRef.current.voiceId);

      // Edge TTS prefetches immediately; Gemini Pro waits until current chunk starts playing to avoid parallel 429 bursts
      if (!isFallbackRef.current && !isPro) {
        audioEngine.prefetchUpcoming(list, idx, settingsRef.current);
      }

      await audioEngine.playSentence({
        sentence,
        settings: settingsRef.current,
        forceFallback: isFallbackRef.current,
        onPlaying: () => {
          setIsLoading(false);
          setIsPlaying(true);
          if (!isFallbackRef.current && isPro) {
            audioEngine.prefetchUpcoming(list, idx, settingsRef.current);
          }
        },
        onEnded: () => {
          const nextIdx = sentenceIndexRef.current + 1;
          void playSentenceAtIndexRef.current(nextIdx);
        },
        onFallbackActivated: (notice) => {
          setIsFallbackMode(true);
          isFallbackRef.current = true;
          setFallbackNotice(notice);
        },
        onProFallback: (fellBack) => {
          setIsProFallback(fellBack);
        },
        onError: (msg) => {
          setError(msg);
          setIsLoading(false);
          setIsPlaying(false);
        },
      });
    },
    [handleChapterFinished]
  );

  useEffect(() => {
    playSentenceAtIndexRef.current = playSentenceAtIndex;
  }, [playSentenceAtIndex]);

  const loadChapterForTTS = useCallback(
    (
      novel: Novel,
      chapter: Chapter,
      onRequestChapterChange?: ChapterChangeRequester
    ) => {
      if (onRequestChapterChange) {
        chapterChangeRef.current = onRequestChapterChange;
      }
      const isSameChapter =
        activeNovelRef.current?.id === novel.id &&
        activeChapterRef.current?.id === chapter.id;
      if (isSameChapter && sentencesRef.current.length > 0) {
        return;
      }
      audioEngine.clearPrefetchCache();
      loadChapterState(novel, chapter);
    },
    [loadChapterState]
  );

  const playFromParagraph = useCallback(
    async (paragraphIndex = 0) => {
      // Synchronously unlock iOS WebKit audio session inside user tap gesture
      audioEngine.unlockAudioSession();
      setIsFallbackMode(false);
      isFallbackRef.current = false;
      setFallbackNotice(null);

      const list = sentencesRef.current;
      if (list.length === 0) return;

      const targetIdx = findChunkIndexForParagraph(list, paragraphIndex);
      await playSentenceAtIndex(targetIdx);
    },
    [playSentenceAtIndex]
  );

  const togglePlay = useCallback(async () => {
    if (isPlayingRef.current) {
      pause();
      return;
    }
    audioEngine.unlockAudioSession();
    await playSentenceAtIndex(sentenceIndexRef.current);
  }, [pause, playSentenceAtIndex]);

  const nextSentence = useCallback(async () => {
    audioEngine.unlockAudioSession();
    await playSentenceAtIndex(sentenceIndexRef.current + 1);
  }, [playSentenceAtIndex]);

  const prevSentence = useCallback(async () => {
    audioEngine.unlockAudioSession();
    await playSentenceAtIndex(Math.max(0, sentenceIndexRef.current - 1));
  }, [playSentenceAtIndex]);

  const jumpToParagraph = useCallback(
    async (paragraphIndex: number) => {
      audioEngine.unlockAudioSession();
      const list = sentencesRef.current;
      if (list.length === 0) return;
      const targetIdx = findChunkIndexForParagraph(list, paragraphIndex);
      await playSentenceAtIndex(targetIdx);
    },
    [playSentenceAtIndex]
  );

  const switchChapter = useCallback(
    async (delta: -1 | 1) => {
      const currentChapter = activeChapterRef.current;
      const currentNovel = activeNovelRef.current;
      const requester = chapterChangeRef.current;
      if (!currentChapter || !currentNovel || !requester) return;

      const targetIndex = currentChapter.index + delta;
      if (targetIndex < 1) return;

      audioEngine.unlockAudioSession();
      setIsLoading(true);
      try {
        const nextChap = await requester(targetIndex);
        if (!nextChap) {
          setIsLoading(false);
          return;
        }
        audioEngine.clearPrefetchCache();
        loadChapterState(currentNovel, nextChap);
        await playSentenceAtIndex(0);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Không thể chuyển chương."
        );
        setIsLoading(false);
      }
    },
    [loadChapterState, playSentenceAtIndex]
  );

  const nextChapter = useCallback(() => switchChapter(1), [switchChapter]);
  const prevChapter = useCallback(() => switchChapter(-1), [switchChapter]);

  // Register Media Session lock-screen & headphone handlers
  useEffect(() => {
    audioEngine.registerMediaSessionHandlers({
      onPlay: () => {
        void togglePlay();
      },
      onPause: () => {
        pause();
      },
      onPrevChapter: () => {
        void prevChapter();
      },
      onNextChapter: () => {
        void nextChapter();
      },
      onPrevParagraph: () => {
        const curPara =
          sentencesRef.current[sentenceIndexRef.current]?.paragraphIndex ?? 0;
        void jumpToParagraph(Math.max(0, curPara - 1));
      },
      onNextParagraph: () => {
        const curPara =
          sentencesRef.current[sentenceIndexRef.current]?.paragraphIndex ?? 0;
        void jumpToParagraph(curPara + 1);
      },
    });
  }, [
    togglePlay,
    pause,
    prevChapter,
    nextChapter,
    jumpToParagraph,
  ]);

  const updateSettings = useCallback(
    async (partial: Partial<TTSSettings>) => {
      const prev = settingsRef.current;
      const prevVoiceId = prev.voiceId;
      const prevPara =
        sentencesRef.current[sentenceIndexRef.current]?.paragraphIndex ?? 0;
      const merged: TTSSettings = { ...prev, ...partial };
      settingsRef.current = merged;
      setSettings(merged);

      const isGeminiAfter = isGeminiVoice(merged.voiceId);
      const synthesisChanged =
        (partial.provider !== undefined && partial.provider !== prev.provider) ||
        (partial.voiceId !== undefined && partial.voiceId !== prev.voiceId) ||
        (partial.narrationStyle !== undefined &&
          partial.narrationStyle !== prev.narrationStyle) ||
        (!isGeminiAfter &&
          ((partial.rate !== undefined && partial.rate !== prev.rate) ||
            (partial.pitch !== undefined && partial.pitch !== prev.pitch)));

      if (synthesisChanged) {
        audioEngine.clearPrefetchCache();
      } else if (isGeminiAfter && partial.rate !== undefined && partial.rate !== prev.rate) {
        // Gemini adjusts playbackRate client-side on <audio>: instant 0ms update with no refetch
        audioEngine.applyPlaybackRate(merged.voiceId, merged.rate);
      }

      if (partial.keepAwake !== undefined) {
        void audioEngine.setKeepAwake(partial.keepAwake);
      }

      // Reset fallback mode if user explicitly switches provider or voice
      if (
        (partial.provider && partial.provider !== "web-speech") ||
        (partial.voiceId && partial.voiceId !== prevVoiceId)
      ) {
        setIsFallbackMode(false);
        isFallbackRef.current = false;
        setFallbackNotice(null);
      }

      // Re-chunk active chapter if switching between Gemini and Edge voice chunk sizes
      if (
        activeChapterRef.current &&
        isGeminiVoice(prevVoiceId) !== isGeminiAfter
      ) {
        const rechunked = buildChunksForChapter(
          activeChapterRef.current,
          merged.voiceId
        );
        const mappedIdx = findChunkIndexForParagraph(rechunked, prevPara);
        sentencesRef.current = rechunked;
        sentenceIndexRef.current = mappedIdx;
        setSentences(rechunked);
        setCurrentSentenceIndex(mappedIdx);
      }

      try {
        await saveSettings({ tts: merged });
      } catch {
        // Ignore DB persistence errors
      }

      // Only re-synthesize current chunk when audio output parameters changed
      if (synthesisChanged && isPlayingRef.current) {
        await playSentenceAtIndex(sentenceIndexRef.current);
      }
    },
    [playSentenceAtIndex]
  );

  const setSleepTimerDuration = useCallback((minutes: number) => {
    audioEngine.setVolumeFactor(1);
    setSleepTimer(startDurationTimer(minutes));
  }, []);

  const setSleepTimerEndOfChapter = useCallback(() => {
    audioEngine.setVolumeFactor(1);
    setSleepTimer(startEndOfChapterTimer());
  }, []);

  const cancelSleepTimer = useCallback(() => {
    audioEngine.setVolumeFactor(1);
    setSleepTimer(createInitialSleepTimer());
  }, []);

  const previewVoice = useCallback(
    async (voiceId: string, rate?: number, pitch?: number) => {
      audioEngine.unlockAudioSession();
      const previewSettings: TTSSettings = {
        ...settingsRef.current,
        voiceId,
        rate: rate ?? settingsRef.current.rate,
        pitch: pitch ?? settingsRef.current.pitch,
      };
      const sampleText =
        "Gió đêm thổi nhẹ qua mái hiên, ánh trăng bạc trải dài trên con đường đá cổ kính.";

      try {
        const blob = await edgeTTSAdapter.synthesizeToBlob(
          sampleText,
          previewSettings,
          undefined,
          { geminiApiKey: geminiApiKeyRef.current }
        );
        const url = URL.createObjectURL(blob);
        const audio = audioEngine.getAudioElement();
        if (audio) {
          audioEngine.pause();
          setIsPlaying(false);
          audio.onended = () => {
            URL.revokeObjectURL(url);
          };
          audio.src = url;
          audioEngine.applyPlaybackRate(previewSettings.voiceId, previewSettings.rate);
          await audio.play();
        } else {
          URL.revokeObjectURL(url);
        }
      } catch {
        webSpeechFallbackAdapter.speak(sampleText, previewSettings);
      }
    },
    []
  );

  const coreValue = useMemo<TTSCoreContextValue>(
    () => ({
      isPlaying,
      isLoading,
      isActive,
      isFallbackMode,
      isProFallback,
      fallbackNotice,
      error,
      activeNovel,
      activeChapter,
      sentences,
      currentSentenceIndex,
      currentParagraphIndex,
      settings,
      isExpanded,
      loadChapterForTTS,
      playFromParagraph,
      togglePlay,
      pause,
      stop,
      nextSentence,
      prevSentence,
      jumpToParagraph,
      nextChapter,
      prevChapter,
      updateSettings,
      setSleepTimerDuration,
      setSleepTimerEndOfChapter,
      cancelSleepTimer,
      setExpanded,
      previewVoice,
    }),
    [
      isPlaying,
      isLoading,
      isActive,
      isFallbackMode,
      isProFallback,
      fallbackNotice,
      error,
      activeNovel,
      activeChapter,
      sentences,
      currentSentenceIndex,
      currentParagraphIndex,
      settings,
      isExpanded,
      loadChapterForTTS,
      playFromParagraph,
      togglePlay,
      pause,
      stop,
      nextSentence,
      prevSentence,
      jumpToParagraph,
      nextChapter,
      prevChapter,
      updateSettings,
      setSleepTimerDuration,
      setSleepTimerEndOfChapter,
      cancelSleepTimer,
      previewVoice,
    ]
  );

  const activeChapterId = activeChapter?.id ?? null;
  const sentenceCount = sentences.length;
  const autoScroll = settings.autoScroll;

  const readerStateValue = useMemo<TTSReaderStateValue>(
    () => ({
      isActive,
      activeChapterId,
      currentSentenceIndex,
      sentenceCount,
      currentParagraphIndex,
      autoScroll,
      loadChapterForTTS,
      playFromParagraph,
      togglePlay,
    }),
    [
      isActive,
      activeChapterId,
      currentSentenceIndex,
      sentenceCount,
      currentParagraphIndex,
      autoScroll,
      loadChapterForTTS,
      playFromParagraph,
      togglePlay,
    ]
  );

  const readerControlsValue = useMemo<TTSReaderControlsValue>(
    () => ({
      isActive,
      loadChapterForTTS,
      playFromParagraph,
      togglePlay,
    }),
    [isActive, loadChapterForTTS, playFromParagraph, togglePlay]
  );

  return (
    <TTSCoreContext.Provider value={coreValue}>
      <TTSReaderStateContext.Provider value={readerStateValue}>
        <TTSReaderControlsContext.Provider value={readerControlsValue}>
          <TTSSleepTimerContext.Provider value={sleepTimer}>
            {/* Single persistent <audio> element for iOS WebKit background playback */}
            <audio
              ref={audioRef}
              playsInline
              preload="auto"
              className="hidden"
              aria-hidden="true"
            />
            {children}
          </TTSSleepTimerContext.Provider>
        </TTSReaderControlsContext.Provider>
      </TTSReaderStateContext.Provider>
    </TTSCoreContext.Provider>
  );
}

export function useTTS(): TTSContextValue {
  const core = useContext(TTSCoreContext);
  const sleepTimer = useContext(TTSSleepTimerContext);
  if (!core || !sleepTimer) {
    throw new Error("useTTS phải được sử dụng bên trong <TTSProvider>.");
  }
  return useMemo(() => ({ ...core, sleepTimer }), [core, sleepTimer]);
}

export function useTTSSleepTimer(): SleepTimerState {
  const sleepTimer = useContext(TTSSleepTimerContext);
  if (!sleepTimer) {
    throw new Error("useTTSSleepTimer phải được sử dụng bên trong <TTSProvider>.");
  }
  return sleepTimer;
}

export function useTTSReaderState(): TTSReaderStateValue {
  const ctx = useContext(TTSReaderStateContext);
  if (!ctx) {
    throw new Error(
      "useTTSReaderState phải được sử dụng bên trong <TTSProvider>."
    );
  }
  return ctx;
}

export function useTTSReaderControls(): TTSReaderControlsValue {
  const ctx = useContext(TTSReaderControlsContext);
  if (!ctx) {
    throw new Error(
      "useTTSReaderControls phải được sử dụng bên trong <TTSProvider>."
    );
  }
  return ctx;
}
