"use client";

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { X, Pin, PinOff, Search, BookOpen } from "lucide-react";
import type { Chapter } from "@/types/novel";

interface TocDrawerProps {
  open: boolean;
  pinned: boolean;
  onClose: () => void;
  onTogglePin: () => void;
  chapters: Chapter[];
  currentChapterIndex: number;
  novelTitle: string;
  onSelectChapter: (chapterIndex: number) => void;
}

export const TocDrawer = React.memo(function TocDrawer({
  open,
  pinned,
  onClose,
  onTogglePin,
  chapters,
  currentChapterIndex,
  novelTitle,
  onSelectChapter,
}: TocDrawerProps) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  const filteredChapters = useMemo(() => {
    const trimmed = deferredQuery.trim().toLowerCase();
    if (!trimmed) return chapters;
    return chapters.filter(
      (ch) =>
        ch.title.toLowerCase().includes(trimmed) ||
        String(ch.index).includes(trimmed)
    );
  }, [chapters, deferredQuery]);

  useEffect(() => {
    if (open && activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: "center" });
    }
  }, [open, currentChapterIndex]);

  if (!open) return null;

  const content = (
    <div
      className="overscroll-contain-sheet flex h-full flex-col border-r"
      style={{
        backgroundColor: "var(--reader-surface)",
        borderColor: "var(--reader-border)",
        color: "var(--reader-text)",
      }}
    >
      {/* Header */}
      <div
        className="safe-top flex items-center justify-between border-b px-4 pb-3 pt-3"
        style={{ borderColor: "var(--reader-border)" }}
      >
        <div className="min-w-0 pr-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide opacity-70">
            <BookOpen className="h-3.5 w-3.5" style={{ color: "var(--reader-accent)" }} />
            <span>Mục lục ({chapters.length} chương)</span>
          </div>
          <h2 className="truncate text-sm font-bold">{novelTitle}</h2>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onTogglePin}
            className="hidden h-9 w-9 items-center justify-center rounded-xl transition-opacity hover:opacity-80 lg:flex"
            style={{ backgroundColor: "var(--reader-bg)" }}
            title={pinned ? "Bỏ ghim mục lục" : "Ghim mục lục cạnh trái"}
            aria-label={pinned ? "Bỏ ghim mục lục" : "Ghim mục lục cạnh trái"}
          >
            {pinned ? (
              <PinOff className="h-4 w-4" style={{ color: "var(--reader-accent)" }} />
            ) : (
              <Pin className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng mục lục"
            className="flex h-9 w-9 items-center justify-center rounded-xl transition-opacity hover:opacity-80"
            style={{ backgroundColor: "var(--reader-bg)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="border-b p-3" style={{ borderColor: "var(--reader-border)" }}>
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-1.5"
          style={{
            backgroundColor: "var(--reader-bg)",
            borderColor: "var(--reader-border)",
          }}
        >
          <Search className="h-4 w-4 shrink-0 opacity-60" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm chương..."
            className="w-full bg-transparent text-base outline-none placeholder:opacity-50"
          />
        </div>
      </div>

      {/* Chapter List */}
      <div className="overscroll-contain-sheet safe-bottom flex-1 overflow-y-auto p-2">
        {filteredChapters.length === 0 ? (
          <p className="p-4 text-center text-sm opacity-60">
            Không tìm thấy chương phù hợp.
          </p>
        ) : (
          <div className="space-y-1">
            {filteredChapters.map((ch) => {
              const isCurrent = ch.index === currentChapterIndex;
              return (
                <button
                  key={ch.id}
                  ref={isCurrent ? activeItemRef : undefined}
                  type="button"
                  onClick={() => {
                    onSelectChapter(ch.index);
                    if (!pinned) onClose();
                  }}
                  className="cv-toc-item flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left"
                  style={{
                    backgroundColor: isCurrent
                      ? "var(--reader-highlight-bg)"
                      : "transparent",
                    borderLeft: isCurrent
                      ? "3px solid var(--reader-accent)"
                      : "3px solid transparent",
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-sm font-medium"
                      style={{
                        color: isCurrent
                          ? "var(--reader-accent)"
                          : "var(--reader-text)",
                      }}
                    >
                      {ch.title}
                    </div>
                    <div
                      className="text-xs"
                      style={{ color: "var(--reader-muted)" }}
                    >
                      Chương {ch.index} · {ch.wordCount.toLocaleString("vi-VN")} chữ
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  if (pinned) {
    return (
      <aside className="hidden h-dvh-safe w-80 shrink-0 lg:sticky lg:top-0 lg:block">
        {content}
      </aside>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex"
      role="dialog"
      aria-modal="true"
      aria-label="Mục lục chương"
    >
      <div
        className="fixed inset-0 bg-black/60"
        onClick={onClose}
      />
      <aside className="gpu-transition relative z-10 h-dvh-safe w-[84vw] max-w-sm shadow-2xl">
        {content}
      </aside>
    </div>
  );
});
