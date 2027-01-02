"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpen,
  BookPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Cloud,
  Database,
  Download,
  Library,
  MoreHorizontal,
  Palette,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { BrandLogo } from "@/components/common/BrandLogo";
import { OPEN_COMMAND_PALETTE_EVENT } from "@/components/common/CommandPalette";
import AddNovelModal from "@/components/library/AddNovelModal";
import CloudSyncModal from "@/components/library/CloudSyncModal";
import ManageNovelModal from "@/components/library/ManageNovelModal";
import { SEED_NOVELS } from "@/data/seedNovels";
import { buildGeneratedCoverSvg, COVER_PALETTES } from "@/lib/db/coverGenerator";
import { parseImportedFileInWorker } from "@/lib/workers/importWorkerClient";
import {
  addNovelWithChapters,
  appendChaptersToNovel,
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
  resolveSupportedThemeId,
  THEME_ORDER,
  type BackupPayload,
  type Novel,
  type ParsedChapterInput,
  type ReaderSettings,
  type ReaderThemeId,
  type ReadingProgress,
} from "@/types/novel";

const THEME_LIST = THEME_ORDER.map((id) => READER_THEMES[id]);
const DARK_THEME_LIST = THEME_LIST.filter((t) => t.isDark);
const LIGHT_THEME_LIST = THEME_LIST.filter((t) => !t.isDark);

