"use client";

import React from "react";
import {
  ChevronUp,
  Loader2,
  Moon,
  Pause,
  Play,
  Volume2,
  X,
} from "lucide-react";
import { useTTS } from "@/lib/tts/TTSContext";

export const MINI_PLAYER_HEIGHT_PX = 84;

function formatTimerShort(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}g${remMins > 0 ? `${remMins}p` : ""}`;
  }
  if (mins > 0) {
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }
  return `${secs}s`;
}

export function MiniPlayer() {
  const {
    isActive,
    isPlaying,
    isLoading,
    isFallbackMode,
    activeNovel,
    activeChapter,
    sentences,
    currentSentenceIndex,
    sleepTimer,
    togglePlay,
    stop,
    setExpanded,
  } = useTTS();

  if (!isActive || !activeNovel || !activeChapter) {
    return null;
  }

  const currentSentence = sentences[currentSentenceIndex]?.text ?? "";
  const progressPct =
    sentences.length > 0
      ? Math.round(((currentSentenceIndex + 1) / sentences.length) * 100)
      : 0;

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pointer-events-none"
      role="region"
      aria-label="Trình phát truyện nói thu gọn"
    >
      <div
        className="pointer-events-auto mx-auto max-w-2xl rounded-2xl border shadow-xl backdrop-blur-md overflow-hidden transition-transform duration-200"
        style={{
          backgroundColor: "var(--reader-surface, #1F2127)",
          borderColor: "var(--reader-border, #2E313B)",
          color: "var(--reader-text, #E5E7EB)",
        }}
      >
        {/* Thin progress indicator */}
        <div
          className="h-0.5 w-full overflow-hidden"
          style={{ backgroundColor: "var(--reader-border, #2E313B)" }}
        >
          <div
            className="h-full transition-[width] duration-300"
            style={{
              width: `${progressPct}%`,
              backgroundColor: "var(--reader-accent, #D99B52)",
            }}
          />
        </div>

        <div className="flex items-center gap-2.5 px-3 py-2.5 min-h-[68px]">
          {/* Expand trigger on cover/info */}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
            aria-label="Mở trình phát đầy đủ"
          >
            <div
              className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border flex items-center justify-center"
              style={{
                borderColor: "var(--reader-border, #2E313B)",
                backgroundColor: activeNovel.coverAccent || "#334155",
              }}
            >
              {activeNovel.coverUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={activeNovel.coverUrl}
                  alt={activeNovel.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Volume2 className="h-5 w-5 text-white/90" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-sm font-semibold leading-tight">
                  {activeChapter.title}
                </p>
                {isFallbackMode && (
                  <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium bg-amber-500/20 text-amber-400">
                    Dự phòng
                  </span>
                )}
              </div>
              <p
                className="mt-0.5 truncate text-xs leading-snug"
                style={{ color: "var(--reader-muted, #9CA3AF)" }}
              >
                {currentSentence || activeNovel.title}
              </p>
            </div>
          </button>

          {/* Sleep timer badge */}
          {sleepTimer.mode !== "off" && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="hidden sm:inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium shrink-0"
              style={{
                backgroundColor: "var(--reader-bg, #16171A)",
                color: "var(--reader-accent, #D99B52)",
              }}
              title="Hẹn giờ tắt"
            >
              <Moon className="h-3.5 w-3.5" />
              <span>
                {sleepTimer.mode === "end-of-chapter"
                  ? "Hết chương"
                  : formatTimerShort(sleepTimer.remainingSeconds)}
              </span>
            </button>
          )}

          {/* Play / Pause */}
          <button
            type="button"
            onClick={() => {
              void togglePlay();
            }}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white shadow-sm transition-transform active:scale-95"
            style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
            aria-label={isPlaying ? "Tạm dừng" : "Phát tiếp"}
          >
            {isLoading ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-5 w-5" />
            ) : (
              <Play className="h-5 w-5 translate-x-0.5" />
            )}
          </button>

          {/* Expand */}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="flex h-10 w-9 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-80"
            style={{ color: "var(--reader-muted, #9CA3AF)" }}
            aria-label="Mở rộng trình phát"
          >
            <ChevronUp className="h-5 w-5" />
          </button>

          {/* Close */}
          <button
            type="button"
            onClick={stop}
            className="flex h-10 w-9 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-80"
            style={{ color: "var(--reader-muted, #9CA3AF)" }}
            aria-label="Đóng trình phát"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
