"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpen,
  BookPlus,
  CheckCircle2,
  Circle,
  Download,
  Headphones,
  Library,
  MoreHorizontal,
  Palette,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import AddNovelModal from "@/components/library/AddNovelModal";
import ManageNovelModal from "@/components/library/ManageNovelModal";
import { SEED_NOVELS } from "@/data/seedNovels";
import {
  deleteNovels,
  ensureSeeded,
  exportBackup,
  getAllNovels,
  getRecentProgress,
  getSettings,
  importBackup,
  restoreSeedNovels,
  saveSettings,
} from "@/lib/db/database";
import {
  READER_THEMES,
  type BackupPayload,
  type Novel,
  type ReaderSettings,
  type ReaderThemeId,
  type ReadingProgress,
} from "@/types/novel";

const THEME_LIST = Object.values(READER_THEMES);

export default function LibraryClient() {
  const [novels, setNovels] = useState<Novel[]>([]);
  const [recentItems, setRecentItems] = useState<
    Array<{ progress: ReadingProgress; novel: Novel }>
  >([]);
  const [settings, setSettings] = useState<ReaderSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedGenre, setSelectedGenre] = useState<string>("Tất cả");
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  // Add & Manage modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalMode, setAddModalMode] = useState<"new" | "append">("new");
  const [addModalTargetId, setAddModalTargetId] = useState<string | undefined>(
    undefined
  );
  const [addModalKey, setAddModalKey] = useState(0);
  const [managingNovel, setManagingNovel] = useState<Novel | null>(null);

  // Multi-select batch delete mode
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  const loadLibrary = useCallback(async () => {
    try {
      await ensureSeeded();
      const [allNovels, recent, currentSettings] = await Promise.all([
        getAllNovels(),
        getRecentProgress(4),
        getSettings(),
      ]);
      setNovels(allNovels);
      setRecentItems(recent);
      setSettings(currentSettings);
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute(
          "data-reader-theme",
          currentSettings.theme
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await ensureSeeded();
        const [allNovels, recent, currentSettings] = await Promise.all([
          getAllNovels(),
          getRecentProgress(4),
          getSettings(),
        ]);
        if (cancelled) return;
        setNovels(allNovels);
        setRecentItems(recent);
        setSettings(currentSettings);
        if (typeof document !== "undefined") {
          document.documentElement.setAttribute(
            "data-reader-theme",
            currentSettings.theme
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    const handleSettingsUpdate = (e: Event) => {
      const custom = e as CustomEvent<ReaderSettings>;
      if (custom.detail) {
        setSettings(custom.detail);
        document.documentElement.setAttribute(
          "data-reader-theme",
          custom.detail.theme
        );
      }
    };

    window.addEventListener("truyenam:settings-updated", handleSettingsUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener(
        "truyenam:settings-updated",
        handleSettingsUpdate
      );
    };
  }, []);

  const allGenres = useMemo(() => {
    const genreSet = new Set<string>();
    for (const novel of novels) {
      for (const g of novel.genres) {
        genreSet.add(g);
      }
    }
    return ["Tất cả", ...Array.from(genreSet)];
  }, [novels]);

  const missingSeedCount = useMemo(() => {
    const existingIds = new Set(novels.map((n) => n.id));
    return SEED_NOVELS.filter((s) => !existingIds.has(s.id)).length;
  }, [novels]);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const filteredNovels = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return novels.filter((novel) => {
      const matchesGenre =
        selectedGenre === "Tất cả" || novel.genres.includes(selectedGenre);
      if (!matchesGenre) return false;
      if (!q) return true;
      return (
        novel.title.toLowerCase().includes(q) ||
        novel.author.toLowerCase().includes(q) ||
        novel.genres.some((g) => g.toLowerCase().includes(q))
      );
    });
  }, [novels, deferredSearchQuery, selectedGenre]);

  const openAddModal = (mode: "new" | "append" = "new", targetId?: string) => {
    setAddModalMode(mode);
    setAddModalTargetId(targetId);
    setAddModalKey((k) => k + 1);
    setAddModalOpen(true);
  };

  const handleThemeChange = async (themeId: ReaderThemeId) => {
    const updated = await saveSettings({ theme: themeId });
    setSettings(updated);
    document.documentElement.setAttribute("data-reader-theme", themeId);
    setShowThemeMenu(false);
    showToast(`Đã chuyển giao diện: ${READER_THEMES[themeId].label}`);
  };

  const handleExportBackup = async () => {
    try {
      const payload = await exportBackup();
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `truyen-am-backup-${dateStr}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Đã xuất file sao lưu dữ liệu thành công.");
    } catch {
      showToast("Không thể xuất file sao lưu.");
    }
  };

  const handleRestoreBackup = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const raw = await file.text();
      const payload = JSON.parse(raw) as BackupPayload;
      const result = await importBackup(payload);
      await loadLibrary();
      showToast(
        `Đã khôi phục ${result.novelsImported} truyện (${result.chaptersImported} chương).`
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "File sao lưu không hợp lệ."
      );
    }
  };

  const handleRestoreSeeds = async () => {
    const restored = await restoreSeedNovels();
    await loadLibrary();
    if (restored > 0) {
      showToast(`Đã khôi phục ${restored} bộ truyện mẫu.`);
    } else {
      showToast("Tất cả bộ truyện mẫu đã có trong tủ.");
    }
  };

  const toggleSelectNovel = (novelId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(novelId)) {
        next.delete(novelId);
      } else {
        next.add(novelId);
      }
      return next;
    });
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setBatchConfirmOpen(false);
  };

  const handleConfirmBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    setDeletingBatch(true);
    try {
      const removed = await deleteNovels(ids);
      await loadLibrary();
      exitSelectMode();
      showToast(`Đã xóa ${removed} bộ truyện khỏi thiết bị.`);
    } finally {
      setDeletingBatch(false);
    }
  };

  const selectedNovelsList = useMemo(
    () => novels.filter((n) => selectedIds.has(n.id)),
    [novels, selectedIds]
  );

  const progressMap = useMemo(() => {
    const map = new Map<string, ReadingProgress>();
    for (const item of recentItems) {
      map.set(item.novel.id, item.progress);
    }
    return map;
  }, [recentItems]);

  return (
    <div
      className="min-h-[100dvh] w-full overflow-x-hidden"
      style={{
        backgroundColor: "var(--reader-bg, #16171A)",
        color: "var(--reader-text, #C4C8D0)",
      }}
    >
      {/* Hidden input for quick backup restore */}
      <input
        ref={restoreInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleRestoreBackup}
      />

      {/* Sticky Top Header (Crisp opaque surface — zero backdrop-blur scroll stall) */}
      <header
        className="sticky top-0 z-30 border-b"
        style={{
          backgroundColor: "var(--reader-bg, #16171A)",
          borderColor: "var(--reader-border, #2E313B)",
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-4 py-3.5 sm:gap-3 sm:px-8">
          <Link href="/" className="flex min-w-0 items-center gap-2.5">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-sm"
              style={{
                backgroundColor: "var(--reader-accent, #D99B52)",
                color: "#FFFFFF",
              }}
            >
              <Headphones className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold leading-tight tracking-tight">
                Truyện Âm
              </h1>
              <p
                className="truncate text-xs leading-none"
                style={{ color: "var(--reader-muted, #848B98)" }}
              >
                Đọc & Nghe Offline
              </p>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Quick Add Novel CTA */}
            <button
              type="button"
              onClick={() => openAddModal("new")}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white shadow-sm transition-transform active:scale-95"
              style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
            >
              <BookPlus className="h-4 w-4" />
              <span>Thêm truyện</span>
            </button>

            {/* Quick Backup / Restore */}
            <button
              type="button"
              onClick={handleExportBackup}
              title="Xuất sao lưu JSON"
              className="hidden items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-opacity hover:opacity-85 md:inline-flex"
              style={{
                backgroundColor: "var(--reader-surface, #1F2127)",
                borderColor: "var(--reader-border, #2E313B)",
              }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Sao lưu</span>
            </button>
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              title="Khôi phục từ file JSON"
              className="hidden items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-opacity hover:opacity-85 md:inline-flex"
              style={{
                backgroundColor: "var(--reader-surface, #1F2127)",
                borderColor: "var(--reader-border, #2E313B)",
              }}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Khôi phục</span>
            </button>

            {/* Theme Switcher */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowThemeMenu((v) => !v)}
                aria-label="Đổi màu nền bảo vệ mắt"
                className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition-opacity hover:opacity-85 sm:px-3"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <Palette className="h-4 w-4" />
                <span className="hidden lg:inline">
                  {settings ? READER_THEMES[settings.theme].label : "Giao diện"}
                </span>
              </button>

              {showThemeMenu && (
                <div
                  className="absolute right-0 mt-2 w-60 rounded-2xl border p-2 shadow-xl"
                  style={{
                    backgroundColor: "var(--reader-surface, #1F2127)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  <div className="mb-1.5 flex items-center justify-between px-2 py-1">
                    <span className="text-xs font-semibold uppercase tracking-wider opacity-75">
                      5 Bảng màu dịu mắt
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowThemeMenu(false)}
                      className="rounded p-0.5 opacity-70 hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    {THEME_LIST.map((t) => {
                      const active = settings?.theme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => void handleThemeChange(t.id)}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors"
                          style={{
                            backgroundColor: active
                              ? "color-mix(in srgb, var(--reader-accent, #D99B52) 18%, transparent)"
                              : "transparent",
                          }}
                        >
                          <span
                            className="h-5 w-5 shrink-0 rounded-full border"
                            style={{
                              backgroundColor: t.bg,
                              borderColor: t.accent,
                            }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold">{t.label}</div>
                            <div
                              className="truncate text-[11px]"
                              style={{ color: "var(--reader-muted, #848B98)" }}
                            >
                              {t.isDark ? "Nền tối" : "Nền sáng"}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Studio Link */}
            <Link
              href="/studio"
              className="hidden items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-opacity hover:opacity-85 sm:inline-flex"
              style={{
                backgroundColor: "var(--reader-surface, #1F2127)",
                borderColor: "var(--reader-border, #2E313B)",
              }}
            >
              <Sparkles
                className="h-4 w-4"
                style={{ color: "var(--reader-accent, #D99B52)" }}
              />
              <span>AI Studio</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className="mx-auto max-w-[1440px] px-4 py-6 sm:px-8"
        style={{
          paddingBottom: selectMode
            ? "calc(9.5rem + env(safe-area-inset-bottom))"
            : "calc(5.5rem + env(safe-area-inset-bottom))",
        }}
      >
        {/* Continue Reading Section */}
        {recentItems.length > 0 && !selectMode && (
          <section className="mb-8">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-bold sm:text-lg">
                <BookOpen
                  className="h-5 w-5"
                  style={{ color: "var(--reader-accent, #D99B52)" }}
                />
                <span>Đọc tiếp gần đây</span>
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {recentItems.map(({ progress, novel }) => {
                const percent = Math.min(
                  100,
                  Math.max(
                    5,
                    Math.round(
                      ((progress.chapterIndex -
                        1 +
                        progress.scrollPercent / 100) /
                        Math.max(1, novel.chapterCount)) *
                        100
                    )
                  )
                );

                return (
                  <Link
                    key={novel.id}
                    href={`/read/${novel.id}/${progress.chapterIndex}`}
                    className="group flex items-center gap-3 rounded-2xl border p-3 transition-transform duration-150 hover:-translate-y-0.5"
                    style={{
                      backgroundColor: "var(--reader-surface, #1F2127)",
                      borderColor: "var(--reader-border, #2E313B)",
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={novel.coverUrl}
                      alt={novel.title}
                      loading="lazy"
                      decoding="async"
                      className="h-20 w-14 shrink-0 rounded-lg object-cover shadow-sm"
                    />
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-bold">
                        {novel.title}
                      </h3>
                      <p
                        className="mt-0.5 truncate text-xs"
                        style={{ color: "var(--reader-muted, #848B98)" }}
                      >
                        Chương {progress.chapterIndex} / {novel.chapterCount}
                      </p>

                      {/* Progress Bar (GPU-only scaleX transform) */}
                      <div
                        className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
                        style={{
                          backgroundColor: "var(--reader-border, #2E313B)",
                        }}
                      >
                        <div
                          className="gpu-progress-fill h-full w-full rounded-full"
                          style={{
                            transform: `scaleX(${percent / 100})`,
                            backgroundColor: "var(--reader-accent, #D99B52)",
                          }}
                        />
                      </div>

                      <div
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold"
                        style={{ color: "var(--reader-accent, #D99B52)" }}
                      >
                        <Play className="h-3 w-3 fill-current" />
                        <span>Đọc tiếp</span>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Search, Actions & Genre Filter Bar */}
        <section className="mb-6 space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold sm:text-lg">
                <Library
                  className="h-5 w-5"
                  style={{ color: "var(--reader-accent, #D99B52)" }}
                />
                <span>Tủ truyện ({filteredNovels.length})</span>
              </h2>

              {novels.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectMode) {
                      exitSelectMode();
                    } else {
                      setSelectMode(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: selectMode
                      ? "color-mix(in srgb, #EF4444 16%, transparent)"
                      : "var(--reader-surface, #1F2127)",
                    borderColor: selectMode
                      ? "#EF4444"
                      : "var(--reader-border, #2E313B)",
                    color: selectMode ? "#F87171" : "inherit",
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{selectMode ? "Xong" : "Chọn xóa"}</span>
                </button>
              )}

              {missingSeedCount > 0 && !selectMode && (
                <button
                  type="button"
                  onClick={() => void handleRestoreSeeds()}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-85"
                  style={{
                    backgroundColor: "var(--reader-surface, #1F2127)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Khôi phục {missingSeedCount} truyện mẫu</span>
                </button>
              )}
            </div>

            {/* Search Input (>= 16px / text-base to prevent iOS Safari auto-zoom) */}
            <div className="relative w-full sm:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--reader-muted, #848B98)" }}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên truyện, tác giả..."
                className="w-full rounded-xl border py-2.5 pl-9 pr-3 text-base outline-none transition-colors"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: "var(--reader-border, #2E313B)",
                  color: "var(--reader-text, #C4C8D0)",
                }}
              />
            </div>
          </div>

          {/* Genre Filter Chips */}
          {allGenres.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {allGenres.map((genre) => {
                const active = selectedGenre === genre;
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => setSelectedGenre(genre)}
                    className="shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors"
                    style={{
                      backgroundColor: active
                        ? "var(--reader-accent, #D99B52)"
                        : "var(--reader-surface, #1F2127)",
                      borderColor: active
                        ? "var(--reader-accent, #D99B52)"
                        : "var(--reader-border, #2E313B)",
                      color: active ? "#FFFFFF" : "var(--reader-text, #C4C8D0)",
                    }}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Novels Grid */}
        {loading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {[1, 2, 3, 4].map((skeleton) => (
              <div
                key={skeleton}
                className="aspect-[5/7] animate-pulse rounded-2xl border"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              />
            ))}
          </div>
        ) : filteredNovels.length === 0 ? (
          <div
            className="rounded-2xl border p-8 text-center"
            style={{
              backgroundColor: "var(--reader-surface, #1F2127)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            <p className="text-sm font-medium">
              {novels.length === 0
                ? "Tủ truyện hiện đang trống."
                : "Không tìm thấy bộ truyện nào phù hợp."}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => openAddModal("new")}
                className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
                style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
              >
                <BookPlus className="h-4 w-4" />
                <span>Thêm truyện mới (EPUB / TXT / Dán chữ)</span>
              </button>
              {missingSeedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRestoreSeeds()}
                  className="inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold"
                  style={{ borderColor: "var(--reader-border, #2E313B)" }}
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Khôi phục 3 truyện mẫu</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {filteredNovels.map((novel) => {
              const prog = progressMap.get(novel.id);
              const targetHref = prog
                ? `/read/${novel.id}/${prog.chapterIndex}`
                : `/read/${novel.id}`;
              const isSelected = selectedIds.has(novel.id);

              const cardBody = (
                <>
                  <div className="relative aspect-[5/7] w-full overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={novel.coverUrl}
                      alt={novel.title}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-2.5 pt-8">
                      <div className="flex items-center justify-between gap-1 text-[11px] text-white/90">
                        <span className="rounded-md bg-black/75 px-1.5 py-0.5">
                          {novel.chapterCount} chương
                        </span>
                        {prog && (
                          <span
                            className="rounded-md px-1.5 py-0.5 font-semibold text-white"
                            style={{
                              backgroundColor: "var(--reader-accent, #D99B52)",
                            }}
                          >
                            Ch.{prog.chapterIndex}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="p-3">
                    <h3 className="line-clamp-1 text-sm font-bold sm:text-base">
                      {novel.title}
                    </h3>
                    <p
                      className="mt-0.5 line-clamp-1 text-xs"
                      style={{ color: "var(--reader-muted, #848B98)" }}
                    >
                      {novel.author}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {novel.genres.slice(0, 2).map((g) => (
                        <span
                          key={g}
                          className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            borderColor: "var(--reader-border, #2E313B)",
                            color: "var(--reader-muted, #848B98)",
                          }}
                        >
                          {g}
                        </span>
                      ))}
                    </div>
                  </div>
                </>
              );

              return (
                <article
                  key={novel.id}
                  className="cv-novel-card group relative flex flex-col overflow-hidden rounded-2xl border transition-transform duration-150 hover:-translate-y-1"
                  style={{
                    backgroundColor: "var(--reader-surface, #1F2127)",
                    borderColor: isSelected
                      ? "#EF4444"
                      : "var(--reader-border, #2E313B)",
                    boxShadow: isSelected
                      ? "0 0 0 2px rgba(239,68,68,0.45)"
                      : undefined,
                  }}
                >
                  {selectMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelectNovel(novel.id)}
                      className="block flex-1 text-left"
                    >
                      {cardBody}
                    </button>
                  ) : (
                    <Link href={targetHref} className="block flex-1">
                      {cardBody}
                    </Link>
                  )}

                  {/* Top-Right Action: Selection indicator OR always-tappable Manage button */}
                  {selectMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelectNovel(novel.id)}
                      aria-label={`Chọn ${novel.title}`}
                      className="absolute right-2 top-2 rounded-full bg-black/75 p-1.5"
                      style={{ color: isSelected ? "#F87171" : "#FFFFFF" }}
                    >
                      {isSelected ? (
                        <CheckCircle2 className="h-5 w-5" />
                      ) : (
                        <Circle className="h-5 w-5 opacity-80" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setManagingNovel(novel);
                      }}
                      aria-label={`Quản lý ${novel.title}`}
                      title="Quản lý chương, sửa bìa hoặc xóa truyện"
                      className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-xl bg-black/75 text-white/95 transition-transform hover:bg-black/90 active:scale-95"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Batch Delete Floating Action Bar */}
      {selectMode && (
        <div
          className="fixed inset-x-0 bottom-0 z-40 border-t px-4 py-3"
          style={{
            backgroundColor: "var(--reader-surface, #1F2127)",
            borderColor: "var(--reader-border, #2E313B)",
            paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
          }}
        >
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (selectedIds.size === filteredNovels.length) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(filteredNovels.map((n) => n.id)));
                  }
                }}
                className="rounded-xl border px-3 py-2 text-xs font-semibold"
                style={{ borderColor: "var(--reader-border, #2E313B)" }}
              >
                {selectedIds.size === filteredNovels.length &&
                filteredNovels.length > 0
                  ? "Bỏ chọn hết"
                  : `Chọn hết (${filteredNovels.length})`}
              </button>
              <span className="text-xs font-medium">
                Đã chọn <strong>{selectedIds.size}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exitSelectMode}
                className="rounded-xl border px-3 py-2 text-xs font-semibold"
                style={{ borderColor: "var(--reader-border, #2E313B)" }}
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={() => setBatchConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Xóa ({selectedIds.size})</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar */}
      {!selectMode && (
        <nav
          className="fixed inset-x-0 bottom-0 z-30 border-t sm:hidden"
          style={{
            backgroundColor: "var(--reader-surface, #1F2127)",
            borderColor: "var(--reader-border, #2E313B)",
            paddingBottom: "env(safe-area-inset-bottom)",
          }}
        >
          <div className="grid grid-cols-4 py-1.5">
            <Link
              href="/"
              className="flex flex-col items-center gap-0.5 py-1 text-[11px] font-semibold"
              style={{ color: "var(--reader-accent, #D99B52)" }}
            >
              <Library className="h-5 w-5" />
              <span>Tủ truyện</span>
            </Link>
            <button
              type="button"
              onClick={() => openAddModal("new")}
              className="flex flex-col items-center gap-0.5 py-1 text-[11px] font-medium"
              style={{ color: "var(--reader-text, #C4C8D0)" }}
            >
              <BookPlus className="h-5 w-5" />
              <span>Thêm</span>
            </button>
            <Link
              href="/studio"
              className="flex flex-col items-center gap-0.5 py-1 text-[11px] font-medium"
              style={{ color: "var(--reader-text, #C4C8D0)" }}
            >
              <Sparkles className="h-5 w-5" />
              <span>AI Studio</span>
            </Link>
            <button
              type="button"
              onClick={() => void handleExportBackup()}
              className="flex flex-col items-center gap-0.5 py-1 text-[11px] font-medium"
              style={{ color: "var(--reader-text, #C4C8D0)" }}
            >
              <Download className="h-5 w-5" />
              <span>Sao lưu</span>
            </button>
          </div>
        </nav>
      )}

      {/* Batch Delete Confirmation Modal */}
      {batchConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          onClick={() => setBatchConfirmOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận xóa nhiều truyện"
        >
          <div
            className="w-full max-w-md rounded-3xl border p-5 shadow-2xl"
            style={{
              backgroundColor: "var(--reader-surface, #1F2127)",
              borderColor: "var(--reader-border, #2E313B)",
              color: "var(--reader-text, #C4C8D0)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
              <div>
                <h3 className="text-base font-bold">
                  Xóa {selectedNovelsList.length} bộ truyện đã chọn?
                </h3>
                <p
                  className="mt-1 text-xs leading-relaxed"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  Toàn bộ chương, tiến độ đọc và dấu trang của các bộ truyện sau sẽ bị xóa khỏi thiết bị:
                </p>
              </div>
            </div>

            <ul
              className="mt-3 max-h-40 space-y-1 overflow-y-auto rounded-xl border p-3 text-xs"
              style={{
                backgroundColor: "var(--reader-bg, #16171A)",
                borderColor: "var(--reader-border, #2E313B)",
              }}
            >
              {selectedNovelsList.map((n) => (
                <li key={n.id} className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold">{n.title}</span>
                  <span
                    className="shrink-0"
                    style={{ color: "var(--reader-muted, #848B98)" }}
                  >
                    {n.chapterCount} chương
                  </span>
                </li>
              ))}
            </ul>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setBatchConfirmOpen(false)}
                className="flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold"
                style={{ borderColor: "var(--reader-border, #2E313B)" }}
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingBatch}
                onClick={() => void handleConfirmBatchDelete()}
                className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
              >
                {deletingBatch ? "Đang xóa..." : "Xác nhận xóa"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Novel / Chapters Modal */}
      <AddNovelModal
        key={addModalKey}
        open={addModalOpen}
        novels={novels}
        initialMode={addModalMode}
        initialTargetNovelId={addModalTargetId}
        geminiApiKey={settings?.geminiApiKey}
        onClose={() => setAddModalOpen(false)}
        onSuccess={async (msg) => {
          await loadLibrary();
          showToast(msg);
        }}
      />

      {/* Manage Single Novel Modal (Edit Info / Manage & Delete Chapters / Delete Novel) */}
      <ManageNovelModal
        novel={managingNovel}
        onClose={() => setManagingNovel(null)}
        onRequestAddChapters={(novelId) => openAddModal("append", novelId)}
        onChanged={async (msg) => {
          await loadLibrary();
          showToast(msg);
        }}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg sm:bottom-6"
          style={{
            backgroundColor: "var(--reader-surface, #1F2127)",
            borderColor: "var(--reader-accent, #D99B52)",
            color: "var(--reader-text, #C4C8D0)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
