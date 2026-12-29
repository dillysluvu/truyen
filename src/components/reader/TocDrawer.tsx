"use client";

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { X, Pin, PinOff, Search, BookOpen, Loader2 } from "lucide-react";
import { searchNovelContent } from "@/lib/db/database";
import type { ChapterSummary, NovelSearchMatch } from "@/types/novel";

interface TocDrawerProps {
  open: boolean;
  pinned: boolean;
  onClose: () => void;
  onTogglePin: () => void;
  chapters: ChapterSummary[];
  currentChapterIndex: number;
  novelId: string;
  novelTitle: string;
  onSelectChapter: (chapterIndex: number) => void;
  onSelectMatch?: (chapterIndex: number, paragraphIndex: number) => void;
}

export const TocDrawer = React.memo(function TocDrawer({
  open,
  pinned,
  onClose,
  onTogglePin,
  chapters,
  currentChapterIndex,
  novelId,
  novelTitle,
  onSelectChapter,
  onSelectMatch,
}: TocDrawerProps) {
  const [searchMode, setSearchMode] = useState<"title" | "content">("title");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [contentMatches, setContentMatches] = useState<NovelSearchMatch[]>([]);
  const [searchingContent, setSearchingContent] = useState(false);
  const [searchedKey, setSearchedKey] = useState("");
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  const filteredChapters = useMemo(() => {
    if (searchMode !== "title") return chapters;
    const trimmed = deferredQuery.trim().toLowerCase();
    if (!trimmed) return chapters;
    return chapters.filter(
      (ch) =>
        ch.title.toLowerCase().includes(trimmed) ||
        String(ch.index).includes(trimmed)
    );
  }, [chapters, deferredQuery, searchMode]);

  useEffect(() => {
    if (!open || searchMode !== "content") return;
    const trimmed = deferredQuery.trim();
    if (trimmed.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearchingContent(true);
      searchNovelContent(novelId, trimmed, { limit: 40 })
        .then((results) => {
          if (!cancelled) {
            setContentMatches(results);
            setSearchedKey(`${novelId}::${trimmed}`);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setContentMatches([]);
            setSearchedKey(`${novelId}::${trimmed}`);
          }
        })
        .finally(() => {
          if (!cancelled) setSearchingContent(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, searchMode, deferredQuery, novelId]);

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
        className="safe-top flex items-center justify-between border-b px-4 pb-3.5 pt-3.5"
        style={{ borderColor: "var(--reader-border)" }}
      >
        <div className="min-w-0 pr-2">
          <div
            className="flex items-center gap-1.5 text-xs font-medium tabular-nums"
            style={{ color: "var(--reader-muted)" }}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--reader-accent)" }} />
            <span>Mục lục · {chapters.length} chương</span>
          </div>
          <h2 className="font-reader-literata mt-0.5 truncate text-base font-bold tracking-tight">
            {novelTitle}
          </h2>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePin}
            className="hidden h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95 lg:flex"
            style={{
              backgroundColor:
                "var(--reader-surface-elevated, var(--reader-bg))",
              borderColor: "var(--reader-border)",
            }}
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
            className="flex h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95"
            style={{
              backgroundColor:
                "var(--reader-surface-elevated, var(--reader-bg))",
              borderColor: "var(--reader-border)",
            }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="space-y-2 border-b p-3" style={{ borderColor: "var(--reader-border)" }}>
        <div
          className="grid grid-cols-2 gap-1 rounded-xl border p-0.5 text-xs font-semibold"
          style={{
            backgroundColor: "var(--reader-bg)",
            borderColor: "var(--reader-border)",
          }}
        >
          <button
            type="button"
            onClick={() => setSearchMode("title")}
            className="rounded-lg py-1 transition"
            style={{
              backgroundColor:
                searchMode === "title"
                  ? "var(--reader-accent-soft, var(--reader-highlight-bg))"
                  : "transparent",
              color:
                searchMode === "title"
                  ? "var(--reader-accent)"
                  : "var(--reader-muted)",
            }}
          >
            Tên chương
          </button>
          <button
            type="button"
            onClick={() => setSearchMode("content")}
            className="rounded-lg py-1 transition"
            style={{
              backgroundColor:
                searchMode === "content"
                  ? "var(--reader-accent-soft, var(--reader-highlight-bg))"
                  : "transparent",
              color:
                searchMode === "content"
                  ? "var(--reader-accent)"
                  : "var(--reader-muted)",
            }}
          >
            Trong nội dung
          </button>
        </div>
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-1.5"
          style={{
            backgroundColor: "var(--reader-bg)",
            borderColor: "var(--reader-border)",
          }}
        >
          {searchingContent ? (
            <Loader2
              className="h-4 w-4 shrink-0 animate-spin"
              style={{ color: "var(--reader-accent)" }}
            />
          ) : (
            <Search
              className="h-4 w-4 shrink-0"
              style={{ color: "var(--reader-muted)" }}
            />
          )}
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              searchMode === "title"
                ? "Tìm chương..."
                : "Tìm câu thoại, nhân vật..."
            }
            className="w-full bg-transparent text-base outline-none placeholder:opacity-50"
          />
        </div>
      </div>

      {/* Chapter List / Full-Text Search Results */}
      <div className="overscroll-contain-sheet safe-bottom flex-1 overflow-y-auto p-2.5">
        {searchMode === "content" ? (
          deferredQuery.trim().length < 2 ? (
            <p
              className="p-6 text-center text-sm"
              style={{ color: "var(--reader-muted)" }}
            >
              Nhập ít nhất 2 ký tự để tìm trong toàn bộ nội dung truyện.
            </p>
          ) : searchedKey === `${novelId}::${deferredQuery.trim()}` &&
            contentMatches.length === 0 ? (
            <p
              className="p-6 text-center text-sm"
              style={{ color: "var(--reader-muted)" }}
            >
              Không tìm thấy đoạn văn nào khớp.
            </p>
          ) : (
            <div className="space-y-1.5">
              {contentMatches.map((item, idx) => (
                <button
                  key={`${item.chapterIndex}-${item.paragraphIndex}-${idx}`}
                  type="button"
                  onClick={() => {
                    if (onSelectMatch) {
                      onSelectMatch(item.chapterIndex, item.paragraphIndex);
                    } else {
                      onSelectChapter(item.chapterIndex);
                    }
                    if (!pinned) onClose();
                  }}
                  className="w-full rounded-xl border px-3 py-2.5 text-left transition hover:opacity-90"
                  style={{
                    backgroundColor: "var(--reader-bg)",
                    borderColor: "var(--reader-border)",
                  }}
                >
                  <div
                    className="flex items-center justify-between gap-2 text-[11px] font-semibold"
                    style={{ color: "var(--reader-accent)" }}
                  >
                    <span className="truncate">{item.chapterTitle}</span>
                    <span className="shrink-0 tabular-nums opacity-80">
                      Đoạn {item.paragraphIndex + 1}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-3 text-xs leading-relaxed">
                    <span>{item.before}</span>
                    <mark
                      className="rounded px-0.5 font-semibold"
                      style={{
                        backgroundColor: "var(--reader-highlight-bg)",
                        color: "var(--reader-accent)",
                      }}
                    >
                      {item.match}
                    </mark>
                    <span>{item.after}</span>
                  </p>
                </button>
              ))}
            </div>
          )
        ) : filteredChapters.length === 0 ? (
          <p
            className="p-6 text-center text-sm"
            style={{ color: "var(--reader-muted)" }}
          >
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
                  className="cv-toc-item flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: isCurrent
                      ? "var(--reader-accent-soft, var(--reader-highlight-bg))"
                      : "transparent",
                    borderLeft: isCurrent
                      ? "3px solid var(--reader-accent)"
                      : "3px solid transparent",
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate text-sm ${
                        isCurrent ? "font-semibold" : "font-medium"
                      }`}
                      style={{
                        color: isCurrent
                          ? "var(--reader-accent)"
                          : "var(--reader-text)",
                      }}
                    >
                      {ch.title}
                    </div>
                    <div
                      className="mt-0.5 text-xs tabular-nums"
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
