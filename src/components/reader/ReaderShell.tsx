"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  List,
  Maximize2,
  Minimize2,
  Play,
  SlidersHorizontal,
  Sparkles,
  Volume2,
} from "lucide-react";
import {
  addBookmark,
  deleteBookmark,
  getChapter,
  saveProgress,
  saveSettings,
} from "@/lib/db/database";
import { stripDuplicateChapterTitle } from "@/lib/db/importer";
import {
  useTTSReaderControls,
  useTTSReaderState,
} from "@/lib/tts/TTSContext";
import { audioEngine } from "@/lib/tts/audioEngine";
import { resolveReadingPosition } from "@/lib/tts/sentenceSplitter";
import {
  PLAYER_ROW_HEIGHT_PX,
  ReaderPlayerRow,
} from "@/components/audio/ReaderPlayerRow";
import { dispatchSettingsUpdated } from "@/components/reader/AppProviders";
import {
  ReaderSettingsSheet,
  type SettingsTab,
} from "@/components/reader/ReaderSettingsSheet";
import { TocDrawer } from "@/components/reader/TocDrawer";
import { BookmarkDrawer } from "@/components/reader/BookmarkDrawer";
import { AIAssistDrawer } from "@/components/reader/AIAssistDrawer";
import type {
  Bookmark,
  Chapter,
  Novel,
  ReaderFontId,
  ReaderSettings,
  ReadingProgress,
} from "@/types/novel";

interface ReaderShellProps {
  novel: Novel;
  chapter: Chapter;
  previousChapter?: Chapter;
  chapters: Chapter[];
  initialProgress?: ReadingProgress;
  initialBookmarks: Bookmark[];
  initialSettings: ReaderSettings;
}

const FONT_CLASS_MAP: Record<ReaderFontId, string> = {
  literata: "font-reader-literata",
  lora: "font-reader-lora",
  merriweather: "font-reader-merriweather",
  "be-vietnam-pro": "font-reader-be-vietnam",
};

interface ChapterParagraphListProps {
  chapterId: string;
  paragraphs: string[];
  bookmarkedParagraphSet: Set<number>;
  fontClassName: string;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  registerParagraphRef: (idx: number, el: HTMLParagraphElement | null) => void;
  onStartTTSFromParagraph: (idx: number) => void;
}

const ChapterParagraphList = React.memo(function ChapterParagraphList({
  chapterId,
  paragraphs,
  bookmarkedParagraphSet,
  fontClassName,
  fontSize,
  lineHeight,
  paragraphSpacing,
  registerParagraphRef,
  onStartTTSFromParagraph,
}: ChapterParagraphListProps) {
  const handleListenButtonClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const idxAttr = e.currentTarget.getAttribute("data-listen-index");
      if (idxAttr !== null) {
        onStartTTSFromParagraph(Number(idxAttr));
      }
    },
    [onStartTTSFromParagraph]
  );

  return (
    <article
      className={`${fontClassName} select-text`}
      style={{
        fontSize: `${fontSize}px`,
        lineHeight,
      }}
    >
      {paragraphs.map((paragraph, idx) => {
        const isBookmarked = bookmarkedParagraphSet.has(idx);

        return (
          <div
            key={`${chapterId}-p-${idx}`}
            className="cv-paragraph group relative"
            style={{ marginBottom: `${paragraphSpacing}em` }}
          >
            <p
              ref={(el) => registerParagraphRef(idx, el)}
              data-paragraph-index={idx}
              className="rounded-xl px-2 py-0.5"
              style={{
                backgroundColor: "transparent",
                borderLeft: isBookmarked
                  ? "3px solid var(--reader-accent)"
                  : "3px solid transparent",
              }}
            >
              {paragraph}
            </p>

            {/* Quick TTS listen-from-paragraph button on hover/focus */}
            <button
              type="button"
              data-listen-index={idx}
              onClick={handleListenButtonClick}
              aria-label={`Nghe từ đoạn ${idx + 1}`}
              title="Nghe từ đoạn này"
              className="absolute -right-1 top-1 hidden h-7 w-7 items-center justify-center rounded-lg opacity-0 shadow-sm transition-opacity group-hover:flex group-hover:opacity-80 hover:!opacity-100 sm:flex"
              style={{
                backgroundColor: "var(--reader-surface)",
                color: "var(--reader-accent)",
              }}
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </article>
  );
});

const AUTO_SCROLL_USER_PAUSE_MS = 5000;
const AUTO_SCROLL_DEADBAND_PX = 28;
const AUTO_SCROLL_LARGE_JUMP_PX = 240;
const AUTO_SCROLL_STOP_EPSILON_PX = 2;
const AUTO_SCROLL_EYE_LINE_RATIO = 0.38;

const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
]);

const INTERACTIVE_TOUCH_SELECTOR =
  'button, a, input, select, textarea, [role="button"], header, footer, [data-testid="mini-player"]';

