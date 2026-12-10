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
  Volume2,
  X,
} from "lucide-react";
import { VIETNAMESE_NEURAL_VOICES } from "@/types/novel";
import { useTTS } from "@/lib/tts/TTSContext";

/** Chiều cao hàng đơn hợp nhất (px) */
export const PLAYER_ROW_HEIGHT_PX = 68;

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
export const ReaderPlayerRow = React.memo(function ReaderPlayerRow({
  onOpenAudioSettings,
}: {
  onOpenAudioSettings: () => void;
}) {
  const {
    isActive,
    isPlaying,
    isLoading,
    isSwitchingVoice,
    isFallbackMode,
    serverFallback,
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
  const shortVoiceName = voiceSpec ? voiceSpec.name : "Giọng đọc";
  const totalParagraphs = Math.max(1, activeChapter.paragraphs.length);

  return (
    <div
      role="region"
      aria-label="Điều khiển nghe truyện"
      className="mx-auto flex max-w-4xl items-center gap-1.5 px-3 sm:gap-2.5 sm:px-5"
      style={{ height: `${PLAYER_ROW_HEIGHT_PX}px` }}
    >
      {/* 1. Warm Antique-Brass Circular Play / Pause */}
      <button
        type="button"
        onClick={() => void togglePlay()}
        aria-label={isPlaying ? "Tạm dừng" : "Phát"}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 sm:h-11 sm:w-11"
        style={{
          backgroundColor: "var(--reader-accent)",
          color: "var(--reader-bg)",
          boxShadow:
            "0 6px 16px -6px color-mix(in srgb, var(--reader-accent) 60%, transparent)",
        }}
      >
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : isPlaying ? (
          <Pause className="h-5 w-5 fill-current" />
        ) : (
          <Play className="h-5 w-5 translate-x-0.5 fill-current" />
        )}
      </button>

      {/* 2. Layered Editorial Voice & Progress Capsule -> Opens Unified Settings (Audio tab) */}
      <button
        type="button"
        onClick={onOpenAudioSettings}
        aria-label="Chọn giọng đọc, tốc độ và hẹn giờ"
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border px-3 py-1.5 text-left transition-opacity hover:opacity-90 active:opacity-75"
        style={{
          backgroundColor:
            "var(--reader-surface-elevated, var(--reader-bg))",
          borderColor: "var(--reader-border)",
        }}
      >
        {isSwitchingVoice ? (
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin"
            style={{ color: "var(--reader-accent)" }}
            aria-hidden="true"
          />
        ) : isFallbackMode ? (
          <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-400">
            Dự phòng
          </span>
        ) : serverFallback ? (
          <span
            title={
              serverFallback === "gtranslate-tts"
                ? "Đang dùng giọng dự phòng khẩn"
                : "Đang dùng giọng neural dự phòng cùng giới tính"
            }
            className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-400"
          >
            {serverFallback === "gtranslate-tts" ? "Khẩn" : "Dự phòng"}
          </span>
        ) : (
          <Volume2
            className="h-4 w-4 shrink-0"
            style={{ color: "var(--reader-accent)" }}
            aria-hidden="true"
          />
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold leading-tight sm:text-sm">
              {shortVoiceName}
            </span>
            {isSwitchingVoice ? (
              <span
                className="shrink-0 text-[11px] font-medium sm:text-xs"
                style={{ color: "var(--reader-accent)" }}
              >
                Đang chuyển…
              </span>
            ) : (
              <span
                className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums sm:text-[11px]"
                style={{
                  backgroundColor:
                    "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 14%, transparent))",
                  color: "var(--reader-accent)",
                }}
              >
                {settings.rate.toFixed(2).replace(/\.00$/, "")}x
              </span>
            )}
          </div>
          <p
            className="mt-0.5 truncate text-[11px] leading-tight tabular-nums sm:text-xs"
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
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-80 active:opacity-60 sm:h-10 sm:w-10"
      >
        <SkipBack className="h-4.5 w-4.5" />
      </button>

      <button
        type="button"
        onClick={() => void jumpToParagraph(currentParagraphIndex + 1)}
        aria-label="Tiến 1 đoạn"
        title="Tiến 1 đoạn"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-80 active:opacity-60 sm:h-10 sm:w-10"
      >
        <SkipForward className="h-4.5 w-4.5" />
      </button>

      {/* 4. Sleep Timer chip (only when active) */}
      {sleepTimer.mode !== "off" && (
        <button
          type="button"
          onClick={onOpenAudioSettings}
          aria-label="Hẹn giờ tắt đang bật"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold tabular-nums"
          style={{
            backgroundColor:
              "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 16%, transparent))",
            borderColor:
              "color-mix(in srgb, var(--reader-accent) 30%, transparent)",
            color: "var(--reader-accent)",
          }}
        >
          <Moon className="h-3.5 w-3.5" />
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
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:opacity-60 sm:h-10 sm:w-10"
        style={{
          backgroundColor:
            "var(--reader-surface-elevated, var(--reader-bg))",
          borderColor: "var(--reader-border)",
          color: "var(--reader-muted)",
        }}
      >
        <SlidersHorizontal className="h-4.5 w-4.5" />
      </button>

      {/* 6. Close Player -> morph back to Reading bar */}
      <button
        type="button"
        onClick={() => stop()}
        aria-label="Tắt trình phát"
        title="Đóng trình phát"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-80 active:opacity-60 sm:h-10 sm:w-10"
        style={{ color: "var(--reader-muted)" }}
      >
        <X className="h-4.5 w-4.5" />
      </button>
    </div>
  );
});
