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
        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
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
          className="safe-top flex items-center justify-between border-b px-4 pb-3 pt-3"
          style={{ borderColor: "var(--reader-border)" }}
        >
          <div className="flex items-center gap-2 font-semibold">
            <BookmarkIcon className="h-4 w-4" style={{ color: "var(--reader-accent)" }} />
            <span>Dấu trang & Ghi chú ({bookmarks.length})</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng dấu trang"
            className="flex h-9 w-9 items-center justify-center rounded-xl transition hover:opacity-80"
            style={{ backgroundColor: "var(--reader-bg)" }}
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
          <div className="text-xs font-medium" style={{ color: "var(--reader-muted)" }}>
            Lưu tại: {currentChapterTitle} · Đoạn {currentParagraphIndex + 1}
          </div>
          {currentParagraphText && (
            <p
              className="line-clamp-2 rounded-xl border px-3 py-2 text-xs italic"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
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
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white transition active:scale-[0.99] disabled:opacity-60"
            style={{ backgroundColor: "var(--reader-accent)" }}
          >
            <Plus className="h-4 w-4" />
            {saving ? "Đang lưu..." : "Đánh dấu đoạn này"}
          </button>
        </form>

        {/* Bookmark List */}
        <div className="overscroll-contain-sheet safe-bottom flex-1 overflow-y-auto p-3">
          {bookmarks.length === 0 ? (
            <div className="py-12 text-center text-sm opacity-60">
              Chưa có dấu trang nào cho truyện này.
            </div>
          ) : (
            <div className="space-y-2.5">
              {bookmarks.map((bm) => {
                const isEditing = editingId === bm.id;
                return (
                  <div
                    key={bm.id}
                    className="rounded-2xl border p-3 transition"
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
                          className="text-xs font-semibold"
                          style={{ color: "var(--reader-accent)" }}
                        >
                          Chương {bm.chapterIndex} · Đoạn {bm.paragraphIndex + 1}
                        </div>
                        <div className="truncate text-sm font-medium">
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
                        className="mt-1.5 line-clamp-2 text-xs"
                        style={{ color: "var(--reader-muted)" }}
                      >
                        “{bm.excerpt}”
                      </p>
                    )}

                    {isEditing ? (
                      <div className="mt-2 flex gap-2">
                        <input
                          type="text"
                          value={editingNote}
                          onChange={(e) => setEditingNote(e.target.value)}
                          placeholder="Nhập ghi chú..."
                          className="flex-1 rounded-lg border px-2.5 py-1.5 text-base outline-none"
                          style={{
                            backgroundColor: "var(--reader-surface)",
                            borderColor: "var(--reader-border)",
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(bm)}
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-white"
                          style={{ backgroundColor: "var(--reader-accent)" }}
                          aria-label="Lưu ghi chú"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      bm.note && (
                        <div
                          className="mt-2 rounded-lg px-2.5 py-1.5 text-xs"
                          style={{ backgroundColor: "var(--reader-surface)" }}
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