const ReaderTTSAutoScroller = React.memo(function ReaderTTSAutoScroller({
  chapterId,
  paragraphRefs,
}: {
  chapterId: string;
  paragraphRefs: React.RefObject<Map<number, HTMLParagraphElement>>;
}) {
  const {
    isActive,
    isPlaying,
    isLoading,
    activeChapterId,
    activeSentence,
    autoScroll,
  } = useTTSReaderState();

  const shouldFollow =
    isActive &&
    (isPlaying || isLoading) &&
    activeChapterId === chapterId &&
    autoScroll &&
    activeSentence !== null;

  // Refs for zero-re-render continuous glide & user scroll yield
  const activeSentenceRef = useRef(activeSentence);
  const syncScrollFnRef = useRef<(() => void) | null>(null);
  const staleAudioSrcRef = useRef<string | null>(null);
  const lastSentenceKeyRef = useRef<string | null>(null);
  const userPausedUntilRef = useRef(0);
  const resumeTimerRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const glideTargetYRef = useRef<number | null>(null);
  const lastAutoScrollYRef = useRef<number | null>(null);
  const autoScrollGraceUntilRef = useRef(0);
  const smoothJumpRef = useRef<{
    startY: number;
    targetY: number;
    until: number;
  } | null>(null);

  // Track sentence transitions so stale audio.currentTime from the previous chunk
  // never causes a brief jump to the end of the newly started chunk, and trigger
  // an immediate position sync without tearing down audio/window listeners.
  useEffect(() => {
    activeSentenceRef.current = activeSentence;
    if (!activeSentence) {
      lastSentenceKeyRef.current = null;
      staleAudioSrcRef.current = null;
      return;
    }
    const nextKey = `${activeSentence.globalIndex}:${activeSentence.paragraphIndex}:${activeSentence.text.length}`;
    if (lastSentenceKeyRef.current !== null && lastSentenceKeyRef.current !== nextKey) {
      const audio = audioEngine.getAudioElement();
      const src = audio?.currentSrc || audio?.src || "";
      if (audio && (audio.ended || (src && audio.currentTime > 0.35))) {
        staleAudioSrcRef.current = src || "__ended__";
      } else {
        staleAudioSrcRef.current = null;
      }
    }
    lastSentenceKeyRef.current = nextKey;
    syncScrollFnRef.current?.();
  }, [activeSentence]);

  // Clear user pause whenever auto-scroll or playback starts/resumes
  useEffect(() => {
    if (shouldFollow) {
      userPausedUntilRef.current = 0;
    }
  }, [shouldFollow]);

  useEffect(() => {
    if (!shouldFollow) {
      syncScrollFnRef.current = null;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
      glideTargetYRef.current = null;
      smoothJumpRef.current = null;
      return;
    }

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const stopGlide = () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      glideTargetYRef.current = null;
    };

    const getPlaybackFraction = (audio: HTMLAudioElement | null): number => {
      if (!audio) return 0;
      const src = audio.currentSrc || audio.src || "";
      if (staleAudioSrcRef.current) {
        if (
          !audio.ended &&
          ((src && src !== staleAudioSrcRef.current) || audio.currentTime <= 0.35)
        ) {
          staleAudioSrcRef.current = null;
        } else {
          return 0;
        }
      }
      if (
        audio.ended ||
        audio.paused ||
        audio.readyState < 1 ||
        !Number.isFinite(audio.duration) ||
        audio.duration <= 0.05 ||
        !Number.isFinite(audio.currentTime)
      ) {
        return 0;
      }
      return Math.min(1, Math.max(0, audio.currentTime / audio.duration));
    };

    const computeTargetY = (): number | null => {
      const sentence = activeSentenceRef.current;
      if (!sentence) return null;
      const audio = audioEngine.getAudioElement();
      const frac = getPlaybackFraction(audio);
      const { paragraphIndex, localFrac } = resolveReadingPosition(sentence, frac);

      const targetEl =
        paragraphRefs.current.get(paragraphIndex) ??
        paragraphRefs.current.get(sentence.paragraphIndex);
      if (!targetEl) return null;

      const rect = targetEl.getBoundingClientRect();
      const targetElTopDoc = rect.top + window.scrollY;
      const rawTargetY =
        targetElTopDoc +
        targetEl.offsetHeight * localFrac -
        window.innerHeight * AUTO_SCROLL_EYE_LINE_RATIO;

      const maxScrollY = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      return Math.min(maxScrollY, Math.max(0, rawTargetY));
    };

    const stepGlide = (now: number) => {
      rafIdRef.current = null;

      if (now < userPausedUntilRef.current) {
        glideTargetYRef.current = null;
        return;
      }

      const targetY = glideTargetYRef.current;
      if (targetY === null) return;

      const currentY = window.scrollY;
      const diff = targetY - currentY;

      if (Math.abs(diff) <= AUTO_SCROLL_STOP_EPSILON_PX) {
        window.scrollTo(0, targetY);
        lastAutoScrollYRef.current = window.scrollY;
        autoScrollGraceUntilRef.current = performance.now() + 80;
        glideTargetYRef.current = null;
        return;
      }

      const dt =
        lastFrameTimeRef.current > 0
          ? Math.min(50, Math.max(8, now - lastFrameTimeRef.current))
          : 16;
      lastFrameTimeRef.current = now;

      // Frame-rate-independent exponential easing (~180ms time constant: silky on 60Hz & 144Hz)
      const alpha = 1 - Math.exp(-dt / 180);
      const rawStep = diff * alpha;
      const clampedStep =
        Math.sign(diff) *
        Math.min(Math.abs(diff), Math.max(0.5, Math.abs(rawStep)));

      const beforeY = window.scrollY;
      window.scrollTo(0, beforeY + clampedStep);
      const afterY = window.scrollY;
      lastAutoScrollYRef.current = afterY;
      autoScrollGraceUntilRef.current = performance.now() + 80;

      // Stop immediately if browser hit document scroll bounds (zero idle CPU)
      if (Math.abs(afterY - beforeY) < 0.1) {
        glideTargetYRef.current = null;
        return;
      }

      rafIdRef.current = window.requestAnimationFrame(stepGlide);
    };

    const syncScrollPosition = () => {
      const now = performance.now();
      if (now < userPausedUntilRef.current) return;

      const targetY = computeTargetY();
      if (targetY === null) return;

      // Let an in-flight large native smooth jump finish without jittering
      const jump = smoothJumpRef.current;
      if (jump) {
        if (
          now < jump.until &&
          Math.abs(window.scrollY - jump.targetY) > 32 &&
          Math.abs(targetY - jump.targetY) < AUTO_SCROLL_LARGE_JUMP_PX
        ) {
          return;
        }
        smoothJumpRef.current = null;
      }

      const currentY = window.scrollY;
      const distance = Math.abs(targetY - currentY);

      // Deadband prevents micro-jitter while reading steady lines
      if (distance <= AUTO_SCROLL_DEADBAND_PX) {
        return;
      }

      if (prefersReducedMotion) {
        stopGlide();
        window.scrollTo({ top: targetY, behavior: "auto" });
        lastAutoScrollYRef.current = window.scrollY;
        autoScrollGraceUntilRef.current = performance.now() + 80;
        return;
      }

      if (distance > AUTO_SCROLL_LARGE_JUMP_PX) {
        stopGlide();
        smoothJumpRef.current = {
          startY: currentY,
          targetY,
          until: now + 1500,
        };
        lastAutoScrollYRef.current = currentY;
        autoScrollGraceUntilRef.current = now + 120;
        window.scrollTo({ top: targetY, behavior: "smooth" });
        return;
      }

      // Steady continuous playback: smoothly ease on lightweight rAF glide
      glideTargetYRef.current = targetY;
      if (rafIdRef.current === null) {
        lastFrameTimeRef.current = 0;
        rafIdRef.current = window.requestAnimationFrame(stepGlide);
      }
    };

    syncScrollFnRef.current = syncScrollPosition;

    const pauseForUserScroll = () => {
      userPausedUntilRef.current = performance.now() + AUTO_SCROLL_USER_PAUSE_MS;
      stopGlide();
      smoothJumpRef.current = null;

      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
      }
      resumeTimerRef.current = window.setTimeout(() => {
        resumeTimerRef.current = null;
        if (performance.now() >= userPausedUntilRef.current) {
          syncScrollPosition();
        }
      }, AUTO_SCROLL_USER_PAUSE_MS + 40);
    };

    const onWheel = () => {
      pauseForUserScroll();
    };

    const onTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest(INTERACTIVE_TOUCH_SELECTOR)) {
        return;
      }
      pauseForUserScroll();
    };

    const onTouchMove = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest(INTERACTIVE_TOUCH_SELECTOR)) {
        return;
      }
      pauseForUserScroll();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key)) {
        pauseForUserScroll();
      }
    };

    // Detect scrollbar drag or external programmatic jumps so auto-scroll yields cleanly
    const onWindowScroll = () => {
      const now = performance.now();
      const y = window.scrollY;

      if (now < userPausedUntilRef.current) {
        pauseForUserScroll();
        return;
      }

      const jump = smoothJumpRef.current;
      if (jump && now < jump.until) {
        const lo = Math.min(jump.startY, jump.targetY) - 48;
        const hi = Math.max(jump.startY, jump.targetY) + 48;
        if (y < lo || y > hi) {
          pauseForUserScroll();
          return;
        }
        lastAutoScrollYRef.current = y;
        autoScrollGraceUntilRef.current = now + 120;
        if (Math.abs(y - jump.targetY) <= 4) {
          smoothJumpRef.current = null;
        }
        return;
      }

      if (now <= autoScrollGraceUntilRef.current) {
        return;
      }

      if (
        lastAutoScrollYRef.current === null ||
        Math.abs(y - lastAutoScrollYRef.current) > 24
      ) {
        pauseForUserScroll();
      }
    };

    const onAudioProgress = () => {
      syncScrollPosition();
    };

    const audio = audioEngine.getAudioElement();
    if (audio) {
      audio.addEventListener("timeupdate", onAudioProgress);
      audio.addEventListener("play", onAudioProgress);
      audio.addEventListener("playing", onAudioProgress);
      audio.addEventListener("seeked", onAudioProgress);
      audio.addEventListener("loadedmetadata", onAudioProgress);
    }

    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("keydown", onKeyDown, { passive: true });
    window.addEventListener("scroll", onWindowScroll, { passive: true });

    // Initial sync when playback / autoScroll activates
    syncScrollPosition();

    return () => {
      syncScrollFnRef.current = null;
      stopGlide();
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
      if (audio) {
        audio.removeEventListener("timeupdate", onAudioProgress);
        audio.removeEventListener("play", onAudioProgress);
        audio.removeEventListener("playing", onAudioProgress);
        audio.removeEventListener("seeked", onAudioProgress);
        audio.removeEventListener("loadedmetadata", onAudioProgress);
      }
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onWindowScroll);
    };
  }, [shouldFollow, paragraphRefs]);

  return null;
});

