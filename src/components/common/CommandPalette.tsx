"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Command,
  Library,
  Maximize2,
  Palette,
  Pause,
  Play,
  Search,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import { dispatchSettingsUpdated } from "@/components/reader/AppProviders";
import { getAllNovels, getRecentProgress, saveSettings } from "@/lib/db/database";
import { useTTS } from "@/lib/tts/TTSContext";
import {
  READER_THEMES,
  THEME_ORDER,
  VIETNAMESE_NEURAL_VOICES,
  type Novel,
  type ReaderThemeId,
  type ReadingProgress,
} from "@/types/novel";

interface PaletteItem {
  id: string;
  group: "Truyện" | "Giao diện" | "Giọng đọc" | "Tác vụ";
  title: string;
  subtitle: string;
  searchHaystack: string;
  swatch?: { bg: string; accent: string };
  iconKind: "novel" | "theme" | "voice" | "action" | "studio";
  onSelect: () => void | Promise<void>;
}

function foldVi(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
}

export const OPEN_COMMAND_PALETTE_EVENT = "mac-thanh:open-command-palette";

export function CommandPalette() {
  const router = useRouter();
  const { isActive, isPlaying, togglePlay, updateSettings } = useTTS();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [novels, setNovels] = useState<Novel[]>([]);
  const [progressMap, setProgressMap] = useState<Map<string, ReadingProgress>>(
    () => new Map()
  );
  const inputRef = useRef<HTMLInputElement | null>(null);

  const openPalette = useCallback(() => {
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
    void Promise.all([getAllNovels(), getRecentProgress(50)])
      .then(([allNovels, recents]) => {
        setNovels(allNovels);
        const map = new Map<string, ReadingProgress>();
        for (const item of recents) {
          map.set(item.novel.id, item.progress);
        }
        setProgressMap(map);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) {
          setOpen(false);
        } else {
          openPalette();
        }
      } else if (e.key === "Escape" && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    const onCustomOpen = () => openPalette();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen);
    };
  }, [open, openPalette]);

  useEffect(() => {
    if (open) {
      const id = window.requestAnimationFrame(() => inputRef.current?.focus());
      return () => window.cancelAnimationFrame(id);
    }
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const closeAnd = (fn: () => void | Promise<void>) => async () => {
      setOpen(false);
      await fn();
    };

    const novelItems: PaletteItem[] = novels.map((n) => {
      const prog = progressMap.get(n.id);
      const targetChapter = prog?.chapterIndex ?? 1;
      const statusLabel = prog
        ? `Chương ${prog.chapterIndex}/${Math.max(1, n.chapterCount)}`
        : `${n.chapterCount} chương`;
      return {
        id: `novel:${n.id}`,
        group: "Truyện",
        title: n.title,
        subtitle: `${n.author} · ${statusLabel}`,
        searchHaystack: foldVi(
          `${n.title} ${n.author} ${n.genres.join(" ")} truyen doc`
        ),
        iconKind: "novel",
        onSelect: closeAnd(() => router.push(`/read/${n.id}/${targetChapter}`)),
      };
    });

    const themeItems: PaletteItem[] = THEME_ORDER.map((id) => {
      const t = READER_THEMES[id];
      return {
        id: `theme:${t.id}`,
        group: "Giao diện",
        title: t.label,
        subtitle: `${t.isDark ? "Nền tối dịu" : "Nền sáng dịu"} · ${t.description}`,
        searchHaystack: foldVi(
          `theme giao dien bang mau ${t.label} ${t.id} ${t.description}`
        ),
        swatch: { bg: t.bg, accent: t.accent },
        iconKind: "theme",
        onSelect: closeAnd(async () => {
          const updated = await saveSettings({ theme: t.id as ReaderThemeId });
          dispatchSettingsUpdated(updated);
        }),
      };
    });

    const voiceItems: PaletteItem[] = VIETNAMESE_NEURAL_VOICES.map((v) => ({
      id: `voice:${v.id}`,
      group: "Giọng đọc",
      title: v.name,
      subtitle: `${v.nativeVietnamese ? "Thuần Việt" : "Đa ngôn ngữ"} · ${v.description}`,
      searchHaystack: foldVi(
        `giong doc tts ${v.name} ${v.description} ${(v.recommendedGenres ?? []).join(" ")}`
      ),
      iconKind: "voice",
      onSelect: closeAnd(async () => {
        await updateSettings({
          voiceId: v.id,
          pitch: v.engine === "edge" ? undefined : 0,
        });
      }),
    }));

    const actionItems: PaletteItem[] = [
      {
        id: "action:library",
        group: "Tác vụ",
        title: "Về Thư Các (Trang chủ thư viện)",
        subtitle: "Mở danh sách toàn bộ truyện",
        searchHaystack: foldVi("thu cac thu vien trang chu library home"),
        iconKind: "action",
        onSelect: closeAnd(() => router.push("/library")),
      },
      {
        id: "action:studio",
        group: "Tác vụ",
        title: "Mở Studio Xuất bản & Nhập liệu",
        subtitle: "Soạn thảo & quản lý chương truyện",
        searchHaystack: foldVi("studio xuat ban nhap lieu"),
        iconKind: "studio",
        onSelect: closeAnd(() => router.push("/studio")),
      },
      {
        id: "action:fullscreen",
        group: "Tác vụ",
        title: "Bật / Tắt Toàn màn hình",
        subtitle: "Phím tắt F11",
        searchHaystack: foldVi("toan man hinh fullscreen f11 zen"),
        iconKind: "action",
        onSelect: closeAnd(async () => {
          const tauri = (
            window as unknown as {
              __TAURI_INTERNALS__?: {
                invoke: (cmd: string) => Promise<unknown>;
              };
            }
          ).__TAURI_INTERNALS__;
          if (tauri) {
            await tauri.invoke("toggle_fullscreen").catch(() => {});
          } else if (!document.fullscreenElement) {
            await document.documentElement.requestFullscreen().catch(() => {});
          } else {
            await document.exitFullscreen().catch(() => {});
          }
        }),
      },
    ];

    if (isActive) {
      actionItems.unshift({
        id: "action:tts-toggle",
        group: "Tác vụ",
        title: isPlaying ? "Tạm dừng đọc TTS" : "Tiếp tục đọc TTS",
        subtitle: "Điều khiển trình phát hiện tại (Space)",
        searchHaystack: foldVi("phat tam dung nghe tts play pause"),
        iconKind: "action",
        onSelect: closeAnd(() => togglePlay()),
      });
    }

    return [...novelItems, ...actionItems, ...themeItems, ...voiceItems];
  }, [isActive, isPlaying, novels, progressMap, router, togglePlay, updateSettings]);

  const filtered = useMemo(() => {
    const q = foldVi(query.trim());
    if (!q) {
      return allItems.slice(0, 18);
    }
    const terms = q.split(/\s+/).filter(Boolean);
    return allItems
      .filter((item) => terms.every((t) => item.searchHaystack.includes(t)))
      .slice(0, 20);
  }, [allItems, query]);

  const clampedIndex =
    filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filtered[clampedIndex];
      if (target) {
        void target.onSelect();
      }
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bảng lệnh nhanh"
      className="fixed inset-0 z-[120] flex items-start justify-center bg-black/55 px-4 pt-[10vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor:
            "var(--reader-surface-elevated, var(--reader-surface))",
          borderColor: "var(--reader-border)",
          color: "var(--reader-text)",
        }}
      >
        <div
          className="flex items-center gap-3 border-b px-4 py-3"
          style={{ borderColor: "var(--reader-border)" }}
        >
          <Search
            className="h-4 w-4 shrink-0"
            style={{ color: "var(--reader-accent)" }}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Tìm truyện, đổi bảng màu, giọng đọc hoặc tác vụ..."
            className="w-full bg-transparent text-sm outline-none placeholder:opacity-55"
            style={{ color: "var(--reader-text)" }}
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Đóng"
            className="rounded-lg p-1 opacity-70 transition-opacity hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[58vh] overflow-y-auto overscroll-contain p-2">
          {filtered.length === 0 ? (
            <div
              className="px-4 py-8 text-center text-sm"
              style={{ color: "var(--reader-muted)" }}
            >
              Không tìm thấy kết quả phù hợp.
            </div>
          ) : (
            <div className="space-y-1">
              {filtered.map((item, idx) => {
                const selected = idx === clampedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => void item.onSelect()}
                    className="flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors"
                    style={{
                      backgroundColor: selected
                        ? "var(--reader-accent-soft)"
                        : "transparent",
                      borderColor: selected
                        ? "var(--reader-accent)"
                        : "transparent",
                    }}
                  >
                    {item.swatch ? (
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border"
                        style={{
                          backgroundColor: item.swatch.bg,
                          borderColor: item.swatch.accent,
                        }}
                      >
                        <Palette
                          className="h-3 w-3"
                          style={{ color: item.swatch.accent }}
                        />
                      </span>
                    ) : (
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
                        style={{
                          backgroundColor: "var(--reader-surface)",
                          color: "var(--reader-accent)",
                        }}
                      >
                        {item.iconKind === "novel" && (
                          <BookOpen className="h-3.5 w-3.5" />
                        )}
                        {item.iconKind === "voice" && (
                          <Volume2 className="h-3.5 w-3.5" />
                        )}
                        {item.iconKind === "studio" && (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {item.iconKind === "action" &&
                          (item.id === "action:library" ? (
                            <Library className="h-3.5 w-3.5" />
                          ) : item.id === "action:fullscreen" ? (
                            <Maximize2 className="h-3.5 w-3.5" />
                          ) : isPlaying ? (
                            <Pause className="h-3.5 w-3.5" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          ))}
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">
                        {item.title}
                      </div>
                      <div
                        className="truncate text-xs"
                        style={{ color: "var(--reader-muted)" }}
                      >
                        {item.subtitle}
                      </div>
                    </div>

                    <span
                      className="shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold"
                      style={{
                        backgroundColor: "var(--reader-surface)",
                        color: "var(--reader-muted)",
                      }}
                    >
                      {item.group}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-between border-t px-4 py-2 text-[11px]"
          style={{
            borderColor: "var(--reader-border)",
            color: "var(--reader-muted)",
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            <Command className="h-3 w-3" />
            <span>↑↓ chọn · Enter mở · Esc đóng</span>
          </span>
          <span>Phím tắt: T đổi Sáng/Tối · [ ] tốc độ</span>
        </div>
      </div>
    </div>
  );
}
