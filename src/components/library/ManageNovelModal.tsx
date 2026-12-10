"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpen,
  BookPlus,
  CheckSquare,
  ImagePlus,
  List,
  Loader2,
  Pencil,
  Save,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  COVER_PALETTES,
  buildGeneratedCoverSvg,
  processUploadedCoverImage,
} from "@/lib/db/coverGenerator";
import {
  deleteChapters,
  deleteNovel,
  getBookmarks,
  getChaptersByNovel,
  updateNovelMetadata,
} from "@/lib/db/database";
import type { Chapter, Novel } from "@/types/novel";

interface ManageNovelModalProps {
  novel: Novel | null;
  onClose: () => void;
  onRequestAddChapters: (novelId: string) => void;
  onChanged: (message: string) => Promise<void> | void;
}

export default function ManageNovelModal({
  novel,
  onClose,
  onRequestAddChapters,
  onChanged,
}: ManageNovelModalProps) {
  if (!novel) return null;
  return (
    <ManageNovelDialog
      key={novel.id}
      novel={novel}
      onClose={onClose}
      onRequestAddChapters={onRequestAddChapters}
      onChanged={onChanged}
    />
  );
}

function ManageNovelDialog({
  novel,
  onClose,
  onRequestAddChapters,
  onChanged,
}: {
  novel: Novel;
  onClose: () => void;
  onRequestAddChapters: (novelId: string) => void;
  onChanged: (message: string) => Promise<void> | void;
}) {
  const [activeTab, setActiveTab] = useState<"chapters" | "info" | "danger">(
    "chapters"
  );
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [bookmarkCount, setBookmarkCount] = useState(0);
  const [loadingChapters, setLoadingChapters] = useState(true);
  const [selectedChapterIndices, setSelectedChapterIndices] = useState<
    Set<number>
  >(new Set());
  const [deletingChapters, setDeletingChapters] = useState(false);

  // Metadata edit state initialized directly from novel
  const [title, setTitle] = useState(novel.title);
  const [author, setAuthor] = useState(novel.author);
  const [genres, setGenres] = useState(novel.genres.join(", "));
  const [description, setDescription] = useState(novel.description);
  const [status, setStatus] = useState<"ongoing" | "completed">(novel.status);
  const [coverUrl, setCoverUrl] = useState(novel.coverUrl);
  const [coverAccent, setCoverAccent] = useState(novel.coverAccent);
  const [savingMeta, setSavingMeta] = useState(false);

  // Delete confirmation state
  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false);
  const [deletingNovel, setDeletingNovel] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [chs, bms] = await Promise.all([
          getChaptersByNovel(novel.id),
          getBookmarks(novel.id),
        ]);
        if (cancelled) return;
        setChapters(chs);
        setBookmarkCount(bms.length);
      } finally {
        if (!cancelled) setLoadingChapters(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [novel.id]);

  const toggleChapter = (index: number) => {
    setSelectedChapterIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  const toggleAllChapters = () => {
    if (selectedChapterIndices.size === chapters.length) {
      setSelectedChapterIndices(new Set());
    } else {
      setSelectedChapterIndices(new Set(chapters.map((c) => c.index)));
    }
  };

  const handleDeleteSelectedChapters = async (indices?: number[]) => {
    const targets = indices ?? Array.from(selectedChapterIndices);
    if (targets.length === 0) return;

    setDeletingChapters(true);
    setErrorMsg(null);
    try {
      const removed = await deleteChapters(novel.id, targets);
      const updatedChapters = await getChaptersByNovel(novel.id);
      setChapters(updatedChapters);
      setSelectedChapterIndices(new Set());
      await onChanged(`Đã xóa ${removed} chương và đánh số lại mục lục.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể xóa chương đã chọn."
      );
    } finally {
      setDeletingChapters(false);
    }
  };

  const handleSaveMetadata = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg("Tên truyện không được để trống.");
      return;
    }
    setSavingMeta(true);
    setErrorMsg(null);
    try {
      const genreList = genres
        .split(",")
        .map((g) => g.trim())
        .filter(Boolean);
      await updateNovelMetadata(novel.id, {
        title: cleanTitle,
        author: author.trim() || "Chưa rõ",
        genres: genreList.length > 0 ? genreList : ["Tiên Hiệp"],
        description: description.trim() || "Chưa có mô tả.",
        status,
        coverUrl,
        coverAccent,
      });
      await onChanged(`Đã cập nhật thông tin "${cleanTitle}".`);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể lưu thông tin truyện."
      );
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDeleteThisNovel = async () => {
    setDeletingNovel(true);
    setErrorMsg(null);
    try {
      await deleteNovel(novel.id);
      await onChanged(`Đã xóa truyện "${novel.title}".`);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể xóa truyện."
      );
    } finally {
      setDeletingNovel(false);
    }
  };

  const handleCoverUpload = async (file: File) => {
    try {
      const dataUrl = await processUploadedCoverImage(file);
      setCoverUrl(dataUrl);
    } catch {
      setErrorMsg("Không thể xử lý ảnh bìa.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Quản lý truyện ${novel.title}`}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border shadow-2xl sm:rounded-3xl"
        style={{
          backgroundColor: "var(--reader-surface, #1F2127)",
          borderColor: "var(--reader-border, #2E313B)",
          color: "var(--reader-text, #C4C8D0)",
          overscrollBehavior: "contain",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: "var(--reader-border, #2E313B)" }}
        >
          <div className="flex min-w-0 items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={coverUrl || novel.coverUrl}
              alt={novel.title}
              className="h-12 w-9 shrink-0 rounded-lg object-cover shadow-sm"
            />
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold">{novel.title}</h2>
              <p
                className="truncate text-xs"
                style={{ color: "var(--reader-muted, #848B98)" }}
              >
                {novel.author} · {chapters.length} chương
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
            style={{
              backgroundColor: "var(--reader-bg, #16171A)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          className="grid grid-cols-3 gap-1 border-b px-4 py-2"
          style={{ borderColor: "var(--reader-border, #2E313B)" }}
        >
          <button
            type="button"
            onClick={() => setActiveTab("chapters")}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor:
                activeTab === "chapters"
                  ? "var(--reader-accent, #D99B52)"
                  : "transparent",
              color: activeTab === "chapters" ? "#FFFFFF" : "inherit",
            }}
          >
            <List className="h-3.5 w-3.5" />
            <span>Chương ({chapters.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("info")}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor:
                activeTab === "info"
                  ? "var(--reader-accent, #D99B52)"
                  : "transparent",
              color: activeTab === "info" ? "#FFFFFF" : "inherit",
            }}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Sửa thông tin</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("danger")}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor:
                activeTab === "danger" ? "#DC2626" : "transparent",
              color: activeTab === "danger" ? "#FFFFFF" : "#F87171",
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Xóa truyện</span>
          </button>
        </div>

        {/* Body */}
        <div
          className="flex-1 space-y-4 overflow-y-auto px-5 py-4"
          style={{
            overscrollBehavior: "contain",
            paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))",
          }}
        >
          {errorMsg && (
            <div className="rounded-xl border border-red-500/60 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-400">
              {errorMsg}
            </div>
          )}

          {activeTab === "chapters" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const id = novel.id;
                    onClose();
                    onRequestAddChapters(id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-white"
                  style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                >
                  <BookPlus className="h-4 w-4" />
                  <span>Thêm chương mới</span>
                </button>

                {chapters.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleAllChapters}
                      className="rounded-xl border px-2.5 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--reader-border, #2E313B)" }}
                    >
                      {selectedChapterIndices.size === chapters.length
                        ? "Bỏ chọn hết"
                        : "Chọn tất cả"}
                    </button>
                    {selectedChapterIndices.size > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteSelectedChapters()}
                        disabled={deletingChapters}
                        className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                      >
                        {deletingChapters ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        <span>Xóa ({selectedChapterIndices.size})</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {loadingChapters ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin opacity-60" />
                </div>
              ) : chapters.length === 0 ? (
                <div
                  className="rounded-2xl border p-6 text-center text-xs"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                    color: "var(--reader-muted, #848B98)",
                  }}
                >
                  Truyện này hiện chưa có chương nào. Hãy bấm &ldquo;Thêm chương mới&rdquo;.
                </div>
              ) : (
                <div
                  className="divide-y overflow-hidden rounded-2xl border"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  {chapters.map((ch) => {
                    const checked = selectedChapterIndices.has(ch.index);
                    return (
                      <div
                        key={ch.id}
                        className="flex items-center gap-2.5 px-3 py-2.5"
                        style={{
                          borderColor: "var(--reader-border, #2E313B)",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => toggleChapter(ch.index)}
                          aria-label={`Chọn ${ch.title}`}
                          className="shrink-0 p-1"
                          style={{
                            color: checked
                              ? "var(--reader-accent, #D99B52)"
                              : "var(--reader-muted, #848B98)",
                          }}
                        >
                          {checked ? (
                            <CheckSquare className="h-4 w-4" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>
                        <Link
                          href={`/read/${novel.id}/${ch.index}`}
                          onClick={onClose}
                          className="min-w-0 flex-1"
                        >
                          <div className="truncate text-sm font-medium">
                            {ch.title}
                          </div>
                          <div
                            className="text-[11px]"
                            style={{ color: "var(--reader-muted, #848B98)" }}
                          >
                            Chương {ch.index} · {ch.wordCount} từ
                          </div>
                        </Link>
                        <Link
                          href={`/read/${novel.id}/${ch.index}`}
                          onClick={onClose}
                          title="Đọc chương này"
                          className="rounded-lg p-1.5 opacity-75 hover:opacity-100"
                        >
                          <BookOpen className="h-4 w-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            void handleDeleteSelectedChapters([ch.index])
                          }
                          disabled={deletingChapters}
                          title="Xóa chương này"
                          className="rounded-lg p-1.5 text-red-400/80 transition-colors hover:bg-red-500/15 hover:text-red-400 disabled:opacity-40"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "info" && (
            <div className="space-y-3.5">
              {/* Cover editor */}
              <div
                className="flex items-center gap-3.5 rounded-2xl border p-3"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={coverUrl}
                  alt={title}
                  className="h-24 w-17 shrink-0 rounded-lg object-cover shadow"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="text-xs font-semibold">Đổi ảnh bìa</div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {COVER_PALETTES.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        title={p.label}
                        onClick={() => {
                          const gen = buildGeneratedCoverSvg(
                            title || novel.title,
                            author || novel.author,
                            p.id
                          );
                          setCoverUrl(gen.coverUrl);
                          setCoverAccent(gen.coverAccent);
                        }}
                        className="h-6 w-6 rounded-full border"
                        style={{
                          background: `linear-gradient(135deg, ${p.from}, ${p.via})`,
                          borderColor: p.accent,
                        }}
                      />
                    ))}
                    <label
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium"
                      style={{ borderColor: "var(--reader-border, #2E313B)" }}
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>Tải ảnh</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f) void handleCoverUpload(f);
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Tên truyện
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-xl border px-3 py-2 text-base outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Tác giả
                  </label>
                  <input
                    type="text"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    className="w-full rounded-xl border px-3 py-2 text-base outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Thể loại
                  </label>
                  <input
                    type="text"
                    value={genres}
                    onChange={(e) => setGenres(e.target.value)}
                    className="w-full rounded-xl border px-3 py-2 text-base outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Trạng thái
                  </label>
                  <select
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as "ongoing" | "completed")
                    }
                    className="w-full rounded-xl border px-3 py-2.5 text-base outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  >
                    <option value="ongoing">Đang ra</option>
                    <option value="completed">Hoàn thành</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Mô tả</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border px-3 py-2 text-base outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                    color: "var(--reader-text, #C4C8D0)",
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => void handleSaveMetadata()}
                disabled={savingMeta}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
              >
                {savingMeta ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                <span>Lưu thay đổi</span>
              </button>
            </div>
          )}

          {activeTab === "danger" && (
            <div
              className="space-y-4 rounded-2xl border border-red-500/40 p-5"
              style={{ backgroundColor: "var(--reader-bg, #16171A)" }}
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
                <div>
                  <h3 className="text-sm font-bold text-red-400">
                    Xóa bộ truyện &ldquo;{novel.title}&rdquo;?
                  </h3>
                  <p
                    className="mt-1 text-xs leading-relaxed"
                    style={{ color: "var(--reader-muted, #848B98)" }}
                  >
                    Hành động này sẽ xóa toàn bộ{" "}
                    <strong>{chapters.length} chương</strong>, tiến độ đọc và{" "}
                    <strong>{bookmarkCount} dấu trang</strong> của truyện khỏi bộ nhớ thiết bị.
                    {novel.isSeeded
                      ? " (Bạn vẫn có thể khôi phục lại 3 truyện mẫu bất cứ lúc nào từ Tủ truyện.)"
                      : ""}
                  </p>
                </div>
              </div>

              {!confirmDeleteStep ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteStep(true)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/60 bg-red-500/10 px-4 py-2.5 text-sm font-bold text-red-400 transition-colors hover:bg-red-500/20"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Xóa truyện này</span>
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteStep(false)}
                    className="flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold"
                    style={{ borderColor: "var(--reader-border, #2E313B)" }}
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteThisNovel()}
                    disabled={deletingNovel}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {deletingNovel ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                    <span>Xác nhận xóa</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
