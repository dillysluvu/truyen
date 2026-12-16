"use client";

import React from "react";
import { X, RotateCcw, Sun, Moon, Type, SlidersHorizontal, Headphones } from "lucide-react";
import { AudioSettingsPanel } from "@/components/audio/AudioSettingsPanel";
import {
  DEFAULT_READER_SETTINGS,
  READER_THEMES,
  type ReaderFontId,
  type ReaderSettings,
  type ReaderThemeId,
} from "@/types/novel";

export type SettingsTab = "display" | "audio";

interface ReaderSettingsSheetProps {
  open: boolean;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
  settings: ReaderSettings;
  onUpdate: (partial: Partial<ReaderSettings>) => void;
}

const FONT_OPTIONS: Array<{
  id: ReaderFontId;
  label: string;
  sample: string;
  className: string;
}> = [
  {
    id: "literata",
    label: "Literata",
    sample: "Sách in hiện đại",
    className: "font-reader-literata",
  },
  {
    id: "lora",
    label: "Lora",
    sample: "Cổ điển thanh lịch",
    className: "font-reader-lora",
  },
  {
    id: "merriweather",
    label: "Merriweather",
    sample: "Rõ nét dễ đọc",
    className: "font-reader-merriweather",
  },
  {
    id: "be-vietnam-pro",
    label: "Be Vietnam Pro",
    sample: "Không chân hiện đại",
    className: "font-reader-be-vietnam",
  },
];

const THEME_ORDER: ReaderThemeId[] = [
  "soft-dark",
  "oled-black",
  "sepia",
  "matcha",
  "warm-light",
];