function calcProgressPercent(progress: ReadingProgress, novel: Novel): number {
  return Math.min(
    100,
    Math.max(
      5,
      Math.round(
        ((progress.chapterIndex - 1 + progress.scrollPercent / 100) /
          Math.max(1, novel.chapterCount)) *
          100
      )
    )
  );
}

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
  const [showDataMenu, setShowDataMenu] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const dataMenuRef = useRef<HTMLDivElement | null>(null);

  // Add & Manage modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalMode, setAddModalMode] = useState<"new" | "append">("new");
  const [addModalTargetId, setAddModalTargetId] = useState<string | undefined>(
    undefined
  );
  const [addModalKey, setAddModalKey] = useState(0);
  const [managingNovel, setManagingNovel] = useState<Novel | null>(null);
  const [cloudSyncOpen, setCloudSyncOpen] = useState(false);

  // Multi-select batch delete mode
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [checkingNovelId, setCheckingNovelId] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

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
          resolveSupportedThemeId(currentSettings.theme)
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const handleCheckNewChapters = useCallback(
    async (novel: Novel) => {
      if (!novel.sourceUrl || checkingNovelId) return;
      setCheckingNovelId(novel.id);
      try {
        const previewRes = await fetch("/api/scrape", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "preview", url: novel.sourceUrl }),
        });
        const previewData = (await previewRes.json()) as {
          ok?: boolean;
          error?: string;
          preview?: { chapters: Array<{ index: number; title: string; url: string }> };
        };
        if (!previewRes.ok || !previewData.ok || !previewData.preview) {
          throw new Error(previewData.error || "Không thể kiểm tra chương mới.");
        }

        const totalAvailable = previewData.preview.chapters.length;
        if (totalAvailable <= novel.chapterCount) {
          showToast(`"${novel.title}" chưa có chương mới.`);
          return;
        }

        const collected: ParsedChapterInput[] = [];
        const batchSize = 20;
        for (let start = novel.chapterCount + 1; start <= totalAvailable; start += batchSize) {
          const end = Math.min(start + batchSize - 1, totalAvailable);
          const chapRes = await fetch("/api/scrape", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "chapters",
              url: novel.sourceUrl,
              start,
              end,
              chapters: previewData.preview.chapters.slice(start - 1, end),
            }),
          });
          const chapData = (await chapRes.json()) as {
            ok?: boolean;
            error?: string;
            chapters?: ParsedChapterInput[];
          };
          if (!chapRes.ok || !chapData.ok || !chapData.chapters) {
            throw new Error(chapData.error || "Lỗi khi tải chương mới.");
          }
          collected.push(...chapData.chapters);
        }

        if (collected.length > 0) {
          await appendChaptersToNovel(novel.id, collected);
          await loadLibrary();
          showToast(`Đã thêm ${collected.length} chương mới cho "${novel.title}".`);
        } else {
          showToast(`"${novel.title}" chưa có chương mới.`);
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : "Lỗi kiểm tra chương mới."
        );
      } finally {
        setCheckingNovelId(null);
      }
    },
    [checkingNovelId, loadLibrary, showToast]
  );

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
            resolveSupportedThemeId(currentSettings.theme)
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
          resolveSupportedThemeId(custom.detail.theme)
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

  // Close header dropdowns on outside click or Escape
  useEffect(() => {
    if (!showThemeMenu && !showDataMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showThemeMenu && themeMenuRef.current && !themeMenuRef.current.contains(target)) {
        setShowThemeMenu(false);
      }
      if (showDataMenu && dataMenuRef.current && !dataMenuRef.current.contains(target)) {
        setShowDataMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowThemeMenu(false);
        setShowDataMenu(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showThemeMenu, showDataMenu]);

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
      a.download = `mac-thanh-backup-${dateStr}.json`;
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

  const featuredRecent = recentItems[0] ?? null;
  const secondaryRecents = recentItems.slice(1, 4);

  const handleWindowDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault();
      if (!isDraggingFile) setIsDraggingFile(true);
    }
  };

  const handleWindowDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingFile(false);
    }
  };

  const handleWindowDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;

    let importedCount = 0;
    for (const file of files) {
      try {
        const res = await parseImportedFileInWorker(file);
        if ("version" in res && Array.isArray(res.novels)) {
          const restored = await importBackup(res);
          importedCount += restored.novelsImported;
        } else if (!("version" in res) && res.chapters.length > 0) {
          const title = res.suggestedTitle || file.name.replace(/\.[^.]+$/, "");
          const author = res.suggestedAuthor || "Chưa rõ";
          const slug =
            title
              .toLowerCase()
              .normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .replace(/đ/g, "d")
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-+|-+$/g, "") || `novel-${Date.now()}`;
          const cover = buildGeneratedCoverSvg(title, author, COVER_PALETTES[0].id);
          await addNovelWithChapters(
            {
              id: `${slug}-${Date.now().toString(36)}`,
              title,
              author,
              genres: [res.sourceType === "epub" ? "EPUB" : "Văn bản"],
              description: res.suggestedDescription || "",
              coverUrl: cover.coverUrl,
              coverAccent: cover.coverAccent,
              ...(res.images ? { images: res.images } : {}),
              status: "ongoing",
            },
            res.chapters
          );
          importedCount += 1;
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : `Lỗi nhập tệp ${file.name}`
        );
      }
    }
    if (importedCount > 0) {
      await loadLibrary();
      showToast(`Đã nhập thành công ${importedCount} truyện từ kéo thả.`);
    }
  };

  return (
    <div
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={(e) => void handleWindowDrop(e)}
      className="min-h-[100dvh] w-full overflow-x-hidden"
      style={{
        backgroundColor: "var(--reader-bg, #16171A)",
        color: "var(--reader-text, #C4C8D0)",
      }}
    >
      {isDraggingFile && (
        <div
          className="pointer-events-none fixed inset-4 z-50 flex flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed shadow-2xl"
          style={{
            backgroundColor: "var(--reader-surface-elevated, var(--reader-surface))",
            borderColor: "var(--reader-accent)",
            opacity: 0.96,
          }}
        >
          <Upload className="h-10 w-10" style={{ color: "var(--reader-accent)" }} />
          <p className="font-reader-literata text-lg font-bold">
            Thả tệp (.txt, .epub, .json) để nhập ngay vào Thư Các
          </p>
        </div>
      )}
      {/* Hidden input for quick backup restore */}
      <input
        ref={restoreInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleRestoreBackup}
      />

      {/* Sticky Top Header (Crisp opaque surface — zero backdrop-blur) */}
      <header
        className="sticky top-0 z-30 border-b"
        style={{
          backgroundColor: "var(--reader-bg, #16171A)",
          borderColor: "var(--reader-border, #2E313B)",
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-4 py-3 sm:gap-4 sm:px-8 sm:py-3.5">
          <Link href="/" className="min-w-0 shrink">
            <BrandLogo subtitle="Thư các đọc & nghe" />
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Quick Command Palette Trigger (Ctrl+K) */}
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))
              }
              title="Mở bảng lệnh & tìm nhanh (Ctrl+K)"
              className="hidden items-center gap-2 rounded-full border px-3 py-2 text-xs font-medium transition-opacity hover:opacity-85 lg:inline-flex"
              style={{
                backgroundColor: "var(--reader-surface, #1F2127)",
                borderColor: "var(--reader-border, #2E313B)",
                color: "var(--reader-muted, #848B98)",
              }}
            >
              <Search className="h-3.5 w-3.5" />
              <span>Tìm nhanh</span>
              <kbd
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                style={{
                  backgroundColor: "var(--reader-bg)",
                  color: "var(--reader-text)",
                }}
              >
                Ctrl+K
              </kbd>
            </button>

            {/* Primary Add Novel CTA */}
            <button
              type="button"
              onClick={() => openAddModal("new")}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold shadow-sm transition-transform hover:opacity-95 active:scale-95 sm:px-4"
              style={{
                backgroundColor: "var(--reader-accent, #D99B52)",
                color: "var(--reader-on-accent, #FFFFFF)",
              }}
            >
              <BookPlus className="h-4 w-4" />
              <span>Thêm truyện</span>
            </button>

            {/* Theme Selector */}
            <div ref={themeMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setShowThemeMenu((v) => !v)}
                aria-label="Đổi màu nền bảo vệ mắt"
                aria-expanded={showThemeMenu}
                className="inline-flex items-center gap-2 rounded-full border px-2.5 py-2 text-xs font-medium transition-opacity hover:opacity-85 sm:px-3"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: showThemeMenu
                    ? "var(--reader-accent, #D99B52)"
                    : "var(--reader-border, #2E313B)",
                }}
              >
                {settings ? (
                  <span
                    className="h-3.5 w-3.5 shrink-0 rounded-full border"
                    style={{
                      backgroundColor:
                        READER_THEMES[resolveSupportedThemeId(settings.theme)].bg,
                      borderColor:
                        READER_THEMES[resolveSupportedThemeId(settings.theme)]
                          .accent,
                    }}
                  />
                ) : (
                  <Palette className="h-4 w-4" />
                )}
                <span className="hidden lg:inline">
                  {settings
                    ? READER_THEMES[resolveSupportedThemeId(settings.theme)].label
                    : "Giao diện"}
                </span>
              </button>

              {showThemeMenu && (
                <div
                  className="overscroll-contain-sheet absolute right-0 mt-2 max-h-[70dvh] w-72 overflow-y-auto overscroll-contain rounded-2xl border p-2.5 shadow-2xl"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  <div className="mb-2 flex items-center justify-between px-2 py-0.5">
                    <span className="font-reader-literata text-xs font-semibold">
                      {THEME_LIST.length} bảng màu dịu mắt
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowThemeMenu(false)}
                      aria-label="Đóng bảng màu"
                      className="rounded-lg p-1 opacity-65 transition-opacity hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {(
                      [
                        { label: "Nền tối", list: DARK_THEME_LIST },
                        { label: "Nền sáng", list: LIGHT_THEME_LIST },
                      ] as const
                    ).map((group) => (
                      <div key={group.label} className="space-y-1">
                        <div
                          className="px-2 text-[10px] font-semibold uppercase tracking-wider"
                          style={{ color: "var(--reader-muted, #848B98)" }}
                        >
                          {group.label}
                        </div>
                        {group.list.map((t) => {
                          const active =
                            settings &&
                            resolveSupportedThemeId(settings.theme) === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => void handleThemeChange(t.id)}
                              className="flex w-full items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition-colors"
                              style={{
                                backgroundColor: active
                                  ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 15%, transparent))"
                                  : "transparent",
                                borderColor: active
                                  ? "var(--reader-accent, #D99B52)"
                                  : "transparent",
                              }}
                            >
                              {/* Miniature editorial page swatch preview */}
                              <span
                                className="flex h-9 w-11 shrink-0 flex-col justify-between overflow-hidden rounded-lg border p-1.5 shadow-xs"
                                style={{
                                  backgroundColor: t.bg,
                                  borderColor: t.border,
                                }}
                              >
                                <span
                                  className="block h-[2px] w-5 rounded-full"
                                  style={{ backgroundColor: t.accent }}
                                />
                                <span className="space-y-1">
                                  <span
                                    className="block h-[2px] w-full rounded-full opacity-75"
                                    style={{ backgroundColor: t.text }}
                                  />
                                  <span
                                    className="block h-[2px] w-3/4 rounded-full opacity-45"
                                    style={{ backgroundColor: t.muted }}
                                  />
                                </span>
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-semibold">
                                  {t.label}
                                </div>
                                <div
                                  className="truncate text-[11px]"
                                  style={{
                                    color: "var(--reader-muted, #848B98)",
                                  }}
                                >
                                  {t.isDark ? "Nền tối dịu" : "Nền sáng dịu"}
                                </div>
                              </div>
                              {active && (
                                <Check
                                  className="h-4 w-4 shrink-0"
                                  style={{
                                    color: "var(--reader-accent, #D99B52)",
                                  }}
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Consolidated Sync & Data Menu */}
            <div ref={dataMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowThemeMenu(false);
                  setShowDataMenu((v) => !v);
                }}
                aria-expanded={showDataMenu}
                aria-label="Đồng bộ và dữ liệu"
                title="Đồng bộ, sao lưu & khôi phục dữ liệu"
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-opacity hover:opacity-85"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: showDataMenu
                    ? "var(--reader-accent, #D99B52)"
                    : "var(--reader-border, #2E313B)",
                }}
              >
                <Database className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Dữ liệu</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>

              {showDataMenu && (
                <div
                  className="absolute right-0 mt-2 w-52 overflow-hidden rounded-2xl border p-1.5 shadow-2xl"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setShowDataMenu(false);
                      setCloudSyncOpen(true);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-white/5"
                  >
                    <Cloud
                      className="h-4 w-4 shrink-0"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    />
                    <span>Đồng bộ LAN / Đám mây</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDataMenu(false);
                      void handleExportBackup();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-white/5"
                  >
                    <Download className="h-4 w-4 shrink-0 opacity-80" />
                    <span>Sao lưu JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDataMenu(false);
                      restoreInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors hover:bg-white/5"
                  >
                    <Upload className="h-4 w-4 shrink-0 opacity-80" />
                    <span>Khôi phục JSON</span>
                  </button>
                </div>
              )}
            </div>

            {/* Studio Link */}
            <Link
              href="/studio"
              transitionTypes={["nav-forward"]}
              className="hidden items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition-opacity hover:opacity-85 sm:inline-flex"
              style={{
                backgroundColor: "var(--reader-surface, #1F2127)",
                borderColor: "var(--reader-border, #2E313B)",
              }}
            >
              <Sparkles
                className="h-3.5 w-3.5"
                style={{ color: "var(--reader-accent, #D99B52)" }}
              />
              <span>Studio</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className="mx-auto max-w-[1440px] px-4 py-6 sm:px-8 sm:py-8"
        style={{
          paddingBottom: selectMode
            ? "calc(9.5rem + env(safe-area-inset-bottom))"
            : "calc(5.75rem + env(safe-area-inset-bottom))",
        }}
      >
        {/* Continue Reading Spotlight */}
        {featuredRecent && !selectMode && (
          <section className="mb-10">
            <div className="mb-4 flex items-baseline justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <BookOpen
                  className="h-4 w-4 shrink-0"
                  style={{ color: "var(--reader-accent, #D99B52)" }}
                />
                <h2 className="font-reader-literata text-lg font-semibold tracking-[-0.01em] sm:text-xl">
                  Đọc tiếp gần đây
                </h2>
              </div>
              <span
                className="text-xs tabular-nums"
                style={{ color: "var(--reader-muted, #848B98)" }}
              >
                {recentItems.length} cuốn đang mở
              </span>
            </div>

            <div
              className={
                secondaryRecents.length > 0
                  ? "grid grid-cols-1 gap-4 lg:grid-cols-12"
                  : "grid grid-cols-1"
              }
            >
              {/* #1 Editorial Spotlight Card */}
              {(() => {
                const { progress, novel } = featuredRecent;
                const percent = calcProgressPercent(progress, novel);
                return (
                  <Link
                    href={`/read/${novel.id}/${progress.chapterIndex}`}
                    transitionTypes={["nav-forward"]}
                    className={`group relative flex items-center gap-4 overflow-hidden rounded-2xl border p-4 transition-colors sm:gap-6 sm:p-6 ${
                      secondaryRecents.length > 0 ? "lg:col-span-7" : "max-w-3xl"
                    }`}
                    style={{
                      backgroundColor: "var(--reader-surface, #1F2127)",
                      borderColor: "var(--reader-border, #2E313B)",
                      backgroundImage:
                        "radial-gradient(circle at 14% 50%, var(--reader-accent-soft, rgba(217,155,82,0.13)), transparent 60%)",
                    }}
                  >
                    {/* Subtle editorial left accent rule */}
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-4 left-0 w-[3px] rounded-r-full opacity-80"
                      style={{
                        backgroundColor: "var(--reader-accent, #D99B52)",
                      }}
                    />

                    {/* Tall 2:3 Hardcover Book Frame */}
                    <div className="book-cover-frame relative aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-r-xl rounded-l-[4px] shadow-lg transition-transform duration-200 group-hover:-translate-y-0.5 sm:w-28 md:w-32">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={novel.coverUrl}
                        alt={novel.title}
                        loading="eager"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    </div>

                    {/* Editorial Copy & Progress */}
                    <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
                      <div>
                        <div
                          className="text-xs font-medium tabular-nums"
                          style={{ color: "var(--reader-accent, #D99B52)" }}
                        >
                          Đọc gần nhất · {percent}%
                        </div>

                        <h3 className="font-reader-literata mt-1 line-clamp-2 text-lg font-semibold leading-snug tracking-[-0.01em] sm:text-2xl">
                          {novel.title}
                        </h3>

                        <p
                          className="mt-1 truncate text-xs sm:text-sm"
                          style={{ color: "var(--reader-muted, #848B98)" }}
                        >
                          {novel.author}
                        </p>
                      </div>

                      <div className="mt-4 space-y-2.5 sm:mt-5">
                        <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                          <span
                            className="truncate font-medium"
                            style={{ color: "var(--reader-muted, #848B98)" }}
                          >
                            Chương {progress.chapterIndex} / {novel.chapterCount}
                          </span>
                          <span
                            className="shrink-0 font-semibold"
                            style={{ color: "var(--reader-accent, #D99B52)" }}
                          >
                            {percent}%
                          </span>
                        </div>

                        {/* Sleek Hairline Progress Bar (GPU-only scaleX) */}
                        <div
                          className="h-1 w-full overflow-hidden rounded-full"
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

                        <div className="pt-1.5">
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold shadow-xs transition-transform group-hover:translate-x-0.5 sm:text-sm"
                            style={{
                              backgroundColor: "var(--reader-accent, #D99B52)",
                              color: "var(--reader-on-accent, #FFFFFF)",
                            }}
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>Đọc tiếp</span>
                          </span>
                        </div>
                      </div>
                    </div>
                  </Link>
                );
              })()}

              {/* Secondary Recent Books Side Shelf (up to 3) */}
              {secondaryRecents.length > 0 && (
                <div
                  className="flex flex-col divide-y overflow-hidden rounded-2xl border lg:col-span-5"
                  style={{
                    backgroundColor: "var(--reader-surface, #1F2127)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  {secondaryRecents.map(({ progress, novel }) => {
                    const percent = calcProgressPercent(progress, novel);
                    return (
                      <Link
                        key={novel.id}
                        href={`/read/${novel.id}/${progress.chapterIndex}`}
                        transitionTypes={["nav-forward"]}
                        className="group flex flex-1 items-center gap-3.5 px-4 py-3 transition-colors hover:bg-black/5"
                        style={{
                          borderColor: "var(--reader-border, #2E313B)",
                        }}
                      >
                        <div className="book-cover-frame relative aspect-[2/3] w-11 shrink-0 overflow-hidden rounded-r-md rounded-l-[2px] shadow-sm transition-transform duration-150 group-hover:-translate-y-0.5 sm:w-12">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={novel.coverUrl}
                            alt={novel.title}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <h3 className="font-reader-literata truncate text-sm font-semibold leading-snug">
                            {novel.title}
                          </h3>
                          <div
                            className="mt-0.5 flex items-center justify-between gap-2 text-xs tabular-nums"
                            style={{ color: "var(--reader-muted, #848B98)" }}
                          >
                            <span className="truncate">
                              Chương {progress.chapterIndex} / {novel.chapterCount}
                            </span>
                            <span className="shrink-0">{percent}%</span>
                          </div>
                          <div
                            className="mt-2 h-[3px] w-full overflow-hidden rounded-full"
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
                        </div>

                        <ChevronRight
                          className="h-4 w-4 shrink-0 opacity-45 transition-transform group-hover:translate-x-0.5 group-hover:opacity-90"
                          style={{ color: "var(--reader-muted, #848B98)" }}
                        />
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Search, Utility Actions & Genre Filter Bar */}
        <section className="mb-7 space-y-3.5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="flex items-baseline gap-2">
                <span className="font-reader-literata text-xl font-semibold tracking-[-0.01em] sm:text-2xl">
                  Tủ truyện
                </span>
                <span
                  className="text-sm font-normal tabular-nums"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  ({filteredNovels.length})
                </span>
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
                  className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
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
                  className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-85"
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
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2"
                style={{ color: "var(--reader-muted, #848B98)" }}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên truyện, tác giả..."
                className="w-full rounded-full border py-2 pr-9 pl-10 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: "var(--reader-border, #2E313B)",
                  color: "var(--reader-text, #C4C8D0)",
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Xóa tìm kiếm"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 opacity-65 hover:opacity-100"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Genre Filter Chips */}
          {allGenres.length > 1 && (
            <div className="scrollbar-none flex items-center gap-2 overflow-x-auto pb-1">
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
                      color: active
                        ? "var(--reader-on-accent, #FFFFFF)"
                        : "var(--reader-text, #C4C8D0)",
                    }}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Tủ truyện Hardcover Gallery */}
        {loading ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-8 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {[1, 2, 3, 4, 5, 6].map((skeleton) => (
              <div key={skeleton} className="space-y-2.5">
                <div
                  className="aspect-[2/3] animate-pulse rounded-r-xl rounded-l-[4px] border"
                  style={{
                    backgroundColor: "var(--reader-surface, #1F2127)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                />
                <div
                  className="h-4 w-4/5 animate-pulse rounded"
                  style={{ backgroundColor: "var(--reader-surface, #1F2127)" }}
                />
                <div
                  className="h-3 w-1/2 animate-pulse rounded"
                  style={{ backgroundColor: "var(--reader-surface, #1F2127)" }}
                />
              </div>
            ))}
          </div>
        ) : filteredNovels.length === 0 ? (
          <div
            className="rounded-2xl border px-6 py-12 text-center"
            style={{
              backgroundColor: "var(--reader-surface, #1F2127)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            <p className="font-reader-literata text-base font-semibold sm:text-lg">
              {novels.length === 0
                ? "Tủ truyện hiện đang trống."
                : "Không tìm thấy bộ truyện nào phù hợp."}
            </p>
            <p
              className="mt-1.5 text-xs sm:text-sm"
              style={{ color: "var(--reader-muted, #848B98)" }}
            >
              {novels.length === 0
                ? "Nhập tệp EPUB, TXT hoặc dán văn bản để bắt đầu kệ sách của riêng bạn."
                : "Thử đổi từ khóa tìm kiếm hoặc chọn lại thể loại phía trên."}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => openAddModal("new")}
                className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold"
                style={{
                  backgroundColor: "var(--reader-accent, #D99B52)",
                  color: "var(--reader-on-accent, #FFFFFF)",
                }}
              >
                <BookPlus className="h-4 w-4" />
                <span>Thêm truyện mới (EPUB / TXT / Dán chữ)</span>
              </button>
              {missingSeedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRestoreSeeds()}
                  className="inline-flex items-center gap-2 rounded-full border px-5 py-2.5 text-sm font-semibold"
                  style={{ borderColor: "var(--reader-border, #2E313B)" }}
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Khôi phục {missingSeedCount} truyện mẫu</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-9 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {filteredNovels.map((novel) => {
              const prog = progressMap.get(novel.id);
              const targetHref = prog
                ? `/read/${novel.id}/${prog.chapterIndex}`
                : `/read/${novel.id}`;
              const isSelected = selectedIds.has(novel.id);

              const bookVisual = (
                <>
                  {/* Authentic Hardcover 2:3 Book Frame */}
                  <div
                    className="book-cover-frame relative aspect-[2/3] w-full overflow-hidden rounded-r-xl rounded-l-[4px] shadow-md transition-transform duration-200 group-hover:-translate-y-1"
                    style={{
                      boxShadow: isSelected
                        ? "0 0 0 2.5px #EF4444"
                        : undefined,
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={novel.coverUrl}
                      alt={novel.title}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-2.5 pt-8 pb-2">
                      <div className="flex items-center justify-between gap-1 text-[11px] text-white/95 tabular-nums">
                        <span className="rounded bg-black/65 px-1.5 py-0.5 font-medium">
                          {novel.chapterCount} chương
                        </span>
                        {prog && (
                          <span
                            className="rounded px-1.5 py-0.5 font-semibold"
                            style={{
                              backgroundColor: "var(--reader-accent, #D99B52)",
                              color: "var(--reader-on-accent, #FFFFFF)",
                            }}
                          >
                            Ch.{prog.chapterIndex}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Editorial Typography Metadata (No boxy card wrapper) */}
                  <div className="px-0.5 pt-2.5">
                    <h3 className="font-reader-literata line-clamp-2 text-[15px] font-semibold leading-snug tracking-[-0.01em]">
                      {novel.title}
                    </h3>
                    <p
                      className="mt-1 line-clamp-1 text-xs"
                      style={{ color: "var(--reader-muted, #848B98)" }}
                    >
                      {novel.author}
                    </p>
                    {novel.genres.length > 0 && (
                      <p
                        className="mt-0.5 line-clamp-1 text-[11px] opacity-75"
                        style={{ color: "var(--reader-muted, #848B98)" }}
                      >
                        {novel.genres.slice(0, 2).join(" · ")}
                      </p>
                    )}
                  </div>
                </>
              );

              return (
                <article
                  key={novel.id}
                  className="cv-novel-card group relative flex flex-col"
                >
                  {selectMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelectNovel(novel.id)}
                      className="block flex-1 text-left"
                    >
                      {bookVisual}
                    </button>
                  ) : (
                    <Link
                      href={targetHref}
                      transitionTypes={["nav-forward"]}
                      className="block flex-1"
                    >
                      {bookVisual}
                    </Link>
                  )}

                  {/* Top-Right Action on Cover: Select Circle or Manage Button */}
                  {selectMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelectNovel(novel.id)}
                      aria-label={`Chọn ${novel.title}`}
                      className="absolute top-2 right-2 rounded-full bg-black/75 p-1.5 transition-transform active:scale-95"
                      style={{ color: isSelected ? "#F87171" : "#FFFFFF" }}
                    >
                      {isSelected ? (
                        <CheckCircle2 className="h-5 w-5" />
                      ) : (
                        <Circle className="h-5 w-5 opacity-85" />
                      )}
                    </button>
                  ) : (
                    <div className="absolute top-2 right-2 flex items-center gap-1.5 transition-opacity duration-150 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                      {novel.sourceUrl && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleCheckNewChapters(novel);
                          }}
                          disabled={checkingNovelId === novel.id}
                          aria-label={`Kiểm tra chương mới cho ${novel.title}`}
                          title="Kiểm tra chương mới"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white/95 transition-all hover:bg-black/85 active:scale-95 disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`h-4 w-4 ${
                              checkingNovelId === novel.id ? "animate-spin" : ""
                            }`}
                          />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setManagingNovel(novel);
                        }}
                        aria-label={`Quản lý ${novel.title}`}
                        title="Quản lý chương, sửa bìa hoặc xóa truyện"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white/95 transition-all hover:bg-black/85 active:scale-95"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </div>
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
            backgroundColor:
              "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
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
                className="rounded-full border px-3.5 py-2 text-xs font-semibold"
                style={{ borderColor: "var(--reader-border, #2E313B)" }}
              >
                {selectedIds.size === filteredNovels.length &&
                filteredNovels.length > 0
                  ? "Bỏ chọn hết"
                  : `Chọn hết (${filteredNovels.length})`}
              </button>
              <span className="text-xs font-medium tabular-nums">
                Đã chọn <strong>{selectedIds.size}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exitSelectMode}
                className="rounded-full border px-3.5 py-2 text-xs font-semibold"
                style={{ borderColor: "var(--reader-border, #2E313B)" }}
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={() => setBatchConfirmOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Xóa ({selectedIds.size})</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (Opaque surface — zero backdrop-blur) */}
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
              <span>Studio</span>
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
            className="w-full max-w-md rounded-3xl border p-6 shadow-2xl"
            style={{
              backgroundColor:
                "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
              borderColor: "var(--reader-border, #2E313B)",
              color: "var(--reader-text, #C4C8D0)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
              <div>
                <h3 className="font-reader-literata text-lg font-semibold leading-snug">
                  Xóa {selectedNovelsList.length} bộ truyện đã chọn?
                </h3>
                <p
                  className="mt-1.5 text-xs leading-relaxed"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  Toàn bộ chương, tiến độ đọc và dấu trang của các bộ truyện sau
                  sẽ bị xóa khỏi thiết bị:
                </p>
              </div>
            </div>

            <ul
              className="mt-4 max-h-40 space-y-1.5 overflow-y-auto rounded-2xl border p-3.5 text-xs"
              style={{
                backgroundColor: "var(--reader-bg, #16171A)",
                borderColor: "var(--reader-border, #2E313B)",
              }}
            >
              {selectedNovelsList.map((n) => (
                <li
                  key={n.id}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="truncate font-semibold">{n.title}</span>
                  <span
                    className="shrink-0 tabular-nums"
                    style={{ color: "var(--reader-muted, #848B98)" }}
                  >
                    {n.chapterCount} chương
                  </span>
                </li>
              ))}
            </ul>

            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={() => setBatchConfirmOpen(false)}
                className="flex-1 rounded-full border px-4 py-2.5 text-sm font-semibold"
                style={{ borderColor: "var(--reader-border, #2E313B)" }}
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingBatch}
                onClick={() => void handleConfirmBatchDelete()}
                className="flex-1 rounded-full bg-red-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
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

      {/* Manage Single Novel Modal */}
      <CloudSyncModal
        open={cloudSyncOpen}
        onClose={() => setCloudSyncOpen(false)}
        onSynced={async (res) => {
          await loadLibrary();
          showToast(
            `Đã đồng bộ (${res.merge.progressMerged} tiến độ, ${res.merge.bookmarksAdded} dấu trang).`
          );
        }}
      />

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
          className="fixed bottom-20 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-full border px-4 py-2.5 text-xs font-medium shadow-xl sm:bottom-6"
          style={{
            backgroundColor:
              "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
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
