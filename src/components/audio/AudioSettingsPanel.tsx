"use client";

import React, { useState } from "react";
import { Moon, Sparkles, Volume2 } from "lucide-react";
import {
  VIETNAMESE_NEURAL_VOICES,
  type NarrationStyleId,
} from "@/types/novel";
import { useTTS } from "@/lib/tts/TTSContext";

const PRESET_SPEEDS = [0.85, 1.0, 1.25, 1.5, 2.0];
const PRESET_TIMERS = [15, 30, 45, 60];

interface ReadingStylePreset {
  id: NarrationStyleId;
  label: string;
  subtitle: string;
  rate: number;
  pitch: number;
}

const READING_STYLE_PRESETS: ReadingStylePreset[] = [
  {
    id: "natural",
    label: "Tự nhiên",
    subtitle: "Nhịp đọc cân bằng",
    rate: 1.0,
    pitch: -2,
  },
  {
    id: "wuxia",
    label: "Tiên hiệp · Hào sảng",
    subtitle: "Khí thế, dứt khoát",
    rate: 1.05,
    pitch: -4,
  },
  {
    id: "bedtime",
    label: "Đêm khuya dễ ngủ",
    subtitle: "Êm dịu, chậm rãi",
    rate: 0.9,
    pitch: -4,
  },
  {
    id: "dramatic",
    label: "Truyền cảm · Kịch tính",
    subtitle: "Giàu biểu cảm",
    rate: 1.0,
    pitch: 0,
  },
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

export function AudioSettingsPanel() {
  const {
    settings,
    sleepTimer,
    updateSettings,
    setSleepTimerDuration,
    setSleepTimerEndOfChapter,
    cancelSleepTimer,
    previewVoice,
  } = useTTS();

  const selectedVoice =
    VIETNAMESE_NEURAL_VOICES.find((v) => v.id === settings.voiceId) ??
    VIETNAMESE_NEURAL_VOICES[0];
  const isProSelected = selectedVoice.tier === "pro";
  const pitchSupported = selectedVoice.engine !== "gemini";

  const [tierTab, setTierTab] = useState<"pro" | "standard">(
    isProSelected ? "pro" : "standard"
  );
  const [customMinutes, setCustomMinutes] = useState("20");
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [genderFilter, setGenderFilter] = useState<"all" | "female" | "male">(
    "all"
  );

  // Sync tierTab if settings migrated externally
  const activeTierTab = selectedVoice.tier === tierTab ? tierTab : selectedVoice.tier;

  const handleSelectTier = (tier: "pro" | "standard") => {
    setTierTab(tier);
    if (selectedVoice.tier !== tier) {
      const firstInTier = VIETNAMESE_NEURAL_VOICES.find((v) => v.tier === tier);
      if (firstInTier) {
        void updateSettings({
          voiceId: firstInTier.id,
          provider: "edge-tts",
          rate: firstInTier.recommendedRate,
          pitch: firstInTier.recommendedPitch,
        });
      }
    }
  };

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

  const filteredVoices = VIETNAMESE_NEURAL_VOICES.filter(
    (v) =>
      v.tier === activeTierTab &&
      (genderFilter === "all" || v.gender === genderFilter)
  );

  const activeStyle = settings.narrationStyle ?? "natural";

  return (
    <div className="space-y-5">
      {/* 1. Tier Selector (Giọng Pro vs Giọng Thường — inspired by lohi2.com) */}
      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-wide opacity-80">
          Chế độ giọng đọc
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="voice-pro"
            onClick={() => handleSelectTier("pro")}
            className="rounded-xl border px-3 py-2.5 text-left transition-colors"
            style={{
              backgroundColor:
                activeTierTab === "pro"
                  ? "color-mix(in srgb, var(--reader-accent, #D99B52) 15%, var(--reader-bg, #16171A))"
                  : "var(--reader-bg, #16171A)",
              borderColor:
                activeTierTab === "pro"
                  ? "var(--reader-accent, #D99B52)"
                  : "var(--reader-border, #2E313B)",
            }}
          >
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles
                className="h-3.5 w-3.5"
                style={{ color: "var(--reader-accent, #D99B52)" }}
              />
              <span>Giọng Pro</span>
            </div>
            <p
              className="mt-0.5 text-[11px]"
              style={{ color: "var(--reader-muted, #9CA3AF)" }}
            >
              6 giọng Việt AI tự nhiên
            </p>
          </button>

          <button
            type="button"
            data-testid="voice-free"
            onClick={() => handleSelectTier("standard")}
            className="rounded-xl border px-3 py-2.5 text-left transition-colors"
            style={{
              backgroundColor:
                activeTierTab === "standard"
                  ? "color-mix(in srgb, var(--reader-accent, #D99B52) 15%, var(--reader-bg, #16171A))"
                  : "var(--reader-bg, #16171A)",
              borderColor:
                activeTierTab === "standard"
                  ? "var(--reader-accent, #D99B52)"
                  : "var(--reader-border, #2E313B)",
            }}
          >
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <Volume2 className="h-3.5 w-3.5 opacity-80" />
              <span>Giọng Thường</span>
            </div>
            <p
              className="mt-0.5 text-[11px]"
              style={{ color: "var(--reader-muted, #9CA3AF)" }}
            >
              Edge Neural · Nhanh tức thì
            </p>
          </button>
        </div>
      </div>

      {/* 2. Voice List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-semibold uppercase tracking-wide opacity-80">
            {activeTierTab === "pro"
              ? "Chọn giọng Pro tiếng Việt"
              : "Chọn giọng Tiêu chuẩn"}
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

        <div className="grid max-h-60 grid-cols-1 gap-2 overflow-y-auto overscroll-contain pr-0.5">
          {filteredVoices.map((voice) => {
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
                    className="mt-0.5 truncate text-xs"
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
                  {previewingVoiceId === voice.id ? "Đang thử..." : "Nghe thử"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Storytelling Style Presets */}
      <div className="space-y-2">
        <label className="text-xs font-semibold uppercase tracking-wide opacity-80">
          Phong cách kể chuyện
        </label>
        <div className="grid grid-cols-2 gap-1.5">
          {READING_STYLE_PRESETS.map((preset) => {
            const active = isProSelected
              ? activeStyle === preset.id
              : Math.abs(settings.rate - preset.rate) < 0.01 &&
                settings.pitch === preset.pitch;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  void updateSettings({
                    narrationStyle: preset.id,
                    rate: preset.rate,
                    ...(pitchSupported ? { pitch: preset.pitch } : {}),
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
                  className="mt-0.5 text-[10px] font-normal"
                  style={{ color: "var(--reader-muted, #9CA3AF)" }}
                >
                  {isProSelected
                    ? preset.subtitle
                    : `${preset.rate}x · ${preset.pitch >= 0 ? `+${preset.pitch}` : preset.pitch}Hz`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Speed & Pitch Controls */}
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
            <span>Tốc độ đọc</span>
            <span
              className="tabular-nums"
              style={{ color: "var(--reader-accent, #D99B52)" }}
            >
              {settings.rate.toFixed(2)}x
            </span>
          </div>
          <div className="mb-2 grid grid-cols-5 gap-1">
            {PRESET_SPEEDS.map((spd) => {
              const active = Math.abs(settings.rate - spd) < 0.01;
              return (
                <button
                  key={spd}
                  type="button"
                  onClick={() => {
                    void updateSettings({ rate: spd });
                  }}
                  className="rounded-lg border py-1.5 text-xs font-semibold transition"
                  style={{
                    backgroundColor: active
                      ? "color-mix(in srgb, var(--reader-accent, #D99B52) 16%, transparent)"
                      : "transparent",
                    borderColor: active
                      ? "var(--reader-accent, #D99B52)"
                      : "var(--reader-border, #2E313B)",
                    color: active ? "var(--reader-accent, #D99B52)" : "inherit",
                  }}
                >
                  {spd}x
                </button>
              );
            })}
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
            className="w-full cursor-pointer accent-amber-500"
            aria-label="Tốc độ đọc"
          />
        </div>

        {pitchSupported && (
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
              <span>Cao độ (Pitch)</span>
              <span
                className="tabular-nums"
                style={{ color: "var(--reader-accent, #D99B52)" }}
              >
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
              className="w-full cursor-pointer accent-amber-500"
              aria-label="Cao độ giọng đọc"
            />
          </div>
        )}
      </div>

      {/* 5. Sleep Timer Section */}
      <div
        className="space-y-3 rounded-2xl border p-3.5"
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
              Hẹn giờ tắt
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
            Hết chương
          </button>
        </div>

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

      {/* 6. Playback Behavior Toggles */}
      <div className="space-y-2.5 text-sm">
        <label className="flex cursor-pointer items-center justify-between">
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
        <label className="flex cursor-pointer items-center justify-between">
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
        <label className="flex cursor-pointer items-center justify-between">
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
  );
}
