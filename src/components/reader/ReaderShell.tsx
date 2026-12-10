"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  Headphones,
  List,
  Maximize2,
  Minimize2,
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
  AudioPlayerOverlay,
  MINI_PLAYER_HEIGHT_PX,
} from "@/components/audio/AudioPlayerOverlay";
import { dispatchSettingsUpdated } from "@/components/reader/AppProviders";
import { ReaderSettingsSheet } from "@/components/reader/ReaderSettingsSheet";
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
    if (!isTTSActiveOnThisChapter || !settings.tts.autoScroll) return;
    const activeEl = paragraphRefs.current.get(tts.currentParagraphIndex);
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [
    isTTSActiveOnThisChapter,
    settings.tts.autoScroll,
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

  const activeSentenceText = isTTSActiveOnThisChapter
    ? tts.sentences[tts.currentSentenceIndex]?.text ?? ""
    : "";

  const extraBottomPadding = tts.isActive
    ? `calc(${MINI_PLAYER_HEIGHT_PX}px + env(safe-area-inset-bottom) + 96px)`
    : `calc(env(safe-area-inset-bottom) + 84px)`;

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
        {/* Top Bar */}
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
          <div className="mx-auto flex h-12 max-w-5xl items-center justify-between gap-2 px-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2">
              <Link
                href="/"
                aria-label="Về thư viện"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition hover:opacity-80"
                style={{ backgroundColor: "var(--reader-bg)" }}
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold opacity-70">
                  {novel.title}
                </div>
                <div className="truncate text-sm font-bold">
                  {chapter.title}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleStartTTS(currentParagraphIndex)}
                className="flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white transition active:scale-95"
                style={{ backgroundColor: "var(--reader-accent)" }}
                title="Nghe truyện (Phím Space)"
              >
                <Headphones className="h-4 w-4" />
                <span className="hidden sm:inline">
                  {isTTSActiveOnThisChapter && tts.isPlaying ? "Đang đọc" : "Nghe"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label="Toàn màn hình"
                title="Toàn màn hình (Phím F)"
                className="hidden h-10 w-10 items-center justify-center rounded-xl transition hover:opacity-80 sm:flex"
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
          {/* Chapter Title Header */}
          <div className="mb-8 border-b pb-5 pt-3" style={{ borderColor: "var(--reader-border)" }}>
            <div
              className="mb-1.5 flex items-center justify-between text-xs font-medium"
              style={{ color: "var(--reader-muted)" }}
            >
              <span>
                Chương {chapter.index} / {chapters.length}
              </span>
              <span>{chapter.wordCount.toLocaleString("vi-VN")} chữ · {scrollPercent}%</span>
            </div>
            <h1
              className={`text-2xl font-bold leading-snug sm:text-3xl ${FONT_CLASS_MAP[settings.fontFamily]}`}
            >
              {chapter.title}
            </h1>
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

          {/* Paragraphs */}
          <article
            className={`${FONT_CLASS_MAP[settings.fontFamily]} select-text`}
            style={{
              fontSize: `${settings.fontSize}px`,
              lineHeight: settings.lineHeight,
            }}
          >
            {displayedParagraphs.map((paragraph, idx) => {
              const isActiveTTSPara =
                isTTSActiveOnThisChapter && tts.currentParagraphIndex === idx;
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
                    className="rounded-xl px-2 py-1 transition-colors duration-200"
                    style={{
                      backgroundColor: isActiveTTSPara
                        ? "var(--reader-highlight-bg)"
                        : "transparent",
                      borderLeft: isActiveTTSPara
                        ? "3px solid var(--reader-accent)"
                        : isBookmarked
                          ? "3px solid var(--reader-muted)"
                          : "3px solid transparent",
                    }}
                  >
                    {isActiveTTSPara &&
                    activeSentenceText &&
                    paragraph.includes(activeSentenceText) ? (
                      <>
                        {paragraph.slice(0, paragraph.indexOf(activeSentenceText))}
                        <mark
                          className="rounded px-0.5 text-inherit"
                          style={{
                            backgroundColor: "var(--reader-highlight-border)",
                          }}
                        >
                          {activeSentenceText}
                        </mark>
                        {paragraph.slice(
                          paragraph.indexOf(activeSentenceText) +
                            activeSentenceText.length
                        )}
                      </>
                    ) : (
                      paragraph
                    )}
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

        {/* Bottom Toolbar (Thumb-reach for iPhone 11 Pro Max) */}
        <footer
          className={`gpu-transition fixed left-0 right-0 z-30 border-t backdrop-blur-md ${
            tts.isActive ? "pb-2" : "safe-bottom-bar"
          } ${
            toolbarsVisible
              ? "translate-y-0 opacity-100"
              : "translate-y-full opacity-0 pointer-events-none"
          } ${settings.sidebarPinned && tocOpen ? "lg:left-80" : ""}`}
          style={{
            bottom: tts.isActive
              ? `calc(${MINI_PLAYER_HEIGHT_PX}px + env(safe-area-inset-bottom))`
              : "0px",
            backgroundColor: "color-mix(in srgb, var(--reader-surface) 92%, transparent)",
            borderColor: "var(--reader-border)",
          }}
        >
          <div className="mx-auto grid max-w-2xl grid-cols-6 items-center gap-1 px-2 pt-2">
            <button
              type="button"
              disabled={!hasPrevChapter}
              onClick={() => navigateToChapter(chapter.index - 1)}
              aria-label="Chương trước"
              className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium disabled:opacity-35"
            >
              <ChevronLeft className="h-5 w-5" />
              <span>Trước</span>
            </button>

            <button
              type="button"
              onClick={() => setTocOpen(true)}
              aria-label="Mục lục"
              className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium"
            >
              <List className="h-5 w-5" />
              <span>Mục lục</span>
            </button>

            <button
              type="button"
              onClick={() => setBookmarkOpen(true)}
              aria-label="Dấu trang"
              className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium"
            >
              <BookmarkIcon className="h-5 w-5" />
              <span>Dấu trang</span>
            </button>

            <button
              type="button"
              onClick={() => setAiOpen(true)}
              aria-label="Trợ lý AI"
              className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium"
            >
              <Sparkles className="h-5 w-5" style={{ color: "var(--reader-accent)" }} />
              <span>AI</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Cài đặt đọc"
              className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium"
            >
              <SlidersHorizontal className="h-5 w-5" />
              <span>Giao diện</span>
            </button>

            <button
              type="button"
              disabled={!hasNextChapter}
              onClick={() => navigateToChapter(chapter.index + 1)}
              aria-label="Chương sau"
              className="flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium disabled:opacity-35"
            >
              <ChevronRight className="h-5 w-5" />
              <span>Sau</span>
            </button>
          </div>
        </footer>
      </div>

      {/* Drawers & Sheets */}
      <ReaderSettingsSheet
        open={settingsOpen}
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

      {/* Audio Player Overlay (MiniPlayer + FullPlayerSheet) */}
      <AudioPlayerOverlay />
    </div>
  );
}