const ReaderProgressBar = React.memo(function ReaderProgressBar({
  scrollProgressBarRef,
  scrollPercentRef,
  initialScrollPercent,
}: {
  scrollProgressBarRef: React.RefObject<HTMLDivElement | null>;
  scrollPercentRef: React.RefObject<number>;
  initialScrollPercent: number;
}) {
  const { isActive, currentSentenceIndex, sentenceCount } = useTTSReaderState();

  useEffect(() => {
    if (!isActive && scrollProgressBarRef.current) {
      const ratio = Math.min(1, Math.max(0, scrollPercentRef.current / 100));
      scrollProgressBarRef.current.style.transform = `scaleX(${ratio})`;
    }
  }, [isActive, scrollProgressBarRef, scrollPercentRef]);

  if (isActive) {
    const ratio =
      sentenceCount > 0
        ? Math.min(1, Math.max(0, (currentSentenceIndex + 1) / sentenceCount))
        : 0;
    return (
      <div
        className="h-[2px] w-full overflow-hidden"
        style={{ backgroundColor: "var(--reader-border)" }}
      >
        <div
          className="gpu-progress-fill h-full w-full transition-transform duration-200"
          style={{
            transform: `scaleX(${ratio})`,
            backgroundColor: "var(--reader-accent)",
          }}
        />
      </div>
    );
  }

  const initialRatio = Math.min(1, Math.max(0, initialScrollPercent / 100));
  return (
    <div
      className="h-[2px] w-full overflow-hidden"
      style={{ backgroundColor: "var(--reader-border)" }}
    >
      <div
        ref={scrollProgressBarRef}
        className="gpu-progress-fill h-full w-full"
        style={{
          transform: `scaleX(${initialRatio})`,
          backgroundColor: "var(--reader-accent)",
        }}
      />
    </div>
  );
});

