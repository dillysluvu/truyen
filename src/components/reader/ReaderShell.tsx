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
import { useTTS } from "@/lib/tts/TTSContext";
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
  const tts = useTTS();

  const [settings, setSettings] = useState<ReaderSettings>(initialSettings);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(initialBookmarks);
  const [toolbarsVisible, setToolbarsVisible] = useState<boolean>(true);
  const [tocOpen, setTocOpen] = useState<boolean>(initialSettings.sidebarPinned);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("display");
  const [bookmarkOpen, setBookmarkOpen] = useState<boolean>(false);
  const [aiOpen, setAiOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const [currentParagraphIndex, setCurrentParagraphIndex] = useState<number>(
    initialProgress?.chapterIndex === chapter.index
      ? initialProgress.paragraphIndex
      : 0
  );
  const [scrollPercent, setScrollPercent] = useState<number>(
    initialProgress?.chapterIndex === chapter.index
      ? initialProgress.scrollPercent
      : 0
  );

  // AI smoothed convert view state
  const [smoothedParagraphs, setSmoothedParagraphs] = useState<string[] | null>(
    null
  );
  const [useSmoothedView, setUseSmoothedView] = useState<boolean>(false);

  const paragraphRefs = useRef<Map<number, HTMLParagraphElement>>(new Map());
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoredScrollRef = useRef<boolean>(false);

  const hasPrevChapter = chapter.index > 1;
  const hasNextChapter = chapter.index < chapters.length;

  const displayedParagraphs = useMemo(() => {
    if (useSmoothedView && smoothedParagraphs && smoothedParagraphs.length > 0) {
      return smoothedParagraphs;
    }
    return chapter.paragraphs;
  }, [chapter.paragraphs, smoothedParagraphs, useSmoothedView]);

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

  const handleStartTTS = useCallback(
    (fromParagraph?: number) => {
      tts.loadChapterForTTS(
        novel,
        chapter,
        handleRequestChapterChangeForTTS
      );
      const targetPara =
        typeof fromParagraph === "number" ? fromParagraph : currentParagraphIndex;
      tts.playFromParagraph(targetPara);
    },
    [
      chapter,
      currentParagraphIndex,
      handleRequestChapterChangeForTTS,
      novel,
      tts,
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

  // IntersectionObserver for paragraph-level progress auto-save
  useEffect(() => {
    const elements = Array.from(paragraphRefs.current.values());
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .map((entry) =>
            Number(entry.target.getAttribute("data-paragraph-index") ?? "0")
          )
          .sort((a, b) => a - b);

        if (visible.length === 0) return;
        const topPara = visible[0];
        setCurrentParagraphIndex(topPara);

        const docHeight =
          document.documentElement.scrollHeight - window.innerHeight;
        const pct =
          docHeight > 0
            ? Math.min(100, Math.max(0, Math.round((window.scrollY / docHeight) * 100)))
            : 100;
        setScrollPercent(pct);

        if (progressTimerRef.current) {
          clearTimeout(progressTimerRef.current);
        }
        progressTimerRef.current = setTimeout(() => {
          saveProgress({
            novelId: novel.id,
            chapterIndex: chapter.index,
            paragraphIndex: topPara,
            scrollPercent: pct,
            lastReadAt: Date.now(),
          }).catch(() => {});
        }, 400);
      },
      {
        rootMargin: "-15% 0px -65% 0px",
        threshold: 0.05,
      }
    );

    for (const el of elements) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      if (progressTimerRef.current) {
        clearTimeout(progressTimerRef.current);
      }
    };
  }, [chapter.index, displayedParagraphs.length, novel.id]);

  // Auto-scroll to active TTS paragraph when autoScroll is enabled
  const isTTSActiveOnThisChapter =
    tts.isActive && tts.activeChapter?.id === chapter.id;

  useEffect(() => {
    if (!isTTSActiveOnThisChapter || !tts.settings.autoScroll) return;
    const activeEl = paragraphRefs.current.get(tts.currentParagraphIndex);
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [
    isTTSActiveOnThisChapter,
    tts.settings.autoScroll,
    tts.currentParagraphIndex,
  ]);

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
        if (tts.isActive) {
          tts.togglePlay();
        } else {
          handleStartTTS(currentParagraphIndex);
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
    currentParagraphIndex,
    handleStartTTS,
    handleToggleFullscreen,
    handleUpdateSettings,
    hasNextChapter,
    hasPrevChapter,
    navigateToChapter,
    settings.fontSize,
    tts,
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

  const extraBottomPadding = `calc(${PLAYER_ROW_HEIGHT_PX}px + env(safe-area-inset-bottom) + 48px)`;

  const ttsProgressPct =
    tts.sentences.length > 0
      ? Math.round(((tts.currentSentenceIndex + 1) / tts.sentences.length) * 100)
      : 0;
  const barProgressPct = tts.isActive ? ttsProgressPct : scrollPercent;

  return (
    <div
      className="min-h-dvh-safe flex w-full overflow-x-clip"
      style={{
        backgroundColor: "var(--reader-bg)",
        color: "var(--reader-text)",
      }}
    >
      {/* TOC Sidebar / Drawer */}
      <TocDrawer
        open={tocOpen}
        pinned={settings.sidebarPinned}
        onClose={() => {
          setTocOpen(false);
          if (settings.sidebarPinned) {
            handleUpdateSettings({ sidebarPinned: false });
          }
        }}
        onTogglePin={() =>
          handleUpdateSettings({ sidebarPinned: !settings.sidebarPinned })
        }
        chapters={chapters}
        currentChapterIndex={chapter.index}
        novelTitle={novel.title}
        onSelectChapter={navigateToChapter}
      />

      {/* Main Reading Column */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Top Bar (Minimalist header inspired by lohi2.com) */}
        <header
          className={`gpu-transition safe-top fixed left-0 right-0 top-0 z-30 border-b backdrop-blur-md ${
            toolbarsVisible
              ? "translate-y-0 opacity-100"
              : "-translate-y-full opacity-0 pointer-events-none"
          } ${settings.sidebarPinned && tocOpen ? "lg:left-80" : ""}`}
          style={{
            backgroundColor: "color-mix(in srgb, var(--reader-surface) 90%, transparent)",
            borderColor: "var(--reader-border)",
          }}
        >
          <div className="mx-auto flex h-12 max-w-[680px] items-center justify-between gap-2 px-3">
            <div className="flex min-w-0 items-center gap-2">
              <Link
                href="/"
                aria-label="Về thư viện"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition hover:opacity-80"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              {novel.coverUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={novel.coverUrl}
                  alt={novel.title}
                  className="h-8 w-6 shrink-0 rounded-sm object-cover border"
                  style={{ borderColor: "var(--reader-border)" }}
                />
              )}
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold leading-tight">
                  {novel.title}
                </div>
                <div
                  className="truncate text-[11px] leading-tight"
                  style={{ color: "var(--reader-muted)" }}
                >
                  {chapter.title}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setTocOpen(true)}
                aria-label="Mục lục"
                title="Mục lục"
                className="flex h-9 w-9 items-center justify-center rounded-full transition hover:opacity-80"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                <List className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setBookmarkOpen(true)}
                aria-label="Dấu trang"
                title="Dấu trang"
                className="flex h-9 w-9 items-center justify-center rounded-full transition hover:opacity-80"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                <BookmarkIcon className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setAiOpen(true)}
                aria-label="Trợ lý AI"
                title="Trợ lý AI Gemini"
                className="flex h-9 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition hover:opacity-85"
                style={{
                  backgroundColor:
                    "color-mix(in srgb, var(--reader-accent) 16%, transparent)",
                  color: "var(--reader-accent)",
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">AI</span>
              </button>

              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label="Toàn màn hình"
                title="Toàn màn hình (Phím F)"
                className="hidden h-9 w-9 items-center justify-center rounded-full transition hover:opacity-80 sm:flex"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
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
                {chapter.wordCount.toLocaleString("vi-VN")} chữ · {scrollPercent}%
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

          {/* Paragraphs (No TTS chunk highlight — clean reading canvas) */}
          <article
            className={`${FONT_CLASS_MAP[settings.fontFamily]} select-text`}
            style={{
              fontSize: `${settings.fontSize}px`,
              lineHeight: settings.lineHeight,
            }}
          >
            {displayedParagraphs.map((paragraph, idx) => {
              const isBookmarked = bookmarkedParagraphSet.has(idx);

              return (
                <div
                  key={`${chapter.id}-p-${idx}`}
                  className="group relative"
                  style={{ marginBottom: `${settings.paragraphSpacing}em` }}
                >
                  <p
                    ref={(el) => {
                      if (el) paragraphRefs.current.set(idx, el);
                      else paragraphRefs.current.delete(idx);
                    }}
                    data-paragraph-index={idx}
                    className="rounded-xl px-2 py-0.5 transition-colors duration-200"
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
                    onClick={() => handleStartTTS(idx)}
                    aria-label={`Nghe từ đoạn ${idx + 1}`}
                    title="Nghe từ đoạn này"
                    className="absolute -right-1 top-1 hidden h-7 w-7 items-center justify-center rounded-lg opacity-0 shadow-sm transition group-hover:flex group-hover:opacity-80 hover:!opacity-100 sm:flex"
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

        {/* Single Unified Bottom Control + Audio Bar (inspired by lohi2.com) */}
        <footer
          data-testid={tts.isActive ? "mini-player" : "reader-bottom-bar"}
          className={`gpu-transition safe-bottom-bar fixed bottom-0 left-0 right-0 z-30 border-t backdrop-blur-xl ${
            toolbarsVisible || tts.isActive
              ? "translate-y-0 opacity-100"
              : "translate-y-full opacity-0 pointer-events-none"
          } ${settings.sidebarPinned && tocOpen ? "lg:left-80" : ""}`}
          style={{
            backgroundColor:
              "color-mix(in srgb, var(--reader-surface) 92%, transparent)",
            borderColor: "var(--reader-border)",
          }}
        >
          {/* Thin top progress line */}
          <div
            className="h-[2px] w-full overflow-hidden"
            style={{ backgroundColor: "var(--reader-border)" }}
          >
            <div
              className="h-full transition-[width] duration-300"
              style={{
                width: `${barProgressPct}%`,
                backgroundColor: "var(--reader-accent)",
              }}
            />
          </div>

          {tts.isActive ? (
            <ReaderPlayerRow
              onOpenAudioSettings={() => {
                setSettingsTab("audio");
                setSettingsOpen(true);
              }}
            />
          ) : (
            <div
              className="mx-auto grid max-w-[680px] grid-cols-5 items-center px-2"
              style={{ height: `${PLAYER_ROW_HEIGHT_PX}px` }}
            >
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={!hasPrevChapter}
                  onClick={() => navigateToChapter(chapter.index - 1)}
                  aria-label="Chương trước"
                  title="Chương trước (←)"
                  className="flex h-10 w-10 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-30"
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
                  className="flex h-10 w-10 items-center justify-center rounded-full transition active:scale-95"
                >
                  <List className="h-5 w-5" />
                </button>
              </div>

              {/* Elevated Center Listen Button (lohi2.com signature) */}
              <div className="flex justify-center">
                <button
                  type="button"
                  data-testid="tts-play-trigger"
                  onClick={() => handleStartTTS(currentParagraphIndex)}
                  aria-label="Nghe đọc truyện"
                  title="Nghe truyện (Phím Space)"
                  className="flex h-12 w-12 -translate-y-2 items-center justify-center rounded-full shadow-lg transition active:scale-95"
                  style={{
                    backgroundColor: "var(--reader-text)",
                    color: "var(--reader-bg)",
                    boxShadow:
                      "0 8px 20px -4px color-mix(in srgb, var(--reader-text) 45%, transparent), 0 0 0 3px var(--reader-surface)",
                  }}
                >
                  <Play className="h-5 w-5 translate-x-0.5" />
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
                  className="flex h-10 w-10 items-center justify-center rounded-full transition active:scale-95"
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
                  className="flex h-10 w-10 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-30"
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
        currentParagraphIndex={currentParagraphIndex}
        currentParagraphText={displayedParagraphs[currentParagraphIndex] ?? ""}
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
