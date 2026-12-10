"use client";

import React, { useState } from "react";
import { X, Bookmark as BookmarkIcon, Plus, Trash2, Pencil, Check } from "lucide-react";
import type { Bookmark } from "@/types/novel";

interface BookmarkDrawerProps {
  open: boolean;
  onClose: () => void;
  bookmarks: Bookmark[];
  currentChapterTitle: string;
  currentParagraphIndex: number;
  currentParagraphText: string;
  onAddBookmark: (paragraphIndex: number, excerpt: string, note: string) => Promise<void>;
  onDeleteBookmark: (id: string) => Promise<void>;
  onUpdateBookmarkNote: (bookmark: Bookmark, newNote: string) => Promise<void>;
  onJumpToBookmark: (chapterIndex: number, paragraphIndex: number) => void;
}

export function BookmarkDrawer({
  open,
  onClose,
  bookmarks,
  currentChapterTitle,
  currentParagraphIndex,
  currentParagraphText,
  onAddBookmark,
  onDeleteBookmark,
  onUpdateBookmarkNote,
  onJumpToBookmark,
}: BookmarkDrawerProps) {
  const [noteInput, setNoteInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState("");

  if (!open) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const excerpt = currentParagraphText.slice(0, 140).trim();
      await onAddBookmark(currentParagraphIndex, excerpt, noteInput.trim());
      setNoteInput("");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (bookmark: Bookmark) => {
    await onUpdateBookmarkNote(bookmark, editingNote.trim());
    setEditingId(null);
    setEditingNote("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Dấu trang và ghi chú"
    >
      <div
        className="fixed inset-0 bg-black/60"
        onClick={onClose}
      />

      <aside
        className="overscroll-contain-sheet gpu-transition relative z-10 flex h-dvh-safe w-[88vw] max-w-md flex-col border-l shadow-2xl"
        style={{
          backgroundColor: "var(--reader-surface)",
          borderColor: "var(--reader-border)",
          color: "var(--reader-text)",
        }}
      >
        {/* Header */}
        <div
          className="safe-top flex items-center justify-between border-b px-4 pb-3.5 pt-3.5"
          style={{ borderColor: "var(--reader-border)" }}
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
              <BookmarkIcon className="h-4 w-4" />
            </span>
            <h2 className="font-reader-literata text-base font-bold tracking-tight">
              Dấu trang &amp; Ghi chú
            </h2>
            <span
              className="rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums"
              style={{
                backgroundColor:
                  "var(--reader-surface-elevated, var(--reader-bg))",
                color: "var(--reader-muted)",
              }}
            >
              {bookmarks.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng dấu trang"
            className="flex h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95"
            style={{
              backgroundColor:
                "var(--reader-surface-elevated, var(--reader-bg))",
              borderColor: "var(--reader-border)",
            }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Add current paragraph bookmark */}
        <form
          onSubmit={handleAdd}
          className="space-y-2.5 border-b p-4"
          style={{ borderColor: "var(--reader-border)" }}
        >
          <div
            className="text-xs font-medium tabular-nums"
            style={{ color: "var(--reader-muted)" }}
          >
            Lưu tại: {currentChapterTitle} · Đoạn {currentParagraphIndex + 1}
          </div>
          {currentParagraphText && (
            <p
              className="font-reader-literata line-clamp-2 rounded-xl border border-l-2 px-3 py-2 text-xs italic leading-relaxed"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
                borderLeftColor: "var(--reader-accent)",
                color: "var(--reader-muted)",
              }}
            >
              “{currentParagraphText}”
            </p>
          )}
          <textarea
            rows={2}
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Thêm ghi chú (tùy chọn)..."
            className="w-full rounded-xl border px-3 py-2 text-base outline-none placeholder:opacity-50"
            style={{
              backgroundColor: "var(--reader-bg)",
              borderColor: "var(--reader-border)",
            }}
          />
          <button
            type="submit"
            disabled={saving}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition active:scale-[0.99] disabled:opacity-60"
            style={{
              backgroundColor: "var(--reader-accent)",
              color: "var(--reader-bg)",
            }}
          >
            <Plus className="h-4 w-4" />
            {saving ? "Đang lưu..." : "Đánh dấu đoạn này"}
          </button>
        </form>

        {/* Bookmark List */}
        <div className="overscroll-contain-sheet safe-bottom flex-1 overflow-y-auto p-3.5">
          {bookmarks.length === 0 ? (
            <div
              className="py-14 text-center text-sm"
              style={{ color: "var(--reader-muted)" }}
            >
              Chưa có dấu trang nào cho truyện này.
            </div>
          ) : (
            <div className="space-y-2.5">
              {bookmarks.map((bm) => {
                const isEditing = editingId === bm.id;
                return (
                  <div
                    key={bm.id}
                    className="rounded-2xl border p-3.5 transition"
                    style={{
                      backgroundColor: "var(--reader-bg)",
                      borderColor: "var(--reader-border)",
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onJumpToBookmark(bm.chapterIndex, bm.paragraphIndex);
                          onClose();
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div
                          className="text-xs font-semibold tabular-nums"
                          style={{ color: "var(--reader-accent)" }}
                        >
                          Chương {bm.chapterIndex} · Đoạn {bm.paragraphIndex + 1}
                        </div>
                        <div className="font-reader-literata mt-0.5 truncate text-sm font-semibold">
                          {bm.chapterTitle}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(bm.id);
                            setEditingNote(bm.note);
                          }}
                          aria-label="Sửa ghi chú"
                          className="flex h-8 w-8 items-center justify-center rounded-lg opacity-70 hover:opacity-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteBookmark(bm.id)}
                          aria-label="Xóa dấu trang"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-red-400 opacity-80 hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {bm.excerpt && (
                      <p
                        className="mt-2 line-clamp-2 text-xs leading-relaxed"
                        style={{ color: "var(--reader-muted)" }}
                      >
                        “{bm.excerpt}”
                      </p>
                    )}

                    {isEditing ? (
                      <div className="mt-2.5 flex gap-2">
                        <input
                          type="text"
                          value={editingNote}
                          onChange={(e) => setEditingNote(e.target.value)}
                          placeholder="Nhập ghi chú..."
                          className="flex-1 rounded-xl border px-3 py-1.5 text-base outline-none"
                          style={{
                            backgroundColor:
                              "var(--reader-surface-elevated, var(--reader-surface))",
                            borderColor: "var(--reader-border)",
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(bm)}
                          className="flex h-10 w-10 items-center justify-center rounded-xl"
                          style={{
                            backgroundColor: "var(--reader-accent)",
                            color: "var(--reader-bg)",
                          }}
                          aria-label="Lưu ghi chú"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      bm.note && (
                        <div
                          className="mt-2 rounded-xl border px-3 py-2 text-xs leading-relaxed"
                          style={{
                            backgroundColor:
                              "var(--reader-surface-elevated, var(--reader-surface))",
                            borderColor: "var(--reader-border)",
                          }}
                        >
                          {bm.note}
                        </div>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
