"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  ChapterImageFigure,
  ChapterOpeningHeader,
  parseChapterImageMarker,
  renderDropcapParagraph,
  type OpenImageHandler,
} from "@/components/reader/ChapterImages";
import { resolveChapterOpening } from "@/lib/reading/chapterImages";
import { useTTSReaderState } from "@/lib/tts/TTSContext";
import type { Chapter, ReaderFontId, ReaderSettings } from "@/types/novel";

const FONT_CLASS_MAP: Record<ReaderFontId, string> = {
  literata: "font-reader-literata",
  lora: "font-reader-lora",
  merriweather: "font-reader-merriweather",
  "be-vietnam-pro": "font-reader-be-vietnam",
};

function pageIndexForParagraph(firstByPage: number[], paragraphIndex: number): number {
  let page = 0;
  for (let i = 0; i < firstByPage.length; i++) {
    const first = firstByPage[i];
    if (first === undefined) continue;
    if (first <= paragraphIndex) page = i;
    else break;
  }
  return page;
}

interface PagedChapterProps {
  chapter: Chapter;
  paragraphs: string[];
  images?: Record<string, string>;
  bookmarkedParagraphSet: Set<number>;
  settings: ReaderSettings;
  bookLayout: boolean;
  initialParagraphIndex?: number;
  jumpNonce?: number;
  articleRef?: React.RefObject<HTMLElement | null>;
  onDoubleTapParagraph?: (paragraphIndex: number) => void;
  onOpenImage: OpenImageHandler;
  onPageParagraphChange: (paragraphIndex: number) => void;
  onRequestPrevChapter: () => void;
  onRequestNextChapter: () => void;
}

/**
 * True paginated reader: the whole chapter is laid out into fixed-height CSS
 * columns sized to the viewport, then shifted horizontally one column at a
 * time. Page count comes from real layout, so text and illustrations never
 * overflow or get cut off the way character-count splitting did.
 */
