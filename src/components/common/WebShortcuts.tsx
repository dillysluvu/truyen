"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { dispatchSettingsUpdated } from "@/components/reader/AppProviders";
import { getSettings, saveSettings } from "@/lib/db/database";
import { useTTS } from "@/lib/tts/TTSContext";
import { READER_THEMES, type ReaderThemeId } from "@/types/novel";

function resolveToggledTheme(currentId: ReaderThemeId): ReaderThemeId {
  if (currentId === "solarized-osaka-dark") return "solarized-osaka-light";
  if (currentId === "solarized-osaka-light") return "solarized-osaka-dark";
  return READER_THEMES[currentId].isDark
    ? "solarized-osaka-light"
    : "solarized-osaka-dark";
}

export function WebShortcuts() {
  const { isActive, activeNovel, activeChapter, settings, updateSettings } =
    useTTS();

  const [quickToast, setQuickToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const flashToast = useCallback((msg: string) => {
    setQuickToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setQuickToast(null);
      toastTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Update window/tab title when actively listening
  useEffect(() => {
    if (activeNovel && activeChapter) {
      document.title = `${activeNovel.title} · ${activeChapter.title} — Mặc Thanh`;
    } else {
      document.title = "Mặc Thanh — Thư Các Đọc & Nghe Truyện Chữ";
    }
  }, [activeChapter, activeNovel]);

  // Keyboard shortcuts: T (light/dark), [ / ] (TTS speed)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        void getSettings().then(async (current) => {
          const nextTheme = resolveToggledTheme(current.theme);
          const updated = await saveSettings({ theme: nextTheme });
          dispatchSettingsUpdated(updated);
          flashToast(`Giao diện: ${READER_THEMES[nextTheme].label}`);
        });
      } else if (e.key === "[" && isActive) {
        e.preventDefault();
        const nextRate = Math.max(
          0.75,
          Math.round((settings.rate - 0.05) * 100) / 100
        );
        void updateSettings({ rate: nextRate });
        flashToast(`Tốc độ đọc: ${nextRate.toFixed(2)}x`);
      } else if (e.key === "]" && isActive) {
        e.preventDefault();
        const nextRate = Math.min(
          2.5,
          Math.round((settings.rate + 0.05) * 100) / 100
        );
        void updateSettings({ rate: nextRate });
        flashToast(`Tốc độ đọc: ${nextRate.toFixed(2)}x`);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flashToast, isActive, settings.rate, updateSettings]);

  if (!quickToast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed left-1/2 top-4 z-[130] -translate-x-1/2 rounded-full border px-4 py-1.5 text-xs font-semibold shadow-xl"
      style={{
        backgroundColor:
          "var(--reader-surface-elevated, var(--reader-surface))",
        borderColor: "var(--reader-accent)",
        color: "var(--reader-text)",
      }}
    >
      {quickToast}
    </div>
  );
}
