"use client";

import React from "react";
import {
  Loader2,
  Moon,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { VIETNAMESE_NEURAL_VOICES } from "@/types/novel";
import { useTTS } from "@/lib/tts/TTSContext";

/** Chiều cao hàng đơn hợp nhất (px) */
export const PLAYER_ROW_HEIGHT_PX = 56;

function formatTimerShort(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}g${remMins > 0 ? `${remMins}p` : ""}`;
  }
  if (mins > 0) return `${mins}:${secs.toString().padStart(2, "0")}`;
  return `${secs}s`;
}

/**
 * Giao diện điều khiển phát âm nằm GỌN TRONG 1 HÀNG DUY NHẤT của thanh điều khiển dưới cùng.
 * Không tách thành 2 thanh chồng nhau; chạm vào tên giọng hoặc nút Cài đặt mở sheet Cài đặt hợp nhất.
 */
export function ReaderPlayerRow({
  onOpenAudioSettings,
}: {
  onOpenAudioSettings: () => void;
}) {
  const {
    isActive,
    isPlaying,
    isLoading,
    isFallbackMode,
    isProFallback,
    activeNovel,
    activeChapter,
    currentParagraphIndex,
    settings,
    sleepTimer,
    togglePlay,
    stop,
    jumpToParagraph,
  } = useTTS();

  if (!isActive || !activeNovel || !activeChapter) return null;

  const voiceSpec = VIETNAMESE_NEURAL_VOICES.find(
    (v) => v.id === settings.voiceId
  );
  const isProVoice = voiceSpec?.tier === "pro" && !isProFallback && !isFallbackMode;
  const shortVoiceName = voiceSpec
    ? voiceSpec.name.replace(/\s+Pro$/, "")
    : "Giọng đọc";
  const totalParagraphs = Math.max(1, activeChapter.paragraphs.length);

  return (
    <div
      role="region"
      aria-label="Điều khiển nghe truyện"
      className="mx-auto flex max-w-[680px] items-center gap-1.5 px-2.5"
      style={{ height: `${PLAYER_ROW_HEIGHT_PX}px` }}
    >
      {/* 1. Circular Play / Pause */}
      <button
        type="button"
        onClick={() => void togglePlay()}
        aria-label={isPlaying ? "Tạm dừng" : "Phát"}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-sm transition active:scale-95"
        style={{
          backgroundColor: "var(--reader-text)",
          color: "var(--reader-bg)",
        }}
      >
        {isLoading ? (
          <Loader2 className="h-4.5 w-4.5 animate-spin" />
        ) : isPlaying ? (
          <Pause className="h-4.5 w-4.5" />
        ) : (
          <Play className="h-4.5 w-4.5 translate-x-0.5" />
        )}
      </button>

      {/* 2. Interactive Voice & Progress Pill -> Opens Unified Settings (Audio tab) */}
      <button
        type="button"
        onClick={onOpenAudioSettings}
        aria-label="Chọn giọng đọc, tốc độ và hẹn giờ"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1.5 text-left transition active:opacity-75"
        style={{
          backgroundColor:
            "color-mix(in srgb, var(--reader-text) 6%, transparent)",
        }}
      >
        {isFallbackMode ? (
          <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-400">
            Dự phòng
          </span>
        ) : isProVoice ? (
          <span
            className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold"
            style={{
              backgroundColor:
                "color-mix(in srgb, var(--reader-accent) 20%, transparent)",
              color: "var(--reader-accent)",
            }}
          >
            <Sparkles className="h-2.5 w-2.5" />
            PRO
          </span>
        ) : (
          <span
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
            style={{
              backgroundColor:
                "color-mix(in srgb, var(--reader-text) 10%, transparent)",
              color: "var(--reader-muted)",
            }}
          >
            Thường
          </span>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5">
            <span className="truncate text-xs font-semibold leading-tight">
              {shortVoiceName}
            </span>
            <span
              className="shrink-0 text-[10.5px] tabular-nums"
              style={{ color: "var(--reader-muted)" }}
            >
              {settings.rate.toFixed(2).replace(/\.00$/, "")}x
            </span>
          </div>
          <p
            className="truncate text-[10.5px] leading-tight tabular-nums"
            style={{ color: "var(--reader-muted)" }}
          >
            Đoạn {currentParagraphIndex + 1}/{totalParagraphs} · {activeChapter.title}
          </p>
        </div>
      </button>

      {/* 3. Prev / Next Paragraph */}
      <button
        type="button"
        onClick={() => void jumpToParagraph(Math.max(0, currentParagraphIndex - 1))}
        aria-label="Lùi 1 đoạn"
        title="Lùi 1 đoạn"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition active:opacity-60"
      >
        <SkipBack className="h-4.5 w-4.5" />
      </button>

      <button
        type="button"
        onClick={() => void jumpToParagraph(currentParagraphIndex + 1)}
        aria-label="Tiến 1 đoạn"
        title="Tiến 1 đoạn"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition active:opacity-60"
      >
        <SkipForward className="h-4.5 w-4.5" />
      </button>

      {/* 4. Sleep Timer chip (only when active) */}
      {sleepTimer.mode !== "off" && (
        <button
          type="button"
          onClick={onOpenAudioSettings}
          aria-label="Hẹn giờ tắt đang bật"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[10.5px] font-semibold tabular-nums"
          style={{
            backgroundColor:
              "color-mix(in srgb, var(--reader-accent) 18%, transparent)",
            color: "var(--reader-accent)",
          }}
        >
          <Moon className="h-3 w-3" />
          {sleepTimer.mode === "end-of-chapter"
            ? "Hết ch."
            : formatTimerShort(sleepTimer.remainingSeconds)}
        </button>
      )}

      {/* 5. Unified Settings (Voice, Speed, Timer & Display) */}
      <button
        type="button"
        onClick={onOpenAudioSettings}
        aria-label="Cài đặt"
        title="Cài đặt giọng đọc & giao diện"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition active:opacity-60"
        style={{ color: "var(--reader-muted)" }}
      >
        <SlidersHorizontal className="h-4.5 w-4.5" />
      </button>

      {/* 6. Close Player -> morph back to Reading bar */}
      <button
        type="button"
        onClick={() => stop()}
        aria-label="Tắt trình phát"
        title="Đóng trình phát"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition active:opacity-60"
        style={{ color: "var(--reader-muted)" }}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
