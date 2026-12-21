"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpen,
  BookPlus,
  Check,
  CheckSquare,
  Edit3,
  ImagePlus,
  List,
  Loader2,
  Pencil,
  Save,
  Search,
  Sparkles,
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
  cleanNovelChapters,
  deleteChapters,
  deleteNovel,
  getBookmarks,
  getChaptersByNovel,
  renameChapter,
  updateNovelMetadata,
} from "@/lib/db/database";
import { stripDuplicateChapterTitle } from "@/lib/db/importer";
import {
  isChapterImageMarker,
  stripChapterImageMarkers,
} from "@/lib/reading/chapterImages";
import type { Chapter, Novel } from "@/types/novel";

const CHAPTER_HEADING_REGEX =
  /^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+(?:\s*[:：.\-–—·]\s*.*)?$/i;

const NON_CHAPTER_HEADING_REGEX =
  /^(?:mục\s*lục|table\s*of\s*contents|contents|bìa(?:\s*sách|\s*truyện)?|trang\s*bìa|cover(?:\s*page)?|title\s*page|thông\s*tin(?:\s*(?:truyện|sách|ebook|tác\s*phẩm))?|book\s*info(?:rmation)?|giới\s*thiệu(?:\s*(?:truyện|sách|tác\s*phẩm|tác\s*giả))?|văn\s*án|tóm\s*tắt(?:\s*(?:truyện|nội\s*dung))?|synopsis|summary|lời\s*(?:mở\s*đầu|nói\s*đầu|tựa|tác\s*giả|dịch\s*giả|người\s*dịch|kết|cảm\s*ơn)|bản\s*quyền|copyright(?:\s*(?:page|notice))?|colophon|credits?|cảm\s*ơn|acknowledgm?ents?|dedication|preface|foreword|introduction|about(?:\s*(?:the\s*)?(?:book|author))?|ghi\s*chú|chú\s*thích|lưu\s*ý|hết|kết\s*thúc|toàn\s*văn\s*hoàn|the\s*end)$/i;

