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
  Pause,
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
  isChapterImageMarker,
  parseChapterImageMarker,
  resolveChapterOpening,
  type ChapterOpening,
  type ParsedChapterImageMarker,
} from "@/lib/reading/chapterImages";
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

function splitChapterTitleForDisplay(rawTitle: string): {
  label: string;
  title: string;
} {
  const clean = rawTitle.replace(/\s+/g, " ").trim();
  const chapterMatch = clean.match(
    /^((?:(?:Quyển|Tập|Phần)\s*(?:thứ\s*)?\d+\s*[:.·–—-]\s*)?(?:Chương|Hồi|Tiết|Chapter)\s*(?:thứ\s*)?\d+)\s*[:.·–—-]\s*(.+)$/i
  );
  if (chapterMatch) {
    return { label: chapterMatch[1].trim(), title: chapterMatch[2].trim() };
  }
  const chapterOnly = clean.match(
    /^((?:(?:Quyển|Tập|Phần)\s*(?:thứ\s*)?\d+\s*[:.·–—-]\s*)?(?:Chương|Hồi|Tiết|Chapter)\s*(?:thứ\s*)?\d+)\s*$/i
  );
  if (chapterOnly) {
    return { label: chapterOnly[1].trim(), title: "" };
  }
  const volumeMatch = clean.match(
    /^((?:Quyển|Tập|Phần)\s*(?:thứ\s*)?\d+)\s*[:.·–—-]\s*(.+)$/i
  );
  if (volumeMatch) {
    return { label: volumeMatch[1].trim(), title: volumeMatch[2].trim() };
  }
  return { label: "", title: clean };
}

