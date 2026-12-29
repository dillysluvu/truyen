"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronUp,
  Loader2,
  Moon,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Star,
  Volume2,
  X,
} from "lucide-react";
import {
  resolveVoiceSpec,
  VIETNAMESE_NEURAL_VOICES,
  type CustomGeminiVoice,
} from "@/types/novel";
import { useTTS } from "@/lib/tts/TTSContext";
import {
  loadCustomGeminiVoices,
  loadFavoriteVoices,
  loadRecentVoices,
  recordRecentVoice,
} from "@/lib/tts/voicePreferences";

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

function formatRemainingEstimate(
  remainingWords: number,
  rate: number
): string {
  // Vietnamese audiobook baseline ~235 words/min at 1.0x
  const effectiveWpm = Math.max(120, 235 * Math.max(0.75, Math.min(2.5, rate)));
  const totalSeconds = Math.max(0, Math.round((remainingWords / effectiveWpm) * 60));
  if (totalSeconds < 60) return `~${Math.max(1, totalSeconds)}s`;
  const mins = Math.round(totalSeconds / 60);
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return `~${hrs}g${rem > 0 ? `${rem}p` : ""}`;
  }
  return `~${mins}p`;
}

/**
 * Giao diện điều khiển phát âm nằm GỌN TRONG 1 HÀNG DUY NHẤT của thanh điều khiển dưới cùng.
 * Chạm vào viên thuốc tên giọng mở Quick Voice Switcher Popover 1 chạm; nút Cài đặt mở sheet đầy đủ.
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
    updateSettings,
    prewarmVoiceForCurrentChunk,
    previewVoice,
    stopPreview,
    previewingVoiceId,
    previewLoading,
  } = useTTS();

  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [customVoices, setCustomVoices] = useState<CustomGeminiVoice[]>([]);
  const popoverWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const syncCustom = () => setCustomVoices(loadCustomGeminiVoices());
    syncCustom();
    window.addEventListener("truyenam:custom-voices-updated", syncCustom);
    return () => {
      window.removeEventListener("truyenam:custom-voices-updated", syncCustom);
    };
  }, []);

  useEffect(() => {
    if (!voiceMenuOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (
        popoverWrapperRef.current &&
        !popoverWrapperRef.current.contains(e.target as Node)
      ) {
        setVoiceMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setVoiceMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [voiceMenuOpen]);

  if (!isActive || !activeNovel || !activeChapter) return null;

  const allVoices = [
    ...customVoices.map((v) => resolveVoiceSpec(v.id, customVoices)),
    ...VIETNAMESE_NEURAL_VOICES,
  ];
  const voiceSpec = resolveVoiceSpec(settings.voiceId, customVoices);
  const shortVoiceName = voiceSpec ? voiceSpec.name : "Giọng đọc";
  const totalParagraphs = Math.max(1, activeChapter.paragraphs.length);
  const remainingWords = activeChapter.paragraphs
    .slice(currentParagraphIndex)
    .reduce((sum, p) => {
      if (!p || p.startsWith("[[img:")) return sum;
      return sum + p.trim().split(/\s+/).filter(Boolean).length;
    }, 0);
  const remainingEstimate = formatRemainingEstimate(remainingWords, settings.rate);

  const favoriteSet = new Set(favoriteIds);
  const recentSet = new Set(recentIds);
  const orderedVoices = [...allVoices].sort((a, b) => {
    const aSel = a.id === settings.voiceId ? 2 : 0;
    const bSel = b.id === settings.voiceId ? 2 : 0;
    if (aSel !== bSel) return bSel - aSel;
    const aFav = favoriteSet.has(a.id) ? 1 : 0;
    const bFav = favoriteSet.has(b.id) ? 1 : 0;
    if (aFav !== bFav) return bFav - aFav;
    const aRec = recentSet.has(a.id) ? 1 : 0;
    const bRec = recentSet.has(b.id) ? 1 : 0;
    if (aRec !== bRec) return bRec - aRec;
    return 0;
  });

  const handleQuickSelectVoice = (voiceId: string) => {
    const target = allVoices.find((v) => v.id === voiceId);
    if (!target) return;
    stopPreview();
    setRecentIds(recordRecentVoice(target.id));
    setVoiceMenuOpen(false);
    if (settings.voiceId === target.id) return;
    void updateSettings({
      voiceId: target.id,
      provider: "edge-tts",
      pitch: target.engine === "edge" ? settings.pitch : 0,
    });
  };

  const handleQuickPreview = (e: React.MouseEvent, voiceId: string) => {
    e.stopPropagation();
    if (previewingVoiceId === voiceId) {
      stopPreview();
      return;
    }
    const target = allVoices.find((v) => v.id === voiceId);
    const pitch = target?.engine === "edge" ? settings.pitch : 0;
    void previewVoice(voiceId, settings.rate, pitch);
  };

  return (
    <div
      ref={popoverWrapperRef}
      role="region"
      aria-label="Điều khiển nghe truyện"
      className="relative mx-auto flex max-w-4xl items-center gap-1.5 px-3 sm:gap-2.5 sm:px-5"
      style={{ height: `${PLAYER_ROW_HEIGHT_PX}px` }}
    >
      {/* Quick Voice Switcher Popover */}
      {voiceMenuOpen && (
        <div
          role="dialog"
          aria-label="Chọn nhanh giọng đọc"
          className="overscroll-contain-sheet absolute bottom-[calc(100%+8px)] left-3 right-3 z-50 overflow-hidden rounded-2xl border shadow-2xl sm:left-5 sm:right-auto sm:w-96"
          style={{
            backgroundColor:
              "var(--reader-surface-elevated, var(--reader-surface))",
            borderColor: "var(--reader-border)",
            color: "var(--reader-text)",
          }}
        >
          <div
            className="flex items-center justify-between border-b px-3.5 py-2.5"
            style={{ borderColor: "var(--reader-border)" }}
          >
            <span className="text-xs font-bold tracking-tight">
              Chọn nhanh giọng đọc
            </span>
            <button
              type="button"
              onClick={() => setVoiceMenuOpen(false)}
              aria-label="Đóng danh sách giọng"
              className="rounded-lg p-1 transition-opacity hover:opacity-80"
              style={{ color: "var(--reader-muted)" }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="max-h-72 space-y-1 overflow-y-auto overscroll-contain p-2">
            {orderedVoices.map((voice) => {
              const selected = voice.id === settings.voiceId;
              const isFav = favoriteSet.has(voice.id);
              const isRec = !selected && !isFav && recentSet.has(voice.id);
              const previewing = previewingVoiceId === voice.id;
              return (
                <div
                  key={voice.id}
                  onPointerEnter={() => {
                    if (!selected && voice.engine !== "gemini") {
                      prewarmVoiceForCurrentChunk(voice.id);
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-xl border p-1.5 transition"
                  style={{
                    backgroundColor: selected
                      ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 14%, transparent))"
                      : "var(--reader-bg)",
                    borderColor: selected
                      ? "var(--reader-accent)"
                      : "var(--reader-border)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => handleQuickSelectVoice(voice.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 px-1 py-0.5 text-left"
                  >
                    <span
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
                      style={{
                        borderColor: selected
                          ? "var(--reader-accent)"
                          : "var(--reader-border)",
                        backgroundColor: selected
                          ? "var(--reader-accent)"
                          : "transparent",
                        color: "var(--reader-on-accent, var(--reader-bg))",
                      }}
                    >
                      {selected && <Check className="h-2.5 w-2.5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span
                          className="truncate text-xs font-semibold"
                          style={{
                            color: selected
                              ? "var(--reader-accent)"
                              : "var(--reader-text)",
                          }}
                        >
                          {voice.name}
                        </span>
                        {isFav && (
                          <Star
                            className="h-3 w-3 shrink-0 fill-current"
                            style={{ color: "var(--reader-accent)" }}
                          />
                        )}
                        {isRec && (
                          <span
                            className="shrink-0 rounded px-1 py-0.2 text-[9px] font-medium"
                            style={{
                              backgroundColor: "var(--reader-surface)",
                              color: "var(--reader-muted)",
                            }}
                          >
                            Gần đây
                          </span>
                        )}
                      </div>
                      <p
                        className="truncate text-[10px]"
                        style={{ color: "var(--reader-muted)" }}
                      >
                        {voice.nativeVietnamese ? "Thuần Việt" : "Đa ngôn ngữ"} ·{" "}
                        {voice.recommendedGenres?.slice(0, 2).join(", ") ||
                          voice.badge ||
                          "Kể chuyện"}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => handleQuickPreview(e, voice.id)}
                    aria-label={
                      previewing
                        ? `Dừng nghe thử ${voice.name}`
                        : `Nghe thử ${voice.name}`
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition active:scale-95"
                    style={{
                      backgroundColor:
                        "var(--reader-surface-elevated, var(--reader-surface))",
                      borderColor: previewing
                        ? "var(--reader-accent)"
                        : "var(--reader-border)",
                      color: "var(--reader-accent)",
                    }}
                  >
                    {previewing ? (
                      previewLoading ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Square className="h-3 w-3 fill-current" />
                      )
                    ) : (
                      <Volume2 className="h-3 w-3" />
                    )}
                    <span>{previewing ? "Dừng" : "Thử"}</span>
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setVoiceMenuOpen(false);
              onOpenAudioSettings();
            }}
            className="flex w-full items-center justify-center gap-1.5 border-t px-3 py-2.5 text-xs font-semibold transition hover:opacity-85"
            style={{
              borderColor: "var(--reader-border)",
              color: "var(--reader-accent)",
              backgroundColor: "var(--reader-surface)",
            }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Tốc độ, hẹn giờ &amp; cài đặt đầy đủ</span>
          </button>
        </div>
      )}

      {/* 1. Warm Antique-Brass Circular Play / Pause */}
      <button
        type="button"
        onClick={() => void togglePlay()}
        aria-label={isPlaying ? "Tạm dừng" : "Phát"}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 sm:h-11 sm:w-11"
        style={{
          backgroundColor: "var(--reader-accent)",
          color: "var(--reader-on-accent, var(--reader-bg))",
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

      {/* 2. Layered Editorial Voice & Progress Capsule -> Opens Quick Voice Switcher */}
      <button
        type="button"
        onClick={() => {
          setVoiceMenuOpen((open) => {
            if (!open) {
              setFavoriteIds(loadFavoriteVoices());
              setRecentIds(loadRecentVoices());
            }
            return !open;
          });
        }}
        aria-expanded={voiceMenuOpen}
        aria-label="Chọn nhanh giọng đọc"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border px-3 py-1.5 text-left transition-opacity hover:opacity-90 active:opacity-75"
        style={{
          backgroundColor:
            "var(--reader-surface-elevated, var(--reader-bg))",
          borderColor: voiceMenuOpen
            ? "var(--reader-accent)"
            : "var(--reader-border)",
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
            {settings.dialogueMode && (
              <span
                className="hidden shrink-0 rounded-md border px-1.5 py-0.5 text-[9px] font-semibold leading-none sm:inline"
                style={{
                  borderColor:
                    "color-mix(in srgb, var(--reader-accent) 40%, transparent)",
                  color: "var(--reader-accent)",
                }}
              >
                2 giọng
              </span>
            )}
          </div>
          <p
            className="mt-0.5 truncate text-[11px] leading-tight tabular-nums sm:text-xs"
            style={{ color: "var(--reader-muted)" }}
          >
            Đoạn {currentParagraphIndex + 1}/{totalParagraphs} · {remainingEstimate} ·{" "}
            {activeChapter.title}
          </p>
        </div>

        <ChevronUp
          className={`h-3.5 w-3.5 shrink-0 transition-transform ${
            voiceMenuOpen ? "rotate-180" : ""
          }`}
          style={{ color: "var(--reader-muted)" }}
          aria-hidden="true"
        />
      </button>

      {/* 3. Prev / Next Paragraph */}
      <button
        type="button"
        onClick={() =>
          void jumpToParagraph(Math.max(0, currentParagraphIndex - 1))
        }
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