const TOC_ENTRY_LINE_REGEX =
  /^(?:(?:quyển|tập|phần|bộ)\s*(?:thứ\s*)?(?:\d+|[IVXLCDM]+)|(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+)(?:\s*[:：.\-–—·]|\s|$)/i;

const METADATA_LINE_REGEX =
  /^(?:tác\s*giả|thể\s*loại|nguồn|ebook|convert|converter|dịch\s*giả|nhóm\s*dịch|biên\s*tập|trạng\s*thái|tình\s*trạng|số\s*chương|thực\s*hiện|tên\s*truyện|tác\s*phẩm|bản\s*quyền|nhà\s*xuất\s*bản|nxb|ngày\s*(?:tạo|cập\s*nhật|đăng)|editor|beta|uploader|poster|copyright|author|genre|source|status|publisher|translator|title)\s*[:：\-–—]/i;

const VOLUME_DIVIDER_REGEX =
  /^(?:quyển|tập|phần|bộ|volume|vol\.?|book|part)\s*(?:thứ\s*)?(?:\d+|[IVXLCDM]+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)(?:\s*[:：.\-–—·]\s*.*)?$/i;

const MIN_EPUB_CHAPTER_WORDS = 25;

function cleanHeadingForMatch(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/^[\s\-–—·•*_=~#【】[\]()「」『』<>:：]+/, "")
    .replace(/[\s\-–—·•*_=~#【】[\]()「」『』<>:：]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function countWordsInLines(lines: string[]): number {
  return lines
    .join(" ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

interface JunkChapterMatch {
  chapter: Chapter;
  reason: string;
}

function detectEpubJunkChapters(chapters: Chapter[]): {
  junk: JunkChapterMatch[];
  duplicateTitleCount: number;
} {
  const junk: JunkChapterMatch[] = [];
  let duplicateTitleCount = 0;

  for (const ch of chapters) {
    const paragraphs = stripChapterImageMarkers(ch.paragraphs);
    const words = ch.wordCount || countWordsInLines(paragraphs);
    const hasExplicitChapter = CHAPTER_HEADING_REGEX.test(ch.title.trim());
    const cleanedTitle = cleanHeadingForMatch(ch.title);
    const firstPara = paragraphs[0]?.trim() ?? "";

    let reason: string | null = null;

    if (paragraphs.length === 0 || words === 0) {
      reason = "Chương trống";
    } else if (
      !hasExplicitChapter &&
      (NON_CHAPTER_HEADING_REGEX.test(cleanedTitle) ||
        (firstPara.length <= 60 &&
          NON_CHAPTER_HEADING_REGEX.test(cleanHeadingForMatch(firstPara))))
    ) {
      reason = "Trang mở đầu / mục lục / bản quyền";
    } else if (words < MIN_EPUB_CHAPTER_WORDS) {
      reason = `Quá ngắn (${words} từ < 25)`;
    } else if (paragraphs.length >= 3) {
      let tocEntries = 0;
      let narrativeLines = 0;
      for (const line of paragraphs) {
        if (line.length <= 120 && TOC_ENTRY_LINE_REGEX.test(line.trim())) {
          tocEntries += 1;
        } else if (countWordsInLines([line]) >= 18) {
          narrativeLines += 1;
        }
      }
      const ratio = tocEntries / paragraphs.length;
      if (
        (tocEntries >= 2 && ratio >= 0.5 && narrativeLines === 0) ||
        (tocEntries >= 4 && ratio >= 0.5)
      ) {
        reason = "Danh sách chỉ mục (Mục lục)";
      }
    }

    if (!reason) {
      let metaLines = 0;
      const nonMeta: string[] = [];
      for (const line of paragraphs) {
        if (METADATA_LINE_REGEX.test(line.trim())) {
          metaLines += 1;
        } else {
          nonMeta.push(line);
        }
      }
      if (metaLines > 0) {
        const proseWords = countWordsInLines(nonMeta);
        if (
          (metaLines >= 2 &&
            (proseWords < 40 || metaLines >= paragraphs.length * 0.45)) ||
          proseWords < MIN_EPUB_CHAPTER_WORDS
        ) {
          reason = "Trang thông tin / metadata";
        }
      }
    }

    if (
      !reason &&
      !hasExplicitChapter &&
      VOLUME_DIVIDER_REGEX.test(ch.title.trim())
    ) {
      const remainder = stripChapterImageMarkers(
        stripDuplicateChapterTitle(ch.title, ch.paragraphs)
      );
      if (countWordsInLines(remainder) < 40) {
        reason = "Trang phân cách quyển/phần";
      }
    }

    if (reason) {
      junk.push({ chapter: ch, reason });
    } else {
      const stripped = stripDuplicateChapterTitle(ch.title, ch.paragraphs);
      if (
        stripChapterImageMarkers(stripped).length > 0 &&
        stripped.length < ch.paragraphs.length
      ) {
        duplicateTitleCount += 1;
      }
    }
  }

  return { junk, duplicateTitleCount };
}

function stripDiacritics(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

function findMatchRange(
  text: string,
  query: string
): { start: number; end: number } | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const directIdx = lowerText.indexOf(lowerQuery);
  if (directIdx !== -1) {
    return { start: directIdx, end: directIdx + lowerQuery.length };
  }

  // Fallback: diacritic-insensitive search with character-index mapping
  const foldQuery = stripDiacritics(trimmed);
  if (!foldQuery) return null;
  let folded = "";
  const indexMap: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const piece = stripDiacritics(text[i]);
    for (let j = 0; j < piece.length; j += 1) {
      folded += piece[j];
      indexMap.push(i);
    }
  }
  const foldIdx = folded.indexOf(foldQuery);
  if (foldIdx === -1) return null;
  const start = indexMap[foldIdx];
  const end = indexMap[foldIdx + foldQuery.length - 1] + 1;
  return { start, end };
}

function renderHighlightedSnippet(
  paragraph: string,
  query: string
): ReactNode {
  const range = findMatchRange(paragraph, query);
  if (!range) return paragraph.slice(0, 140);

  const contextBefore = 45;
  const contextAfter = 85;
  const sliceStart = Math.max(0, range.start - contextBefore);
  const sliceEnd = Math.min(paragraph.length, range.end + contextAfter);
  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < paragraph.length ? "…" : "";

  const before = paragraph.slice(sliceStart, range.start);
  const match = paragraph.slice(range.start, range.end);
  const after = paragraph.slice(range.end, sliceEnd);

  return (
    <>
      {prefix}
      {before}
      <mark
        className="rounded px-0.5 font-semibold"
        style={{
          backgroundColor:
            "color-mix(in srgb, var(--reader-accent, #D99B52) 32%, transparent)",
          color: "inherit",
        }}
      >
        {match}
      </mark>
      {after}
      {suffix}
    </>
  );
}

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

  // In-novel search state
  const [searchMode, setSearchMode] = useState<"title" | "content">("title");
  const [searchQuery, setSearchQuery] = useState("");

  // Inline chapter rename state
  const [editingChapterIndex, setEditingChapterIndex] = useState<number | null>(
    null
  );
  const [editingChapterTitle, setEditingChapterTitle] = useState("");
  const [renamingChapter, setRenamingChapter] = useState(false);

  // Retroactive EPUB junk cleaner state
  const [showCleanerPreview, setShowCleanerPreview] = useState(false);
  const [cleaningEpub, setCleaningEpub] = useState(false);
  const [cleanNotice, setCleanNotice] = useState<string | null>(null);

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
    setCleanNotice(null);
    try {
      const removed = await deleteChapters(novel.id, targets);
      const updatedChapters = await getChaptersByNovel(novel.id);
      setChapters(updatedChapters);
      setSelectedChapterIndices(new Set());
      setEditingChapterIndex(null);
      await onChanged(`Đã xóa ${removed} chương và đánh số lại mục lục.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể xóa chương đã chọn."
      );
    } finally {
      setDeletingChapters(false);
    }
  };

  const startRenameChapter = (ch: Chapter) => {
    setEditingChapterIndex(ch.index);
    setEditingChapterTitle(ch.title);
    setErrorMsg(null);
  };

  const cancelRenameChapter = () => {
    setEditingChapterIndex(null);
    setEditingChapterTitle("");
  };

  const handleSaveChapterRename = async (chapterIndex: number) => {
    const trimmed = editingChapterTitle.trim();
    if (!trimmed) {
      setErrorMsg("Tiêu đề chương không được để trống.");
      return;
    }

    setRenamingChapter(true);
    setErrorMsg(null);
    try {
      await renameChapter(novel.id, chapterIndex, trimmed);
      setChapters((prev) =>
        prev.map((ch) =>
          ch.index === chapterIndex ? { ...ch, title: trimmed } : ch
        )
      );
      setEditingChapterIndex(null);
      setEditingChapterTitle("");
      await onChanged(`Đã đổi tên chương ${chapterIndex} thành "${trimmed}".`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể đổi tên chương."
      );
    } finally {
      setRenamingChapter(false);
    }
  };

  const epubScan = useMemo(() => detectEpubJunkChapters(chapters), [chapters]);

  const handleRunEpubCleaner = async () => {
    const junkIndices = epubScan.junk.map((item) => item.chapter.index);
    if (junkIndices.length === 0 && epubScan.duplicateTitleCount === 0) {
      setCleanNotice("Truyện đã sạch, không có chương rác hoặc tiêu đề lặp.");
      return;
    }

    setCleaningEpub(true);
    setErrorMsg(null);
    setCleanNotice(null);
    try {
      const res = await cleanNovelChapters(novel.id, junkIndices, true);
      const updatedChapters = await getChaptersByNovel(novel.id);
      setChapters(updatedChapters);
      setSelectedChapterIndices(new Set());
      setEditingChapterIndex(null);
      const summaryParts: string[] = [];
      if (res.deleted > 0) summaryParts.push(`đã xóa ${res.deleted} chương rác`);
      if (res.cleanedTitles > 0) {
        summaryParts.push(`lọc tiêu đề lặp ở ${res.cleanedTitles} chương`);
      }
      const message =
        summaryParts.length > 0
          ? `Dọn EPUB hoàn tất: ${summaryParts.join(", ")}.`
          : "Không có thay đổi nào cần áp dụng.";
      setCleanNotice(message);
      setShowCleanerPreview(false);
      await onChanged(message);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể dọn chương rác EPUB."
      );
    } finally {
      setCleaningEpub(false);
    }
  };

  const trimmedQuery = searchQuery.trim();

  const filteredChaptersByTitle = useMemo(() => {
    if (searchMode !== "title" || !trimmedQuery) return chapters;
    return chapters.filter((ch) => {
      const hay = `${ch.title} chương ${ch.index}`;
      return findMatchRange(hay, trimmedQuery) !== null;
    });
  }, [chapters, searchMode, trimmedQuery]);

  const contentSearchResults = useMemo(() => {
    if (searchMode !== "content" || !trimmedQuery) return [];
    const results: Array<{
      chapter: Chapter;
      snippetParagraph: string;
      matchCount: number;
    }> = [];

    for (const ch of chapters) {
      let firstMatchPara: string | null = null;
      let matchCount = 0;
      for (const para of ch.paragraphs) {
        if (isChapterImageMarker(para)) continue;
        if (findMatchRange(para, trimmedQuery) !== null) {
          if (firstMatchPara === null) firstMatchPara = para;
          matchCount += 1;
        }
      }
      if (firstMatchPara !== null) {
        results.push({
          chapter: ch,
          snippetParagraph: firstMatchPara,
          matchCount,
        });
        if (results.length >= 80) break;
      }
    }
    return results;
  }, [chapters, searchMode, trimmedQuery]);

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
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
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
          className="flex items-center justify-between gap-3 border-b px-5 py-4 sm:px-6"
          style={{ borderColor: "var(--reader-border, #2E313B)" }}
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="book-cover-frame relative aspect-[2/3] w-10 shrink-0 overflow-hidden rounded-r-md rounded-l-[2px] shadow-md">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={coverUrl || novel.coverUrl}
                alt={novel.title}
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <h2 className="font-reader-literata truncate text-lg font-semibold leading-tight tracking-[-0.01em]">
                {novel.title}
              </h2>
              <p
                className="mt-0.5 truncate text-xs tabular-nums"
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
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-opacity hover:opacity-80"
            style={{
              backgroundColor:
                "var(--reader-surface-elevated, var(--reader-bg, #16171A))",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          className="border-b px-5 py-2.5 sm:px-6"
          style={{ borderColor: "var(--reader-border, #2E313B)" }}
        >
          <div
            className="grid grid-cols-3 gap-1 rounded-2xl border p-1"
            style={{
              backgroundColor: "var(--reader-bg, #16171A)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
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
        </div>

        {/* Body */}
        <div
          className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6"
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
            <div className="space-y-3.5">
              {/* Primary Actions Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const id = novel.id;
                      onClose();
                      onRequestAddChapters(id);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-white"
                    style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                  >
                    <BookPlus className="h-4 w-4" />
                    <span>Thêm chương mới</span>
                  </button>

                  {chapters.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowCleanerPreview((prev) => !prev);
                        setCleanNotice(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor: showCleanerPreview
                          ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 15%, transparent))"
                          : "var(--reader-bg, #16171A)",
                        borderColor:
                          epubScan.junk.length > 0 ||
                          epubScan.duplicateTitleCount > 0
                            ? "var(--reader-accent, #D99B52)"
                            : "var(--reader-border, #2E313B)",
                      }}
                    >
                      <Sparkles
                        className="h-3.5 w-3.5"
                        style={{ color: "var(--reader-accent, #D99B52)" }}
                      />
                      <span>Dọn chương rác EPUB</span>
                      {(epubScan.junk.length > 0 ||
                        epubScan.duplicateTitleCount > 0) && (
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums"
                          style={{
                            backgroundColor: "var(--reader-accent, #D99B52)",
                          }}
                        >
                          {epubScan.junk.length + epubScan.duplicateTitleCount}
                        </span>
                      )}
                    </button>
                  )}
                </div>

                {chapters.length > 0 && searchMode === "title" && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleAllChapters}
                      className="rounded-full border px-3 py-1.5 text-xs font-medium"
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
                        className="inline-flex items-center gap-1 rounded-full bg-red-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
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

              {/* Clean Notice */}
              {cleanNotice && (
                <div
                  className="rounded-xl border px-3.5 py-2.5 text-xs font-medium"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-bg, #16171A))",
                    borderColor: "var(--reader-accent, #D99B52)",
                  }}
                >
                  {cleanNotice}
                </div>
              )}

              {/* Retroactive EPUB Junk Cleaner Preview */}
              {showCleanerPreview && !loadingChapters && (
                <div
                  className="space-y-3 rounded-2xl border p-4"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-bg, #16171A))",
                    borderColor: "var(--reader-accent, #D99B52)",
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="font-reader-literata text-sm font-semibold">
                        Kết quả quét chương rác EPUB
                      </div>
                      <p
                        className="text-xs leading-relaxed"
                        style={{ color: "var(--reader-muted, #848B98)" }}
                      >
                        Phát hiện{" "}
                        <strong
                          style={{ color: "var(--reader-text, #C4C8D0)" }}
                        >
                          {epubScan.junk.length} chương rác
                        </strong>{" "}
                        (Mục lục, Giới thiệu, Bản quyền, &lt;25 từ, danh sách
                        chỉ mục)
                        {epubScan.duplicateTitleCount > 0 ? (
                          <>
                            {" "}
                            và{" "}
                            <strong
                              style={{ color: "var(--reader-text, #C4C8D0)" }}
                            >
                              {epubScan.duplicateTitleCount} chương
                            </strong>{" "}
                            bị lặp tiêu đề ở đầu đoạn.
                          </>
                        ) : (
                          "."
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowCleanerPreview(false)}
                      aria-label="Đóng xem trước dọn EPUB"
                      className="rounded-lg p-1 opacity-70 hover:opacity-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {epubScan.junk.length > 0 && (
                    <div
                      className="max-h-36 space-y-1 overflow-y-auto rounded-xl border p-2.5 text-xs"
                      style={{
                        backgroundColor: "var(--reader-bg, #16171A)",
                        borderColor: "var(--reader-border, #2E313B)",
                      }}
                    >
                      {epubScan.junk.map(({ chapter, reason }) => (
                        <div
                          key={chapter.id}
                          className="flex items-center justify-between gap-2 py-0.5"
                        >
                          <span className="truncate font-medium">
                            #{chapter.index} · {chapter.title}
                          </span>
                          <span
                            className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px]"
                            style={{
                              backgroundColor: "var(--reader-surface, #1F2127)",
                              color: "var(--reader-muted, #848B98)",
                            }}
                          >
                            {reason}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {epubScan.junk.length === 0 &&
                  epubScan.duplicateTitleCount === 0 ? (
                    <div
                      className="rounded-xl border px-3 py-2 text-xs"
                      style={{
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-muted, #848B98)",
                      }}
                    >
                      Tuyệt vời! Bộ truyện này không có chương rác EPUB hay tiêu
                      đề lặp nào.
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleRunEpubCleaner()}
                      disabled={cleaningEpub}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                      style={{
                        backgroundColor: "var(--reader-accent, #D99B52)",
                      }}
                    >
                      {cleaningEpub ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      <span>
                        Dọn sạch trong 1 chạm (
                        {epubScan.junk.length > 0
                          ? `xóa ${epubScan.junk.length} chương rác`
                          : ""}
                        {epubScan.junk.length > 0 &&
                        epubScan.duplicateTitleCount > 0
                          ? " + "
                          : ""}
                        {epubScan.duplicateTitleCount > 0
                          ? `sửa ${epubScan.duplicateTitleCount} tiêu đề lặp`
                          : ""}
                        )
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* In-Novel Search Bar (Title + Full-Text Content) */}
              {chapters.length > 0 && (
                <div
                  className="space-y-2.5 rounded-2xl border p-3.5"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSearchMode("title")}
                      className="rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor:
                          searchMode === "title"
                            ? "var(--reader-accent, #D99B52)"
                            : "transparent",
                        borderColor:
                          searchMode === "title"
                            ? "var(--reader-accent, #D99B52)"
                            : "var(--reader-border, #2E313B)",
                        color: searchMode === "title" ? "#FFFFFF" : "inherit",
                      }}
                    >
                      Tìm theo tiêu đề
                    </button>
                    <button
                      type="button"
                      onClick={() => setSearchMode("content")}
                      className="rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor:
                          searchMode === "content"
                            ? "var(--reader-accent, #D99B52)"
                            : "transparent",
                        borderColor:
                          searchMode === "content"
                            ? "var(--reader-accent, #D99B52)"
                            : "var(--reader-border, #2E313B)",
                        color: searchMode === "content" ? "#FFFFFF" : "inherit",
                      }}
                    >
                      Tìm trong nội dung
                    </button>
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 opacity-60" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={
                        searchMode === "title"
                          ? "Tìm tên chương hoặc số chương..."
                          : "Tìm nhân vật, bảo vật, câu thoại trong toàn truyện..."
                      }
                      aria-label={
                        searchMode === "title"
                          ? "Tìm theo tiêu đề chương"
                          : "Tìm trong nội dung truyện"
                      }
                      className="w-full rounded-xl border py-2 pr-9 pl-9 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor:
                          "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        aria-label="Xóa từ khóa tìm kiếm"
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 opacity-70 hover:opacity-100"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              )}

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
                  Truyện này hiện chưa có chương nào. Hãy bấm &ldquo;Thêm chương
                  mới&rdquo;.
                </div>
              ) : searchMode === "content" ? (
                !trimmedQuery ? (
                  <div
                    className="rounded-2xl border p-5 text-center text-xs"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-muted, #848B98)",
                    }}
                  >
                    Nhập từ khóa ở ô phía trên để quét toàn bộ{" "}
                    <strong>{chapters.length} chương</strong> của truyện.
                  </div>
                ) : contentSearchResults.length === 0 ? (
                  <div
                    className="rounded-2xl border p-5 text-center text-xs"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-muted, #848B98)",
                    }}
                  >
                    Không tìm thấy đoạn văn nào chứa &ldquo;{trimmedQuery}
                    &rdquo;.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div
                      className="text-xs font-medium"
                      style={{ color: "var(--reader-muted, #848B98)" }}
                    >
                      Tìm thấy trong {contentSearchResults.length} chương
                      {contentSearchResults.length >= 80
                        ? " (hiển thị 80 chương đầu tiên)"
                        : ""}
                    </div>
                    <div
                      className="divide-y overflow-hidden rounded-2xl border"
                      style={{
                        backgroundColor: "var(--reader-bg, #16171A)",
                        borderColor: "var(--reader-border, #2E313B)",
                      }}
                    >
                      {contentSearchResults.map(
                        ({ chapter: ch, snippetParagraph, matchCount }) => (
                          <div
                            key={ch.id}
                            className="space-y-1.5 px-3.5 py-3"
                            style={{
                              borderColor: "var(--reader-border, #2E313B)",
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold">
                                  {ch.title}
                                </div>
                                <div
                                  className="text-[11px] tabular-nums"
                                  style={{
                                    color: "var(--reader-muted, #848B98)",
                                  }}
                                >
                                  Chương {ch.index} · {matchCount} đoạn khớp
                                </div>
                              </div>
                              <Link
                                href={`/read/${novel.id}/${ch.index}`}
                                onClick={onClose}
                                className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold text-white"
                                style={{
                                  backgroundColor:
                                    "var(--reader-accent, #D99B52)",
                                }}
                              >
                                <BookOpen className="h-3.5 w-3.5" />
                                <span>Mở đọc</span>
                              </Link>
                            </div>
                            <p
                              className="text-xs leading-relaxed"
                              style={{
                                color: "var(--reader-muted, #848B98)",
                              }}
                            >
                              {renderHighlightedSnippet(
                                snippetParagraph,
                                trimmedQuery
                              )}
                            </p>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                )
              ) : filteredChaptersByTitle.length === 0 ? (
                <div
                  className="rounded-2xl border p-5 text-center text-xs"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                    color: "var(--reader-muted, #848B98)",
                  }}
                >
                  Không có tiêu đề chương nào khớp với &ldquo;{trimmedQuery}
                  &rdquo;.
                </div>
              ) : (
                <div
                  className="divide-y overflow-hidden rounded-2xl border"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  {filteredChaptersByTitle.map((ch) => {
                    const checked = selectedChapterIndices.has(ch.index);
                    const isEditing = editingChapterIndex === ch.index;
                    return (
                      <div
                        key={ch.id}
                        className="flex items-center gap-2 px-3 py-2.5"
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

                        {isEditing ? (
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <input
                              type="text"
                              value={editingChapterTitle}
                              onChange={(e) =>
                                setEditingChapterTitle(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void handleSaveChapterRename(ch.index);
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  cancelRenameChapter();
                                }
                              }}
                              aria-label={`Đổi tên chương ${ch.index}`}
                              autoFocus
                              className="min-w-0 flex-1 rounded-lg border px-2.5 py-1 text-base outline-none"
                              style={{
                                backgroundColor:
                                  "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                                borderColor: "var(--reader-accent, #D99B52)",
                                color: "var(--reader-text, #C4C8D0)",
                              }}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                void handleSaveChapterRename(ch.index)
                              }
                              disabled={renamingChapter}
                              title="Lưu tên chương"
                              aria-label="Lưu tên chương"
                              className="rounded-lg p-1.5 text-white disabled:opacity-50"
                              style={{
                                backgroundColor:
                                  "var(--reader-accent, #D99B52)",
                              }}
                            >
                              {renamingChapter ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Check className="h-4 w-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={cancelRenameChapter}
                              title="Hủy đổi tên"
                              aria-label="Hủy đổi tên"
                              className="rounded-lg border p-1.5 opacity-80 hover:opacity-100"
                              style={{
                                borderColor: "var(--reader-border, #2E313B)",
                              }}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <Link
                              href={`/read/${novel.id}/${ch.index}`}
                              onClick={onClose}
                              className="min-w-0 flex-1"
                            >
                              <div className="truncate text-sm font-medium">
                                {ch.title}
                              </div>
                              <div
                                className="text-[11px] tabular-nums"
                                style={{
                                  color: "var(--reader-muted, #848B98)",
                                }}
                              >
                                Chương {ch.index} · {ch.wordCount} từ
                              </div>
                            </Link>
                            <button
                              type="button"
                              onClick={() => startRenameChapter(ch)}
                              title="Đổi tên chương"
                              aria-label={`Đổi tên ${ch.title}`}
                              className="rounded-lg p-1.5 opacity-75 transition-opacity hover:opacity-100"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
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
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "info" && (
            <div className="space-y-4">
              {/* Cover editor */}
              <div
                className="flex items-center gap-4 rounded-2xl border p-3.5"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <div className="book-cover-frame relative aspect-[2/3] w-[68px] shrink-0 overflow-hidden rounded-r-lg rounded-l-[3px] shadow-md">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={coverUrl}
                    alt={title}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="text-xs font-semibold">Đổi ảnh bìa</div>
                  <div className="flex flex-wrap items-center gap-2">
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
                        className="h-6 w-6 rounded-full border transition-transform active:scale-90"
                        style={{
                          background: `linear-gradient(135deg, ${p.from}, ${p.via})`,
                          borderColor: p.accent,
                        }}
                      />
                    ))}
                    <label
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium hover:opacity-85"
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

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium">
                    Tên truyện
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium">
                    Tác giả
                  </label>
                  <input
                    type="text"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium">
                    Thể loại
                  </label>
                  <input
                    type="text"
                    value={genres}
                    onChange={(e) => setGenres(e.target.value)}
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium">
                    Trạng thái
                  </label>
                  <select
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as "ongoing" | "completed")
                    }
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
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
                <label className="mb-1.5 block text-xs font-medium">
                  Mô tả
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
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
                className="inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-semibold text-white disabled:opacity-50"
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
                  <h3 className="font-reader-literata text-base font-semibold text-red-400">
                    Xóa bộ truyện &ldquo;{novel.title}&rdquo;?
                  </h3>
                  <p
                    className="mt-1.5 text-xs leading-relaxed"
                    style={{ color: "var(--reader-muted, #848B98)" }}
                  >
                    Hành động này sẽ xóa toàn bộ{" "}
                    <strong>{chapters.length} chương</strong>, tiến độ đọc và{" "}
                    <strong>{bookmarkCount} dấu trang</strong> của truyện khỏi
                    bộ nhớ thiết bị.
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
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-red-500/60 bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-400 transition-colors hover:bg-red-500/20"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Xóa truyện này</span>
                </button>
              ) : (
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteStep(false)}
                    className="flex-1 rounded-full border px-4 py-2.5 text-sm font-semibold"
                    style={{ borderColor: "var(--reader-border, #2E313B)" }}
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteThisNovel()}
                    disabled={deletingNovel}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-red-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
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