export function ReaderShell({
  novel,
  chapter,
  previousChapter,
  chapters,
  initialProgress,
  initialBookmarks,
  initialSettings,
}: ReaderShellProps) {
  const router = useRouter();
  const {
    isActive: isTTSActive,
    loadChapterForTTS,
    syncChapterOnNavigate,
    unregisterChapterChangeRequester,
    prewarmChapter,
    playFromParagraph,
    togglePlay,
  } = useTTSReaderControls();

  const [settings, setSettings] = useState<ReaderSettings>(initialSettings);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(initialBookmarks);
  const [toolbarsVisible, setToolbarsVisible] = useState<boolean>(true);
  const [tocOpen, setTocOpen] = useState<boolean>(initialSettings.sidebarPinned);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("display");
  const [bookmarkOpen, setBookmarkOpen] = useState<boolean>(false);
  const [aiOpen, setAiOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const initialParaIndex =
    initialProgress?.chapterIndex === chapter.index
      ? initialProgress.paragraphIndex
      : 0;
  const initialScrollPct =
    initialProgress?.chapterIndex === chapter.index
      ? initialProgress.scrollPercent
      : 0;

  // Snapshot for BookmarkDrawer (only updated when drawer opens to avoid re-renders on scroll)
  const [bookmarkParaIndex, setBookmarkParaIndex] =
    useState<number>(initialParaIndex);

  // AI smoothed convert view state
  const [smoothedParagraphs, setSmoothedParagraphs] = useState<string[] | null>(
    null
  );
  const [useSmoothedView, setUseSmoothedView] = useState<boolean>(false);

  const paragraphRefs = useRef<Map<number, HTMLParagraphElement>>(new Map());
  const currentParagraphIndexRef = useRef<number>(initialParaIndex);
  const scrollPercentRef = useRef<number>(initialScrollPct);
  const scrollProgressBarRef = useRef<HTMLDivElement | null>(null);
  const scrollPercentTextRef = useRef<HTMLSpanElement | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoredScrollRef = useRef<boolean>(false);
  const isTTSActiveRef = useRef<boolean>(isTTSActive);

  useEffect(() => {
    isTTSActiveRef.current = isTTSActive;
  }, [isTTSActive]);

  // Pre-warm chunk 0 silently 800ms after chapter mount (unlimited Edge voices only)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      prewarmChapter(chapter);
    }, 800);
    return () => {
      window.clearTimeout(timer);
    };
  }, [chapter, prewarmChapter]);

  const registerParagraphRef = useCallback(
    (idx: number, el: HTMLParagraphElement | null) => {
      if (el) paragraphRefs.current.set(idx, el);
      else paragraphRefs.current.delete(idx);
    },
    []
  );

  const hasPrevChapter = chapter.index > 1;
  const hasNextChapter = chapter.index < chapters.length;

  const displayedParagraphs = useMemo(() => {
    const rawParagraphs =
      useSmoothedView && smoothedParagraphs && smoothedParagraphs.length > 0
        ? smoothedParagraphs
        : chapter.paragraphs;
    return stripDuplicateChapterTitle(chapter.title, rawParagraphs);
  }, [chapter.paragraphs, chapter.title, smoothedParagraphs, useSmoothedView]);

  const bookmarkedParagraphSet = useMemo(() => {
    const set = new Set<number>();
    for (const bm of bookmarks) {
      if (bm.chapterIndex === chapter.index) {
        set.add(bm.paragraphIndex);
      }
    }
    return set;
  }, [bookmarks, chapter.index]);

  const handleUpdateSettings = useCallback(
    async (partial: Partial<ReaderSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...partial, updatedAt: Date.now() };
        dispatchSettingsUpdated(next);
        return next;
      });
      try {
        const saved = await saveSettings(partial);
        setSettings(saved);
        dispatchSettingsUpdated(saved);
      } catch {
        // Keep optimistic UI state
      }
    },
    []
  );

  const navigateToChapter = useCallback(
    (targetIndex: number) => {
      if (targetIndex < 1 || targetIndex > chapters.length) return;
      if (isTTSActiveRef.current) {
        audioEngine.unlockAudioSession();
      }
      router.push(`/read/${novel.id}/${targetIndex}`);
    },
    [chapters.length, novel.id, router]
  );

  const handleRequestChapterChangeForTTS = useCallback(
    async (nextIndex: number): Promise<Chapter | null> => {
      const nextChapter = await getChapter(novel.id, nextIndex);
      if (!nextChapter) return null;
      router.push(`/read/${novel.id}/${nextIndex}`);
      return nextChapter;
    },
    [novel.id, router]
  );

  // Sync TTS chapter continuously across manual chapter/novel switches and
  // keep the active chapter-change requester registered while ReaderShell is mounted.
  useEffect(() => {
    syncChapterOnNavigate(
      novel,
      chapter,
      handleRequestChapterChangeForTTS,
      initialParaIndex
    );
    return () => {
      unregisterChapterChangeRequester(handleRequestChapterChangeForTTS);
    };
  }, [
    novel,
    chapter,
    handleRequestChapterChangeForTTS,
    initialParaIndex,
    syncChapterOnNavigate,
    unregisterChapterChangeRequester,
  ]);

  const handleStartTTS = useCallback(
    (fromParagraph?: number) => {
      loadChapterForTTS(
        novel,
        chapter,
        handleRequestChapterChangeForTTS
      );
      const targetPara =
        typeof fromParagraph === "number"
          ? fromParagraph
          : currentParagraphIndexRef.current;
      void playFromParagraph(targetPara);
    },
    [
      chapter,
      handleRequestChapterChangeForTTS,
      loadChapterForTTS,
      novel,
      playFromParagraph,
    ]
  );

  const handleToggleFullscreen = useCallback(async () => {
    if (typeof document === "undefined") return;
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore on iOS Safari where Fullscreen API is unsupported
    }
  }, []);

  // Sync fullscreen state with browser
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Restore scroll position on initial chapter load
  useEffect(() => {
    if (restoredScrollRef.current) return;
    restoredScrollRef.current = true;

    if (
      initialProgress &&
      initialProgress.chapterIndex === chapter.index &&
      initialProgress.paragraphIndex > 0
    ) {
      const targetEl = paragraphRefs.current.get(initialProgress.paragraphIndex);
      if (targetEl) {
        requestAnimationFrame(() => {
          targetEl.scrollIntoView({ behavior: "auto", block: "center" });
        });
      }
    }
  }, [chapter.index, initialProgress]);

  // IntersectionObserver for paragraph-level progress + passive rAF scroll progress bar (zero React re-renders on scroll)
  useEffect(() => {
    const scheduleProgressSave = () => {
      if (progressTimerRef.current) {
        clearTimeout(progressTimerRef.current);
      }
      progressTimerRef.current = setTimeout(() => {
        saveProgress({
          novelId: novel.id,
          chapterIndex: chapter.index,
          paragraphIndex: currentParagraphIndexRef.current,
          scrollPercent: scrollPercentRef.current,
          lastReadAt: Date.now(),
        }).catch(() => {});
      }, 500);
    };

    const elements = Array.from(paragraphRefs.current.values());
    const visibleSet = new Set<number>();

    const observer =
      elements.length > 0
        ? new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const idx = Number(
                  entry.target.getAttribute("data-paragraph-index") ?? "0"
                );
                if (entry.isIntersecting) {
                  visibleSet.add(idx);
                } else {
                  visibleSet.delete(idx);
                }
              }

              if (visibleSet.size === 0) return;
              let topPara = Infinity;
              for (const idx of visibleSet) {
                if (idx < topPara) topPara = idx;
              }
              if (
                topPara === Infinity ||
                topPara === currentParagraphIndexRef.current
              ) {
                return;
              }

              currentParagraphIndexRef.current = topPara;
              scheduleProgressSave();
            },
            {
              rootMargin: "-15% 0px -65% 0px",
              threshold: 0.05,
            }
          )
        : null;

    if (observer) {
      for (const el of elements) {
        observer.observe(el);
      }
    }

    let rafId: number | null = null;
    const syncScrollVisuals = () => {
      rafId = null;
      const docHeight =
        document.documentElement.scrollHeight - window.innerHeight;
      const ratio =
        docHeight > 0
          ? Math.min(1, Math.max(0, window.scrollY / docHeight))
          : 1;
      const pct = Math.round(ratio * 100);

      if (scrollProgressBarRef.current) {
        scrollProgressBarRef.current.style.transform = `scaleX(${ratio})`;
      }

      if (pct !== scrollPercentRef.current) {
        scrollPercentRef.current = pct;
        if (scrollPercentTextRef.current) {
          scrollPercentTextRef.current.textContent = `${pct}%`;
        }
        scheduleProgressSave();
      }
    };

    const onScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(syncScrollVisuals);
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", onScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      if (progressTimerRef.current) {
        clearTimeout(progressTimerRef.current);
      }
    };
  }, [chapter.index, displayedParagraphs.length, novel.id]);

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === "ArrowLeft") {
        if (hasPrevChapter) {
          e.preventDefault();
          navigateToChapter(chapter.index - 1);
        }
      } else if (e.key === "ArrowRight") {
        if (hasNextChapter) {
          e.preventDefault();
          navigateToChapter(chapter.index + 1);
        }
      } else if (e.code === "Space") {
        e.preventDefault();
        if (isTTSActiveRef.current) {
          void togglePlay();
        } else {
          handleStartTTS(currentParagraphIndexRef.current);
        }
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        handleUpdateSettings({
          fontSize: Math.min(32, settings.fontSize + 1),
        });
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        handleUpdateSettings({
          fontSize: Math.max(14, settings.fontSize - 1),
        });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    chapter.index,
    handleStartTTS,
    handleToggleFullscreen,
    handleUpdateSettings,
    hasNextChapter,
    hasPrevChapter,
    navigateToChapter,
    settings.fontSize,
    togglePlay,
  ]);

  // One-handed iPhone UX: tap middle 40% zone to toggle toolbars
  const handleContentAreaClick = (e: React.MouseEvent<HTMLElement>) => {
    const selection = window.getSelection()?.toString();
    if (selection && selection.length > 0) return;

    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select, textarea, [role='button']")) {
      return;
    }

    const vh = window.innerHeight;
    if (e.clientY >= vh * 0.3 && e.clientY <= vh * 0.7) {
      setToolbarsVisible((v) => !v);
    }
  };

  // Bookmark handlers
  const handleAddBookmark = async (
    paragraphIndex: number,
    excerpt: string,
    note: string
  ) => {
    const created = await addBookmark({
      novelId: novel.id,
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      paragraphIndex,
      excerpt,
      note,
    });
    setBookmarks((prev) => [created, ...prev]);
  };

  const handleDeleteBookmark = async (id: string) => {
    await deleteBookmark(id);
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
  };

  const handleUpdateBookmarkNote = async (bm: Bookmark, newNote: string) => {
    await deleteBookmark(bm.id);
    const recreated = await addBookmark({
      novelId: bm.novelId,
      chapterIndex: bm.chapterIndex,
      chapterTitle: bm.chapterTitle,
      paragraphIndex: bm.paragraphIndex,
      excerpt: bm.excerpt,
      note: newNote,
    });
    setBookmarks((prev) =>
      prev.map((item) => (item.id === bm.id ? recreated : item))
    );
  };

  const handleJumpToBookmark = (targetChapterIdx: number, paraIdx: number) => {
    if (targetChapterIdx !== chapter.index) {
      if (isTTSActiveRef.current) {
        audioEngine.unlockAudioSession();
      }
      saveProgress({
        novelId: novel.id,
        chapterIndex: targetChapterIdx,
        paragraphIndex: paraIdx,
        scrollPercent: 0,
        lastReadAt: Date.now(),
      }).then(() => navigateToChapter(targetChapterIdx));
      return;
    }
    const el = paragraphRefs.current.get(paraIdx);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const extraBottomPadding = `calc(${PLAYER_ROW_HEIGHT_PX}px + env(safe-area-inset-bottom) + 56px)`;

  const handleCloseToc = useCallback(() => {
    setTocOpen(false);
    if (settings.sidebarPinned) {
      void handleUpdateSettings({ sidebarPinned: false });
    }
  }, [handleUpdateSettings, settings.sidebarPinned]);

  const handleToggleTocPin = useCallback(() => {
    void handleUpdateSettings({ sidebarPinned: !settings.sidebarPinned });
  }, [handleUpdateSettings, settings.sidebarPinned]);

  const handleOpenBookmark = useCallback(() => {
    setBookmarkParaIndex(currentParagraphIndexRef.current);
    setBookmarkOpen(true);
  }, []);

  const handleOpenAudioSettings = useCallback(() => {
    setSettingsTab("audio");
    setSettingsOpen(true);
  }, []);

  return (
    <div
      className="min-h-dvh-safe flex w-full overflow-x-clip"
      style={{
        backgroundColor: "var(--reader-bg)",
        color: "var(--reader-text)",
      }}
    >
      {/* Isolated TTS auto-scroll listener (does not re-render ReaderShell) */}
      <ReaderTTSAutoScroller
        chapterId={chapter.id}
        paragraphRefs={paragraphRefs}
      />

      {/* TOC Sidebar / Drawer */}
      <TocDrawer
        open={tocOpen}
        pinned={settings.sidebarPinned}
        onClose={handleCloseToc}
        onTogglePin={handleToggleTocPin}
        chapters={chapters}
        currentChapterIndex={chapter.index}
        novelTitle={novel.title}
        onSelectChapter={navigateToChapter}
      />

      {/* Main Reading Column */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Top Bar (Crisp opaque surface — zero full-width backdrop-blur GPU stall) */}
        <header
          className={`gpu-transition safe-top fixed left-0 right-0 top-0 z-30 border-b ${
            toolbarsVisible
              ? "translate-y-0 opacity-100"
              : "-translate-y-full opacity-0 pointer-events-none"
          } ${settings.sidebarPinned && tocOpen ? "lg:left-80" : ""}`}
          style={{
            backgroundColor: "var(--reader-surface)",
            borderColor: "var(--reader-border)",
          }}
        >
          <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <Link
                href="/"
                aria-label="Về thư viện"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition hover:opacity-80 sm:h-11 sm:w-11"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                <ArrowLeft className="h-5 w-5" />
              </Link>
              {novel.coverUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={novel.coverUrl}
                  alt={novel.title}
                  className="h-9 w-7 shrink-0 rounded-sm border object-cover"
                  style={{ borderColor: "var(--reader-border)" }}
                />
              )}
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold leading-tight sm:text-[15px]">
                  {novel.title}
                </div>
                <div
                  className="truncate text-xs leading-tight"
                  style={{ color: "var(--reader-muted)" }}
                >
                  {chapter.title}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setTocOpen(true)}
                aria-label="Mục lục"
                title="Mục lục"
                className="flex h-10 w-10 items-center justify-center rounded-full transition hover:opacity-80 sm:h-11 sm:w-11"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                <List className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={handleOpenBookmark}
                aria-label="Dấu trang"
                title="Dấu trang"
                className="flex h-10 w-10 items-center justify-center rounded-full transition-opacity hover:opacity-80 sm:h-11 sm:w-11"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                <BookmarkIcon className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => setAiOpen(true)}
                aria-label="Trợ lý AI"
                title="Trợ lý AI Gemini"
                className="flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition hover:opacity-85 sm:h-11 sm:text-sm"
                style={{
                  backgroundColor:
                    "color-mix(in srgb, var(--reader-accent) 16%, transparent)",
                  color: "var(--reader-accent)",
                }}
              >
                <Sparkles className="h-4 w-4" />
                <span className="hidden sm:inline">AI</span>
              </button>

              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label="Toàn màn hình"
                title="Toàn màn hình (Phím F)"
                className="hidden h-10 w-10 items-center justify-center rounded-full transition hover:opacity-80 sm:flex sm:h-11 sm:w-11"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                {isFullscreen ? (
                  <Minimize2 className="h-5 w-5" />
                ) : (
                  <Maximize2 className="h-5 w-5" />
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Reading Content */}
        <main
          onClick={handleContentAreaClick}
          className="mx-auto w-full flex-1 pt-20 sm:pt-24"
          style={{
            maxWidth: `${settings.contentWidth}px`,
            paddingLeft: `${settings.pageMargin}px`,
            paddingRight: `${settings.pageMargin}px`,
            paddingBottom: extraBottomPadding,
          }}
        >
          {/* Chapter Title Header (Clean centered book style inspired by lohi2.com) */}
          <div className="mb-10 pt-4 text-center">
            <div
              className="mb-2 flex items-center justify-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em]"
              style={{ color: "var(--reader-muted)" }}
            >
              <span>
                Chương {chapter.index}/{chapters.length}
              </span>
              <span aria-hidden="true">·</span>
              <span className="normal-case tracking-normal">
                {chapter.wordCount.toLocaleString("vi-VN")} chữ ·{" "}
                <span ref={scrollPercentTextRef}>{initialScrollPct}%</span>
              </span>
            </div>
            <h1
              className={`text-2xl font-bold leading-snug sm:text-[28px] ${FONT_CLASS_MAP[settings.fontFamily]}`}
            >
              {chapter.title}
            </h1>
            <div
              className="mt-3 text-[11px] opacity-55"
              style={{ color: "var(--reader-muted)" }}
              aria-hidden="true"
            >
              ✻
            </div>
            {useSmoothedView && smoothedParagraphs && (
              <div
                className="mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--reader-highlight-bg)",
                  color: "var(--reader-accent)",
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Đang hiển thị bản AI biên tập mượt
              </div>
            )}
          </div>

          {/* Memoized Paragraphs (Zero re-renders on scroll / TTS / sleepTimer) */}
          <ChapterParagraphList
            chapterId={chapter.id}
            paragraphs={displayedParagraphs}
            bookmarkedParagraphSet={bookmarkedParagraphSet}
            fontClassName={FONT_CLASS_MAP[settings.fontFamily]}
            fontSize={settings.fontSize}
            lineHeight={settings.lineHeight}
            paragraphSpacing={settings.paragraphSpacing}
            registerParagraphRef={registerParagraphRef}
            onStartTTSFromParagraph={handleStartTTS}
          />

          {/* End-of-chapter Prev / Next navigation */}
          <nav
            aria-label="Chuyển chương"
            className="mt-10 grid grid-cols-2 gap-3 border-t pt-6"
            style={{ borderColor: "var(--reader-border)" }}
          >
            <button
              type="button"
              disabled={!hasPrevChapter}
              onClick={() => navigateToChapter(chapter.index - 1)}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border px-4 py-3 text-sm font-semibold transition active:scale-[0.99] disabled:opacity-40"
              style={{
                backgroundColor: "var(--reader-surface)",
                borderColor: "var(--reader-border)",
              }}
            >
              <ChevronLeft className="h-4 w-4" />
              <span>Chương trước</span>
            </button>

            <button
              type="button"
              disabled={!hasNextChapter}
              onClick={() => navigateToChapter(chapter.index + 1)}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold text-white transition active:scale-[0.99] disabled:opacity-40"
              style={{ backgroundColor: "var(--reader-accent)" }}
            >
              <span>Chương sau</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </nav>
        </main>

        {/* Single Unified Bottom Control + Audio Bar (Crisp opaque surface — zero backdrop-blur stall) */}
        <footer
          data-testid={isTTSActive ? "mini-player" : "reader-bottom-bar"}
          className={`gpu-transition safe-bottom-bar fixed bottom-0 left-0 right-0 z-30 border-t ${
            toolbarsVisible || isTTSActive
              ? "translate-y-0 opacity-100"
              : "translate-y-full opacity-0 pointer-events-none"
          } ${settings.sidebarPinned && tocOpen ? "lg:left-80" : ""}`}
          style={{
            backgroundColor: "var(--reader-surface)",
            borderColor: "var(--reader-border)",
          }}
        >
          {/* Thin top progress line (GPU-only scaleX transform) */}
          <ReaderProgressBar
            scrollProgressBarRef={scrollProgressBarRef}
            scrollPercentRef={scrollPercentRef}
            initialScrollPercent={initialScrollPct}
          />

          {isTTSActive ? (
            <ReaderPlayerRow onOpenAudioSettings={handleOpenAudioSettings} />
          ) : (
            <div
              className="mx-auto grid max-w-4xl grid-cols-5 items-center px-3 sm:px-6"
              style={{ height: `${PLAYER_ROW_HEIGHT_PX}px` }}
            >
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={!hasPrevChapter}
                  onClick={() => navigateToChapter(chapter.index - 1)}
                  aria-label="Chương trước"
                  title="Chương trước (←)"
                  className="flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-30 sm:h-12 sm:w-12"
                >
                  <ChevronLeft className="h-5 w-5 sm:h-5.5 sm:w-5.5" />
                </button>
              </div>

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setTocOpen(true)}
                  aria-label="Mục lục"
                  title="Mục lục"
                  className="flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 sm:h-12 sm:w-12"
                >
                  <List className="h-5 w-5 sm:h-5.5 sm:w-5.5" />
                </button>
              </div>

              {/* Elevated Center Listen Button (lohi2.com signature) */}
              <div className="flex justify-center">
                <button
                  type="button"
                  data-testid="tts-play-trigger"
                  onClick={() => handleStartTTS()}
                  aria-label="Nghe đọc truyện"
                  title="Nghe truyện (Phím Space)"
                  className="flex h-13 w-13 -translate-y-2.5 items-center justify-center rounded-full shadow-lg transition active:scale-95 sm:h-14 sm:w-14"
                  style={{
                    backgroundColor: "var(--reader-text)",
                    color: "var(--reader-bg)",
                    boxShadow:
                      "0 8px 20px -4px color-mix(in srgb, var(--reader-text) 45%, transparent), 0 0 0 3px var(--reader-surface)",
                  }}
                >
                  <Play className="h-6 w-6 translate-x-0.5" />
                </button>
              </div>

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsTab("display");
                    setSettingsOpen(true);
                  }}
                  aria-label="Cài đặt"
                  title="Cài đặt giao diện & giọng đọc"
                  className="flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 sm:h-12 sm:w-12"
                >
                  <SlidersHorizontal className="h-5 w-5 sm:h-5.5 sm:w-5.5" />
                </button>
              </div>

              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={!hasNextChapter}
                  onClick={() => navigateToChapter(chapter.index + 1)}
                  aria-label="Chương sau"
                  title="Chương sau (→)"
                  className="flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-30 sm:h-12 sm:w-12"
                >
                  <ChevronRight className="h-5 w-5 sm:h-5.5 sm:w-5.5" />
                </button>
              </div>
            </div>
          )}
        </footer>
      </div>

      {/* Drawers & Sheets */}
      <ReaderSettingsSheet
        open={settingsOpen}
        tab={settingsTab}
        onTabChange={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdate={handleUpdateSettings}
      />

      <BookmarkDrawer
        open={bookmarkOpen}
        onClose={() => setBookmarkOpen(false)}
        bookmarks={bookmarks}
        currentChapterTitle={chapter.title}
        currentParagraphIndex={bookmarkParaIndex}
        currentParagraphText={displayedParagraphs[bookmarkParaIndex] ?? ""}
        onAddBookmark={handleAddBookmark}
        onDeleteBookmark={handleDeleteBookmark}
        onUpdateBookmarkNote={handleUpdateBookmarkNote}
        onJumpToBookmark={handleJumpToBookmark}
      />

      <AIAssistDrawer
        key={chapter.id}
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        novelTitle={novel.title}
        currentChapter={chapter}
        previousChapter={previousChapter}
        geminiApiKey={settings.geminiApiKey}
        smoothedParagraphs={smoothedParagraphs}
        useSmoothedView={useSmoothedView}
        onApplySmoothed={setSmoothedParagraphs}
        onToggleSmoothedView={setUseSmoothedView}
      />

    </div>
  );
}
