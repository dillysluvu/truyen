"use client";

import React, { useEffect, useState } from "react";
import { TTSProvider } from "@/lib/tts/TTSContext";
import { CommandPalette } from "@/components/common/CommandPalette";
import { DesktopBridge } from "@/components/common/DesktopBridge";
import { GlobalMiniPlayer } from "@/components/audio/GlobalMiniPlayer";
import { getSettings } from "@/lib/db/database";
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

  useEffect(() => {
    let active = true;

    const applySettings = (settings: ReaderSettings) => {
      if (!active) return;
      const resolvedTheme = resolveSupportedThemeId(settings.theme);
      document.documentElement.setAttribute("data-reader-theme", resolvedTheme);
      const themeSpec = READER_THEMES[resolvedTheme];
      let themeMeta = document.querySelector<HTMLMetaElement>(
        'meta[name="theme-color"]'
      );
      if (!themeMeta) {
        themeMeta = document.createElement("meta");
        themeMeta.name = "theme-color";
        document.head.appendChild(themeMeta);
      }
      themeMeta.content = themeSpec.bg;
      setBlueLightFilter(settings.blueLightFilter ?? 0);
    };

    getSettings()
      .then(applySettings)
      .catch(() => {
        document.documentElement.setAttribute(
          "data-reader-theme",
          DEFAULT_READER_SETTINGS.theme
        );
      });

    const handleSettingsUpdated = (event: Event) => {
      const customEvent = event as CustomEvent<ReaderSettings>;
      if (customEvent.detail) {
        applySettings(customEvent.detail);
      }
    };

    window.addEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdated);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore SW registration failures in unsupported dev contexts
      });
    }

    return () => {
      active = false;
      window.removeEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
    };
  }, []);

  return (
    <TTSProvider>
      {children}
      <GlobalMiniPlayer />
      <CommandPalette />
      <DesktopBridge />
      <BlueLightOverlay percent={blueLightFilter} />
    </TTSProvider>
  );
}
