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
        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
        onClick={onClose}
      />

      <div
        className="overscroll-contain-sheet gpu-transition safe-bottom relative z-10 max-h-[86dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border shadow-2xl sm:rounded-2xl"
        style={{
          backgroundColor: "var(--reader-surface)",
          borderColor: "var(--reader-border)",
          color: "var(--reader-text)",
        }}
      >
        {/* Header */}
        <div
          className="sticky top-0 z-10 flex items-center justify-between border-b px-5 py-3.5 backdrop-blur-md"
          style={{
            backgroundColor: "var(--reader-surface)",
            borderColor: "var(--reader-border)",
          }}
        >
          <div className="flex items-center gap-2 font-semibold">
            <SlidersHorizontal className="h-4 w-4" style={{ color: "var(--reader-accent)" }} />
            <span>Cài đặt</span>
          </div>
          <div className="flex items-center gap-1.5">
            {tab === "display" && (
            <button
              type="button"
              onClick={handleReset}
              className="flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium opacity-80 transition hover:opacity-100"
              style={{ backgroundColor: "var(--reader-bg)" }}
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
              className="flex h-10 w-10 items-center justify-center rounded-xl transition hover:opacity-80"
              style={{ backgroundColor: "var(--reader-bg)" }}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div
          className="sticky top-[61px] z-10 grid grid-cols-2 gap-1 border-b px-4 py-2"
          style={{
            backgroundColor: "var(--reader-surface)",
            borderColor: "var(--reader-border)",
          }}
        >
          {(
            [
              { id: "display", label: "Giao diện đọc", Icon: Type },
              { id: "audio", label: "Giọng đọc & Nghe", Icon: Headphones },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange(id)}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition"
              style={{
                backgroundColor: tab === id ? "var(--reader-accent)" : "transparent",
                color: tab === id ? "#FFFFFF" : "inherit",
              }}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {tab === "audio" && (
          <div className="p-5">
            <AudioSettingsPanel />
          </div>
        )}

        {tab === "display" && (
        <div className="space-y-6 p-5">
          {/* 1. Eye-care Themes */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold tracking-wide uppercase opacity-75">
              <span>Bảng màu bảo vệ mắt</span>
              <span>{READER_THEMES[settings.theme].label}</span>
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
                    className="flex flex-col items-center gap-1.5 rounded-2xl border p-2 text-center transition"
                    style={{
                      backgroundColor: spec.bg,
                      color: spec.text,
                      borderColor: isSelected ? "var(--reader-accent)" : spec.border,
                      boxShadow: isSelected ? "0 0 0 2px var(--reader-accent)" : "none",
                    }}
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full border border-current/20">
                      {spec.isDark ? (
                        <Moon className="h-3.5 w-3.5" />
                      ) : (
                        <Sun className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <span className="line-clamp-1 text-[11px] font-medium">
                      {spec.label}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs" style={{ color: "var(--reader-muted)" }}>
              {READER_THEMES[settings.theme].description}
            </p>
          </section>

          {/* 2. Font Family */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase opacity-75">
              <Type className="h-3.5 w-3.5" />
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
                    className={`rounded-2xl border px-3 py-2.5 text-left transition ${font.className}`}
                    style={{
                      backgroundColor: "var(--reader-bg)",
                      borderColor: active ? "var(--reader-accent)" : "var(--reader-border)",
                      boxShadow: active ? "0 0 0 1px var(--reader-accent)" : "none",
                    }}
                  >
                    <div className="text-sm font-semibold">{font.label}</div>
                    <div className="text-xs opacity-70">{font.sample}</div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Typography Sliders */}
          <section className="space-y-4">
            {/* Font size */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span>Cỡ chữ</span>
                <span className="font-mono text-xs font-semibold">
                  {settings.fontSize}px
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    onUpdate({ fontSize: Math.max(14, settings.fontSize - 1) })
                  }
                  className="flex h-10 w-12 items-center justify-center rounded-xl border text-base font-semibold"
                  style={{
                    backgroundColor: "var(--reader-bg)",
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
                  className="h-2 flex-1 cursor-pointer accent-amber-500"
                  aria-label="Cỡ chữ"
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdate({ fontSize: Math.min(32, settings.fontSize + 1) })
                  }
                  className="flex h-10 w-12 items-center justify-center rounded-xl border text-base font-semibold"
                  style={{
                    backgroundColor: "var(--reader-bg)",
                    borderColor: "var(--reader-border)",
                  }}
                >
                  A+
                </button>
              </div>
            </div>

            {/* Line height */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span>Giãn dòng</span>
                <span className="font-mono text-xs font-semibold">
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
                className="h-2 w-full cursor-pointer accent-amber-500"
                aria-label="Giãn dòng"
              />
            </div>

            {/* Paragraph spacing */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span>Khoảng cách đoạn</span>
                <span className="font-mono text-xs font-semibold">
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
                className="h-2 w-full cursor-pointer accent-amber-500"
                aria-label="Khoảng cách đoạn"
              />
            </div>

            {/* Page margins */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span>Lề hai bên</span>
                <span className="font-mono text-xs font-semibold">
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
                className="h-2 w-full cursor-pointer accent-amber-500"
                aria-label="Lề hai bên"
              />
            </div>

            {/* Desktop column width */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span>Độ rộng cột đọc (Desktop)</span>
                <span className="font-mono text-xs font-semibold">
                  {settings.contentWidth}px
                </span>
              </div>
              <input
                type="range"
                min={640}
                max={1040}
                step={20}
                value={settings.contentWidth}
                onChange={(e) => onUpdate({ contentWidth: Number(e.target.value) })}
                className="h-2 w-full cursor-pointer accent-amber-500"
                aria-label="Độ rộng cột đọc"
              />
            </div>

            {/* Blue light filter */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span>Lọc ánh sáng xanh (Vàng ấm)</span>
                <span className="font-mono text-xs font-semibold">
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
                className="h-2 w-full cursor-pointer accent-amber-500"
                aria-label="Lọc ánh sáng xanh"
              />
            </div>
          </section>
        </div>
        )}
      </div>
    </div>
  );
}
