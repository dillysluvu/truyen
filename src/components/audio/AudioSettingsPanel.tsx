"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  CloudRain,
  Download,
  Flame,
  Loader2,
  Moon,
  VolumeX,
  Wind,
  X,
} from "lucide-react";
import {
  VIETNAMESE_NEURAL_VOICES,
  type AmbientSoundMode,
  type NarrationStyleId,
} from "@/types/novel";
import { useTTS } from "@/lib/tts/TTSContext";
import {
  AMBIENT_MAX_VOLUME,
  AMBIENT_MIN_VOLUME,
  DEFAULT_AMBIENT_VOLUME,
} from "@/lib/tts/ambientAudio";

const PRESET_SPEEDS = [0.9, 1.0, 1.1, 1.25, 1.5];
const PRESET_TIMERS = [15, 30, 45, 60];

const AMBIENT_MODES: Array<{
  id: AmbientSoundMode;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "off", label: "Tắt", Icon: VolumeX },
  { id: "rain", label: "Mưa đêm", Icon: CloudRain },
  { id: "wind", label: "Gió núi", Icon: Wind },
  { id: "fireplace", label: "Lửa ấm", Icon: Flame },
];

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
    subtitle: "Nhịp đọc chuẩn ~245 từ/phút",
    rate: 1.05,
    pitch: 0,
  },
  {
    id: "wuxia",
    label: "Tiên hiệp · Hào sảng",
    subtitle: "Khí thế, dứt khoát",
    rate: 1.1,
    pitch: -2,
  },
  {
    id: "bedtime",
    label: "Đêm khuya dễ ngủ",
    subtitle: "Êm dịu, chậm rãi",
    rate: 0.95,
    pitch: -2,
  },
  {
    id: "dramatic",
    label: "Truyền cảm · Kịch tính",
    subtitle: "Giàu biểu cảm",
    rate: 1.1,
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
    offlineDownload,
    offlineDownloadProgress,
    activeNovel,
    activeChapter,
    isActive,
    isSwitchingVoice,
    serverFallback,
    updateSettings,
    prewarmVoiceForCurrentChunk,
    downloadUpcomingChapters,
    downloadChaptersOffline,
    cancelOfflineDownload,
    setSleepTimerDuration,
    setSleepTimerEndOfChapter,
    cancelSleepTimer,
    previewVoice,
  } = useTTS();

  // Speculatively pre-warm top unlimited voices (Edge/TikTok, max 2) for the short
  // current slice as soon as the voice panel opens while active, without ever burning Gemini quota.
  useEffect(() => {
    if (!isActive) return;
    const candidates = VIETNAMESE_NEURAL_VOICES.filter(
      (voice) => voice.engine !== "gemini" && voice.id !== settings.voiceId
    );
    const prioritized = [
      ...candidates.filter((v) => v.engine === "edge"),
      ...candidates.filter((v) => v.engine !== "edge"),
    ].slice(0, 2);
    for (const voice of prioritized) {
      prewarmVoiceForCurrentChunk(voice.id);
    }
  }, [isActive, settings.voiceId, prewarmVoiceForCurrentChunk]);

  const selectedVoice =
    VIETNAMESE_NEURAL_VOICES.find((v) => v.id === settings.voiceId) ??
    VIETNAMESE_NEURAL_VOICES[0];
  const isEdgeSelected = selectedVoice.engine === "edge";
  const pitchSupported = isEdgeSelected;

  const [customMinutes, setCustomMinutes] = useState("20");
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [genderFilter, setGenderFilter] = useState<"all" | "female" | "male">(
    "all"
  );

  const handlePreview = async (voiceId: string) => {
    setPreviewingVoiceId(voiceId);
    const targetVoice = VIETNAMESE_NEURAL_VOICES.find((v) => v.id === voiceId);
    const rate =
      voiceId === settings.voiceId
        ? settings.rate
        : (targetVoice?.recommendedRate ?? settings.rate);
    const pitch =
      voiceId === settings.voiceId
        ? settings.pitch
        : (targetVoice?.recommendedPitch ?? 0);
    try {
      await previewVoice(voiceId, rate, pitch);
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
    (v) => genderFilter === "all" || v.gender === genderFilter
  );

  const activeStyle = settings.narrationStyle ?? "natural";
  const ambientMode: AmbientSoundMode = settings.ambientMode ?? "off";
  const ambientVolume = settings.ambientVolume ?? DEFAULT_AMBIENT_VOLUME;
  const offlineProgressPct =
    offlineDownload.total > 0
      ? Math.min(
          100,
          Math.round((offlineDownload.done / offlineDownload.total) * 100)
        )
      : 0;

  return (
    <div className="space-y-5">
      {/* 1. Unified Vietnamese Voice List */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <label
            className="text-xs font-semibold"
            style={{ color: "var(--reader-muted)" }}
          >
            Giọng đọc tiếng Việt
          </label>
          <div
            className="inline-flex items-center gap-0.5 rounded-xl border p-0.5"
            style={{
              backgroundColor: "var(--reader-bg, #121418)",
              borderColor: "var(--reader-border, #2A2F3A)",
            }}
          >
            {(
              [
                { id: "all", label: "Tất cả" },
                { id: "female", label: "Nữ" },
                { id: "male", label: "Nam" },
              ] as const
            ).map((tab) => {
              const active = genderFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setGenderFilter(tab.id)}
                  className="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition"
                  style={{
                    backgroundColor: active
                      ? "var(--reader-surface-elevated, var(--reader-surface, #222630))"
                      : "transparent",
                    color: active
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-muted, #8A909E)",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid max-h-[420px] grid-cols-1 gap-2 overflow-y-auto overscroll-contain pr-0.5">
          {filteredVoices.map((voice) => {
            const selected = settings.voiceId === voice.id;
            return (
              <div
                key={voice.id}
                data-voice-id={voice.id}
                className="flex items-center justify-between gap-2 rounded-2xl border p-2.5 transition"
                style={{
                  backgroundColor: selected
                    ? "var(--reader-surface-elevated, var(--reader-bg, #121418))"
                    : "var(--reader-bg, #121418)",
                  borderColor: selected
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-border, #2A2F3A)",
                  boxShadow: selected
                    ? "0 0 0 1px color-mix(in srgb, var(--reader-accent, #CFA25F) 35%, transparent)"
                    : "none",
                }}
              >
                <button
                  type="button"
                  onPointerEnter={() => {
                    if (isActive && !selected && voice.engine !== "gemini") {
                      prewarmVoiceForCurrentChunk(voice.id);
                    }
                  }}
                  onFocus={() => {
                    if (isActive && !selected && voice.engine !== "gemini") {
                      prewarmVoiceForCurrentChunk(voice.id);
                    }
                  }}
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
                    <p
                      className="truncate text-sm font-semibold"
                      style={{
                        color: selected
                          ? "var(--reader-accent, #CFA25F)"
                          : "var(--reader-text, #D4D7DF)",
                      }}
                    >
                      {voice.name}
                    </p>
                    {selected && isSwitchingVoice ? (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor:
                            "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))",
                          color: "var(--reader-accent, #CFA25F)",
                        }}
                      >
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        Đang chuyển…
                      </span>
                    ) : selected && serverFallback ? (
                      <span
                        title={
                          serverFallback === "gtranslate-tts"
                            ? "Các máy chủ giọng chính tạm bận, đang dùng giọng dự phòng khẩn"
                            : "Giọng chính tạm bận/hết lượt, đang dùng giọng neural dự phòng cùng giới tính"
                        }
                        className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400"
                      >
                        {serverFallback === "gtranslate-tts"
                          ? "Dự phòng khẩn"
                          : "Dự phòng"}
                      </span>
                    ) : (
                      voice.badge && (
                        <span
                          className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor:
                              "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))",
                            color: "var(--reader-accent, #CFA25F)",
                          }}
                        >
                          {voice.badge}
                        </span>
                      )
                    )}
                  </div>
                  <p
                    className="mt-0.5 truncate text-xs"
                    style={{ color: "var(--reader-muted, #8A909E)" }}
                  >
                    {voice.description}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void handlePreview(voice.id);
                  }}
                  className="shrink-0 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-opacity hover:opacity-85 active:scale-95"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-surface, #222630))",
                    borderColor: "var(--reader-border, #2A2F3A)",
                    color: "var(--reader-accent, #CFA25F)",
                  }}
                >
                  {previewingVoiceId === voice.id ? "Đang thử..." : "Nghe thử"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Storytelling Style Presets */}
      <div
        className="space-y-2.5 border-t pt-5"
        style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
      >
        <label
          className="text-xs font-semibold"
          style={{ color: "var(--reader-muted)" }}
        >
          Phong cách kể chuyện
        </label>
        <div className="grid grid-cols-2 gap-2">
          {READING_STYLE_PRESETS.map((preset) => {
            const active = isEdgeSelected
              ? Math.abs(settings.rate - preset.rate) < 0.01 &&
                settings.pitch === preset.pitch
              : activeStyle === preset.id;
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
                className="rounded-2xl border px-3 py-2.5 text-left text-xs font-semibold transition"
                style={{
                  backgroundColor: active
                    ? "var(--reader-surface-elevated, var(--reader-bg, #121418))"
                    : "var(--reader-bg, #121418)",
                  borderColor: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-border, #2A2F3A)",
                }}
              >
                <div
                  style={{
                    color: active
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-text, #D4D7DF)",
                  }}
                >
                  {preset.label}
                </div>
                <div
                  className="mt-0.5 text-[11px] font-normal tabular-nums"
                  style={{ color: "var(--reader-muted, #8A909E)" }}
                >
                  {isEdgeSelected
                    ? `${preset.rate}x · ${preset.pitch >= 0 ? `+${preset.pitch}` : preset.pitch}Hz`
                    : `${preset.rate}x · ${preset.subtitle}`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Speed & Pitch Controls */}
      <div
        className="space-y-4 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <div>
          <div className="mb-2 flex items-center justify-between text-xs font-semibold">
            <span>Tốc độ đọc</span>
            <span
              className="rounded-md px-1.5 py-0.5 font-mono tabular-nums"
              style={{
                backgroundColor:
                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 14%, transparent))",
                color: "var(--reader-accent, #CFA25F)",
              }}
            >
              {settings.rate.toFixed(2)}x
            </span>
          </div>
          <div className="mb-2.5 grid grid-cols-5 gap-1.5">
            {PRESET_SPEEDS.map((spd) => {
              const active = Math.abs(settings.rate - spd) < 0.01;
              return (
                <button
                  key={spd}
                  type="button"
                  onClick={() => {
                    void updateSettings({ rate: spd });
                  }}
                  className="rounded-xl border py-1.5 text-xs font-semibold tabular-nums transition"
                  style={{
                    backgroundColor: active
                      ? "var(--reader-surface-elevated, var(--reader-surface, #222630))"
                      : "transparent",
                    borderColor: active
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-border, #2A2F3A)",
                    color: active
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-muted, #8A909E)",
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
            className="w-full cursor-pointer"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
            aria-label="Tốc độ đọc"
          />
        </div>

        {pitchSupported && (
          <div
            className="border-t pt-3.5"
            style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
          >
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
              <span>Cao độ (Pitch)</span>
              <span
                className="font-mono tabular-nums"
                style={{ color: "var(--reader-accent, #CFA25F)" }}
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
              className="w-full cursor-pointer"
              style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
              aria-label="Cao độ giọng đọc"
            />
          </div>
        )}
      </div>

      {/* 4. Procedural Ambient BGM Section */}
      <div
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold">
            Âm thanh thư phòng (Ambient)
          </span>
          {ambientMode !== "off" && (
            <span
              className="font-mono text-[11px] font-semibold tabular-nums"
              style={{ color: "var(--reader-accent, #CFA25F)" }}
            >
              {Math.round(ambientVolume * 100)}%
            </span>
          )}
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {AMBIENT_MODES.map(({ id, label, Icon }) => {
            const active = ambientMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  void updateSettings({ ambientMode: id });
                }}
                className="flex flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-[11px] font-semibold transition"
                style={{
                  backgroundColor: active
                    ? "var(--reader-surface-elevated, var(--reader-surface, #222630))"
                    : "transparent",
                  borderColor: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-border, #2A2F3A)",
                  color: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-muted, #8A909E)",
                }}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {ambientMode !== "off" && (
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span style={{ color: "var(--reader-muted, #8A909E)" }}>
                Âm lượng nhạc nền
              </span>
              <span
                className="font-mono font-semibold tabular-nums"
                style={{ color: "var(--reader-accent, #CFA25F)" }}
              >
                {Math.round(ambientVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={AMBIENT_MIN_VOLUME}
              max={AMBIENT_MAX_VOLUME}
              step={0.01}
              value={ambientVolume}
              onChange={(e) => {
                void updateSettings({
                  ambientVolume: parseFloat(e.target.value),
                });
              }}
              className="w-full cursor-pointer"
              style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
              aria-label="Âm lượng nhạc nền nhẹ"
            />
          </div>
        )}
      </div>

      {/* 4b. Offline Pre-Download Next 3 Chapters */}
      <div
        className="space-y-2.5 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Download
              className="h-4 w-4"
              style={{ color: "var(--reader-accent, #CFA25F)" }}
            />
            <span className="text-xs font-semibold">Nghe ngoại tuyến</span>
          </div>
          {offlineDownload.active && (
            <button
              type="button"
              onClick={cancelOfflineDownload}
              className="inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold text-red-400 hover:opacity-85"
              style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
            >
              <X className="h-3 w-3" />
              Hủy
            </button>
          )}
        </div>

        {selectedVoice.engine === "gemini" && (
          <p className="rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-300">
            Giọng Gemini AI giới hạn 10 lượt/ngày — nên chuyển sang giọng không giới hạn (như Nữ Bắc · Trầm Ấm hoặc Nữ · Tải Nhanh) trước khi tải trước 3 chương.
          </p>
        )}

        {offlineDownload.active ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span
                className="truncate"
                style={{ color: "var(--reader-muted, #8A909E)" }}
              >
                {offlineDownload.label || "Đang tải..."}
              </span>
              <span
                className="ml-2 shrink-0 font-mono text-xs font-semibold tabular-nums"
                style={{ color: "var(--reader-accent, #CFA25F)" }}
              >
                {offlineProgressPct}%
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full"
              style={{
                backgroundColor: "var(--reader-surface, #1A1D24)",
              }}
            >
              <div
                className="h-full rounded-full transition-all duration-200"
                style={{
                  width: `${offlineProgressPct}%`,
                  backgroundColor: "var(--reader-accent, #CFA25F)",
                }}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              disabled={!activeNovel || !activeChapter || Boolean(offlineDownloadProgress)}
              onClick={() => {
                if (activeNovel && activeChapter) {
                  void downloadChaptersOffline(
                    activeNovel.id,
                    activeChapter.index,
                    10
                  );
                }
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor:
                  "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                borderColor: "var(--reader-border, #2A2F3A)",
                color: "var(--reader-text, #D4D7DF)",
              }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {offlineDownloadProgress
                  ? `Đang lưu Offline (${offlineDownloadProgress.current}/${offlineDownloadProgress.total})`
                  : "Tải nghe Offline (10 chương)"}
              </span>
            </button>
            {offlineDownloadProgress && (
              <div
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: "var(--reader-border, #2A2F3A)" }}
              >
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${Math.round(
                      (offlineDownloadProgress.current /
                        Math.max(1, offlineDownloadProgress.total)) *
                        100
                    )}%`,
                    backgroundColor: "var(--reader-accent, #CFA25F)",
                  }}
                />
              </div>
            )}
            <button
              type="button"
              disabled={!activeNovel || !activeChapter}
              onClick={() => {
                void downloadUpcomingChapters(3);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor:
                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 14%, transparent))",
                borderColor:
                  "color-mix(in srgb, var(--reader-accent, #CFA25F) 42%, transparent)",
                color: "var(--reader-accent, #CFA25F)",
              }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Nghe ngoại tuyến (Tải 3 chương tới)</span>
            </button>
            {offlineDownload.label && (
              <div
                className="flex items-center gap-1.5 text-[11px]"
                style={{ color: "var(--reader-muted, #8A909E)" }}
              >
                <CheckCircle2
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: "var(--reader-accent, #CFA25F)" }}
                />
                <span>{offlineDownload.label}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 5. Sleep Timer Section */}
      <div
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Moon
              className="h-4 w-4"
              style={{ color: "var(--reader-accent, #CFA25F)" }}
            />
            <span className="text-xs font-semibold">Hẹn giờ tắt</span>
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
            <span style={{ color: "var(--reader-muted, #8A909E)" }}>
              {sleepTimer.mode === "end-of-chapter"
                ? "Sẽ tự dừng khi hết chương hiện tại"
                : sleepTimer.isFadingOut
                  ? "Đang hạ âm lượng trước khi tắt..."
                  : "Thời gian còn lại:"}
            </span>
            {sleepTimer.mode === "duration" && (
              <span
                className="font-mono text-sm font-bold tabular-nums"
                style={{ color: "var(--reader-accent, #CFA25F)" }}
              >
                {formatCountdown(sleepTimer.remainingSeconds)}
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {PRESET_TIMERS.map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => setSleepTimerDuration(mins)}
              className="rounded-xl border px-3 py-1.5 text-xs font-semibold tabular-nums transition-opacity hover:opacity-85"
              style={{
                backgroundColor:
                  "var(--reader-surface-elevated, var(--reader-surface, #222630))",
                borderColor: "var(--reader-border, #2A2F3A)",
              }}
            >
              {mins}p
            </button>
          ))}
          <button
            type="button"
            onClick={setSleepTimerEndOfChapter}
            className="rounded-xl border px-3 py-1.5 text-xs font-semibold transition"
            style={{
              backgroundColor:
                sleepTimer.mode === "end-of-chapter"
                  ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                  : "var(--reader-surface-elevated, var(--reader-surface, #222630))",
              borderColor:
                sleepTimer.mode === "end-of-chapter"
                  ? "var(--reader-accent, #CFA25F)"
                  : "var(--reader-border, #2A2F3A)",
              color:
                sleepTimer.mode === "end-of-chapter"
                  ? "var(--reader-accent, #CFA25F)"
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
              backgroundColor:
                "var(--reader-surface-elevated, var(--reader-surface, #222630))",
              borderColor: "var(--reader-border, #2A2F3A)",
              fontSize: "16px",
            }}
            aria-label="Số phút hẹn giờ tùy chỉnh"
          />
          <span
            className="text-xs"
            style={{ color: "var(--reader-muted, #8A909E)" }}
          >
            phút
          </span>
          <button
            type="submit"
            className="ml-auto rounded-xl px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90 active:scale-95"
            style={{
              backgroundColor: "var(--reader-accent, #CFA25F)",
              color: "var(--reader-bg, #121418)",
            }}
          >
            Đặt giờ
          </button>
        </form>
      </div>

      {/* 6. Playback Behavior Toggles */}
      <div
        className="divide-y rounded-2xl border px-4 text-sm"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <label className="flex cursor-pointer items-center justify-between py-3">
          <span>Tự động chuyển chương tiếp theo</span>
          <input
            type="checkbox"
            checked={settings.autoAdvanceChapter}
            onChange={(e) => {
              void updateSettings({ autoAdvanceChapter: e.target.checked });
            }}
            className="h-4 w-4"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
          />
        </label>
        <label
          className="flex cursor-pointer items-center justify-between py-3"
          style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
        >
          <span>Tự động cuộn theo đoạn đang đọc</span>
          <input
            type="checkbox"
            checked={settings.autoScroll}
            onChange={(e) => {
              void updateSettings({ autoScroll: e.target.checked });
            }}
            className="h-4 w-4"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
          />
        </label>
        <label
          className="flex cursor-pointer items-center justify-between py-3"
          style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
        >
          <span>Giữ sáng màn hình khi nghe (Wake Lock)</span>
          <input
            type="checkbox"
            checked={settings.keepAwake}
            onChange={(e) => {
              void updateSettings({ keepAwake: e.target.checked });
            }}
            className="h-4 w-4"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
          />
        </label>
      </div>
    </div>
  );
}
