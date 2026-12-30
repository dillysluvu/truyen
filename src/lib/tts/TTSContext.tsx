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
  getVoiceEngineForId,
  isSupportedVoiceId,
  resolveSupportedVoiceId,
  resolveVoiceSpec,
  type Chapter,
  type Novel,
  type PronunciationRule,
  type ReaderSettings,
  type SleepTimerState,
  type TTSSentence,
  type TTSSettings,
  type VoiceEngine,
} from "@/types/novel";
import {
  getChapter,
  getPronunciationRules,
  getSettings,
  saveProgress,
  saveSettings,
} from "@/lib/db/database";
import { scheduleAutoSync } from "@/lib/db/autoSync";
import { applyPronunciationRules } from "./pronunciation";
import { stripDuplicateChapterTitle } from "@/lib/db/importer";
import {
  groupSentencesForProTTS,
  groupSentencesForTTS,
  splitSwitchHeadChunk,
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
import {
  ambientAudio,
  clampAmbientVolume,
  DEFAULT_AMBIENT_VOLUME,
} from "./ambientAudio";
import { truncateAtWordBoundary } from "./textNormalizer";
import {
  getNovelVoiceBinding,
  loadCustomGeminiVoices,
} from "./voicePreferences";

export type ChapterChangeRequester = (
  nextIndex: number
) => Promise<Chapter | null>;

export interface OfflineDownloadState {
  active: boolean;
  done: number;
  total: number;
  label: string;
}

export interface TTSContextValue {
  // State
  isPlaying: boolean;
  isLoading: boolean;
  isSwitchingVoice: boolean;
  isActive: boolean;
  isFallbackMode: boolean;
  isProFallback: boolean;
  serverFallback: string | null;
  fallbackNotice: string | null;
  error: string | null;
  activeNovel: Novel | null;
  activeChapter: Chapter | null;
  sentences: TTSSentence[];
  currentSentenceIndex: number;
  currentParagraphIndex: number;
  settings: TTSSettings;
  sleepTimer: SleepTimerState;
  offlineDownload: OfflineDownloadState;
  offlineDownloadProgress: { current: number; total: number } | null;
  isExpanded: boolean;
  previewingVoiceId: string | null;
  previewLoading: boolean;
  previewError: string | null;

  // Actions
  loadChapterForTTS: (
    novel: Novel,
    chapter: Chapter,
    onRequestChapterChange?: ChapterChangeRequester
  ) => void;
  registerChapterChangeRequester: (
    onRequestChapterChange: ChapterChangeRequester
  ) => void;
  unregisterChapterChangeRequester: (
    onRequestChapterChange: ChapterChangeRequester
  ) => void;
  syncChapterOnNavigate: (
    novel: Novel,
    chapter: Chapter,
    onRequestChapterChange: ChapterChangeRequester,
    startParagraphIndex?: number
  ) => void;
  prewarmChapter: (chapter: Chapter) => void;
  prewarmVoiceForCurrentChunk: (voiceId: string) => void;
  downloadUpcomingChapters: (chapterCount?: number) => Promise<void>;
  downloadChaptersOffline: (
    novelId: string,
    startChapterIndex: number,
    count: number
  ) => Promise<void>;
  cancelOfflineDownload: () => void;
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
  previewVoice: (
    voiceId: string,
    rate?: number,
    pitch?: number,
    customText?: string
  ) => Promise<void>;
  stopPreview: () => void;
}

type VoiceEngineProfile = VoiceEngine;

function getVoiceEngine(voiceId: string): VoiceEngineProfile {
  return getVoiceEngineForId(voiceId);
}

function isGeminiVoice(voiceId: string): boolean {
  return getVoiceEngine(voiceId) === "gemini";
}

function isClientSideRateVoice(voiceId: string): boolean {
  const engine = getVoiceEngine(voiceId);
  return engine === "gemini" || engine === "tiktok" || engine === "elevenlabs";
}

function buildChunksForChapter(
  chapter: Chapter,
  voiceId: string,
  pronunciationRules: PronunciationRule[] = []
): TTSSentence[] {
  const cleanParagraphs = stripDuplicateChapterTitle(
    chapter.title,
    chapter.paragraphs
  );
  const base = splitVietnameseSentences(cleanParagraphs);
  const engine = getVoiceEngine(voiceId);
  const grouped =
    engine === "gemini"
      ? groupSentencesForProTTS(base, 780, 200)
      : engine === "tiktok"
        ? // Keep each chunk <= ~185 VN chars (~250 UTF-8 bytes) so it fits cleanly
          // inside TikTok's 300 UTF-8 byte single-request limit with zero sub-splits.
          groupSentencesForTTS(base, 185, 140)
        : groupSentencesForTTS(base, 260, 160);

  if (pronunciationRules.length === 0) return grouped;
  return grouped.map((chunk) => ({
    ...chunk,
    text: applyPronunciationRules(chunk.text, pronunciationRules, chapter.novelId),
  }));
}

function findChunkIndexForParagraph(
  list: TTSSentence[],
  paragraphIndex: number
): number {
  if (list.length === 0) return 0;
  // Prefer the first chunk that explicitly spans paragraphIndex
  const exactCover = list.findIndex(
    (s) =>
      s.paragraphIndex <= paragraphIndex &&
      paragraphIndex <= (s.endParagraphIndex ?? s.paragraphIndex)
  );
  if (exactCover >= 0) return exactCover;
  // Otherwise prefer last chunk whose starting paragraphIndex <= target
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
  isPlaying: boolean;
  isLoading: boolean;
  activeChapterId: string | null;
  activeSentence: TTSSentence | null;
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
  registerChapterChangeRequester: TTSContextValue["registerChapterChangeRequester"];
  unregisterChapterChangeRequester: TTSContextValue["unregisterChapterChangeRequester"];
  syncChapterOnNavigate: TTSContextValue["syncChapterOnNavigate"];
  prewarmChapter: TTSContextValue["prewarmChapter"];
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
  const [isSwitchingVoice, setIsSwitchingVoice] = useState(false);
  const [isActive, setIsActive] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);
  const [isProFallback, setIsProFallback] = useState(false);
  const [serverFallback, setServerFallback] = useState<string | null>(null);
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
  const [offlineDownload, setOfflineDownload] = useState<OfflineDownloadState>({
    active: false,
    done: 0,
    total: 0,
    label: "",
  });
  const [offlineDownloadProgress, setOfflineDownloadProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [isExpanded, setExpanded] = useState(false);
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Refs for synchronous access inside audio callbacks without stale closures
  const chapterChangeRef = useRef<ChapterChangeRequester | null>(null);
  const offlineDownloadAbortRef = useRef<AbortController | null>(null);
  const sentencesRef = useRef<TTSSentence[]>([]);
  const sentenceIndexRef = useRef(0);
  const settingsRef = useRef<TTSSettings>(DEFAULT_TTS_SETTINGS);
  const activeNovelRef = useRef<Novel | null>(null);
  const activeChapterRef = useRef<Chapter | null>(null);
  const sleepTimerRef = useRef<SleepTimerState>(sleepTimer);
  const isPlayingRef = useRef(false);
  const isLoadingRef = useRef(false);
  const isActiveRef = useRef(false);
  const wantsPlaybackRef = useRef(false);
  const isFallbackRef = useRef(false);
  const settingsLoadedRef = useRef(false);
  const lastPrewarmedNextChapterKeyRef = useRef<string | null>(null);
  const chunkProfileRef = useRef<VoiceEngineProfile>(
    getVoiceEngine(DEFAULT_TTS_SETTINGS.voiceId)
  );
  const switchTokenRef = useRef(0);
  const previewTokenRef = useRef(0);
  const switchAbortRef = useRef<AbortController | null>(null);
  const persistSettingsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const pendingPersistSettingsRef = useRef<TTSSettings | null>(null);
  const playSentenceAtIndexRef = useRef<(idx: number) => Promise<void>>(
    async () => {}
  );

  const schedulePersistSettings = useCallback((nextSettings: TTSSettings) => {
    pendingPersistSettingsRef.current = nextSettings;
    if (persistSettingsTimerRef.current) {
      clearTimeout(persistSettingsTimerRef.current);
    }
    persistSettingsTimerRef.current = setTimeout(() => {
      persistSettingsTimerRef.current = null;
      const snapshot = pendingPersistSettingsRef.current;
      pendingPersistSettingsRef.current = null;
      if (snapshot) {
        void saveSettings({ tts: snapshot }).catch(() => {
          // Ignore DB persistence errors
        });
      }
    }, 220);
  }, []);

  useEffect(() => {
    return () => {
      if (persistSettingsTimerRef.current) {
        clearTimeout(persistSettingsTimerRef.current);
        persistSettingsTimerRef.current = null;
      }
      const pending = pendingPersistSettingsRef.current;
      pendingPersistSettingsRef.current = null;
      if (pending) {
        void saveSettings({ tts: pending }).catch(() => {});
      }
    };
  }, []);

  const cancelPendingVoiceSwitch = useCallback(() => {
    switchTokenRef.current += 1;
    if (switchAbortRef.current) {
      switchAbortRef.current.abort();
      switchAbortRef.current = null;
    }
    setIsSwitchingVoice(false);
  }, []);

  useEffect(() => {
    sentencesRef.current = sentences;
    sentenceIndexRef.current = currentSentenceIndex;
    settingsRef.current = settings;
    activeNovelRef.current = activeNovel;
    activeChapterRef.current = activeChapter;
    sleepTimerRef.current = sleepTimer;
    isFallbackRef.current = isFallbackMode;
  }, [
    sentences,
    currentSentenceIndex,
    settings,
    activeNovel,
    activeChapter,
    sleepTimer,
    isFallbackMode,
  ]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    isLoadingRef.current = isLoading;
  }, [isLoading]);

  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  const currentParagraphIndex = useMemo(() => {
    const s = sentences[currentSentenceIndex];
    return s ? s.paragraphIndex : 0;
  }, [sentences, currentSentenceIndex]);

  // Attach persistent <audio> element once on mount
  useEffect(() => {
    audioEngine.attachAudioElement(audioRef.current);
    return () => {
      if (offlineDownloadAbortRef.current) {
        offlineDownloadAbortRef.current.abort();
        offlineDownloadAbortRef.current = null;
      }
      ambientAudio.dispose();
      audioEngine.stop();
    };
  }, []);

  const geminiApiKeyRef = useRef<string>("");
  const googleCloudApiKeyRef = useRef<string>("");
  const azureSpeechKeyRef = useRef<string>("");
  const azureSpeechRegionRef = useRef<string>("southeastasia");
  const elevenLabsApiKeyRef = useRef<string>("");
  const fptAiApiKeyRef = useRef<string>("");
  const pronunciationRulesRef = useRef<PronunciationRule[]>([]);

  // Load persisted TTS settings, optional API keys, and pronunciation rules from IndexedDB
  useEffect(() => {
    let mounted = true;
    const reloadRules = () => {
      getPronunciationRules()
        .then((rules) => {
          if (!mounted) return;
          pronunciationRulesRef.current = rules;
          audioEngine.clearPendingPrefetches();
        })
        .catch(() => {});
    };
    reloadRules();

    getSettings()
      .then((readerSettings) => {
        if (!mounted || !readerSettings) return;
        geminiApiKeyRef.current = readerSettings.geminiApiKey ?? "";
        audioEngine.setGeminiApiKey(geminiApiKeyRef.current);
        googleCloudApiKeyRef.current = readerSettings.googleCloudApiKey ?? "";
        audioEngine.setGoogleCloudApiKey(googleCloudApiKeyRef.current);
        azureSpeechKeyRef.current = readerSettings.azureSpeechKey ?? "";
        azureSpeechRegionRef.current =
          readerSettings.azureSpeechRegion ?? "southeastasia";
        audioEngine.setAzureSpeechConfig(
          azureSpeechKeyRef.current,
          azureSpeechRegionRef.current
        );
        elevenLabsApiKeyRef.current = readerSettings.elevenLabsApiKey ?? "";
        audioEngine.setElevenLabsApiKey(elevenLabsApiKeyRef.current);
        fptAiApiKeyRef.current = readerSettings.fptAiApiKey ?? "";
        audioEngine.setFptAiApiKey(fptAiApiKeyRef.current);
        if (readerSettings.tts) {
          const normalizedTts: TTSSettings = {
            ...DEFAULT_TTS_SETTINGS,
            ...readerSettings.tts,
            voiceId: resolveSupportedVoiceId(readerSettings.tts.voiceId),
            ambientMode: readerSettings.tts.ambientMode ?? "off",
            ambientVolume: clampAmbientVolume(
              readerSettings.tts.ambientVolume ?? DEFAULT_AMBIENT_VOLUME
            ),
          };
          setSettings(normalizedTts);
          settingsRef.current = normalizedTts;
          void audioEngine.setKeepAwake(normalizedTts.keepAwake);
        }
      })
      .catch(() => {
        // Use defaults if DB unavailable
      })
      .finally(() => {
        settingsLoadedRef.current = true;
      });

    const onSettingsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<ReaderSettings>).detail;
      if (!detail) return;
      geminiApiKeyRef.current = detail.geminiApiKey ?? "";
      audioEngine.setGeminiApiKey(geminiApiKeyRef.current);
      googleCloudApiKeyRef.current = detail.googleCloudApiKey ?? "";
      audioEngine.setGoogleCloudApiKey(googleCloudApiKeyRef.current);
      azureSpeechKeyRef.current = detail.azureSpeechKey ?? "";
      azureSpeechRegionRef.current =
        detail.azureSpeechRegion ?? "southeastasia";
      audioEngine.setAzureSpeechConfig(
        azureSpeechKeyRef.current,
        azureSpeechRegionRef.current
      );
      elevenLabsApiKeyRef.current = detail.elevenLabsApiKey ?? "";
      audioEngine.setElevenLabsApiKey(elevenLabsApiKeyRef.current);
      fptAiApiKeyRef.current = detail.fptAiApiKey ?? "";
      audioEngine.setFptAiApiKey(fptAiApiKeyRef.current);
      if (detail.tts) {
        const normalizedTts: TTSSettings = {
          ...DEFAULT_TTS_SETTINGS,
          ...detail.tts,
          voiceId: resolveSupportedVoiceId(detail.tts.voiceId),
          ambientMode: detail.tts.ambientMode ?? "off",
          ambientVolume: clampAmbientVolume(
            detail.tts.ambientVolume ?? DEFAULT_AMBIENT_VOLUME
          ),
        };
        setSettings(normalizedTts);
        settingsRef.current = normalizedTts;
      }
    };

    window.addEventListener("truyenam:settings-updated", onSettingsUpdated);
    window.addEventListener("truyenam:pronunciation-updated", reloadRules);
    return () => {
      mounted = false;
      window.removeEventListener("truyenam:settings-updated", onSettingsUpdated);
      window.removeEventListener("truyenam:pronunciation-updated", reloadRules);
    };
  }, []);

  // Auto-save TTS spoken paragraph progress (debounced ~800ms) so reopening resumes at the exact spoken paragraph
  useEffect(() => {
    if (!isPlaying || !activeNovel || !activeChapter) return;
    const novelId = activeNovel.id;
    const chapterIndex = activeChapter.index;
    const totalParagraphs = Math.max(1, activeChapter.paragraphs.length);
    const scrollPercent = Math.min(
      100,
      Math.max(
        0,
        Math.round(((currentParagraphIndex + 1) / totalParagraphs) * 100)
      )
    );
    const timer = window.setTimeout(() => {
      void saveProgress({
        novelId,
        chapterIndex,
        paragraphIndex: currentParagraphIndex,
        scrollPercent,
        lastReadAt: Date.now(),
      }).catch(() => {});
    }, 800);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isPlaying, activeNovel, activeChapter, currentParagraphIndex]);

  // Sync procedural Web Audio ambient BGM with TTS playback state
  useEffect(() => {
    ambientAudio.sync({
      mode: settings.ambientMode ?? "off",
      volume: settings.ambientVolume ?? DEFAULT_AMBIENT_VOLUME,
      playing: isPlaying,
    });
  }, [isPlaying, settings.ambientMode, settings.ambientVolume]);

  // Sync Media Session metadata whenever active novel/chapter changes
  useEffect(() => {
    if (!activeNovel || !activeChapter) return;
    void audioEngine.updateMediaSessionMetadata({
      title: activeChapter.title,
      artist: activeNovel.author || "Mặc Thanh",
      album: activeNovel.title,
      coverUrl: activeNovel.coverUrl,
    });
  }, [activeNovel, activeChapter]);

  const stop = useCallback(() => {
    cancelPendingVoiceSwitch();
    previewTokenRef.current += 1;
    setPreviewingVoiceId(null);
    setPreviewLoading(false);
    setPreviewError(null);
    ambientAudio.stop();
    audioEngine.stop();
    wantsPlaybackRef.current = false;
    isPlayingRef.current = false;
    isLoadingRef.current = false;
    isActiveRef.current = false;
    lastPrewarmedNextChapterKeyRef.current = null;
    setIsPlaying(false);
    setIsLoading(false);
    setIsActive(false);
    setIsProFallback(false);
    setServerFallback(null);
    setExpanded(false);
    setSleepTimer(createInitialSleepTimer());
  }, [cancelPendingVoiceSwitch]);

  const pause = useCallback(() => {
    previewTokenRef.current += 1;
    audioEngine.stopPreview();
    setPreviewingVoiceId(null);
    setPreviewLoading(false);
    setPreviewError(null);
    const wasPlaying = isPlayingRef.current;
    const novel = activeNovelRef.current;
    const chapter = activeChapterRef.current;
    if (wasPlaying && novel && chapter) {
      const paraIdx =
        sentencesRef.current[sentenceIndexRef.current]?.paragraphIndex ?? 0;
      const scrollPercent = Math.min(
        100,
        Math.max(
          0,
          Math.round(
            ((paraIdx + 1) / Math.max(1, chapter.paragraphs.length)) * 100
          )
        )
      );
      void saveProgress({
        novelId: novel.id,
        chapterIndex: chapter.index,
        paragraphIndex: paraIdx,
        scrollPercent,
        lastReadAt: Date.now(),
      })
        .then(() => scheduleAutoSync(2000))
        .catch(() => {});
    }
    cancelPendingVoiceSwitch();
    ambientAudio.pause();
    audioEngine.pause();
    wantsPlaybackRef.current = false;
    isPlayingRef.current = false;
    isLoadingRef.current = false;
    setIsPlaying(false);
    setIsLoading(false);
  }, [cancelPendingVoiceSwitch]);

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
      ambientAudio.setMasterFactor(nextState.volumeFactor);

      if (shouldStop) {
        ambientAudio.pause();
        ambientAudio.setMasterFactor(1);
        audioEngine.pause();
        audioEngine.setVolumeFactor(1);
        wantsPlaybackRef.current = false;
        isPlayingRef.current = false;
        isLoadingRef.current = false;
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
      const effectiveVoiceId = voiceId ?? settingsRef.current.voiceId;
      const cleanParagraphs = stripDuplicateChapterTitle(
        chapter.title,
        chapter.paragraphs
      );
      const cleanChapter: Chapter =
        cleanParagraphs.length === chapter.paragraphs.length
          ? chapter
          : { ...chapter, paragraphs: cleanParagraphs };
      const nextSentences = buildChunksForChapter(
        cleanChapter,
        effectiveVoiceId,
        pronunciationRulesRef.current
      );
      chunkProfileRef.current = getVoiceEngine(effectiveVoiceId);
      setActiveNovel(novel);
      setActiveChapter(cleanChapter);
      setSentences(nextSentences);
      setCurrentSentenceIndex(0);
      setError(null);
      sentencesRef.current = nextSentences;
      sentenceIndexRef.current = 0;
      activeNovelRef.current = novel;
      activeChapterRef.current = cleanChapter;
      return nextSentences;
    },
    []
  );

  const prewarmNextChapterIfNeeded = useCallback(
    (idx: number, listLength: number) => {
      if (listLength === 0 || idx < listLength - 2) return;
      if (isFallbackRef.current) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;

      const currentSettings = settingsRef.current;
      if (!currentSettings.autoAdvanceChapter) return;
      if (currentSettings.provider === "web-speech") return;
      if (sleepTimerRef.current.mode === "end-of-chapter") return;
      if (isGeminiVoice(currentSettings.voiceId)) return;

      const currentNovel = activeNovelRef.current;
      const currentChapter = activeChapterRef.current;
      if (!currentNovel || !currentChapter) return;

      const nextIndex = currentChapter.index + 1;
      const prewarmKey = `${currentNovel.id}:${nextIndex}:${currentSettings.provider}:${currentSettings.voiceId}:${currentSettings.rate.toFixed(2)}:${currentSettings.pitch}`;
      if (lastPrewarmedNextChapterKeyRef.current === prewarmKey) return;
      lastPrewarmedNextChapterKeyRef.current = prewarmKey;

      void getChapter(currentNovel.id, nextIndex)
        .then((nextChap) => {
          if (!nextChap) return;
          const latestSettings = settingsRef.current;
          if (
            !latestSettings.autoAdvanceChapter ||
            latestSettings.provider === "web-speech" ||
            sleepTimerRef.current.mode === "end-of-chapter" ||
            isGeminiVoice(latestSettings.voiceId)
          ) {
            return;
          }
          const nextChunks = buildChunksForChapter(
            nextChap,
            latestSettings.voiceId,
            pronunciationRulesRef.current
          );
          const firstChunk = nextChunks[0];
          if (!firstChunk) return;
          return audioEngine.prewarmSentence(firstChunk, latestSettings);
        })
        .catch(() => {
          if (lastPrewarmedNextChapterKeyRef.current === prewarmKey) {
            lastPrewarmedNextChapterKeyRef.current = null;
          }
        });
    },
    []
  );

  const handleChapterFinished = useCallback(async () => {
    if (shouldStopOnChapterEnd(sleepTimerRef.current)) {
      audioEngine.pause();
      wantsPlaybackRef.current = false;
      isPlayingRef.current = false;
      isLoadingRef.current = false;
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
      currentChapter &&
      currentNovel
    ) {
      const targetIndex = currentChapter.index + 1;
      wantsPlaybackRef.current = true;
      isLoadingRef.current = true;
      setIsLoading(true);
      try {
        let nextChap: Chapter | null | undefined = requester
          ? await requester(targetIndex)
          : null;
        if (!nextChap || nextChap.novelId !== currentNovel.id) {
          nextChap = await getChapter(currentNovel.id, targetIndex);
        }
        if (nextChap) {
          const nextSentences = loadChapterState(currentNovel, nextChap);
          audioEngine.clearPendingPrefetches(
            nextSentences[0]
              ? { sentence: nextSentences[0], settings: settingsRef.current }
              : undefined
          );
          void saveProgress({
            novelId: currentNovel.id,
            chapterIndex: nextChap.index,
            paragraphIndex: 0,
            scrollPercent: 0,
            lastReadAt: Date.now(),
          }).catch(() => {});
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
    wantsPlaybackRef.current = false;
    isPlayingRef.current = false;
    isLoadingRef.current = false;
    setIsPlaying(false);
    setIsLoading(false);
  }, [loadChapterState]);

  const playSentenceAtIndex = useCallback(
    async (idx: number) => {
      cancelPendingVoiceSwitch();
      const list = sentencesRef.current;
      if (list.length === 0) {
        setError("Chương này không có nội dung văn bản để đọc.");
        isPlayingRef.current = false;
        isLoadingRef.current = false;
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
      wantsPlaybackRef.current = true;
      isActiveRef.current = true;
      setIsActive(true);
      const hasReady =
        !isFallbackRef.current &&
        audioEngine.hasReadyAudio(sentence, settingsRef.current);
      isLoadingRef.current = true;
      if (!hasReady) {
        setIsLoading(true);
      }
      setError(null);

      if (settingsRef.current.keepAwake) {
        void audioEngine.setKeepAwake(true);
      }

      const isPro = isGeminiVoice(settingsRef.current.voiceId);

      // Edge/TikTok TTS prefetches immediately; Gemini Pro waits until current chunk starts playing to avoid parallel 429 bursts
      if (!isFallbackRef.current && !isPro) {
        audioEngine.prefetchUpcoming(list, idx, settingsRef.current);
        prewarmNextChapterIfNeeded(idx, list.length);
      }

      await audioEngine.playSentence({
        sentence,
        settings: settingsRef.current,
        forceFallback: isFallbackRef.current,
        onPlaying: () => {
          isLoadingRef.current = false;
          isPlayingRef.current = true;
          setIsLoading(false);
          setIsPlaying(true);
          if (!isFallbackRef.current && isPro) {
            audioEngine.prefetchUpcoming(list, idx, settingsRef.current);
          }
        },
        onEnded: () => {
          // If a smooth voice/chapter switch is currently fetching, let the handoff take over seamlessly
          if (switchAbortRef.current) return;
          const nextIdx = sentenceIndexRef.current + 1;
          void playSentenceAtIndexRef.current(nextIdx);
        },
        onAutoplayBlocked: () => {
          isLoadingRef.current = false;
          isPlayingRef.current = false;
          setIsLoading(false);
          setIsPlaying(false);
        },
        onFallbackActivated: (notice) => {
          setIsFallbackMode(true);
          isFallbackRef.current = true;
          setFallbackNotice(notice);
        },
        onProFallback: (fellBack) => {
          setIsProFallback(fellBack);
        },
        onServerFallback: (fallbackTag) => {
          setServerFallback(fallbackTag);
        },
        onError: (msg) => {
          if (switchAbortRef.current) return;
          setError(msg);
          wantsPlaybackRef.current = false;
          isLoadingRef.current = false;
          isPlayingRef.current = false;
          setIsLoading(false);
          setIsPlaying(false);
        },
      });
    },
    [cancelPendingVoiceSwitch, handleChapterFinished, prewarmNextChapterIfNeeded]
  );

  useEffect(() => {
    playSentenceAtIndexRef.current = playSentenceAtIndex;
  }, [playSentenceAtIndex]);

  const registerChapterChangeRequester = useCallback(
    (onRequestChapterChange: ChapterChangeRequester) => {
      chapterChangeRef.current = onRequestChapterChange;
    },
    []
  );

  const unregisterChapterChangeRequester = useCallback(
    (onRequestChapterChange: ChapterChangeRequester) => {
      if (chapterChangeRef.current === onRequestChapterChange) {
        chapterChangeRef.current = null;
      }
    },
    []
  );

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
      cancelPendingVoiceSwitch();
      if (activeNovelRef.current?.id !== novel.id) {
        const boundVoice = getNovelVoiceBinding(novel.id);
        if (
          boundVoice &&
          isSupportedVoiceId(boundVoice) &&
          boundVoice !== settingsRef.current.voiceId
        ) {
          const boundSpec = resolveVoiceSpec(
            boundVoice,
            loadCustomGeminiVoices()
          );
          if (boundSpec) {
            const nextSettings: TTSSettings = {
              ...settingsRef.current,
              voiceId: boundSpec.id,
              provider: "edge-tts",
              pitch: boundSpec.engine === "edge" ? settingsRef.current.pitch : 0,
            };
            settingsRef.current = nextSettings;
            setSettings(nextSettings);
            void saveSettings({ tts: nextSettings }).catch(() => {});
          }
        }
      }
      const nextSentences = loadChapterState(novel, chapter);
      audioEngine.clearPendingPrefetches(
        nextSentences[0]
          ? { sentence: nextSentences[0], settings: settingsRef.current }
          : undefined
      );
    },
    [cancelPendingVoiceSwitch, loadChapterState]
  );

  const playFromParagraph = useCallback(
    async (paragraphIndex = 0) => {
      // Synchronously unlock iOS WebKit audio session inside user tap gesture
      audioEngine.unlockAudioSession();
      ambientAudio.unlock();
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

  const seamlessHandoffChapterSentence = useCallback(
    async (nextSentences: TTSSentence[], targetIdx: number) => {
      const targetSentence = nextSentences[targetIdx];
      if (!targetSentence) {
        audioEngine.pause();
        wantsPlaybackRef.current = false;
        isPlayingRef.current = false;
        isLoadingRef.current = false;
        setIsPlaying(false);
        setIsLoading(false);
        return;
      }

      const currentSettings = settingsRef.current;
      wantsPlaybackRef.current = true;
      isActiveRef.current = true;
      setIsActive(true);
      setError(null);

      if (
        isFallbackRef.current ||
        currentSettings.provider === "web-speech"
      ) {
        await playSentenceAtIndexRef.current(targetIdx);
        return;
      }

      const wasAudible = audioEngine.isAudioPlaying();
      const hasReady = audioEngine.hasReadyAudio(targetSentence, currentSettings);

      // If audio is not currently audible (e.g. still loading old chapter), abort stale fetch
      // without ever calling audio.pause() on active playback.
      if (!wasAudible) {
        audioEngine.abortPendingFetchWithoutPause();
        if (!hasReady) {
          isLoadingRef.current = true;
          setIsLoading(true);
        }
      }

      const token = ++switchTokenRef.current;
      if (switchAbortRef.current) {
        switchAbortRef.current.abort();
      }
      const controller = new AbortController();
      switchAbortRef.current = controller;

      if (wasAudible && !hasReady) {
        setIsSwitchingVoice(true);
      }

      try {
        const prepared = await audioEngine.prepareSentence(
          targetSentence,
          currentSettings,
          controller.signal
        );

        if (
          token !== switchTokenRef.current ||
          controller.signal.aborted ||
          !wantsPlaybackRef.current
        ) {
          return;
        }

        if (settingsRef.current.keepAwake) {
          void audioEngine.setKeepAwake(true);
        }

        const isPro = isGeminiVoice(currentSettings.voiceId);
        if (!isFallbackRef.current && !isPro) {
          audioEngine.prefetchUpcoming(nextSentences, targetIdx, currentSettings);
          prewarmNextChapterIfNeeded(targetIdx, nextSentences.length);
        }

        await audioEngine.handoffPreparedSentence({
          sentence: targetSentence,
          settings: currentSettings,
          prepared,
          signal: controller.signal,
          fadeOutMs: wasAudible ? 100 : 0,
          onPlaying: () => {
            if (switchAbortRef.current === controller) {
              switchAbortRef.current = null;
            }
            if (token === switchTokenRef.current) {
              setIsSwitchingVoice(false);
            }
            isLoadingRef.current = false;
            isPlayingRef.current = true;
            setIsLoading(false);
            setIsPlaying(true);
            if (!isFallbackRef.current && isPro) {
              audioEngine.prefetchUpcoming(nextSentences, targetIdx, currentSettings);
            }
          },
          onEnded: () => {
            if (switchAbortRef.current) return;
            const nextIdx = sentenceIndexRef.current + 1;
            void playSentenceAtIndexRef.current(nextIdx);
          },
          onAutoplayBlocked: () => {
            if (token === switchTokenRef.current) {
              setIsSwitchingVoice(false);
            }
            isLoadingRef.current = false;
            isPlayingRef.current = false;
            setIsLoading(false);
            setIsPlaying(false);
          },
          onFallbackActivated: (notice) => {
            setIsFallbackMode(true);
            isFallbackRef.current = true;
            setFallbackNotice(notice);
          },
          onProFallback: (fellBack) => {
            setIsProFallback(fellBack);
          },
          onServerFallback: (fallbackTag) => {
            setServerFallback(fallbackTag);
          },
          onError: (msg) => {
            if (switchAbortRef.current && switchAbortRef.current !== controller) {
              return;
            }
            setError(msg);
            wantsPlaybackRef.current = false;
            isLoadingRef.current = false;
            isPlayingRef.current = false;
            setIsLoading(false);
            setIsPlaying(false);
          },
        });
      } catch (err) {
        if (
          token !== switchTokenRef.current ||
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        if (switchAbortRef.current === controller) {
          switchAbortRef.current = null;
        }
        if (token === switchTokenRef.current) {
          setIsSwitchingVoice(false);
        }
        if (wantsPlaybackRef.current) {
          await playSentenceAtIndexRef.current(targetIdx);
        }
      } finally {
        if (switchAbortRef.current === controller) {
          switchAbortRef.current = null;
        }
        if (token === switchTokenRef.current) {
          setIsSwitchingVoice(false);
        }
      }
    },
    [prewarmNextChapterIfNeeded]
  );

  const syncChapterOnNavigate = useCallback(
    (
      novel: Novel,
      chapter: Chapter,
      onRequestChapterChange: ChapterChangeRequester,
      startParagraphIndex = 0
    ) => {
      chapterChangeRef.current = onRequestChapterChange;

      if (!isActiveRef.current) {
        return;
      }

      // Strict guard: if auto-advance, Media Session, or returning from Library/Studio
      // already has TTS on this exact chapter, do NOT restart chunk 0.
      if (
        activeNovelRef.current?.id === novel.id &&
        activeChapterRef.current?.id === chapter.id
      ) {
        return;
      }

      const shouldContinuePlaying =
        wantsPlaybackRef.current ||
        isPlayingRef.current ||
        isLoadingRef.current ||
        Boolean(switchAbortRef.current) ||
        audioEngine.isAudioPlaying();

      cancelPendingVoiceSwitch();
      if (activeNovelRef.current?.id !== novel.id) {
        const boundVoice = getNovelVoiceBinding(novel.id);
        if (
          boundVoice &&
          isSupportedVoiceId(boundVoice) &&
          boundVoice !== settingsRef.current.voiceId
        ) {
          const boundSpec = resolveVoiceSpec(
            boundVoice,
            loadCustomGeminiVoices()
          );
          if (boundSpec) {
            const nextSettings: TTSSettings = {
              ...settingsRef.current,
              voiceId: boundSpec.id,
              provider: "edge-tts",
              pitch: boundSpec.engine === "edge" ? settingsRef.current.pitch : 0,
            };
            settingsRef.current = nextSettings;
            setSettings(nextSettings);
            void saveSettings({ tts: nextSettings }).catch(() => {});
          }
        }
      }
      const nextSentences = loadChapterState(novel, chapter);
      const targetIdx =
        nextSentences.length > 0
          ? findChunkIndexForParagraph(nextSentences, startParagraphIndex)
          : 0;
      const targetSentence = nextSentences[targetIdx];

      if (targetIdx > 0) {
        sentenceIndexRef.current = targetIdx;
        setCurrentSentenceIndex(targetIdx);
      }

      audioEngine.clearPendingPrefetches(
        targetSentence
          ? { sentence: targetSentence, settings: settingsRef.current }
          : undefined
      );

      if (shouldContinuePlaying) {
        void saveProgress({
          novelId: novel.id,
          chapterIndex: chapter.index,
          paragraphIndex: startParagraphIndex,
          scrollPercent: 0,
          lastReadAt: Date.now(),
        }).catch(() => {});
        // Seamless background handoff: keep <audio> alive & playing while fetching the new
        // chapter's first chunk, avoiding pause->async-gap->NotAllowedError on chapter switch.
        void seamlessHandoffChapterSentence(nextSentences, targetIdx);
      }
    },
    [cancelPendingVoiceSwitch, loadChapterState, seamlessHandoffChapterSentence]
  );

  const togglePlay = useCallback(async () => {
    if (isPlayingRef.current) {
      pause();
      return;
    }
    audioEngine.unlockAudioSession();
    ambientAudio.unlock();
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
      if (!currentChapter || !currentNovel) return;

      const targetIndex = currentChapter.index + delta;
      if (targetIndex < 1) return;

      audioEngine.unlockAudioSession();
      wantsPlaybackRef.current = true;
      const wasAudible = audioEngine.isAudioPlaying();
      if (!wasAudible) {
        isLoadingRef.current = true;
        setIsLoading(true);
      }
      try {
        let nextChap: Chapter | null | undefined = requester
          ? await requester(targetIndex)
          : null;
        if (!nextChap || nextChap.novelId !== currentNovel.id) {
          nextChap = await getChapter(currentNovel.id, targetIndex);
        }
        if (!nextChap) {
          isLoadingRef.current = false;
          setIsLoading(false);
          return;
        }
        const nextSentences = loadChapterState(currentNovel, nextChap);
        audioEngine.clearPendingPrefetches(
          nextSentences[0]
            ? { sentence: nextSentences[0], settings: settingsRef.current }
            : undefined
        );
        void saveProgress({
          novelId: currentNovel.id,
          chapterIndex: nextChap.index,
          paragraphIndex: 0,
          scrollPercent: 0,
          lastReadAt: Date.now(),
        }).catch(() => {});
        await seamlessHandoffChapterSentence(nextSentences, 0);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Không thể chuyển chương."
        );
        isLoadingRef.current = false;
        setIsLoading(false);
      }
    },
    [loadChapterState, seamlessHandoffChapterSentence]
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

  const resolveVoiceSwitchTarget = useCallback(
    (targetSettings: TTSSettings) => {
      const prevPara =
        sentencesRef.current[sentenceIndexRef.current]?.paragraphIndex ?? 0;
      const targetEngine = getVoiceEngine(targetSettings.voiceId);
      const needsRechunk = Boolean(
        activeChapterRef.current && chunkProfileRef.current !== targetEngine
      );

      const baseChunks =
        needsRechunk && activeChapterRef.current
          ? buildChunksForChapter(
              activeChapterRef.current,
              targetSettings.voiceId,
              pronunciationRulesRef.current
            )
          : sentencesRef.current;
      const baseIdx = needsRechunk
        ? findChunkIndexForParagraph(baseChunks, prevPara)
        : sentenceIndexRef.current;

      // Fast-switch short chunking: split >160c target chunk into a <=150c opening
      // head + tail so the new voice starts after 1 tiny request (~0.5-1.2s) while
      // the remainder prefetches immediately on playback start.
      const {
        chunks: targetChunks,
        headIndex: targetIdx,
        didSplit,
      } = splitSwitchHeadChunk(baseChunks, baseIdx, 150, 160);

      return {
        targetChunks,
        targetIdx,
        targetSentence: targetChunks[targetIdx],
        needsRechunk,
        didSplit,
        targetEngine,
      };
    },
    []
  );

  const updateSettings = useCallback(
    async (partial: Partial<TTSSettings>) => {
      const prev = settingsRef.current;
      const prevVoiceId = prev.voiceId;
      const prevPara =
        sentencesRef.current[sentenceIndexRef.current]?.paragraphIndex ?? 0;
      const merged: TTSSettings = { ...prev, ...partial };
      settingsRef.current = merged;
      setSettings(merged);

      const engineAfter = getVoiceEngine(merged.voiceId);
      const usesClientRateAfter =
        isClientSideRateVoice(merged.voiceId) &&
        !(
          engineAfter !== "gemini" &&
          (audioEngine.hasAzureSpeechKey() || audioEngine.hasGoogleCloudKey())
        );
      const synthesisChanged =
        (partial.provider !== undefined && partial.provider !== prev.provider) ||
        (partial.voiceId !== undefined && partial.voiceId !== prev.voiceId) ||
        (partial.dialogueMode !== undefined &&
          partial.dialogueMode !== prev.dialogueMode) ||
        (engineAfter === "gemini" &&
          ((partial.narrationStyle !== undefined &&
            partial.narrationStyle !== prev.narrationStyle) ||
            (partial.geminiModelMode !== undefined &&
              partial.geminiModelMode !== prev.geminiModelMode))) ||
        (!usesClientRateAfter &&
          ((partial.rate !== undefined && partial.rate !== prev.rate) ||
            (partial.pitch !== undefined && partial.pitch !== prev.pitch)));

      if (partial.keepAwake !== undefined) {
        void audioEngine.setKeepAwake(partial.keepAwake);
      }

      if (
        partial.ambientMode !== undefined ||
        partial.ambientVolume !== undefined
      ) {
        ambientAudio.sync({
          mode: merged.ambientMode ?? "off",
          volume: merged.ambientVolume ?? DEFAULT_AMBIENT_VOLUME,
          playing: isPlayingRef.current,
        });
      }

      // Reset fallback mode if user explicitly switches provider or voice
      if (
        (partial.provider && partial.provider !== "web-speech") ||
        (partial.voiceId && partial.voiceId !== prevVoiceId)
      ) {
        setIsFallbackMode(false);
        isFallbackRef.current = false;
        setFallbackNotice(null);
        setIsProFallback(false);
        setServerFallback(null);
      }

      // Debounce settings persistence so rapid adjustments never block UI or spam IndexedDB
      schedulePersistSettings(merged);

      if (!synthesisChanged) {
        if (
          usesClientRateAfter &&
          partial.rate !== undefined &&
          partial.rate !== prev.rate
        ) {
          // TikTok & Gemini adjust playbackRate client-side on <audio> (preservesPitch=true): instant 0ms update
          audioEngine.applyPlaybackRate(merged.voiceId, merged.rate, true);
        }
        return;
      }

      const needsRechunk = Boolean(
        activeChapterRef.current && chunkProfileRef.current !== engineAfter
      );

      // Butter-smooth voice/style switching while playing:
      // Keep the current voice playing uninterrupted while pre-fetching a short <=150c
      // opening slice of the new voice in background, then hand off with a ~100ms fade!
      if (
        isPlayingRef.current &&
        !isFallbackRef.current &&
        merged.provider !== "web-speech" &&
        sentencesRef.current.length > 0
      ) {
        const token = ++switchTokenRef.current;
        if (switchAbortRef.current) {
          switchAbortRef.current.abort();
        }
        const controller = new AbortController();
        switchAbortRef.current = controller;
        setIsSwitchingVoice(true);

        const {
          targetChunks,
          targetIdx,
          targetSentence,
          didSplit,
        } = resolveVoiceSwitchTarget(merged);

        // Abort stale background prefetches for the old voice while keeping any
        // matching in-flight speculative pre-warm for the newly selected voice alive!
        audioEngine.clearPendingPrefetches(
          targetSentence
            ? { sentence: targetSentence, settings: merged }
            : undefined
        );

        if (!targetSentence) {
          if (switchAbortRef.current === controller) {
            switchAbortRef.current = null;
          }
          if (token === switchTokenRef.current) {
            setIsSwitchingVoice(false);
          }
          return;
        }

        try {
          const prepared = await audioEngine.prepareSentence(
            targetSentence,
            merged,
            controller.signal
          );

          // Discard stale switch if user tapped another voice or paused/stopped
          if (token !== switchTokenRef.current || controller.signal.aborted) {
            return;
          }

          if (needsRechunk || didSplit) {
            chunkProfileRef.current = engineAfter;
            sentencesRef.current = targetChunks;
            sentenceIndexRef.current = targetIdx;
            setSentences(targetChunks);
            setCurrentSentenceIndex(targetIdx);
          }

          if (!isPlayingRef.current) {
            return;
          }

          await audioEngine.handoffPreparedSentence({
            sentence: targetSentence,
            settings: merged,
            prepared,
            signal: controller.signal,
            fadeOutMs: 100,
            onPlaying: () => {
              if (switchAbortRef.current === controller) {
                switchAbortRef.current = null;
              }
              if (token === switchTokenRef.current) {
                setIsSwitchingVoice(false);
              }
              isLoadingRef.current = false;
              isPlayingRef.current = true;
              setIsLoading(false);
              setIsPlaying(true);
              if (!isFallbackRef.current) {
                audioEngine.prefetchUpcoming(targetChunks, targetIdx, merged);
                prewarmNextChapterIfNeeded(targetIdx, targetChunks.length);
              }
            },
            onEnded: () => {
              if (switchAbortRef.current) return;
              const nextIdx = sentenceIndexRef.current + 1;
              void playSentenceAtIndexRef.current(nextIdx);
            },
            onAutoplayBlocked: () => {
              if (token === switchTokenRef.current) {
                setIsSwitchingVoice(false);
              }
              isLoadingRef.current = false;
              isPlayingRef.current = false;
              setIsLoading(false);
              setIsPlaying(false);
            },
            onFallbackActivated: (notice) => {
              setIsFallbackMode(true);
              isFallbackRef.current = true;
              setFallbackNotice(notice);
            },
            onProFallback: (fellBack) => {
              setIsProFallback(fellBack);
            },
            onServerFallback: (fallbackTag) => {
              setServerFallback(fallbackTag);
            },
            onError: (msg) => {
              if (switchAbortRef.current && switchAbortRef.current !== controller) {
                return;
              }
              setError(msg);
              wantsPlaybackRef.current = false;
              isLoadingRef.current = false;
              isPlayingRef.current = false;
              setIsLoading(false);
              setIsPlaying(false);
            },
          });
        } catch (err) {
          if (
            token !== switchTokenRef.current ||
            controller.signal.aborted ||
            (err instanceof DOMException && err.name === "AbortError")
          ) {
            return;
          }
          // Pre-fetch failed (e.g. offline/network error): commit chunks and fall back gracefully
          if (switchAbortRef.current === controller) {
            switchAbortRef.current = null;
          }
          setIsSwitchingVoice(false);
          if (needsRechunk || didSplit) {
            chunkProfileRef.current = engineAfter;
            sentencesRef.current = targetChunks;
            sentenceIndexRef.current = targetIdx;
            setSentences(targetChunks);
            setCurrentSentenceIndex(targetIdx);
          }
          if (isPlayingRef.current) {
            await playSentenceAtIndex(targetIdx);
          }
        } finally {
          if (switchAbortRef.current === controller) {
            switchAbortRef.current = null;
          }
          if (token === switchTokenRef.current) {
            setIsSwitchingVoice(false);
          }
        }
        return;
      }

      // Abort stale background prefetches for the old voice
      audioEngine.clearPendingPrefetches();

      // Not currently playing (or in offline/web-speech fallback): re-chunk immediately if needed
      if (needsRechunk && activeChapterRef.current) {
        const rechunked = buildChunksForChapter(
          activeChapterRef.current,
          merged.voiceId,
          pronunciationRulesRef.current
        );
        const mappedIdx = findChunkIndexForParagraph(rechunked, prevPara);
        chunkProfileRef.current = engineAfter;
        sentencesRef.current = rechunked;
        sentenceIndexRef.current = mappedIdx;
        setSentences(rechunked);
        setCurrentSentenceIndex(mappedIdx);
      }

      if (isPlayingRef.current) {
        await playSentenceAtIndex(sentenceIndexRef.current);
      }
    },
    [
      playSentenceAtIndex,
      prewarmNextChapterIfNeeded,
      resolveVoiceSwitchTarget,
      schedulePersistSettings,
    ]
  );

  const setSleepTimerDuration = useCallback((minutes: number) => {
    audioEngine.setVolumeFactor(1);
    ambientAudio.setMasterFactor(1);
    setSleepTimer(startDurationTimer(minutes));
  }, []);

  const setSleepTimerEndOfChapter = useCallback(() => {
    audioEngine.setVolumeFactor(1);
    ambientAudio.setMasterFactor(1);
    setSleepTimer(startEndOfChapterTimer());
  }, []);

  const cancelSleepTimer = useCallback(() => {
    audioEngine.setVolumeFactor(1);
    ambientAudio.setMasterFactor(1);
    setSleepTimer(createInitialSleepTimer());
  }, []);

  const cancelOfflineDownload = useCallback(() => {
    if (offlineDownloadAbortRef.current) {
      offlineDownloadAbortRef.current.abort();
      offlineDownloadAbortRef.current = null;
    }
    setOfflineDownload({ active: false, done: 0, total: 0, label: "" });
    setOfflineDownloadProgress(null);
  }, []);

  const runOfflineChapterPrewarm = useCallback(
    async (novelId: string, startChapterIndex: number, chapterCount: number) => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setOfflineDownload({
          active: false,
          done: 0,
          total: 0,
          label: "Đang ngoại tuyến, hãy kết nối mạng để tải trước chương.",
        });
        return;
      }

      if (offlineDownloadAbortRef.current) {
        offlineDownloadAbortRef.current.abort();
      }
      const controller = new AbortController();
      offlineDownloadAbortRef.current = controller;

      const count = Math.max(1, Math.min(20, Math.floor(chapterCount)));
      const startIndex = Math.max(1, Math.floor(startChapterIndex));
      const targetSettings = settingsRef.current;

      setOfflineDownload({
        active: true,
        done: 0,
        total: 0,
        label: "Đang chuẩn bị danh sách chương...",
      });
      setOfflineDownloadProgress({ current: 0, total: count });

      try {
        const currentChap = activeChapterRef.current;
        const currentNovel = activeNovelRef.current;
        const loadedChapters: Chapter[] = [];
        for (let offset = 0; offset < count; offset++) {
          if (controller.signal.aborted) return;
          const targetIndex = startIndex + offset;
          const chap =
            currentNovel?.id === novelId && currentChap?.index === targetIndex
              ? currentChap
              : await getChapter(novelId, targetIndex);
          if (controller.signal.aborted) return;
          if (!chap) break;
          loadedChapters.push(chap);
        }

        const tasks: Array<{ chapterIndex: number; sentence: TTSSentence }> = [];
        for (const chap of loadedChapters) {
          const chunks = buildChunksForChapter(
            chap,
            targetSettings.voiceId,
            pronunciationRulesRef.current
          );
          for (const sentence of chunks) {
            tasks.push({ chapterIndex: chap.index, sentence });
          }
        }

        if (controller.signal.aborted) return;
        if (tasks.length === 0) {
          setOfflineDownload({
            active: false,
            done: 0,
            total: 0,
            label: "Không tìm thấy đoạn văn bản nào để tải.",
          });
          setOfflineDownloadProgress(null);
          return;
        }

        const total = tasks.length;
        let done = 0;
        let cursor = 0;
        setOfflineDownload({
          active: true,
          done: 0,
          total,
          label: `Đang tải C.${loadedChapters[0].index} (0/${total})`,
        });
        setOfflineDownloadProgress({ current: 0, total });

        const workerCount = Math.min(2, total);
        const runWorker = async () => {
          while (!controller.signal.aborted) {
            const nextIdx = cursor++;
            if (nextIdx >= total) break;
            const task = tasks[nextIdx];
            await audioEngine.prewarmSentence(
              task.sentence,
              targetSettings,
              controller.signal
            );
            if (controller.signal.aborted) return;
            done += 1;
            setOfflineDownload({
              active: true,
              done,
              total,
              label: `Đang tải C.${task.chapterIndex} (${done}/${total})`,
            });
            setOfflineDownloadProgress({ current: done, total });
          }
        };

        await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

        if (!controller.signal.aborted) {
          setOfflineDownload({
            active: false,
            done: total,
            total,
            label: `Đã tải sẵn ${loadedChapters.length} chương (${total} đoạn) để nghe ngoại tuyến`,
          });
          setOfflineDownloadProgress(null);
        }
      } catch {
        if (!controller.signal.aborted) {
          setOfflineDownload({
            active: false,
            done: 0,
            total: 0,
            label: "Tải ngoại tuyến gặp sự cố mạng, vui lòng thử lại.",
          });
          setOfflineDownloadProgress(null);
        }
      } finally {
        if (offlineDownloadAbortRef.current === controller) {
          offlineDownloadAbortRef.current = null;
        }
      }
    },
    []
  );

  const downloadChaptersOffline = useCallback(
    async (novelId: string, startChapterIndex: number, count: number) => {
      await runOfflineChapterPrewarm(novelId, startChapterIndex, count);
    },
    [runOfflineChapterPrewarm]
  );

  const downloadUpcomingChapters = useCallback(
    async (chapterCount = 3) => {
      const novel = activeNovelRef.current;
      const currentChap = activeChapterRef.current;
      if (!novel || !currentChap) return;
      await runOfflineChapterPrewarm(novel.id, currentChap.index, chapterCount);
    },
    [runOfflineChapterPrewarm]
  );

  const prewarmChapter = useCallback((chapter: Chapter) => {
    if (isActiveRef.current) return;
    if (!settingsLoadedRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    const currentSettings = settingsRef.current;
    if (currentSettings.provider === "web-speech") return;
    // Never auto-prewarm Gemini Pro voices on page load to protect 10 RPD quota
    if (isGeminiVoice(currentSettings.voiceId)) return;

    const chunks = buildChunksForChapter(
      chapter,
      currentSettings.voiceId,
      pronunciationRulesRef.current
    );
    const firstChunk = chunks[0];
    if (!firstChunk) return;

    void audioEngine.prewarmSentence(firstChunk, currentSettings);
  }, []);

  const prewarmVoiceForCurrentChunk = useCallback(
    (voiceId: string) => {
      if (!isActiveRef.current) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (sentencesRef.current.length === 0) return;

      const voiceSpec = resolveVoiceSpec(voiceId, loadCustomGeminiVoices());
      // ONLY pre-warm unlimited free voices (tiktok / edge); never burn paid/quota APIs
      if (voiceSpec.engine !== "tiktok" && voiceSpec.engine !== "edge") return;
      if (voiceSpec.id === settingsRef.current.voiceId) return;

      const targetSettings: TTSSettings = {
        ...settingsRef.current,
        voiceId: voiceSpec.id,
        provider: "edge-tts",
        rate: settingsRef.current.rate,
        pitch: voiceSpec.engine === "edge" ? settingsRef.current.pitch : 0,
      };
      const { targetSentence } = resolveVoiceSwitchTarget(targetSettings);
      if (!targetSentence) return;

      void audioEngine.prewarmSentence(targetSentence, targetSettings);
    },
    [resolveVoiceSwitchTarget]
  );

  const stopPreview = useCallback(() => {
    previewTokenRef.current += 1;
    audioEngine.stopPreview();
    setPreviewingVoiceId(null);
    setPreviewLoading(false);
    setPreviewError(null);
  }, []);

  const previewVoice = useCallback(
    async (
      voiceId: string,
      rate?: number,
      pitch?: number,
      customText?: string
    ) => {
      audioEngine.unlockAudioSession();
      const token = ++previewTokenRef.current;
      const voiceSpec = resolveVoiceSpec(voiceId, loadCustomGeminiVoices());
      const previewSettings: TTSSettings = {
        ...settingsRef.current,
        voiceId,
        rate: rate ?? settingsRef.current.rate,
        pitch:
          pitch ??
          (voiceSpec?.engine === "edge" ? settingsRef.current.pitch : 0),
      };
      const cleanedCustom = customText
        ? truncateAtWordBoundary(customText.replace(/\s+/g, " ").trim(), 160)
        : "";
      const sampleText =
        cleanedCustom ||
        "Gió đêm thổi nhẹ qua mái hiên, ánh trăng bạc trải dài trên con đường đá cổ kính.";

      setPreviewingVoiceId(voiceId);
      setPreviewLoading(true);
      setPreviewError(null);
      const clearIfCurrent = () => {
        if (previewTokenRef.current !== token) return;
        setPreviewingVoiceId(null);
        setPreviewLoading(false);
      };

      try {
        await audioEngine.playPreview(
          sampleText,
          previewSettings,
          () => {
            cancelPendingVoiceSwitch();
            wantsPlaybackRef.current = false;
            isPlayingRef.current = false;
            isLoadingRef.current = false;
            setIsPlaying(false);
            setIsLoading(false);
          },
          clearIfCurrent
        );
        if (previewTokenRef.current !== token) return;
        setPreviewLoading(false);
      } catch (err) {
        if (previewTokenRef.current === token) {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : "Không thể phát đoạn nghe thử, vui lòng thử lại.";
          setPreviewError(msg);
        }
        clearIfCurrent();
      }
    },
    [cancelPendingVoiceSwitch]
  );

  const coreValue = useMemo<TTSCoreContextValue>(
    () => ({
      isPlaying,
      isLoading,
      isSwitchingVoice,
      isActive,
      isFallbackMode,
      isProFallback,
      serverFallback,
      fallbackNotice,
      error,
      activeNovel,
      activeChapter,
      sentences,
      currentSentenceIndex,
      currentParagraphIndex,
      settings,
      offlineDownload,
      offlineDownloadProgress,
      isExpanded,
      previewingVoiceId,
      previewLoading,
      previewError,
      loadChapterForTTS,
      registerChapterChangeRequester,
      unregisterChapterChangeRequester,
      syncChapterOnNavigate,
      prewarmChapter,
      prewarmVoiceForCurrentChunk,
      downloadUpcomingChapters,
      downloadChaptersOffline,
      cancelOfflineDownload,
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
      stopPreview,
    }),
    [
      isPlaying,
      isLoading,
      isSwitchingVoice,
      isActive,
      isFallbackMode,
      isProFallback,
      serverFallback,
      fallbackNotice,
      error,
      activeNovel,
      activeChapter,
      sentences,
      currentSentenceIndex,
      currentParagraphIndex,
      settings,
      offlineDownload,
      offlineDownloadProgress,
      isExpanded,
      previewingVoiceId,
      previewLoading,
      previewError,
      loadChapterForTTS,
      registerChapterChangeRequester,
      unregisterChapterChangeRequester,
      syncChapterOnNavigate,
      prewarmChapter,
      prewarmVoiceForCurrentChunk,
      downloadUpcomingChapters,
      downloadChaptersOffline,
      cancelOfflineDownload,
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
      stopPreview,
    ]
  );

  const activeChapterId = activeChapter?.id ?? null;
  const activeSentence = sentences[currentSentenceIndex] ?? null;
  const sentenceCount = sentences.length;
  const autoScroll = settings.autoScroll;

  const readerStateValue = useMemo<TTSReaderStateValue>(
    () => ({
      isActive,
      isPlaying,
      isLoading,
      activeChapterId,
      activeSentence,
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
      isPlaying,
      isLoading,
      activeChapterId,
      activeSentence,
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
      registerChapterChangeRequester,
      unregisterChapterChangeRequester,
      syncChapterOnNavigate,
      prewarmChapter,
      playFromParagraph,
      togglePlay,
    }),
    [
      isActive,
      loadChapterForTTS,
      registerChapterChangeRequester,
      unregisterChapterChangeRequester,
      syncChapterOnNavigate,
      prewarmChapter,
      playFromParagraph,
      togglePlay,
    ]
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
