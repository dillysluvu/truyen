"use client";

import React, { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { TTSProvider } from "@/lib/tts/TTSContext";
import { WebShortcuts } from "@/components/common/WebShortcuts";
import { GlobalMiniPlayer } from "@/components/audio/GlobalMiniPlayer";
import { getSettings } from "@/lib/db/database";
import { preloadMacthanhWasm } from "@/lib/wasm/macthanhWasm";

const CommandPalette = dynamic(
  () => import("@/components/common/CommandPalette").then((m) => m.CommandPalette),
  { ssr: false }
);
import {
  DEFAULT_READER_SETTINGS,
  READER_THEMES,
  resolveSupportedThemeId,
  type ReaderSettings,
} from "@/types/novel";

export const SETTINGS_UPDATED_EVENT = "truyenam:settings-updated";

export function dispatchSettingsUpdated(settings: ReaderSettings): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ReaderSettings>(SETTINGS_UPDATED_EVENT, { detail: settings })
  );
}

function BlueLightOverlay({ percent }: { percent: number }) {
  const clamped = Math.min(40, Math.max(0, percent));
  if (clamped <= 0) return null;

  const opacity = Number((clamped / 100).toFixed(3));

  return (
    <div
      aria-hidden="true"
      data-testid="blue-light-overlay"
      className="pointer-events-none fixed inset-0 z-[9999]"
      style={{
        backgroundColor: `rgba(255, 162, 52, ${opacity})`,
        mixBlendMode: "multiply",
      }}
    />
  );
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [blueLightFilter, setBlueLightFilter] = useState<number>(
    DEFAULT_READER_SETTINGS.blueLightFilter
  );
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    let active = true;

    const applySettings = (settings: ReaderSettings) => {
      if (!active) return;
      const resolvedTheme = resolveSupportedThemeId(settings.theme);
      document.documentElement.setAttribute("data-reader-theme", resolvedTheme);
      const themeSpec = READER_THEMES[resolvedTheme];
      let themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!themeMeta) {
        themeMeta = document.createElement("meta");
        themeMeta.name = "theme-color";
        document.head.appendChild(themeMeta);
      }
      themeMeta.content = themeSpec.bg;
      try {
        window.localStorage.setItem("truyenam:theme", resolvedTheme);
        window.localStorage.setItem("truyenam:theme-bg", themeSpec.bg);
      } catch {
        // ignore private browsing quota errors
      }
      setBlueLightFilter(settings.blueLightFilter ?? 0);
    };

    getSettings()
      .then(applySettings)
      .catch(() => {
        document.documentElement.setAttribute("data-reader-theme", DEFAULT_READER_SETTINGS.theme);
      });

    const handleSettingsUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<ReaderSettings>;
      if (customEvent.detail) {
        applySettings(customEvent.detail);
      }
    };

    window.addEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdated);

    // Preload Rust/WASM core during browser idle time so LCP stays untouched.
    preloadMacthanhWasm();

    let onControllerChange: (() => void) | null = null;
    if ("serviceWorker" in navigator) {
      let refreshing = false;
      onControllerChange = () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      };
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

      navigator.serviceWorker
        .register("/sw.js")
        .then((registration) => {
          if (!active) return;
          if (registration.waiting) {
            waitingWorkerRef.current = registration.waiting;
            setSwUpdateAvailable(true);
          }
          registration.addEventListener("updatefound", () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (
                installing.state === "installed" &&
                navigator.serviceWorker.controller &&
                active
              ) {
                waitingWorkerRef.current = installing;
                setSwUpdateAvailable(true);
              }
            });
          });
        })
        .catch(() => {
          // Ignore SW registration failures in unsupported dev contexts
        });
    }

    return () => {
      active = false;
      window.removeEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
      if (onControllerChange && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      }
    };
  }, []);

  const handleApplySwUpdate = () => {
    const worker = waitingWorkerRef.current;
    if (worker) {
      worker.postMessage({ type: "SKIP_WAITING" });
    } else {
      window.location.reload();
    }
  };

  return (
    <TTSProvider>
      {children}
      <GlobalMiniPlayer />
      <CommandPalette />
      <WebShortcuts />
      {swUpdateAvailable && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-[9990] flex -translate-x-1/2 items-center gap-3 rounded-2xl border px-4 py-2.5 text-xs font-medium shadow-xl"
          style={{
            backgroundColor: "var(--reader-surface-elevated, var(--reader-surface))",
            borderColor: "var(--reader-accent)",
            color: "var(--reader-text)",
          }}
        >
          <span>Đã có phiên bản Mặc Thanh Web mới</span>
          <button
            type="button"
            onClick={handleApplySwUpdate}
            className="rounded-lg px-3 py-1 text-xs font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: "var(--reader-accent)",
              color: "var(--reader-on-accent, #121418)",
            }}
          >
            Cập nhật ngay
          </button>
          <button
            type="button"
            onClick={() => setSwUpdateAvailable(false)}
            aria-label="Đóng thông báo cập nhật"
            className="opacity-60 hover:opacity-100"
          >
            ×
          </button>
        </div>
      )}
      <BlueLightOverlay percent={blueLightFilter} />
    </TTSProvider>
  );
}