function renderDropcapParagraph(text: string): React.ReactNode {
  const match = text.match(/^([“"«]?)(\p{L})([\s\S]*)$/u);
  if (!match) return text;
  return (
    <>
      {match[1] && (
        <span className="reader-dropcap-punct" aria-hidden="true">
          {match[1]}
        </span>
      )}
      <span className="reader-dropcap" aria-hidden="true">
        {match[2]}
      </span>
      {match[3]}
    </>
  );
}

function ChapterOpeningImage({
  marker,
  images,
  onOpenImage,
  variant,
}: {
  marker: ParsedChapterImageMarker;
  images?: Record<string, string>;
  onOpenImage: (src: string, alt: string, isInk: boolean) => void;
  variant: "art" | "flourish";
}) {
  const src = images?.[marker.key];
  if (!src) return null;
  const alt = marker.alt ?? "";
  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className="chapter-image__ink"
      loading="eager"
      decoding="async"
      draggable={false}
      onClick={() => onOpenImage(src, alt, true)}
    />
  );
  if (variant === "flourish") {
    return <span className="reader-chapter-flourish">{img}</span>;
  }
  return <div className="reader-chapter-art">{img}</div>;
}

function ChapterOpeningHeader({
  chapter,
  opening,
  images,
  onOpenImage,
}: {
  chapter: Chapter;
  opening: ChapterOpening;
  images?: Record<string, string>;
  onOpenImage: (src: string, alt: string, isInk: boolean) => void;
}) {
  const { label, title } = splitChapterTitleForDisplay(chapter.title);
  const { layout, art, flourish } = opening;
  const labelEl = label ? (
    <div className="reader-chapter-label">{label}</div>
  ) : null;
  const titleEl = title ? <h1 className="reader-chapter-title">{title}</h1> : null;
  const artEl = art ? (
    <ChapterOpeningImage
      key={`art-${art.key}`}
      marker={art}
      images={images}
      onOpenImage={onOpenImage}
      variant="art"
    />
  ) : null;
  const flourishEl = flourish ? (
    <ChapterOpeningImage
      key={`flourish-${flourish.key}`}
      marker={flourish}
      images={images}
      onOpenImage={onOpenImage}
      variant="flourish"
    />
  ) : null;

  return (
    <header className={`reader-chapter-head reader-chapter-head--${layout}`}>
      {layout === "middle" ? (
        <>
          {labelEl}
          {artEl}
          {titleEl}
          {flourishEl}
        </>
      ) : layout === "low" ? (
        <>
          {labelEl}
          {flourishEl}
          {titleEl}
          {artEl}
        </>
      ) : (
        <>
          {artEl}
          {labelEl}
          {titleEl}
          {flourishEl}
        </>
      )}
    </header>
  );
}

interface ChapterParagraphListProps {
  chapterId: string;
  paragraphs: string[];
  novelImages?: Record<string, string>;
  bookmarkedParagraphSet: Set<number>;
  fontClassName: string;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  openingMarkerCount: number;
  bookLayout: boolean;
  flowAroundHeader: boolean;
  articleRef: React.RefObject<HTMLElement | null>;
  registerParagraphRef: (idx: number, el: HTMLParagraphElement | null) => void;
  onStartTTSFromParagraph: (idx: number) => void;
  onDoubleTapParagraph: (idx: number) => void;
  onOpenImage: (src: string, alt: string, isInk: boolean) => void;
}

function ChapterImageFigure({
  marker,
  images,
  onOpenImage,
  compact = false,
}: {
  marker: ParsedChapterImageMarker;
  images?: Record<string, string>;
  onOpenImage: (src: string, alt: string, isInk: boolean) => void;
  compact?: boolean;
}) {
  const src = images?.[marker.key];
  if (!src) return null;
  const alt = marker.alt ?? "";
  const isInk = marker.role !== "figure";
  return (
    <figure
      className={`chapter-image chapter-image--${marker.role}${compact ? " chapter-image--compact" : ""}`}
    >
      <img
        src={src}
        alt={alt}
        className={isInk ? "chapter-image__ink" : undefined}
        loading="lazy"
        decoding="async"
        draggable={false}
        onClick={() => onOpenImage(src, alt, isInk)}
      />
      {alt && marker.role === "figure" && <figcaption>{alt}</figcaption>}
    </figure>
  );
}

const ChapterParagraphList = React.memo(function ChapterParagraphList({
  chapterId,
  paragraphs,
  novelImages,
  bookmarkedParagraphSet,
  fontClassName,
  fontSize,
  lineHeight,
  paragraphSpacing,
  openingMarkerCount,
  bookLayout,
  flowAroundHeader,
  articleRef,
  registerParagraphRef,
  onStartTTSFromParagraph,
  onDoubleTapParagraph,
  onOpenImage,
}: ChapterParagraphListProps) {
  const lastTapRef = useRef<{
    idx: number;
    time: number;
    x: number;
    y: number;
  } | null>(null);
  const hadSelectionBeforeClickRef = useRef<boolean>(false);
  const isDblClickMouseDownRef = useRef<boolean>(false);
  const dblClickResetTimerRef = useRef<number | null>(null);
  const lastDoubleTapTriggerRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (dblClickResetTimerRef.current !== null) {
        window.clearTimeout(dblClickResetTimerRef.current);
      }
    };
  }, []);

  const resolveParagraphIndex = useCallback(
    (target: EventTarget | null): number | null => {
      const el = target as HTMLElement | null;
      if (!el) return null;
      if (el.closest("button, a, input, select, textarea, [role='button']")) {
        return null;
      }
      const paraEl = el.closest("[data-paragraph-index]") as HTMLElement | null;
      if (!paraEl) return null;
      const idxAttr = paraEl.getAttribute("data-paragraph-index");
      if (idxAttr === null) return null;
      const idx = Number(idxAttr);
      return Number.isFinite(idx) ? idx : null;
    },
    []
  );

  const triggerDoubleTap = useCallback(
    (idx: number) => {
      const now = Date.now();
      if (now - lastDoubleTapTriggerRef.current < 450) return;
      lastDoubleTapTriggerRef.current = now;
      onDoubleTapParagraph(idx);
    },
    [onDoubleTapParagraph]
  );

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (e.detail === 1) {
      hadSelectionBeforeClickRef.current = Boolean(
        window.getSelection()?.toString().trim()
      );
      isDblClickMouseDownRef.current = false;
    } else if (e.detail === 2) {
      isDblClickMouseDownRef.current = true;
      if (dblClickResetTimerRef.current !== null) {
        window.clearTimeout(dblClickResetTimerRef.current);
      }
      dblClickResetTimerRef.current = window.setTimeout(() => {
        isDblClickMouseDownRef.current = false;
        dblClickResetTimerRef.current = null;
      }, 350);
    }
  }, []);

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const idx = resolveParagraphIndex(e.target);
      if (idx === null) return;

      const selText = window.getSelection()?.toString().trim() ?? "";
      if (selText.length > 0) {
        // Desktop browsers auto-select a single word during mousedown(detail=2)
        // before dblclick fires. Only clear & start TTS if no selection existed before!
        if (isDblClickMouseDownRef.current && !hadSelectionBeforeClickRef.current) {
          window.getSelection()?.removeAllRanges();
        } else {
          return;
        }
      }
      isDblClickMouseDownRef.current = false;
      triggerDoubleTap(idx);
    },
    [resolveParagraphIndex, triggerDoubleTap]
  );

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      if (e.changedTouches.length !== 1) {
        lastTapRef.current = null;
        return;
      }
      if (window.getSelection()?.toString().trim()) {
        lastTapRef.current = null;
        return;
      }
      const idx = resolveParagraphIndex(e.target);
      if (idx === null) {
        lastTapRef.current = null;
        return;
      }
      const touch = e.changedTouches[0];
      const now = Date.now();
      const prev = lastTapRef.current;
      if (
        prev &&
        prev.idx === idx &&
        now - prev.time <= 320 &&
        Math.hypot(touch.clientX - prev.x, touch.clientY - prev.y) <= 28
      ) {
        lastTapRef.current = null;
        triggerDoubleTap(idx);
      } else {
        lastTapRef.current = {
          idx,
          time: now,
          x: touch.clientX,
          y: touch.clientY,
        };
      }
    },
    [resolveParagraphIndex, triggerDoubleTap]
  );

  const handleListenButtonClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const idxAttr = e.currentTarget.getAttribute("data-listen-index");
      if (idxAttr !== null) {
        onStartTTSFromParagraph(Number(idxAttr));
      }
    },
    [onStartTTSFromParagraph]
  );

  const bodySpacingEm = bookLayout
    ? Math.min(paragraphSpacing * 0.25, 0.6)
    : paragraphSpacing;

  return (
    <article
      ref={articleRef}
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
      onTouchEnd={handleTouchEnd}
      className={`${fontClassName}${bookLayout ? " reader-book-prose" : ""} select-text`}
      style={{
        fontSize: `${fontSize}px`,
        lineHeight,
      }}
    >
      {paragraphs.map((paragraph, idx) => {
        if (idx < openingMarkerCount) return null;

        const imageMarker = parseChapterImageMarker(paragraph);
        if (imageMarker) {
          return (
            <div
              key={`${chapterId}-img-${idx}`}
              style={{ marginBottom: bookLayout ? 0 : `${paragraphSpacing}em` }}
            >
              <ChapterImageFigure
                marker={imageMarker}
                images={novelImages}
                onOpenImage={onOpenImage}
              />
            </div>
          );
        }

        const isBookmarked = bookmarkedParagraphSet.has(idx);
        const isOpening = idx === openingMarkerCount;
        const skipContainment =
          bookLayout && flowAroundHeader && idx < openingMarkerCount + 10;
        const wrapperClass = skipContainment
          ? "group relative"
          : "cv-paragraph group relative";
        const paragraphClass = bookLayout
          ? `reader-book-p${isOpening ? " reader-opening-para" : ""}${
              idx === openingMarkerCount + 1 ? " reader-clear-float" : ""
            }`
          : "rounded-xl px-2 py-0.5";

        return (
          <div
            key={`${chapterId}-p-${idx}`}
            className={wrapperClass}
            style={{ marginBottom: `${bodySpacingEm}em` }}
          >
            <p
              ref={(el) => registerParagraphRef(idx, el)}
              data-paragraph-index={idx}
              className={paragraphClass}
              style={
                bookLayout
                  ? {
                      backgroundColor: isBookmarked
                        ? "var(--reader-highlight-bg)"
                        : "transparent",
                    }
                  : {
                      backgroundColor: "transparent",
                      borderLeft: isBookmarked
                        ? "3px solid var(--reader-accent)"
                        : "3px solid transparent",
                    }
              }
            >
              {bookLayout && isOpening
                ? renderDropcapParagraph(paragraph)
                : paragraph}
            </p>

            {/* Quick TTS listen-from-paragraph button on hover/focus */}
            <button
              type="button"
              data-listen-index={idx}
              onClick={handleListenButtonClick}
              aria-label={`Nghe từ đoạn ${idx + 1}`}
              title="Nghe từ đoạn này"
              className="absolute -right-1 top-1 hidden h-7 w-7 items-center justify-center rounded-lg border opacity-0 shadow-xs transition-opacity group-hover:flex group-hover:opacity-80 hover:!opacity-100 sm:flex"
              style={{
                backgroundColor:
                  "var(--reader-surface-elevated, var(--reader-surface))",
                borderColor: "var(--reader-border)",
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
  'button, a, input, select, textarea, [role="button"], header, footer, [data-testid="mini-player"], [data-testid="selection-popover"]';

interface SelectionPopoverState {
  text: string;
  paragraphIndex: number;
  x: number;
  y: number;
  placement: "above" | "below";
}

const ReaderTTSAutoScroller = React.memo(function ReaderTTSAutoScroller({
  chapterId,
  paragraphRefs,
  ttsParagraphIndexRef,
}: {
  chapterId: string;
  paragraphRefs: React.RefObject<Map<number, HTMLParagraphElement>>;
  ttsParagraphIndexRef: React.RefObject<number>;
}) {
  const {
    isActive,
    isPlaying,
    isLoading,
    activeChapterId,
    activeSentence,
    currentParagraphIndex,
    autoScroll,
  } = useTTSReaderState();

  // Keep ReaderShell's ref synced to the active TTS paragraph without re-rendering ReaderShell
  useEffect(() => {
    ttsParagraphIndexRef.current =
      activeSentence?.paragraphIndex ?? currentParagraphIndex;
  }, [activeSentence, currentParagraphIndex, ttsParagraphIndexRef]);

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
  const [aiInitialTerm, setAiInitialTerm] = useState<string>("");
  const [aiAutoExplainNonce, setAiAutoExplainNonce] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selectionPopover, setSelectionPopover] =
    useState<SelectionPopoverState | null>(null);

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
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    alt: string;
    isInk: boolean;
  } | null>(null);

  const handleOpenImage = useCallback(
    (src: string, alt: string, isInk: boolean) => {
      setLightboxImage({ src, alt, isInk });
    },
    []
  );

  useEffect(() => {
    if (!lightboxImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxImage(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxImage]);

  const articleRef = useRef<HTMLElement | null>(null);
  const [currentPage, setCurrentPage] = useState(0);
  const [handsFreeScrolling, setHandsFreeScrolling] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const paragraphRefs = useRef<Map<number, HTMLParagraphElement>>(new Map());
  const currentParagraphIndexRef = useRef<number>(initialParaIndex);
  const ttsParagraphIndexRef = useRef<number>(initialParaIndex);
  const scrollPercentRef = useRef<number>(initialScrollPct);
  const scrollProgressBarRef = useRef<HTMLDivElement | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoredScrollRef = useRef<boolean>(false);
  const isTTSActiveRef = useRef<boolean>(isTTSActive);

  const showToast = useCallback((message: string, durationMs = 1800) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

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

  const chapterOpening = useMemo(
    () => resolveChapterOpening(displayedParagraphs),
    [displayedParagraphs]
  );
  const isIllustratedBook = useMemo(
    () => Boolean(novel.images && Object.keys(novel.images).length > 0),
    [novel.images]
  );
  const bookLayout = isIllustratedBook || chapterOpening.count > 0;
  const flowAroundHeader =
    bookLayout &&
    (chapterOpening.layout === "left" || chapterOpening.layout === "right");

  const pagedPages = useMemo(() => {
    const pages: Array<Array<{ text: string; idx: number }>> = [];
    let current: Array<{ text: string; idx: number }> = [];
    let charCount = 0;
    const maxCharsPerPage = 1400;

    displayedParagraphs.forEach((text, idx) => {
      if (idx < chapterOpening.count) return;
      const len = isChapterImageMarker(text) ? 220 : text.length;
      if (current.length > 0 && charCount + len > maxCharsPerPage) {
        pages.push(current);
        current = [];
        charCount = 0;
      }
      current.push({ text, idx });
      charCount += len;
    });
    if (current.length > 0) pages.push(current);
    return pages.length > 0 ? pages : [[]];
  }, [displayedParagraphs, chapterOpening.count]);

  useEffect(() => {
    setCurrentPage(0);
  }, [chapter.id]);

  useEffect(() => {
    if (settings.readingMode === "paged") {
      setHandsFreeScrolling(false);
    }
  }, [settings.readingMode]);

  useEffect(() => {
    if (!handsFreeScrolling || settings.readingMode === "paged") return;

    let rafId = 0;
    const speed = settings.autoScrollSpeed ?? 1.0;
    const pxPerFrame = Math.max(0.25, speed * 0.65);

    const step = () => {
      const maxScroll =
        document.documentElement.scrollHeight - window.innerHeight;
      if (window.scrollY >= maxScroll - 2) {
        setHandsFreeScrolling(false);
        return;
      }
      window.scrollBy(0, pxPerFrame);
      rafId = window.requestAnimationFrame(step);
    };

    const pauseOnUser = () => setHandsFreeScrolling(false);
    window.addEventListener("wheel", pauseOnUser, { passive: true });
    window.addEventListener("touchstart", pauseOnUser, { passive: true });
    rafId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("wheel", pauseOnUser);
      window.removeEventListener("touchstart", pauseOnUser);
    };
  }, [handsFreeScrolling, settings.autoScrollSpeed, settings.readingMode]);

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
      ttsParagraphIndexRef.current = targetPara;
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

  const handleDoubleTapParagraph = useCallback(
    (idx: number) => {
      setSelectionPopover(null);
      handleStartTTS(idx);
      showToast(`Đang đọc từ đoạn ${idx + 1}`, 1800);
    },
    [handleStartTTS, showToast]
  );

  // Floating Text Selection Action Popover inside <article>
  useEffect(() => {
    let rafId: number | null = null;
    let touchTimerId: number | null = null;

    const toElement = (node: Node | null): HTMLElement | null => {
      if (!node) return null;
      return node.nodeType === Node.TEXT_NODE
        ? node.parentElement
        : (node as HTMLElement);
    };

    const syncSelectionPopover = () => {
      rafId = null;
      const articleEl = articleRef.current;
      const sel = window.getSelection();
      if (!articleEl || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionPopover(null);
        return;
      }

      const rawText = sel.toString().replace(/\s+/g, " ").trim();
      if (rawText.length < 1 || rawText.length > 80) {
        setSelectionPopover(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const startEl = toElement(range.startContainer);
      const endEl = toElement(range.endContainer);
      if (
        !startEl ||
        !endEl ||
        !articleEl.contains(startEl) ||
        !articleEl.contains(endEl)
      ) {
        setSelectionPopover(null);
        return;
      }

      const paraEl =
        (startEl.closest("[data-paragraph-index]") as HTMLElement | null) ??
        (endEl.closest("[data-paragraph-index]") as HTMLElement | null) ??
        (startEl.querySelector("[data-paragraph-index]") as HTMLElement | null);
      if (!paraEl || !articleEl.contains(paraEl)) {
        setSelectionPopover(null);
        return;
      }

      const paragraphIndex = Number(paraEl.getAttribute("data-paragraph-index"));
      if (!Number.isFinite(paragraphIndex)) {
        setSelectionPopover(null);
        return;
      }

      let rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        const firstRect = range.getClientRects()[0];
        if (!firstRect) {
          setSelectionPopover(null);
          return;
        }
        rect = firstRect;
      }

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const estimatedWidth = Math.min(
        popoverRef.current?.offsetWidth || 292,
        vw - margin * 2
      );
      const halfW = estimatedWidth / 2;
      const rawCenterX = rect.left + rect.width / 2;
      const clampedX = Math.min(
        vw - margin - halfW,
        Math.max(margin + halfW, rawCenterX)
      );

      const popoverHeight = 46;
      const gap = 10;
      const nearTop = rect.top < 112;
      const placement: "above" | "below" = nearTop ? "below" : "above";
      const y = nearTop
        ? Math.min(vh - popoverHeight - 16, Math.max(12, rect.bottom + gap))
        : Math.max(12, rect.top - popoverHeight - gap);

      setSelectionPopover({
        text: rawText,
        paragraphIndex,
        x: Math.round(clampedX),
        y: Math.round(y),
        placement,
      });
    };

    const scheduleSync = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      rafId = window.requestAnimationFrame(syncSelectionPopover);
    };

    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        setSelectionPopover(null);
        return;
      }
      scheduleSync();
    };

    const onMouseUp = () => {
      scheduleSync();
    };

    const onTouchEnd = () => {
      scheduleSync();
      if (touchTimerId !== null) {
        window.clearTimeout(touchTimerId);
      }
      // iOS Safari sometimes settles native selection handles slightly after touchend
      touchTimerId = window.setTimeout(() => {
        touchTimerId = null;
        syncSelectionPopover();
      }, 80);
    };

    const onScrollClear = () => {
      setSelectionPopover(null);
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && popoverRef.current?.contains(target)) {
        return;
      }
      setSelectionPopover(null);
    };

    const articleEl = articleRef.current;
    document.addEventListener("selectionchange", onSelectionChange);
    articleEl?.addEventListener("mouseup", onMouseUp);
    articleEl?.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("scroll", onScrollClear, { passive: true });
    document.addEventListener("pointerdown", onPointerDown);

    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      articleEl?.removeEventListener("mouseup", onMouseUp);
      articleEl?.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("scroll", onScrollClear);
      document.removeEventListener("pointerdown", onPointerDown);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      if (touchTimerId !== null) {
        window.clearTimeout(touchTimerId);
      }
      setSelectionPopover(null);
    };
  }, [chapter.id]);

  // Strictly clamp rendered selection popover inside viewport width (zero overflow on 414px iPhone)
  useEffect(() => {
    if (!selectionPopover || !popoverRef.current) return;
    const el = popoverRef.current;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const margin = 8;
    let deltaX = 0;
    if (rect.left < margin) {
      deltaX = margin - rect.left;
    } else if (rect.right > vw - margin) {
      deltaX = vw - margin - rect.right;
    }
    if (deltaX !== 0) {
      el.style.left = `${Math.round(selectionPopover.x + deltaX)}px`;
    }
  }, [selectionPopover]);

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
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
      } else if (e.key === "j" || e.key === "J") {
        if (isTTSActiveRef.current) {
          e.preventDefault();
          const targetPara = Math.max(0, ttsParagraphIndexRef.current - 1);
          ttsParagraphIndexRef.current = targetPara;
          void playFromParagraph(targetPara);
          showToast(`Đang đọc từ đoạn ${targetPara + 1}`, 1800);
        }
      } else if (e.key === "k" || e.key === "K") {
        if (isTTSActiveRef.current) {
          e.preventDefault();
          const maxPara = Math.max(0, displayedParagraphs.length - 1);
          const targetPara = Math.min(maxPara, ttsParagraphIndexRef.current + 1);
          ttsParagraphIndexRef.current = targetPara;
          void playFromParagraph(targetPara);
          showToast(`Đang đọc từ đoạn ${targetPara + 1}`, 1800);
        }
      } else if (e.key === "Escape") {
        setSelectionPopover(null);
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
    displayedParagraphs.length,
    handleStartTTS,
    handleToggleFullscreen,
    handleUpdateSettings,
    hasNextChapter,
    hasPrevChapter,
    navigateToChapter,
    playFromParagraph,
    settings.fontSize,
    showToast,
    togglePlay,
  ]);

  // One-handed iPhone UX: tap middle 40% zone to toggle toolbars
  const handleContentAreaClick = (e: React.MouseEvent<HTMLElement>) => {
    const selection = window.getSelection()?.toString();
    if (selection && selection.length > 0) return;

    const target = e.target as HTMLElement;
    if (
      target.closest(
        'button, a, input, select, textarea, [role="button"], [data-testid="selection-popover"]'
      )
    ) {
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

  const handleAskAIFromSelection = () => {
    if (!selectionPopover) return;
    const selectedText = selectionPopover.text;
    setSelectionPopover(null);
    window.getSelection()?.removeAllRanges();
    setAiInitialTerm(selectedText);
    setAiAutoExplainNonce((n) => n + 1);
    setAiOpen(true);
  };

  const handleBookmarkFromSelection = () => {
    if (!selectionPopover) return;
    const { paragraphIndex, text } = selectionPopover;
    const excerpt = displayedParagraphs[paragraphIndex] ?? text;
    setSelectionPopover(null);
    window.getSelection()?.removeAllRanges();
    void handleAddBookmark(paragraphIndex, excerpt, text)
      .then(() => {
        showToast("Đã lưu dấu trang", 1800);
      })
      .catch(() => {});
  };

  const handleListenFromSelection = () => {
    if (!selectionPopover) return;
    const { paragraphIndex } = selectionPopover;
    setSelectionPopover(null);
    window.getSelection()?.removeAllRanges();
    handleStartTTS(paragraphIndex);
    showToast(`Đang đọc từ đoạn ${paragraphIndex + 1}`, 1800);
  };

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
        ttsParagraphIndexRef={ttsParagraphIndexRef}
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
        {/* Top Bar (Serene editorial chrome — opaque surface, zero backdrop-blur stall) */}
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
          <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <Link
                href="/"
                aria-label="Về thư viện"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95 sm:h-10 sm:w-10"
                style={{
                  backgroundColor:
                    "var(--reader-surface-elevated, var(--reader-bg))",
                  borderColor: "var(--reader-border)",
                }}
              >
                <ArrowLeft className="h-4.5 w-4.5" />
              </Link>
              {novel.coverUrl && (
                <div
                  className="book-cover-frame h-9 w-7 shrink-0 rounded-r-[4px] rounded-l-[2px] border shadow-xs sm:h-10 sm:w-[30px]"
                  style={{ borderColor: "var(--reader-border)" }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={novel.coverUrl}
                    alt={novel.title}
                    className="h-full w-full object-cover"
                  />
                </div>
              )}
              <div className="min-w-0">
                <div className="font-reader-literata truncate text-sm font-bold leading-snug tracking-tight sm:text-[15px]">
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
                className="flex h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95 sm:h-10 sm:w-10"
                style={{
                  backgroundColor:
                    "var(--reader-surface-elevated, var(--reader-bg))",
                  borderColor: "var(--reader-border)",
                }}
              >
                <List className="h-4.5 w-4.5" />
              </button>

              <button
                type="button"
                onClick={handleOpenBookmark}
                aria-label="Dấu trang"
                title="Dấu trang"
                className="flex h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95 sm:h-10 sm:w-10"
                style={{
                  backgroundColor:
                    "var(--reader-surface-elevated, var(--reader-bg))",
                  borderColor: "var(--reader-border)",
                }}
              >
                <BookmarkIcon className="h-4.5 w-4.5" />
              </button>

              <button
                type="button"
                onClick={() => setAiOpen(true)}
                aria-label="Trợ lý AI"
                title="Trợ lý AI Gemini"
                className="flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-opacity hover:opacity-85 active:scale-95 sm:h-10 sm:px-3.5 sm:text-sm"
                style={{
                  backgroundColor:
                    "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 14%, transparent))",
                  borderColor:
                    "color-mix(in srgb, var(--reader-accent) 32%, transparent)",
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
                className="hidden h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95 sm:flex sm:h-10 sm:w-10"
                style={{
                  backgroundColor:
                    "var(--reader-surface-elevated, var(--reader-bg))",
                  borderColor: "var(--reader-border)",
                }}
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4.5 w-4.5" />
                ) : (
                  <Maximize2 className="h-4.5 w-4.5" />
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Reading Content */}
        <main
          onClick={handleContentAreaClick}
          className="mx-auto w-full flex-1 pt-20"
          style={{
            maxWidth: `${settings.contentWidth}px`,
            paddingLeft: `${settings.pageMargin}px`,
            paddingRight: `${settings.pageMargin}px`,
            paddingBottom: extraBottomPadding,
          }}
        >
          <ChapterOpeningHeader
            chapter={chapter}
            opening={chapterOpening}
            images={novel.images}
            onOpenImage={handleOpenImage}
          />
          {useSmoothedView && smoothedParagraphs && (
            <div
              className="mb-5 flex justify-center"
            >
              <div
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold"
                style={{
                  backgroundColor:
                    "var(--reader-accent-soft, var(--reader-highlight-bg))",
                  borderColor:
                    "color-mix(in srgb, var(--reader-accent) 30%, transparent)",
                  color: "var(--reader-accent)",
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Đang hiển thị bản AI biên tập mượt
              </div>
            </div>
          )}

          {/* Memoized Paragraphs (Zero re-renders on scroll / TTS / sleepTimer) */}
          {settings.readingMode === "paged" ? (
            <div className="relative">
              <div
                className={`${FONT_CLASS_MAP[settings.fontFamily]} ${bookLayout ? "reader-book-prose " : ""}min-h-[62vh] select-text`}
                style={{
                  fontSize: `${settings.fontSize}px`,
                  lineHeight: settings.lineHeight,
                }}
              >
                {(pagedPages[currentPage] ?? []).map(({ text, idx }) => {
                  const imageMarker = parseChapterImageMarker(text);
                  if (imageMarker) {
                    return (
                      <div
                        key={`${chapter.id}-paged-img-${idx}`}
                        style={{
                          marginBottom: bookLayout
                            ? 0
                            : `${settings.paragraphSpacing}em`,
                        }}
                      >
                        <ChapterImageFigure
                          marker={imageMarker}
                          images={novel.images}
                          onOpenImage={handleOpenImage}
                          compact
                        />
                      </div>
                    );
                  }
                  const isOpening = idx === chapterOpening.count;
                  const isBookmarked = bookmarkedParagraphSet.has(idx);
                  return (
                    <p
                      key={`${chapter.id}-paged-${idx}`}
                      ref={(el) => registerParagraphRef(idx, el)}
                      data-paragraph-index={idx}
                      className={
                        bookLayout
                          ? `reader-book-p${isOpening ? " reader-opening-para" : ""}`
                          : `${FONT_CLASS_MAP[settings.fontFamily]} rounded-xl px-2 py-0.5`
                      }
                      style={{
                        marginBottom: bookLayout
                          ? `${Math.min(settings.paragraphSpacing * 0.25, 0.6)}em`
                          : `${settings.paragraphSpacing}em`,
                        ...(bookLayout
                          ? {
                              backgroundColor: isBookmarked
                                ? "var(--reader-highlight-bg)"
                                : "transparent",
                            }
                          : {
                              borderLeft: isBookmarked
                                ? "3px solid var(--reader-accent)"
                                : "3px solid transparent",
                            }),
                      }}
                    >
                      {bookLayout && isOpening
                        ? renderDropcapParagraph(text)
                        : text}
                    </p>
                  );
                })}
              </div>

              {/* Left / Right tap zones */}
              <button
                type="button"
                aria-label="Trang trước"
                disabled={currentPage <= 0}
                onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                className="fixed inset-y-24 left-0 z-10 w-1/5 cursor-pointer bg-transparent disabled:pointer-events-none"
              />
              <button
                type="button"
                aria-label="Trang sau"
                disabled={currentPage >= pagedPages.length - 1}
                onClick={() =>
                  setCurrentPage((p) => Math.min(pagedPages.length - 1, p + 1))
                }
                className="fixed inset-y-24 right-0 z-10 w-1/5 cursor-pointer bg-transparent disabled:pointer-events-none"
              />

              {/* Paged footer */}
              <div
                className="mt-8 flex items-center justify-between border-t pt-4 text-xs"
                style={{
                  borderColor: "var(--reader-border)",
                  color: "var(--reader-muted)",
                }}
              >
                <button
                  type="button"
                  disabled={currentPage <= 0}
                  onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                  className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 font-semibold disabled:opacity-40"
                  style={{ borderColor: "var(--reader-border)" }}
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Trang trước</span>
                </button>
                <span className="font-mono font-semibold tabular-nums">
                  Trang {currentPage + 1} / {pagedPages.length}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= pagedPages.length - 1}
                  onClick={() =>
                    setCurrentPage((p) => Math.min(pagedPages.length - 1, p + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 font-semibold disabled:opacity-40"
                  style={{ borderColor: "var(--reader-border)" }}
                >
                  <span>Trang sau</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <>
              <ChapterParagraphList
                chapterId={chapter.id}
                paragraphs={displayedParagraphs}
                novelImages={novel.images}
                bookmarkedParagraphSet={bookmarkedParagraphSet}
                fontClassName={FONT_CLASS_MAP[settings.fontFamily]}
                fontSize={settings.fontSize}
                lineHeight={settings.lineHeight}
                paragraphSpacing={settings.paragraphSpacing}
                openingMarkerCount={chapterOpening.count}
                bookLayout={bookLayout}
                flowAroundHeader={flowAroundHeader}
                articleRef={articleRef}
                registerParagraphRef={registerParagraphRef}
                onStartTTSFromParagraph={handleStartTTS}
                onDoubleTapParagraph={handleDoubleTapParagraph}
                onOpenImage={handleOpenImage}
              />

              {/* Floating Hands-Free Auto-Scroll Pill */}
              <div
                className="fixed bottom-24 right-4 z-30 flex items-center gap-1.5 rounded-full border px-3 py-1.5 shadow-lg backdrop-blur-md"
                style={{
                  backgroundColor:
                    "var(--reader-surface-elevated, var(--reader-surface))",
                  borderColor: "var(--reader-border)",
                  color: "var(--reader-text)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setHandsFreeScrolling((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold"
                  style={{
                    color: handsFreeScrolling
                      ? "var(--reader-accent)"
                      : "inherit",
                  }}
                >
                  {handsFreeScrolling ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>Tự cuộn</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const current = settings.autoScrollSpeed ?? 1.0;
                    const next =
                      current >= 3.0
                        ? 0.5
                        : Number((current + 0.5).toFixed(1));
                    void handleUpdateSettings({ autoScrollSpeed: next });
                  }}
                  className="rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums"
                  style={{
                    borderColor: "var(--reader-border)",
                    color: "var(--reader-accent)",
                  }}
                  title="Đổi tốc độ tự cuộn"
                >
                  {(settings.autoScrollSpeed ?? 1.0).toFixed(1)}x
                </button>
              </div>
            </>
          )}

          {/* End-of-chapter Prev / Next navigation */}
          <nav
            aria-label="Chuyển chương"
            className="mt-12 border-t pt-7"
            style={{ borderColor: "var(--reader-border)" }}
          >
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={!hasPrevChapter}
                onClick={() => navigateToChapter(chapter.index - 1)}
                className="group flex min-h-[56px] items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition active:scale-[0.99] disabled:opacity-40 sm:px-4"
                style={{
                  backgroundColor:
                    "var(--reader-surface-elevated, var(--reader-surface))",
                  borderColor: "var(--reader-border)",
                }}
              >
                <ChevronLeft
                  className="h-4.5 w-4.5 shrink-0 transition-transform group-hover:-translate-x-0.5"
                  style={{ color: "var(--reader-muted)" }}
                />
                <div className="min-w-0 flex-1 text-right sm:text-left">
                  <div
                    className="text-[11px] tabular-nums"
                    style={{ color: "var(--reader-muted)" }}
                  >
                    {hasPrevChapter ? `Chương ${chapter.index - 1}` : "Đầu truyện"}
                  </div>
                  <div className="font-reader-literata truncate text-sm font-semibold">
                    Chương trước
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={!hasNextChapter}
                onClick={() => navigateToChapter(chapter.index + 1)}
                className="group flex min-h-[56px] items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left transition active:scale-[0.99] disabled:opacity-40 sm:px-4"
                style={{
                  backgroundColor: "var(--reader-accent)",
                  color: "var(--reader-bg)",
                  boxShadow:
                    "0 8px 20px -10px color-mix(in srgb, var(--reader-accent) 60%, transparent)",
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] tabular-nums opacity-80">
                    {hasNextChapter ? `Chương ${chapter.index + 1}` : "Hết truyện"}
                  </div>
                  <div className="font-reader-literata truncate text-sm font-semibold">
                    Chương sau
                  </div>
                </div>
                <ChevronRight className="h-4.5 w-4.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>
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
                  className="flex h-10 w-10 items-center justify-center rounded-xl transition active:scale-95 disabled:opacity-30 sm:h-11 sm:w-11"
                  style={{ color: "var(--reader-text)" }}
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              </div>

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setTocOpen(true)}
                  aria-label="Mục lục"
                  title="Mục lục"
                  className="flex h-10 w-10 items-center justify-center rounded-xl transition active:scale-95 sm:h-11 sm:w-11"
                  style={{ color: "var(--reader-text)" }}
                >
                  <List className="h-5 w-5" />
                </button>
              </div>

              {/* Elevated Center Listen Button (Warm antique brass focal point) */}
              <div className="flex justify-center">
                <button
                  type="button"
                  data-testid="tts-play-trigger"
                  onClick={() => handleStartTTS()}
                  aria-label="Nghe đọc truyện"
                  title="Nghe truyện (Phím Space)"
                  className="flex h-13 w-13 -translate-y-2.5 items-center justify-center rounded-full transition-transform active:scale-95 sm:h-14 sm:w-14"
                  style={{
                    backgroundColor: "var(--reader-accent)",
                    color: "var(--reader-bg)",
                    boxShadow:
                      "0 10px 24px -6px color-mix(in srgb, var(--reader-accent) 55%, transparent), 0 0 0 4px var(--reader-surface)",
                  }}
                >
                  <Play className="h-5.5 w-5.5 translate-x-0.5 fill-current" />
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
                  className="flex h-10 w-10 items-center justify-center rounded-xl transition active:scale-95 sm:h-11 sm:w-11"
                  style={{ color: "var(--reader-text)" }}
                >
                  <SlidersHorizontal className="h-5 w-5" />
                </button>
              </div>

              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={!hasNextChapter}
                  onClick={() => navigateToChapter(chapter.index + 1)}
                  aria-label="Chương sau"
                  title="Chương sau (→)"
                  className="flex h-10 w-10 items-center justify-center rounded-xl transition active:scale-95 disabled:opacity-30 sm:h-11 sm:w-11"
                  style={{ color: "var(--reader-text)" }}
                >
                  <ChevronRight className="h-5 w-5" />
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
        initialTerm={aiInitialTerm}
        autoExplainNonce={aiAutoExplainNonce}
      />

      {/* Text Selection Floating Action Popover */}
      {selectionPopover && (
        <div
          ref={popoverRef}
          data-testid="selection-popover"
          role="toolbar"
          aria-label="Thao tác đoạn văn bản đã chọn"
          onMouseDown={(e) => e.preventDefault()}
          className="fixed z-50 flex items-center gap-0.5 rounded-full border p-1 shadow-xl"
          style={{
            left: `${selectionPopover.x}px`,
            top: `${selectionPopover.y}px`,
            transform: "translateX(-50%)",
            maxWidth: "calc(100vw - 16px)",
            backgroundColor:
              "var(--reader-surface-elevated, var(--reader-surface))",
            color: "var(--reader-text)",
            borderColor:
              "color-mix(in srgb, var(--reader-accent) 34%, var(--reader-border))",
            boxShadow: "0 14px 32px -8px rgba(0, 0, 0, 0.5)",
          }}
        >
          <button
            type="button"
            onClick={handleAskAIFromSelection}
            className="flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1.5 text-xs font-semibold transition active:scale-95 hover:opacity-90"
            style={{
              backgroundColor: "var(--reader-accent)",
              color: "var(--reader-bg)",
            }}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>Hỏi AI</span>
          </button>

          <button
            type="button"
            onClick={handleBookmarkFromSelection}
            className="flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1.5 text-xs font-semibold transition active:scale-95 hover:opacity-80"
          >
            <BookmarkIcon className="h-3.5 w-3.5 shrink-0" />
            <span>Đánh dấu</span>
          </button>

          <button
            type="button"
            onClick={handleListenFromSelection}
            className="flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1.5 text-xs font-semibold transition active:scale-95 hover:opacity-80"
          >
            <Play className="h-3.5 w-3.5 shrink-0" />
            <span>Nghe từ đây</span>
          </button>
        </div>
      )}

      {/* Illustration Lightbox */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem hình minh họa"
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[140] flex items-center justify-center bg-black/88 p-4 backdrop-blur-xs"
        >
          <div
            className="max-h-[90dvh] max-w-[94vw] overflow-auto rounded-2xl p-4 shadow-2xl"
            style={{ backgroundColor: "var(--reader-bg)" }}
          >
            <img
              src={lightboxImage.src}
              alt={lightboxImage.alt}
              className={
                lightboxImage.isInk
                  ? "chapter-image__ink mx-auto max-h-[80dvh] max-w-full object-contain"
                  : "mx-auto max-h-[80dvh] max-w-full object-contain"
              }
              style={{ width: "auto" }}
              draggable={false}
            />
          </div>
        </div>
      )}

      {/* Subtle Floating Toast */}
      {toastMessage && (
        <div
          data-testid="reader-toast"
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 top-20 z-50 max-w-[calc(100vw-24px)] -translate-x-1/2 truncate rounded-full border px-4 py-2 text-xs font-semibold shadow-lg"
          style={{
            backgroundColor:
              "var(--reader-surface-elevated, var(--reader-surface))",
            color: "var(--reader-text)",
            borderColor:
              "color-mix(in srgb, var(--reader-accent) 32%, var(--reader-border))",
          }}
        >
          {toastMessage}
        </div>
      )}

    </div>
  );
}