export function PagedChapter({
  chapter,
  paragraphs,
  images,
  bookmarkedParagraphSet,
  settings,
  bookLayout,
  initialParagraphIndex,
  jumpNonce,
  articleRef,
  onDoubleTapParagraph,
  onOpenImage,
  onPageParagraphChange,
  onRequestPrevChapter,
  onRequestNextChapter,
}: PagedChapterProps) {
  const {
    isActive: isTTSActive,
    isPlaying: isTTSPlaying,
    activeChapterId,
    activeSentence,
    currentParagraphIndex: ttsParaIndex,
    autoScroll: ttsAutoScroll,
  } = useTTSReaderState();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [metrics, setMetrics] = useState({ width: 0, height: 0 });
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [currentPage, setCurrentPage] = useState(0);
  const [firstParagraphByPage, setFirstParagraphByPage] = useState<number[]>([]);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const isTTSInThisChapter = isTTSActive && activeChapterId === chapter.id;
  const ttsStartPara = isTTSInThisChapter
    ? (activeSentence?.paragraphIndex ?? ttsParaIndex)
    : -1;
  const ttsEndPara = isTTSInThisChapter
    ? (activeSentence?.endParagraphIndex ?? ttsStartPara)
    : -1;

  const handleImageLoad = useCallback(() => {
    setLayoutVersion((v) => v + 1);
  }, []);

  // Forward articleRef to contentRef so ReaderShell's selection popover works in paged mode.
  useLayoutEffect(() => {
    if (!articleRef) return;
    const node = contentRef.current;
    articleRef.current = node;
    return () => {
      if (articleRef.current === node) {
        articleRef.current = null;
      }
    };
  }, [articleRef, chapter.id]);

  // Trigger re-measurement once web fonts finish loading so column count matches final metrics.
  useEffect(() => {
    if (typeof document === "undefined" || !document.fonts?.ready) return;
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) setLayoutVersion((v) => v + 1);
    });
    return () => {
      active = false;
    };
  }, [settings.fontFamily]);

  const lastHandledJumpRef = useRef<{
    chapterId: string;
    paragraph: number;
    nonce: number;
  } | null>(null);

  const opening = useMemo(() => resolveChapterOpening(paragraphs), [paragraphs]);
  const fontClassName = FONT_CLASS_MAP[settings.fontFamily];

  // Measure the reading viewport (width + height) and react to resize/rotation.
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setMetrics((prev) =>
        Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("orientationchange", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("orientationchange", measure);
    };
  }, []);

  // Recompute column count and paragraph→page map whenever layout inputs change.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || metrics.width <= 0) return;

    const width = metrics.width;
    const total = Math.max(1, Math.round(content.scrollWidth / width));
    setPageCount(total);

    const firstByPage: number[] = new Array(total);
    const nodes = content.querySelectorAll<HTMLElement>("[data-paragraph-index]");
    nodes.forEach((node) => {
      const idx = Number(node.getAttribute("data-paragraph-index"));
      if (!Number.isFinite(idx)) return;
      const left = node.offsetLeft;
      const page = Math.max(0, Math.min(total - 1, Math.floor(left / width)));
      if (firstByPage[page] === undefined || idx < firstByPage[page]) {
        firstByPage[page] = idx;
      }
    });
    // Forward-fill holes when a tall paragraph or image spans multiple columns.
    let lastKnown = 0;
    for (let i = 0; i < total; i += 1) {
      if (firstByPage[i] === undefined) {
        firstByPage[i] = lastKnown;
      } else {
        lastKnown = firstByPage[i];
      }
    }
    setFirstParagraphByPage((prev) =>
      prev.length === firstByPage.length &&
      prev.every((value, i) => value === firstByPage[i])
        ? prev
        : firstByPage
    );
    const jumpParagraph = initialParagraphIndex ?? 0;
    const jumpSeq = jumpNonce ?? 0;
    const prevJump = lastHandledJumpRef.current;
    const isInitialMount = prevJump === null;
    const chapterChanged = prevJump !== null && prevJump.chapterId !== chapter.id;
    const jumpChanged =
      prevJump !== null &&
      (prevJump.paragraph !== jumpParagraph || prevJump.nonce !== jumpSeq);

    if (isInitialMount || chapterChanged || jumpChanged) {
      lastHandledJumpRef.current = {
        chapterId: chapter.id,
        paragraph: jumpParagraph,
        nonce: jumpSeq,
      };
      if (jumpChanged || jumpParagraph > 0) {
        setCurrentPage(
          Math.max(
            0,
            Math.min(total - 1, pageIndexForParagraph(firstByPage, jumpParagraph))
          )
        );
      } else {
        setCurrentPage(0);
      }
    } else {
      setCurrentPage((p) => Math.max(0, Math.min(total - 1, p)));
    }
  }, [
    metrics.width,
    metrics.height,
    layoutVersion,
    chapter.id,
    paragraphs,
    settings.fontSize,
    settings.lineHeight,
    settings.paragraphSpacing,
    settings.fontFamily,
    settings.contentWidth,
    settings.pageMargin,
    bookLayout,
    initialParagraphIndex,
    jumpNonce,
  ]);

  // Reset to page 1 when the chapter changes (adjusting state during render).
  const [lastChapterId, setLastChapterId] = useState(chapter.id);
  if (lastChapterId !== chapter.id) {
    setLastChapterId(chapter.id);
    setCurrentPage(0);
  }

  const goToPage = useCallback(
    (next: number) => {
      setCurrentPage((prev) => {
        const clamped = Math.max(0, Math.min(pageCount - 1, next));
        if (clamped === prev) return prev;
        return clamped;
      });
    },
    [pageCount]
  );

  const nextPage = useCallback(() => {
    if (currentPage >= pageCount - 1) {
      onRequestNextChapter();
      return;
    }
    goToPage(currentPage + 1);
  }, [currentPage, goToPage, onRequestNextChapter, pageCount]);

  const prevPage = useCallback(() => {
    if (currentPage <= 0) {
      onRequestPrevChapter();
      return;
    }
    goToPage(currentPage - 1);
  }, [currentPage, goToPage, onRequestPrevChapter]);

  // Report the first paragraph on the visible page so progress + bookmarks stay accurate.
  useEffect(() => {
    const idx = firstParagraphByPage[currentPage];
    if (idx !== undefined) onPageParagraphChange(idx);
  }, [currentPage, firstParagraphByPage, onPageParagraphChange]);

  // Automatically turn page to follow active TTS narration.
  useEffect(() => {
    if (!isTTSInThisChapter || !isTTSPlaying || !ttsAutoScroll || ttsStartPara < 0) {
      return;
    }
    if (firstParagraphByPage.length === 0) return;
    const targetPage = Math.max(
      0,
      Math.min(pageCount - 1, pageIndexForParagraph(firstParagraphByPage, ttsStartPara))
    );
    if (targetPage !== currentPage) {
      const id = window.requestAnimationFrame(() => {
        setCurrentPage(targetPage);
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [
    isTTSInThisChapter,
    isTTSPlaying,
    ttsAutoScroll,
    ttsStartPara,
    firstParagraphByPage,
    pageCount,
    currentPage,
  ]);

  // Keyboard: arrows turn pages (chapter boundary falls through to chapter change).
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
      if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        e.stopPropagation();
        prevPage();
      } else if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        e.stopPropagation();
        nextPage();
      } else if ((e.key === " " || e.code === "Space") && !isTTSActive) {
        if (target?.closest("button, a, [role='button']")) return;
        e.preventDefault();
        e.stopPropagation();
        nextPage();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [nextPage, prevPage, isTTSActive]);

  // Touch: follow the finger horizontally and snap to the page on release.
  const touchStartRef = useRef<{
    x: number;
    y: number;
    t: number;
    axis: "x" | "y" | null;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const wheelAccumRef = useRef(0);
  const wheelLastRef = useRef(0);
  const wheelLockUntilRef = useRef(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY, t: Date.now(), axis: null };
    wheelAccumRef.current = 0;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    const t = e.touches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!start.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      start.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "x" : "y";
    }
    if (start.axis !== "x") return;
    const atStart = currentPage <= 0 && dx > 0;
    const atEnd = currentPage >= pageCount - 1 && dx < 0;
    setIsDragging(true);
    setDragOffset(atStart || atEnd ? dx * 0.25 : dx);
  };

  const finishTouch = (e: React.TouchEvent, cancelled: boolean) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const t = e.changedTouches[0];
    if (!start || !t) {
      setIsDragging(false);
      setDragOffset(0);
      return;
    }
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const elapsed = Math.max(Date.now() - start.t, 1);
    const horizontal = start.axis === "x";
    const validSwipe =
      horizontal || (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4);
    const width = metrics.width || 1;
    const threshold = Math.min(72, width * 0.18);
    const flick = Math.abs(dx / elapsed) > 0.45 && Math.abs(dx) > 28;
    const passed = !cancelled && validSwipe && (Math.abs(dx) >= threshold || flick);

    if (horizontal) suppressClickUntilRef.current = Date.now() + 350;
    setIsDragging(false);
    setDragOffset(0);
    if (!passed) return;
    if (dx < 0) nextPage();
    else prevPage();
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Math.abs(e.deltaX) < 1) return;
    const now = Date.now();
    if (now < wheelLockUntilRef.current) return;
    if (now - wheelLastRef.current > 250) wheelAccumRef.current = 0;
    wheelLastRef.current = now;
    wheelAccumRef.current += e.deltaX;
    if (Math.abs(wheelAccumRef.current) < 60) return;
    const dx = wheelAccumRef.current;
    wheelAccumRef.current = 0;
    wheelLockUntilRef.current = now + 350;
    if (dx > 0) nextPage();
    else prevPage();
  };

  const handlePageZoneClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (Date.now() < suppressClickUntilRef.current) return;
      const selection = window.getSelection()?.toString().trim();
      if (selection && selection.length > 0) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          "button, a, img, input, select, textarea, [role='button'], [data-testid='selection-popover']"
        )
      ) {
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const relX = (e.clientX - rect.left) / rect.width;
      if (relX < 0.22) {
        e.stopPropagation();
        prevPage();
      } else if (relX > 0.78) {
        e.stopPropagation();
        nextPage();
      }
    },
    [nextPage, prevPage]
  );

  const handleParagraphDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onDoubleTapParagraph) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, a, img, input, select, textarea, [role='button']")) {
        return;
      }
      const paraEl = target?.closest("[data-paragraph-index]") as HTMLElement | null;
      if (!paraEl) return;
      const idx = Number(paraEl.getAttribute("data-paragraph-index"));
      if (!Number.isFinite(idx)) return;
      window.getSelection()?.removeAllRanges();
      onDoubleTapParagraph(idx);
    },
    [onDoubleTapParagraph]
  );

  const chapterContent = useMemo(
    () => (
      <>
        <div style={{ breakInside: "avoid" }}>
          <ChapterOpeningHeader
            chapter={chapter}
            opening={opening}
            images={images}
            onOpenImage={onOpenImage}
            eager
            onImageLoad={handleImageLoad}
          />
        </div>

        {paragraphs.map((paragraph, idx) => {
          if (idx < opening.count) return null;
          const imageMarker = parseChapterImageMarker(paragraph);
          if (imageMarker) {
            return (
              <div
                key={`${chapter.id}-paged-img-${idx}`}
                data-paragraph-index={idx}
                style={{
                  breakInside: "avoid",
                  marginBottom: bookLayout ? 0 : `${settings.paragraphSpacing}em`,
                }}
              >
                <ChapterImageFigure
                  marker={imageMarker}
                  images={images}
                  onOpenImage={onOpenImage}
                  eager
                  onImageLoad={handleImageLoad}
                />
              </div>
            );
          }
          const isOpening = idx === opening.count;
          const isBookmarked = bookmarkedParagraphSet.has(idx);
          const isTTSSpoken =
            ttsStartPara >= 0 && idx >= ttsStartPara && idx <= ttsEndPara;
          const highlightedBg =
            isTTSSpoken || isBookmarked
              ? "var(--reader-highlight-bg)"
              : "transparent";
          return (
            <p
              key={`${chapter.id}-paged-${idx}`}
              data-paragraph-index={idx}
              className={
                bookLayout
                  ? `reader-book-p${isOpening ? " reader-opening-para" : ""}`
                  : "rounded-xl px-2 py-0.5"
              }
              style={{
                breakInside: "avoid",
                marginBottom: bookLayout
                  ? `${Math.min(settings.paragraphSpacing * 0.25, 0.6)}em`
                  : `${settings.paragraphSpacing}em`,
                ...(bookLayout
                  ? {
                      backgroundColor: highlightedBg,
                    }
                  : {
                      backgroundColor: isTTSSpoken
                        ? "var(--reader-highlight-bg)"
                        : "transparent",
                      borderLeft:
                        isTTSSpoken || isBookmarked
                          ? "3px solid var(--reader-accent)"
                          : "3px solid transparent",
                    }),
              }}
            >
              {bookLayout && isOpening
                ? renderDropcapParagraph(paragraph)
                : paragraph}
            </p>
          );
        })}
      </>
    ),
    [
      chapter,
      opening,
      images,
      paragraphs,
      bookLayout,
      settings.paragraphSpacing,
      bookmarkedParagraphSet,
      ttsStartPara,
      ttsEndPara,
      onOpenImage,
      handleImageLoad,
    ]
  );

  const translateX = -currentPage * metrics.width + dragOffset;

  return (
    <div className="relative">
      <div
        className="relative"
        style={{ touchAction: "pan-y" }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={(e) => finishTouch(e, false)}
        onTouchCancel={(e) => finishTouch(e, true)}
        onWheel={handleWheel}
        onClick={handlePageZoneClick}
        onDoubleClick={handleParagraphDoubleClick}
        onClickCapture={(e) => {
          if (Date.now() < suppressClickUntilRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <div
          ref={viewportRef}
          className="relative w-full overflow-hidden"
          style={{ height: "calc(100dvh - 252px)", minHeight: "320px" }}
        >
          <div
            ref={contentRef}
            className={`${fontClassName}${bookLayout ? " reader-book-prose" : ""} select-text`}
            style={{
              height: "100%",
              width: metrics.width > 0 ? `${metrics.width}px` : "100%",
              columnWidth: metrics.width > 0 ? `${metrics.width}px` : undefined,
              columnGap: 0,
              columnFill: "auto",
              fontSize: `${settings.fontSize}px`,
              lineHeight: settings.lineHeight,
              transform: `translate3d(${translateX}px, 0, 0)`,
              transition: isDragging ? "none" : "transform 220ms ease",
              willChange: "transform",
            }}
          >
            {chapterContent}
          </div>
        </div>
      </div>

      <div
        className="mt-4 flex items-center justify-between border-t pt-3 text-xs"
        style={{
          borderColor: "var(--reader-border)",
          color: "var(--reader-muted)",
        }}
      >
        <button
          type="button"
          onClick={prevPage}
          className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 font-semibold disabled:opacity-40"
          style={{ borderColor: "var(--reader-border)" }}
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="hidden sm:inline">Trang trước</span>
        </button>
        <span className="font-mono font-semibold tabular-nums">
          Trang {currentPage + 1} / {pageCount}
        </span>
        <button
          type="button"
          onClick={nextPage}
          className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 font-semibold disabled:opacity-40"
          style={{ borderColor: "var(--reader-border)" }}
        >
          <span className="hidden sm:inline">Trang sau</span>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
