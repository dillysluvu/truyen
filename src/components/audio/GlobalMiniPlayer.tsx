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
        className="flex items-center gap-2.5 rounded-2xl border px-3 py-2 shadow-2xl"
        style={{
          backgroundColor:
            "var(--reader-surface-elevated, var(--reader-surface, #222630))",
          borderColor:
            "color-mix(in srgb, var(--reader-accent, #CFA25F) 34%, var(--reader-border, #2A2F3A))",
          color: "var(--reader-text, #D4D7DF)",
          boxShadow:
            "0 14px 36px -10px rgba(0, 0, 0, 0.56), 0 0 0 1px color-mix(in srgb, var(--reader-accent, #CFA25F) 12%, transparent)",
        }}
      >
        {/* Play / Pause */}
        <button
          type="button"
          onClick={() => void togglePlay()}
          aria-label={isPlaying ? "Tạm dừng" : "Phát"}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
          style={{
            backgroundColor: "var(--reader-accent, #CFA25F)",
            color: "var(--reader-on-accent, var(--reader-bg, #121418))",
            boxShadow:
              "0 6px 16px -6px color-mix(in srgb, var(--reader-accent, #CFA25F) 65%, transparent)",
          }}
        >
          {isLoading ? (
            <Loader2 className="h-4.5 w-4.5 animate-spin" />
          ) : isPlaying ? (
            <Pause className="h-4.5 w-4.5 fill-current" />
          ) : (
            <Play className="h-4.5 w-4.5 translate-x-0.5 fill-current" />
          )}
        </button>

        {/* Active Novel / Chapter Link back to Reader */}
        <Link
          href={targetHref}
          transitionTypes={["nav-forward"]}
          data-testid="global-mini-player-link"
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1.5 py-0.5 transition-opacity hover:opacity-90"
        >
          {activeNovel.coverUrl ? (
            <div
              className="book-cover-frame h-10 w-7 shrink-0 rounded-r-[4px] rounded-l-[2px] border shadow-xs"
              style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activeNovel.coverUrl}
                alt={activeNovel.title}
                className="h-full w-full object-cover"
              />
            </div>
          ) : (
            <div
              className="flex h-10 w-7 shrink-0 items-center justify-center rounded-r-[4px] rounded-l-[2px] border"
              style={{
                backgroundColor:
                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))",
                borderColor:
                  "color-mix(in srgb, var(--reader-accent, #CFA25F) 28%, transparent)",
                color: "var(--reader-accent, #CFA25F)",
              }}
            >
              <Volume2 className="h-4 w-4" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {isPlaying && !isLoading && (
                <span
                  aria-hidden="true"
                  className="inline-flex h-3 shrink-0 items-end gap-[2px]"
                >
                  <span className="mt-eq-bar h-3" />
                  <span className="mt-eq-bar h-2.5" />
                  <span className="mt-eq-bar h-3" />
                </span>
              )}
              <span className="font-reader-literata truncate text-xs font-bold leading-snug tracking-tight sm:text-sm">
                {activeNovel.title}
              </span>
              {isSwitchingVoice && (
                <span
                  className="shrink-0 text-[10px] font-medium"
                  style={{ color: "var(--reader-accent, #CFA25F)" }}
                >
                  Đang chuyển…
                </span>
              )}
            </div>
            <p
              className="truncate text-[11px] leading-tight sm:text-xs"
              style={{ color: "var(--reader-muted, #8A909E)" }}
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
          style={{ color: "var(--reader-muted, #8A909E)" }}
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>
    </div>
  );
}
