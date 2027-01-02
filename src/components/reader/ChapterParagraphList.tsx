"use client";

import React, { useCallback, useEffect, useRef } from "react";
import { Volume2 } from "lucide-react";
import {
  ChapterImageFigure,
  parseChapterImageMarker,
  renderDropcapParagraph,
} from "@/components/reader/ChapterImages";

export interface ChapterParagraphListProps {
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

export const ChapterParagraphList = React.memo(function ChapterParagraphList({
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

  const resolveParagraphIndex = useCallback((target: EventTarget | null): number | null => {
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
  }, []);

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
      hadSelectionBeforeClickRef.current = Boolean(window.getSelection()?.toString().trim());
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

  const bodySpacingEm = bookLayout ? Math.min(paragraphSpacing * 0.25, 0.6) : paragraphSpacing;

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
        const skipContainment = bookLayout && flowAroundHeader && idx < openingMarkerCount + 10;
        const wrapperClass = skipContainment ? "group relative" : "cv-paragraph group relative";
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
                      backgroundColor: isBookmarked ? "var(--reader-highlight-bg)" : "transparent",
                    }
                  : {
                      backgroundColor: "transparent",
                      borderLeft: isBookmarked
                        ? "3px solid var(--reader-accent)"
                        : "3px solid transparent",
                    }
              }
            >
              {bookLayout && isOpening ? renderDropcapParagraph(paragraph) : paragraph}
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
                backgroundColor: "var(--reader-surface-elevated, var(--reader-surface))",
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
