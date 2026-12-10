"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Loader2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from "lucide-react";
import { VIETNAMESE_NEURAL_VOICES } from "@/types/novel";
import { useTTS } from "@/lib/tts/TTSContext";

const PRESET_SPEEDS = [0.85, 1.0, 1.25, 1.5, 2.0];
const PRESET_TIMERS = [15, 30, 45, 60];

interface ReadingStylePreset {
  id: string;
  label: string;
  rate: number;
  pitch: number;
  voiceId?: string;
}

const READING_STYLE_PRESETS: ReadingStylePreset[] = [
  { id: "natural", label: "Tự nhiên (khuyên dùng)", rate: 1.0, pitch: -2 },
  { id: "sleep-calm", label: "Đêm khuya dễ ngủ", rate: 0.9, pitch: -4 },
  { id: "epic-male", label: "Tiên hiệp hào sảng", rate: 1.05, pitch: -4, voiceId: "vi-VN-NamMinhNeural" },
  { id: "fast-clear", label: "Nghe nhanh rõ chữ", rate: 1.3, pitch: 0 },
];

function formatCountdown(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${secs
      .toString()
      .padStart(2, "0")}`;
  }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function FullPlayerSheet() {
  const {
    isActive,
    isExpanded,
    isPlaying,
    isLoading,
    isFallbackMode,
    fallbackNotice,
    error,
    activeNovel,
    activeChapter,
    sentences,
    currentSentenceIndex,
    currentParagraphIndex,
    settings,
    sleepTimer,
    setExpanded,
    togglePlay,
    nextSentence,
    prevSentence,
    jumpToParagraph,
    nextChapter,
    prevChapter,
    updateSettings,
    setSleepTimerDuration,
    setSleepTimerEndOfChapter,
    cancelSleepTimer,
    previewVoice,
  } = useTTS();

  const [customMinutes, setCustomMinutes] = useState("20");
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(
    null
  );
  const [genderFilter, setGenderFilter] = useState<"all" | "female" | "male">(
    "all"
  );

  if (!isActive || !isExpanded || !activeNovel || !activeChapter) {
    return null;
  }

  const currentSentence = sentences[currentSentenceIndex]?.text ?? "";
  const totalParagraphs = activeChapter.paragraphs.length;

  const handlePreview = async (voiceId: string) => {
    setPreviewingVoiceId(voiceId);
    try {
      await previewVoice(voiceId, settings.rate, settings.pitch);
    } finally {
      setPreviewingVoiceId(null);
    }
  };

  const handleCustomTimerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(customMinutes, 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      setSleepTimerDuration(Math.min(480, parsed));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Trình phát truyện nói chi tiết"
    >
      {/* Backdrop tap to collapse */}
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        onClick={() => setExpanded(false)}
        aria-label="Thu gọn trình phát"
      />

      <div
        className="relative z-10 w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-3xl sm:rounded-3xl border shadow-2xl px-5 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        style={{
          backgroundColor: "var(--reader-surface, #1F2127)",
          borderColor: "var(--reader-border, #2E313B)",
          color: "var(--reader-text, #E5E7EB)",
        }}
      >
        {/* Drag handle & Header */}
        <div className="mb-4 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="flex h-10 w-10 items-center justify-center rounded-full hover:opacity-80"
            style={{ color: "var(--reader-muted, #9CA3AF)" }}
            aria-label="Thu gọn"
          >
            <ChevronDown className="h-6 w-6" />
          </button>

          <div className="text-center">
            <span
              className="text-xs font-medium uppercase tracking-wider"
              style={{ color: "var(--reader-muted, #9CA3AF)" }}
            >
              Đang nghe truyện
            </span>
          </div>

          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="flex h-10 w-10 items-center justify-center rounded-full hover:opacity-80"
            style={{ color: "var(--reader-muted, #9CA3AF)" }}
            aria-label="Đóng bảng điều khiển"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Cover & Novel/Chapter Info */}
        <div className="flex items-center gap-4 mb-4">
          <div
            className="h-20 w-16 shrink-0 overflow-hidden rounded-xl border shadow-md flex items-center justify-center"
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
              <Volume2 className="h-7 w-7 text-white/90" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold leading-snug">
              {activeNovel.title}
            </h2>
            <p
              className="truncate text-sm font-medium mt-0.5"
              style={{ color: "var(--reader-accent, #D99B52)" }}
            >
              {activeChapter.title}
            </p>
            <p
              className="mt-1 text-xs"
              style={{ color: "var(--reader-muted, #9CA3AF)" }}
            >
              Đoạn {currentParagraphIndex + 1}/{Math.max(1, totalParagraphs)} •
              Câu {currentSentenceIndex + 1}/{Math.max(1, sentences.length)}
            </p>
          </div>
        </div>

        {/* Current sentence preview */}
        {currentSentence && (
          <div
            className="mb-4 rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed line-clamp-3"
            style={{
              backgroundColor: "var(--reader-bg, #16171A)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            “{currentSentence}”
          </div>
        )}

        {/* Fallback notice / Error banner */}
        {isFallbackMode && fallbackNotice && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{fallbackNotice}</span>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* Primary Playback Controls */}
        <div className="mb-5 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              void prevChapter();
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full border transition-opacity hover:opacity-80"
            style={{ borderColor: "var(--reader-border, #2E313B)" }}
            title="Chương trước"
            aria-label="Chương trước"
          >
            <SkipBack className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              void jumpToParagraph(Math.max(0, currentParagraphIndex - 1));
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full border transition-opacity hover:opacity-80"
            style={{ borderColor: "var(--reader-border, #2E313B)" }}
            title="Lùi 1 đoạn"
            aria-label="Lùi 1 đoạn"
          >
            <RotateCcw className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              void togglePlay();
            }}
            className="flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition-transform active:scale-95"
            style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
            aria-label={isPlaying ? "Tạm dừng" : "Phát"}
          >
            {isLoading ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-6 w-6" />
            ) : (
              <Play className="h-6 w-6 translate-x-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              void jumpToParagraph(currentParagraphIndex + 1);
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full border transition-opacity hover:opacity-80"
            style={{ borderColor: "var(--reader-border, #2E313B)" }}
            title="Tiến 1 đoạn"
            aria-label="Tiến 1 đoạn"
          >
            <RotateCw className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              void nextChapter();
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full border transition-opacity hover:opacity-80"
            style={{ borderColor: "var(--reader-border, #2E313B)" }}
            title="Chương sau"
            aria-label="Chương sau"
          >
            <SkipForward className="h-5 w-5" />
          </button>
        </div>

        {/* Fine sentence navigation */}
        <div className="mb-5 flex items-center justify-center gap-4 text-xs">
          <button
            type="button"
            onClick={() => {
              void prevSentence();
            }}
            className="rounded-lg px-3 py-1.5 border hover:opacity-80"
            style={{ borderColor: "var(--reader-border, #2E313B)" }}
          >
            ← Câu trước
          </button>
          <button
            type="button"
            onClick={() => {
              void nextSentence();
            }}
            className="rounded-lg px-3 py-1.5 border hover:opacity-80"
            style={{ borderColor: "var(--reader-border, #2E313B)" }}
          >
            Câu sau →
          </button>
        </div>

        {/* Storytelling Style Presets */}
        <div className="mb-4 space-y-2">
          <label className="text-xs font-semibold uppercase tracking-wide">
            Phong cách đọc tối ưu
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {READING_STYLE_PRESETS.map((preset) => {
              const active =
                Math.abs(settings.rate - preset.rate) < 0.01 &&
                settings.pitch === preset.pitch &&
                (!preset.voiceId || settings.voiceId === preset.voiceId);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    void updateSettings({
                      rate: preset.rate,
                      pitch: preset.pitch,
                      ...(preset.voiceId ? { voiceId: preset.voiceId } : {}),
                    });
                  }}
                  className="rounded-xl border px-2.5 py-2 text-left text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: active
                      ? "color-mix(in srgb, var(--reader-accent, #D99B52) 18%, transparent)"
                      : "var(--reader-bg, #16171A)",
                    borderColor: active
                      ? "var(--reader-accent, #D99B52)"
                      : "var(--reader-border, #2E313B)",
                  }}
                >
                  <div>{preset.label}</div>
                  <div
                    className="text-[10px] font-normal mt-0.5"
                    style={{ color: "var(--reader-muted, #9CA3AF)" }}
                  >
                    {preset.rate}x · {preset.pitch >= 0 ? `+${preset.pitch}` : preset.pitch}Hz
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Voice Selector */}
        <div className="mb-5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-semibold uppercase tracking-wide">
              Giọng đọc tiếng Việt
            </label>
            <div className="flex gap-1">
              {(
                [
                  { id: "all", label: "Tất cả" },
                  { id: "female", label: "Nữ" },
                  { id: "male", label: "Nam" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setGenderFilter(tab.id)}
                  className="rounded-lg border px-2 py-0.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor:
                      genderFilter === tab.id
                        ? "var(--reader-accent, #D99B52)"
                        : "transparent",
                    borderColor:
                      genderFilter === tab.id
                        ? "var(--reader-accent, #D99B52)"
                        : "var(--reader-border, #2E313B)",
                    color: genderFilter === tab.id ? "#FFFFFF" : "inherit",
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 max-h-60 overflow-y-auto overscroll-contain pr-0.5">
            {VIETNAMESE_NEURAL_VOICES.filter(
              (v) => genderFilter === "all" || v.gender === genderFilter
            ).map((voice) => {
              const selected = settings.voiceId === voice.id;
              return (
                <div
                  key={voice.id}
                  className="flex items-center justify-between gap-2 rounded-xl border p-2.5 transition-colors"
                  style={{
                    backgroundColor: selected
                      ? "var(--reader-bg, #16171A)"
                      : "transparent",
                    borderColor: selected
                      ? "var(--reader-accent, #D99B52)"
                      : "var(--reader-border, #2E313B)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      void updateSettings({
                        voiceId: voice.id,
                        provider: "edge-tts",
                        rate: voice.recommendedRate,
                        pitch: voice.recommendedPitch,
                      });
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-sm font-semibold">{voice.name}</p>
                      {voice.badge && (
                        <span
                          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor:
                              "color-mix(in srgb, var(--reader-accent, #D99B52) 18%, transparent)",
                            color: "var(--reader-accent, #D99B52)",
                          }}
                        >
                          {voice.badge}
                        </span>
                      )}
                    </div>
                    <p
                      className="text-xs truncate mt-0.5"
                      style={{ color: "var(--reader-muted, #9CA3AF)" }}
                    >
                      {voice.description}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void handlePreview(voice.id);
                    }}
                    className="shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:opacity-85"
                    style={{
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-accent, #D99B52)",
                    }}
                  >
                    {previewingVoiceId === voice.id
                      ? "Đang thử..."
                      : "Nghe thử"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Speed & Pitch Controls */}
        <div className="mb-5 space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
              <span>Tốc độ đọc</span>
              <span style={{ color: "var(--reader-accent, #D99B52)" }}>
                {settings.rate.toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min={0.75}
              max={2.5}
              step={0.05}
              value={settings.rate}
              onChange={(e) => {
                void updateSettings({ rate: parseFloat(e.target.value) });
              }}
              className="w-full accent-amber-500 cursor-pointer"
              aria-label="Tốc độ đọc"
            />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {PRESET_SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => {
                    void updateSettings({ rate: spd });
                  }}
                  className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                  style={{
                    borderColor:
                      Math.abs(settings.rate - spd) < 0.01
                        ? "var(--reader-accent, #D99B52)"
                        : "var(--reader-border, #2E313B)",
                    color:
                      Math.abs(settings.rate - spd) < 0.01
                        ? "var(--reader-accent, #D99B52)"
                        : "inherit",
                  }}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
              <span>Cao độ (Pitch)</span>
              <span style={{ color: "var(--reader-accent, #D99B52)" }}>
                {settings.pitch >= 0 ? `+${settings.pitch}` : settings.pitch} Hz
              </span>
            </div>
            <input
              type="range"
              min={-20}
              max={20}
              step={2}
              value={settings.pitch}
              onChange={(e) => {
                void updateSettings({ pitch: parseInt(e.target.value, 10) });
              }}
              className="w-full accent-amber-500 cursor-pointer"
              aria-label="Cao độ giọng đọc"
            />
          </div>
        </div>

        {/* Sleep Timer Section */}
        <div
          className="mb-5 rounded-2xl border p-3.5 space-y-3"
          style={{
            backgroundColor: "var(--reader-bg, #16171A)",
            borderColor: "var(--reader-border, #2E313B)",
          }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Moon
                className="h-4 w-4"
                style={{ color: "var(--reader-accent, #D99B52)" }}
              />
              <span className="text-xs font-semibold uppercase tracking-wide">
                Hẹn giờ tắt (Sleep Timer)
              </span>
            </div>

            {sleepTimer.mode !== "off" && (
              <button
                type="button"
                onClick={cancelSleepTimer}
                className="text-xs font-medium text-red-400 hover:underline"
              >
                Hủy hẹn giờ
              </button>
            )}
          </div>

          {sleepTimer.mode !== "off" && (
            <div className="flex items-center justify-between text-xs">
              <span style={{ color: "var(--reader-muted, #9CA3AF)" }}>
                {sleepTimer.mode === "end-of-chapter"
                  ? "Sẽ tự dừng khi hết chương hiện tại"
                  : sleepTimer.isFadingOut
                    ? "Đang hạ âm lượng trước khi tắt..."
                    : "Thời gian còn lại:"}
              </span>
              {sleepTimer.mode === "duration" && (
                <span
                  className="font-mono text-sm font-bold"
                  style={{ color: "var(--reader-accent, #D99B52)" }}
                >
                  {formatCountdown(sleepTimer.remainingSeconds)}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {PRESET_TIMERS.map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => setSleepTimerDuration(mins)}
                className="rounded-xl border px-3 py-1.5 text-xs font-medium"
                style={{
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                {mins}p
              </button>
            ))}
            <button
              type="button"
              onClick={setSleepTimerEndOfChapter}
              className="rounded-xl border px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor:
                  sleepTimer.mode === "end-of-chapter"
                    ? "var(--reader-accent, #D99B52)"
                    : "var(--reader-border, #2E313B)",
                color:
                  sleepTimer.mode === "end-of-chapter"
                    ? "var(--reader-accent, #D99B52)"
                    : "inherit",
              }}
            >
              Hết chương hiện tại
            </button>
          </div>

          {/* Custom minutes input with >= 16px font-size to prevent iOS Safari auto-zoom */}
          <form
            onSubmit={handleCustomTimerSubmit}
            className="flex items-center gap-2 pt-1"
          >
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={480}
              value={customMinutes}
              onChange={(e) => setCustomMinutes(e.target.value)}
              className="w-24 rounded-xl border px-3 py-1.5 text-base font-medium focus:outline-none"
              style={{
                backgroundColor: "var(--reader-surface, #1F2127)",
                borderColor: "var(--reader-border, #2E313B)",
                fontSize: "16px",
              }}
              aria-label="Số phút hẹn giờ tùy chỉnh"
            />
            <span
              className="text-xs"
              style={{ color: "var(--reader-muted, #9CA3AF)" }}
            >
              phút
            </span>
            <button
              type="submit"
              className="ml-auto rounded-xl px-3.5 py-2 text-xs font-semibold text-white"
              style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
            >
              Đặt giờ
            </button>
          </form>
        </div>

        {/* Playback Behavior Toggles */}
        <div className="space-y-2.5 text-sm">
          <label className="flex items-center justify-between cursor-pointer">
            <span>Tự động chuyển chương tiếp theo</span>
            <input
              type="checkbox"
              checked={settings.autoAdvanceChapter}
              onChange={(e) => {
                void updateSettings({ autoAdvanceChapter: e.target.checked });
              }}
              className="h-4 w-4 accent-amber-500"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span>Tự động cuộn theo đoạn đang đọc</span>
            <input
              type="checkbox"
              checked={settings.autoScroll}
              onChange={(e) => {
                void updateSettings({ autoScroll: e.target.checked });
              }}
              className="h-4 w-4 accent-amber-500"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span>Giữ sáng màn hình khi nghe (Wake Lock)</span>
            <input
              type="checkbox"
              checked={settings.keepAwake}
              onChange={(e) => {
                void updateSettings({ keepAwake: e.target.checked });
              }}
              className="h-4 w-4 accent-amber-500"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
