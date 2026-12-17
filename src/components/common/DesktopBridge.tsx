"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { dispatchSettingsUpdated } from "@/components/reader/AppProviders";
import { getSettings, saveSettings } from "@/lib/db/database";
import { useTTS } from "@/lib/tts/TTSContext";
import { READER_THEMES, type ReaderThemeId } from "@/types/novel";

interface TauriInternals {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

function getTauri(): TauriInternals | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;
  return candidate && typeof candidate.invoke === "function" ? candidate : null;
}

function resolveToggledTheme(currentId: ReaderThemeId): ReaderThemeId {
  if (currentId === "solarized-osaka-dark") return "solarized-osaka-light";
  if (currentId === "solarized-osaka-light") return "solarized-osaka-dark";
  return READER_THEMES[currentId].isDark
    ? "solarized-osaka-light"
    : "solarized-osaka-dark";
}

export function DesktopBridge() {
  const {
    isActive,
    isPlaying,
    activeNovel,
    activeChapter,
    settings,
    togglePlay,
    pause,
    stop,
    nextChapter,
    prevChapter,
    updateSettings,
  } = useTTS();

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

  // Push live TTS playback metadata into native Linux MPRIS2 D-Bus service
  useEffect(() => {
    const tauri = getTauri();
    if (!tauri) return;
    const status = !isActive ? "Stopped" : isPlaying ? "Playing" : "Paused";
    void tauri
      .invoke("mpris_update", {
        status,
        title: activeChapter?.title ?? "Mặc Thanh",
        artist: activeNovel?.author ?? "Mặc Thanh",
        album: activeNovel?.title ?? "Thư Các Hiện Đại",
        rate: settings.rate,
      })
      .catch(() => {});
  }, [activeChapter, activeNovel, isActive, isPlaying, settings.rate]);

  // Update desktop window/tab title when actively listening
  useEffect(() => {
    if (activeNovel && activeChapter) {
      document.title = `${activeNovel.title} · ${activeChapter.title} — Mặc Thanh`;
    } else {
      document.title = "Mặc Thanh — Thư Các Đọc & Nghe Truyện Chữ";
    }
  }, [activeChapter, activeNovel]);

  // Receive MPRIS2 commands from DMS Dynamic Island / hardware media keys
  useEffect(() => {
    const onMprisCommand = (event: Event) => {
      const cmd = (event as CustomEvent<string>).detail;
      switch (cmd) {
        case "play":
          if (!isPlaying) void togglePlay();
          break;
        case "pause":
          if (isPlaying) pause();
          break;
        case "play_pause":
          void togglePlay();
          break;
        case "stop":
          stop();
          break;
        case "next":
          void nextChapter();
          break;
        case "previous":
          void prevChapter();
          break;
      }
    };
    window.addEventListener("mac-thanh:mpris", onMprisCommand);
    return () => window.removeEventListener("mac-thanh:mpris", onMprisCommand);
  }, [isPlaying, nextChapter, pause, prevChapter, stop, togglePlay]);

  // Global PC desktop shortcuts: T (light/dark), [ / ] (TTS speed), F11 (fullscreen)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "F11") {
        const tauri = getTauri();
        if (tauri) {
          e.preventDefault();
          void tauri.invoke("toggle_fullscreen").catch(() => {});
        }
        return;
      }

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