export function ReaderSettingsSheet({
  open,
  tab,
  onTabChange,
  onClose,
  settings,
  onUpdate,
}: ReaderSettingsSheetProps) {
  if (!open) return null;

  const handleReset = () => {
    onUpdate({
      theme: DEFAULT_READER_SETTINGS.theme,
      fontFamily: DEFAULT_READER_SETTINGS.fontFamily,
      fontSize: DEFAULT_READER_SETTINGS.fontSize,
      lineHeight: DEFAULT_READER_SETTINGS.lineHeight,
      paragraphSpacing: DEFAULT_READER_SETTINGS.paragraphSpacing,
      pageMargin: DEFAULT_READER_SETTINGS.pageMargin,
      contentWidth: DEFAULT_READER_SETTINGS.contentWidth,
      blueLightFilter: DEFAULT_READER_SETTINGS.blueLightFilter,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Tùy chỉnh giao diện đọc"
    >
      <div
        className="fixed inset-0 bg-black/60"
        onClick={onClose}
      />

      <div
        className="overscroll-contain-sheet gpu-transition safe-bottom relative z-10 max-h-[86dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl border shadow-2xl sm:rounded-2xl"
        style={{
          backgroundColor: "var(--reader-surface)",
          borderColor: "var(--reader-border)",
          color: "var(--reader-text)",
        }}
      >
        {/* Header (Opaque surface — zero backdrop-blur stall) */}
        <div
          className="sticky top-0 z-10 flex items-center justify-between border-b px-5 py-3.5"
          style={{
            backgroundColor: "var(--reader-surface)",
            borderColor: "var(--reader-border)",
          }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-xl border"
              style={{
                backgroundColor:
                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 14%, transparent))",
                borderColor:
                  "color-mix(in srgb, var(--reader-accent) 28%, transparent)",
                color: "var(--reader-accent)",
              }}
            >
              <SlidersHorizontal className="h-4 w-4" />
            </span>
            <h2 className="font-reader-literata text-base font-bold tracking-tight">
              Cài đặt đọc &amp; nghe
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            {tab === "display" && (
              <button
                type="button"
                onClick={handleReset}
                className="flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-opacity hover:opacity-85 active:scale-95"
                style={{
                  backgroundColor:
                    "var(--reader-surface-elevated, var(--reader-bg))",
                  borderColor: "var(--reader-border)",
                  color: "var(--reader-muted)",
                }}
                title="Khôi phục mặc định"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Mặc định
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng cài đặt"
              className="flex h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95"
              style={{
                backgroundColor:
                  "var(--reader-surface-elevated, var(--reader-bg))",
                borderColor: "var(--reader-border)",
              }}
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Segmented Tab Control */}
        <div
          className="sticky top-[61px] z-10 border-b px-5 py-2.5"
          style={{
            backgroundColor: "var(--reader-surface)",
            borderColor: "var(--reader-border)",
          }}
        >
          <div
            className="grid grid-cols-2 gap-1 rounded-2xl border p-1"
            style={{
              backgroundColor: "var(--reader-bg)",
              borderColor: "var(--reader-border)",
            }}
          >
            {(
              [
                { id: "display", label: "Giao diện đọc", Icon: Type },
                { id: "audio", label: "Giọng đọc & Nghe", Icon: Headphones },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onTabChange(id)}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition"
                  style={{
                    backgroundColor: active
                      ? "var(--reader-surface-elevated, var(--reader-surface))"
                      : "transparent",
                    borderColor: active
                      ? "color-mix(in srgb, var(--reader-accent) 36%, var(--reader-border))"
                      : "transparent",
                    color: active ? "var(--reader-accent)" : "var(--reader-muted)",
                    boxShadow: active
                      ? "0 2px 8px -4px rgba(0, 0, 0, 0.35)"
                      : "none",
                  }}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {tab === "audio" && (
          <div className="p-5">
            <AudioSettingsPanel />
          </div>
        )}

        {tab === "display" && (
          <div className="space-y-6 p-5">
            {/* 1. Editorial Eye-Care Palettes */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span style={{ color: "var(--reader-muted)" }}>
                  Bảng màu bảo vệ mắt
                </span>
                <span style={{ color: "var(--reader-accent)" }}>
                  {READER_THEMES[settings.theme].label}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {THEME_ORDER.map((themeId) => {
                  const spec = READER_THEMES[themeId];
                  const isSelected = settings.theme === themeId;
                  return (
                    <button
                      key={themeId}
                      type="button"
                      onClick={() => onUpdate({ theme: themeId })}
                      className="flex flex-col items-center gap-1.5 rounded-2xl border px-1.5 py-2.5 text-center transition-transform active:scale-95"
                      style={{
                        backgroundColor: spec.bg,
                        color: spec.text,
                        borderColor: isSelected
                          ? "var(--reader-accent)"
                          : spec.border,
                        boxShadow: isSelected
                          ? "0 0 0 2px var(--reader-accent)"
                          : "none",
                      }}
                    >
                      <span
                        className="relative flex h-6 w-6 items-center justify-center rounded-full border"
                        style={{
                          backgroundColor: spec.surface,
                          borderColor: spec.border,
                          color: spec.accent,
                        }}
                      >
                        {spec.isDark ? (
                          <Moon className="h-3 w-3" />
                        ) : (
                          <Sun className="h-3 w-3" />
                        )}
                      </span>
                      <span className="line-clamp-1 text-[11px] font-semibold">
                        {spec.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs leading-relaxed" style={{ color: "var(--reader-muted)" }}>
                {READER_THEMES[settings.theme].description}
              </p>
            </section>

            {/* 2. Font Family */}
            <section
              className="space-y-2.5 border-t pt-5"
              style={{ borderColor: "var(--reader-border)" }}
            >
              <div
                className="flex items-center gap-1.5 text-xs font-semibold"
                style={{ color: "var(--reader-muted)" }}
              >
                <Type className="h-3.5 w-3.5" style={{ color: "var(--reader-accent)" }} />
                <span>Phông chữ tiếng Việt</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {FONT_OPTIONS.map((font) => {
                  const active = settings.fontFamily === font.id;
                  return (
                    <button
                      key={font.id}
                      type="button"
                      onClick={() => onUpdate({ fontFamily: font.id })}
                      className={`rounded-2xl border px-3.5 py-2.5 text-left transition ${font.className}`}
                      style={{
                        backgroundColor: active
                          ? "var(--reader-surface-elevated, var(--reader-bg))"
                          : "var(--reader-bg)",
                        borderColor: active
                          ? "var(--reader-accent)"
                          : "var(--reader-border)",
                        boxShadow: active
                          ? "0 0 0 1px color-mix(in srgb, var(--reader-accent) 45%, transparent)"
                          : "none",
                      }}
                    >
                      <div
                        className="text-sm font-semibold"
                        style={{
                          color: active
                            ? "var(--reader-accent)"
                            : "var(--reader-text)",
                        }}
                      >
                        {font.label}
                      </div>
                      <div
                        className="mt-0.5 text-xs"
                        style={{ color: "var(--reader-muted)" }}
                      >
                        {font.sample}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 3. Typography Sliders */}
            <section
              className="space-y-4 rounded-2xl border p-4"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
              }}
            >
              {/* Font size */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Cỡ chữ</span>
                  <span
                    className="rounded-md px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums"
                    style={{
                      backgroundColor:
                        "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 14%, transparent))",
                      color: "var(--reader-accent)",
                    }}
                  >
                    {settings.fontSize}px
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdate({ fontSize: Math.max(14, settings.fontSize - 1) })
                    }
                    className="flex h-10 w-12 items-center justify-center rounded-xl border text-base font-semibold transition-opacity hover:opacity-85 active:scale-95"
                    style={{
                      backgroundColor:
                        "var(--reader-surface-elevated, var(--reader-surface))",
                      borderColor: "var(--reader-border)",
                    }}
                  >
                    A-
                  </button>
                  <input
                    type="range"
                    min={14}
                    max={32}
                    step={1}
                    value={settings.fontSize}
                    onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
                    className="h-2 flex-1 cursor-pointer"
                    style={{ accentColor: "var(--reader-accent)" }}
                    aria-label="Cỡ chữ"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onUpdate({ fontSize: Math.min(32, settings.fontSize + 1) })
                    }
                    className="flex h-10 w-12 items-center justify-center rounded-xl border text-base font-semibold transition-opacity hover:opacity-85 active:scale-95"
                    style={{
                      backgroundColor:
                        "var(--reader-surface-elevated, var(--reader-surface))",
                      borderColor: "var(--reader-border)",
                    }}
                  >
                    A+
                  </button>
                </div>
              </div>

              {/* Line height */}
              <div
                className="space-y-1.5 border-t pt-3.5"
                style={{ borderColor: "var(--reader-border)" }}
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Giãn dòng</span>
                  <span
                    className="font-mono text-xs font-semibold tabular-nums"
                    style={{ color: "var(--reader-accent)" }}
                  >
                    {settings.lineHeight.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1.4}
                  max={2.4}
                  step={0.1}
                  value={settings.lineHeight}
                  onChange={(e) => onUpdate({ lineHeight: Number(e.target.value) })}
                  className="h-2 w-full cursor-pointer"
                  style={{ accentColor: "var(--reader-accent)" }}
                  aria-label="Giãn dòng"
                />
              </div>

              {/* Paragraph spacing */}
              <div
                className="space-y-1.5 border-t pt-3.5"
                style={{ borderColor: "var(--reader-border)" }}
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Khoảng cách đoạn</span>
                  <span
                    className="font-mono text-xs font-semibold tabular-nums"
                    style={{ color: "var(--reader-accent)" }}
                  >
                    {settings.paragraphSpacing.toFixed(2)}em
                  </span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={2.2}
                  step={0.05}
                  value={settings.paragraphSpacing}
                  onChange={(e) =>
                    onUpdate({ paragraphSpacing: Number(e.target.value) })
                  }
                  className="h-2 w-full cursor-pointer"
                  style={{ accentColor: "var(--reader-accent)" }}
                  aria-label="Khoảng cách đoạn"
                />
              </div>

              {/* Page margins */}
              <div
                className="space-y-1.5 border-t pt-3.5"
                style={{ borderColor: "var(--reader-border)" }}
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Lề hai bên</span>
                  <span
                    className="font-mono text-xs font-semibold tabular-nums"
                    style={{ color: "var(--reader-accent)" }}
                  >
                    {settings.pageMargin}px
                  </span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={48}
                  step={2}
                  value={settings.pageMargin}
                  onChange={(e) => onUpdate({ pageMargin: Number(e.target.value) })}
                  className="h-2 w-full cursor-pointer"
                  style={{ accentColor: "var(--reader-accent)" }}
                  aria-label="Lề hai bên"
                />
              </div>

              {/* Desktop column width */}
              <div
                className="space-y-1.5 border-t pt-3.5"
                style={{ borderColor: "var(--reader-border)" }}
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Độ rộng cột đọc (Desktop)</span>
                  <span
                    className="font-mono text-xs font-semibold tabular-nums"
                    style={{ color: "var(--reader-accent)" }}
                  >
                    {settings.contentWidth}px
                  </span>
                </div>
                <input
                  type="range"
                  min={680}
                  max={1280}
                  step={20}
                  value={settings.contentWidth}
                  onChange={(e) => onUpdate({ contentWidth: Number(e.target.value) })}
                  className="h-2 w-full cursor-pointer"
                  style={{ accentColor: "var(--reader-accent)" }}
                  aria-label="Độ rộng cột đọc"
                />
              </div>

              {/* Blue light filter */}
              <div
                className="space-y-1.5 border-t pt-3.5"
                style={{ borderColor: "var(--reader-border)" }}
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Lọc ánh sáng xanh (Vàng ấm)</span>
                  <span
                    className="font-mono text-xs font-semibold tabular-nums"
                    style={{ color: "var(--reader-accent)" }}
                  >
                    {settings.blueLightFilter}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={5}
                  value={settings.blueLightFilter}
                  onChange={(e) =>
                    onUpdate({ blueLightFilter: Number(e.target.value) })
                  }
                  className="h-2 w-full cursor-pointer"
                  style={{ accentColor: "var(--reader-accent)" }}
                  aria-label="Lọc ánh sáng xanh"
                />
              </div>

              <div
                className="space-y-3 border-t pt-3.5"
                style={{ borderColor: "var(--reader-border)" }}
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Chế độ đọc</span>
                  <div
                    className="inline-flex rounded-xl border p-0.5"
                    style={{ borderColor: "var(--reader-border)" }}
                  >
                    {(
                      [
                        { id: "scroll", label: "Cuộn dọc" },
                        { id: "paged", label: "Lật trang ngang" },
                      ] as const
                    ).map((mode) => {
                      const active = (settings.readingMode ?? "scroll") === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => onUpdate({ readingMode: mode.id })}
                          className="rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors"
                          style={{
                            backgroundColor: active
                              ? "var(--reader-accent)"
                              : "transparent",
                            color: active ? "#FFFFFF" : "inherit",
                          }}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium">Tốc độ tự cuộn</span>
                    <span
                      className="font-mono text-xs font-semibold tabular-nums"
                      style={{ color: "var(--reader-accent)" }}
                    >
                      {(settings.autoScrollSpeed ?? 1.0).toFixed(1)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={3.0}
                    step={0.1}
                    value={settings.autoScrollSpeed ?? 1.0}
                    onChange={(e) =>
                      onUpdate({ autoScrollSpeed: Number(e.target.value) })
                    }
                    className="h-2 w-full cursor-pointer"
                    style={{ accentColor: "var(--reader-accent)" }}
                    aria-label="Tốc độ tự cuộn"
                  />
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
