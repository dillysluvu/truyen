"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Loader2, Pause, Play, Volume2, X } from "lucide-react";
import { useTTS } from "@/lib/tts/TTSContext";

/**
 * Floating mini-player shown outside `/read/*` routes (e.g. Library `/` & AI Studio `/studio`)
 * whenever TTS playback is active, keeping controls accessible and audio uninterrupted.
 */
export function GlobalMiniPlayer() {
  const pathname = usePathname() ?? "";
  const {
    isActive,
    isPlaying,
    isLoading,
    isSwitchingVoice,
    activeNovel,
    activeChapter,
    togglePlay,
    stop,
  } = useTTS();

  if (
    !isActive ||
    !activeNovel ||
    !activeChapter ||
    pathname.startsWith("/read/")
  ) {
    return null;
  }

  const targetHref = `/read/${activeNovel.id}/${activeChapter.index}`;

  return (
    <div
      data-testid="global-mini-player"
      role="region"
      aria-label="Trình phát truyện đang chạy"
      className="fixed inset-x-3 bottom-[calc(64px+env(safe-area-inset-bottom))] z-40 sm:inset-x-auto sm:bottom-4 sm:left-1/2 sm:w-full sm:max-w-lg sm:-translate-x-1/2"
    >
      <div
        className="flex items-center gap-2.5 rounded-2xl border px-3 py-2 shadow-xl"
        style={{
          backgroundColor: "var(--reader-surface, #1F2127)",
          borderColor: "var(--reader-border, #2E313B)",
          color: "var(--reader-text, #E5E7EB)",
          boxShadow: "0 12px 32px -8px rgba(0, 0, 0, 0.48)",
        }}
      >
        {/* Play / Pause */}
        <button
          type="button"
          onClick={() => void togglePlay()}
          aria-label={isPlaying ? "Tạm dừng" : "Phát"}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
          style={{
            backgroundColor: "var(--reader-accent, #D99B52)",
            color: "#16171A",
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

        {/* Active Novel / Chapter Link back to Reader */}
        <Link
          href={targetHref}
          data-testid="global-mini-player-link"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1.5 py-1 transition-opacity hover:opacity-90"
        >
          {activeNovel.coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={activeNovel.coverUrl}
              alt={activeNovel.title}
              className="h-9 w-7 shrink-0 rounded border object-cover"
              style={{ borderColor: "var(--reader-border, #2E313B)" }}
            />
          ) : (
            <div
              className="flex h-9 w-7 shrink-0 items-center justify-center rounded"
              style={{
                backgroundColor:
                  "color-mix(in srgb, var(--reader-accent, #D99B52) 18%, transparent)",
                color: "var(--reader-accent, #D99B52)",
              }}
            >
              <Volume2 className="h-4 w-4" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold leading-tight sm:text-sm">
                {activeNovel.title}
              </span>
              {isSwitchingVoice && (
                <span
                  className="shrink-0 text-[10px] font-medium"
                  style={{ color: "var(--reader-accent, #D99B52)" }}
                >
                  Đang chuyển…
                </span>
              )}
            </div>
            <p
              className="truncate text-[11px] leading-tight sm:text-xs"
              style={{ color: "var(--reader-muted, #9CA3AF)" }}
            >
              {activeChapter.title}
            </p>
          </div>
        </Link>

        {/* Close / Stop */}
        <button
          type="button"
          onClick={() => stop()}
          aria-label="Tắt trình phát"
          title="Tắt trình phát"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-80 active:opacity-60"
          style={{ color: "var(--reader-muted, #9CA3AF)" }}
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>
    </div>
  );
}
