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
import type { Chapter, ReaderFontId, ReaderSettings } from "@/types/novel";

const FONT_CLASS_MAP: Record<ReaderFontId, string> = {
  literata: "font-reader-literata",
  lora: "font-reader-lora",
  merriweather: "font-reader-merriweather",
  "be-vietnam-pro": "font-reader-be-vietnam",
};

interface PagedChapterProps {
  chapter: Chapter;
  paragraphs: string[];
  images?: Record<string, string>;
  bookmarkedParagraphSet: Set<number>;
  settings: ReaderSettings;
  bookLayout: boolean;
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
  onOpenImage,
  onPageParagraphChange,
  onRequestPrevChapter,
  onRequestNextChapter,
}: PagedChapterProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [metrics, setMetrics] = useState({ width: 0, height: 0 });
  const [pageCount, setPageCount] = useState(1);
  const [currentPage, setCurrentPage] = useState(0);
  const [paragraphPages, setParagraphPages] = useState<Map<number, number>>(new Map());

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

    const map = new Map<number, number>();
    const nodes = content.querySelectorAll<HTMLElement>("[data-paragraph-index]");
    nodes.forEach((node) => {
      const idx = Number(node.getAttribute("data-paragraph-index"));
      if (!Number.isFinite(idx)) return;
      const left = node.offsetLeft;
      const page = Math.max(0, Math.min(total - 1, Math.floor(left / width)));
      if (!map.has(idx)) map.set(idx, page);
    });
    setParagraphPages(map);
    setCurrentPage((p) => Math.max(0, Math.min(total - 1, p)));
  }, [
    metrics.width,
    metrics.height,
    chapter.id,
    paragraphs,
    settings.fontSize,
    settings.lineHeight,
    settings.paragraphSpacing,
    settings.fontFamily,
    settings.contentWidth,
    settings.pageMargin,
    bookLayout,
  ]);

  // Reset to page 1 when the chapter changes (adjusting state during render,
  // the pattern React recommends over a setState-in-effect).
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
    if (paragraphPages.size === 0) return;
    let best: number | null = null;
    for (const [idx, page] of paragraphPages) {
      if (page === currentPage && (best === null || idx < best)) best = idx;
    }
    if (best !== null) onPageParagraphChange(best);
  }, [currentPage, paragraphPages, onPageParagraphChange]);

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
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        prevPage();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        nextPage();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [nextPage, prevPage]);

  // Touch swipe left/right turns pages.
  const touchStartRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx < 0) nextPage();
    else prevPage();
  };

  const translateX = -currentPage * metrics.width;

  return (
    <div className="relative">
      <div
        ref={viewportRef}
        className="relative w-full overflow-hidden"
        style={{ height: "calc(100dvh - 252px)", minHeight: "320px" }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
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
            transition: "transform 220ms ease",
            willChange: "transform",
          }}
        >
          <div style={{ breakInside: "avoid" }}>
            <ChapterOpeningHeader
              chapter={chapter}
              opening={opening}
              images={images}
              onOpenImage={onOpenImage}
            />
          </div>

          {paragraphs.map((paragraph, idx) => {
            if (idx < opening.count) return null;
            const imageMarker = parseChapterImageMarker(paragraph);
            if (imageMarker) {
              return (
                <div
                  key={`${chapter.id}-paged-img-${idx}`}
                  style={{
                    breakInside: "avoid",
                    marginBottom: bookLayout ? 0 : `${settings.paragraphSpacing}em`,
                  }}
                >
                  <ChapterImageFigure
                    marker={imageMarker}
                    images={images}
                    onOpenImage={onOpenImage}
                  />
                </div>
              );
            }
            const isOpening = idx === opening.count;
            const isBookmarked = bookmarkedParagraphSet.has(idx);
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
                  ? renderDropcapParagraph(paragraph)
                  : paragraph}
              </p>
            );
          })}
        </div>
      </div>

      {/* Tap zones: left/right turn pages, center toggles chrome via bubbling */}
      <button
        type="button"
        aria-label="Trang trước"
        onClick={prevPage}
        className="absolute inset-y-0 left-0 z-10 w-[22%] cursor-pointer bg-transparent"
      />
      <button
        type="button"
        aria-label="Trang sau"
        onClick={nextPage}
        className="absolute inset-y-0 right-0 z-10 w-[22%] cursor-pointer bg-transparent"
      />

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
