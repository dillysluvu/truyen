"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  BookPlus,
  ClipboardPaste,
  FileText,
  Globe,
  ImagePlus,
  Loader2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import {
  COVER_PALETTES,
  buildGeneratedCoverSvg,
  processUploadedCoverImage,
} from "@/lib/db/coverGenerator";
import {
  addNovelWithChapters,
  appendChaptersToNovel,
  importBackup,
} from "@/lib/db/database";
import { parseTxtToChapters } from "@/lib/db/importer";
import { parseImportedFileInWorker } from "@/lib/workers/importWorkerClient";
import { stripChapterImageMarkers } from "@/lib/reading/chapterImages";
import type {
  AIResponsePayload,
  BackupPayload,
  Novel,
  ParsedChapterInput,
  ParsedImportResult,
} from "@/types/novel";

interface AddNovelModalProps {
  open: boolean;
  novels: Novel[];
  initialMode?: "new" | "append";
  initialTargetNovelId?: string;
  geminiApiKey?: string;
  onClose: () => void;
  onSuccess: (message: string, createdNovelId?: string) => Promise<void> | void;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function naturalSortFiles(files: File[]): File[] {
  return [...files].sort((a, b) =>
    a.name.localeCompare(b.name, "vi", { numeric: true, sensitivity: "base" })
  );
}

function isSupportedBackupPayload(
  result: ParsedImportResult | BackupPayload
): result is BackupPayload {
  return (
    "version" in result &&
    (result.appName === "Mặc Thanh" || result.appName === "Truyện Âm")
  );
}

export default function AddNovelModal({
  open,
  novels,
  initialMode = "new",
  initialTargetNovelId,
  geminiApiKey,
  onClose,
  onSuccess,
}: AddNovelModalProps) {
  const router = useRouter();
  const [sourceTab, setSourceTab] = useState<"file" | "paste" | "web">("file");
  const [saveMode, setSaveMode] = useState<"new" | "append">(initialMode);
  const [targetNovelId, setTargetNovelId] = useState<string>(
    initialTargetNovelId || novels[0]?.id || ""
  );

  // File import state
  const [isDragging, setIsDragging] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [fileParsed, setFileParsed] = useState<ParsedImportResult | null>(null);
  const [fileSummary, setFileSummary] = useState<string>("");

  // Paste text state
  const [pasteChapterTitle, setPasteChapterTitle] = useState("");
  const [pasteRawText, setPasteRawText] = useState("");

  // Web scraper state
  const [webUrl, setWebUrl] = useState("");
  const [webLoadingPreview, setWebLoadingPreview] = useState(false);
  const [webFetchingChapters, setWebFetchingChapters] = useState(false);
  const [webProgress, setWebProgress] = useState<{ current: number; total: number } | null>(null);
  const [webRange, setWebRange] = useState<"1-50" | "1-100" | "all">("1-50");
  const [webPreview, setWebPreview] = useState<{
    title: string;
    author: string;
    description: string;
    sourceUrl: string;
    chapters: Array<{ index: number; title: string; url: string }>;
    isSingleChapter: boolean;
  } | null>(null);
  const [webParsed, setWebParsed] = useState<ParsedImportResult | null>(null);

  // Metadata state (when saveMode === "new")
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [genres, setGenres] = useState("Tiên Hiệp, Huyền Huyễn");
  const [description, setDescription] = useState("");
  const [paletteId, setPaletteId] = useState(COVER_PALETTES[0].id);
  const [customCoverUrl, setCustomCoverUrl] = useState<string | null>(null);
  const [coverSourceLabel, setCoverSourceLabel] = useState<string | null>(null);

  // Actions state
  const [aiLoading, setAiLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNovel, setSavedNovel] = useState<{
    id: string;
    title: string;
    chapterIndex: number;
  } | null>(null);

  // Live parse for pasted text
  const pasteParsed = useMemo<ParsedImportResult | null>(() => {
    const trimmed = pasteRawText.trim();
    if (!trimmed) return null;
    const prefix = pasteChapterTitle.trim();
    const combined =
      prefix && !/^(chương|chuong|hồi|hoi|chapter|quyển)\s+\d+/i.test(trimmed)
        ? `${prefix}\n\n${trimmed}`
        : trimmed;
    const res = parseTxtToChapters(combined, title.trim() || "Truyện mới");
    if (res.chapters.length === 1 && prefix) {
      res.chapters[0].title = prefix;
    }
    return res;
  }, [pasteRawText, pasteChapterTitle, title]);

  const activeParsed =
    sourceTab === "file"
      ? fileParsed
      : sourceTab === "paste"
        ? pasteParsed
        : webParsed;
  const effectiveTargetId = targetNovelId || novels[0]?.id || "";

  const generatedPreview = useMemo(
    () =>
      buildGeneratedCoverSvg(
        title || "Truyện mới",
        author || "Chưa rõ",
        paletteId
      ),
    [title, author, paletteId]
  );

  const handleWebPreview = async () => {
    const trimmed = webUrl.trim();
    if (!trimmed) {
      setErrorMsg("Vui lòng nhập liên kết truyện.");
      return;
    }
    setWebLoadingPreview(true);
    setErrorMsg(null);
    setWebPreview(null);
    setWebParsed(null);
    setWebProgress(null);

    try {
      const res = await fetch("/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", url: trimmed }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        preview?: {
          title: string;
          author: string;
          description: string;
          sourceUrl: string;
          chapters: Array<{ index: number; title: string; url: string }>;
          isSingleChapter: boolean;
        };
      };
      if (!res.ok || !data.ok || !data.preview) {
        throw new Error(data.error || "Không thể phân tích liên kết này.");
      }
      setWebPreview(data.preview);
      if (!title.trim() && data.preview.title) setTitle(data.preview.title);
      if (!author.trim() && data.preview.author) setAuthor(data.preview.author);
      if (!description.trim() && data.preview.description) {
        setDescription(data.preview.description);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi khi tải thông tin truyện."
      );
    } finally {
      setWebLoadingPreview(false);
    }
  };

  const handleWebFetchChapters = async () => {
    if (!webPreview) return;
    const totalAvailable = webPreview.chapters.length;
    if (totalAvailable === 0) {
      setErrorMsg("Không tìm thấy chương nào từ liên kết này.");
      return;
    }

    const targetEnd =
      webRange === "1-50"
        ? Math.min(50, totalAvailable)
        : webRange === "1-100"
          ? Math.min(100, totalAvailable)
          : totalAvailable;

    setWebFetchingChapters(true);
    setErrorMsg(null);
    setWebProgress({ current: 0, total: targetEnd });

    try {
      const collected: ParsedChapterInput[] = [];
      const batchSize = 20;
      for (let start = 1; start <= targetEnd; start += batchSize) {
        const end = Math.min(start + batchSize - 1, targetEnd);
        const res = await fetch("/api/scrape", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "chapters",
            url: webPreview.sourceUrl || webUrl.trim(),
            start,
            end,
            chapters: webPreview.chapters.slice(start - 1, end),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          chapters?: ParsedChapterInput[];
        };
        if (!res.ok || !data.ok || !data.chapters) {
          throw new Error(data.error || `Lỗi tải chương ${start}–${end}.`);
        }
        collected.push(...data.chapters);
        setWebProgress({ current: Math.min(end, targetEnd), total: targetEnd });
      }

      if (collected.length === 0) {
        throw new Error("Không tải được nội dung chương nào.");
      }

      setWebParsed({
        suggestedTitle: webPreview.title || "Truyện mới",
        suggestedAuthor: webPreview.author || undefined,
        suggestedDescription: webPreview.description || undefined,
        chapters: collected,
        removedSpamLines: 0,
        sourceType: "txt",
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi khi tải nội dung chương."
      );
    } finally {
      setWebFetchingChapters(false);
    }
  };

  if (!open) return null;

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = naturalSortFiles(Array.from(fileList));
    if (files.length === 0) return;

    setParsingFile(true);
    setErrorMsg(null);
    setSavedNovel(null);

    try {
      // Single file could be a full Mặc Thanh / legacy Truyện Âm backup JSON
      if (files.length === 1) {
        const result = await parseImportedFileInWorker(files[0]);
        if (isSupportedBackupPayload(result)) {
          const res = await importBackup(result);
          await onSuccess(
            `Đã khôi phục bản sao lưu (${res.novelsImported} truyện, ${res.chaptersImported} chương).`
          );
          onClose();
          return;
        }
        const parsed = result as ParsedImportResult;
        if (parsed.chapters.length === 0) {
          setErrorMsg("Không tìm thấy nội dung chương hợp lệ trong tệp này.");
          return;
        }
        setFileParsed(parsed);
        setFileSummary(files[0].name);
        if (!title.trim()) setTitle(parsed.suggestedTitle);
        if (!author.trim() && parsed.suggestedAuthor)
          setAuthor(parsed.suggestedAuthor);
        if (!description.trim() && parsed.suggestedDescription) {
          setDescription(parsed.suggestedDescription);
        }
        if (parsed.suggestedCoverUrl) {
          setCustomCoverUrl(parsed.suggestedCoverUrl);
          setCoverSourceLabel("Đã lấy ảnh bìa từ file EPUB");
        }
        return;
      }

      // Multi-file merge (e.g. multiple .txt chapter files selected together)
      const mergedChapters: ParsedChapterInput[] = [];
      const mergedImages: Record<string, string> = {};
      let totalSpam = 0;
      let firstTitle = "";
      let firstAuthor: string | undefined;
      let firstCoverUrl: string | undefined;

      for (const file of files) {
        const result = await parseImportedFileInWorker(file);
        if (isSupportedBackupPayload(result)) {
          continue;
        }
        const parsed = result as ParsedImportResult;
        if (!firstTitle && parsed.suggestedTitle)
          firstTitle = parsed.suggestedTitle;
        if (!firstAuthor && parsed.suggestedAuthor)
          firstAuthor = parsed.suggestedAuthor;
        if (!firstCoverUrl && parsed.suggestedCoverUrl)
          firstCoverUrl = parsed.suggestedCoverUrl;
        if (parsed.images) {
          Object.assign(mergedImages, parsed.images);
        }
        totalSpam += parsed.removedSpamLines;
        for (const ch of parsed.chapters) {
          mergedChapters.push({
            ...ch,
            index: mergedChapters.length + 1,
          });
        }
      }

      if (mergedChapters.length === 0) {
        setErrorMsg("Không trích xuất được chương nào từ các tệp đã chọn.");
        return;
      }

      setFileParsed({
        suggestedTitle: firstTitle || "Truyện ghép nhiều tệp",
        suggestedAuthor: firstAuthor,
        suggestedCoverUrl: firstCoverUrl,
        ...(Object.keys(mergedImages).length > 0 ? { images: mergedImages } : {}),
        chapters: mergedChapters,
        removedSpamLines: totalSpam,
        sourceType: "txt",
      });
      setFileSummary(`${files.length} tệp đã ghép theo thứ tự tên`);
      if (!title.trim()) setTitle(firstTitle || "Truyện mới");
      if (!author.trim() && firstAuthor) setAuthor(firstAuthor);
      if (firstCoverUrl) {
        setCustomCoverUrl(firstCoverUrl);
        setCoverSourceLabel("Đã lấy ảnh bìa từ file EPUB");
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể đọc tệp đã chọn."
      );
    } finally {
      setParsingFile(false);
    }
  };

  const handleCoverUpload = async (file: File) => {
    try {
      const processed = await processUploadedCoverImage(file);
      setCustomCoverUrl(processed);
      setCoverSourceLabel("Ảnh bìa tải từ thiết bị");
    } catch {
      setErrorMsg("Không thể xử lý ảnh bìa. Hãy chọn tệp JPG/PNG/WebP.");
    }
  };

  const handleAiFillMetadata = async () => {
    if (!activeParsed || activeParsed.chapters.length === 0) {
      setErrorMsg(
        "Hãy tải tệp hoặc dán nội dung truyện trước khi dùng AI gợi ý."
      );
      return;
    }
    setAiLoading(true);
    setErrorMsg(null);
    try {
      const sampleText = stripChapterImageMarkers(
        activeParsed.chapters[0].paragraphs
      )
        .slice(0, 10)
        .join("\n");
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(geminiApiKey?.trim()
            ? { "x-gemini-api-key": geminiApiKey.trim() }
            : {}),
        },
        body: JSON.stringify({
          action: "generate-metadata",
          novelTitle: title,
          content: sampleText,
        }),
      });
      const data = (await res.json()) as AIResponsePayload;
      if (!data.ok || !data.metadata) {
        setErrorMsg(data.error ?? "AI chưa tạo được thông tin truyện.");
        return;
      }
      setTitle(data.metadata.title || title);
      setAuthor(data.metadata.author || author);
      setGenres(data.metadata.genres.join(", "));
      setDescription(data.metadata.description);
    } catch {
      setErrorMsg("Không thể kết nối tới API AI.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (!activeParsed || activeParsed.chapters.length === 0) {
      setErrorMsg(
        sourceTab === "file"
          ? "Vui lòng chọn ít nhất một tệp .epub, .txt hoặc .json."
          : "Vui lòng dán nội dung truyện cần thêm."
      );
      return;
    }

    setSaving(true);
    setErrorMsg(null);

    try {
      if (saveMode === "append") {
        if (!effectiveTargetId) {
          setErrorMsg(
            "Chưa có bộ truyện đích. Hãy chuyển sang Tạo truyện mới."
          );
          return;
        }
        const target = novels.find((n) => n.id === effectiveTargetId);
        const startChapter = (target?.chapterCount ?? 0) + 1;
        const added = await appendChaptersToNovel(
          effectiveTargetId,
          activeParsed.chapters,
          activeParsed.images
        );
        await onSuccess(
          `Đã thêm ${added} chương mới vào "${target?.title ?? "truyện"}".`,
          effectiveTargetId
        );
        setSavedNovel({
          id: effectiveTargetId,
          title: target?.title ?? "Truyện",
          chapterIndex: startChapter,
        });
      } else {
        const cleanTitle =
          title.trim() || activeParsed.suggestedTitle || "Truyện mới";
        const cleanAuthor =
          author.trim() || activeParsed.suggestedAuthor || "Chưa rõ";
        const baseSlug = slugify(cleanTitle) || "truyen";
        const uniqueId = novels.some((n) => n.id === baseSlug)
          ? `${baseSlug}-${Date.now().toString(36)}`
          : baseSlug;

        const genreList = genres
          .split(",")
          .map((g) => g.trim())
          .filter(Boolean);

        const cover = customCoverUrl
          ? {
              coverUrl: customCoverUrl,
              coverAccent: generatedPreview.coverAccent,
            }
          : buildGeneratedCoverSvg(cleanTitle, cleanAuthor, paletteId);

        await addNovelWithChapters(
          {
            id: uniqueId,
            title: cleanTitle,
            author: cleanAuthor,
            genres: genreList.length > 0 ? genreList : ["Tiên Hiệp"],
            description:
              description.trim() ||
              activeParsed.suggestedDescription ||
              `Truyện đọc offline trên Mặc Thanh (${activeParsed.chapters.length} chương).`,
            coverUrl: cover.coverUrl,
            coverAccent: cover.coverAccent,
            ...(activeParsed.images ? { images: activeParsed.images } : {}),
            status: "ongoing",
            isSeeded: false,
            ...(sourceTab === "web" && (webPreview?.sourceUrl || webUrl.trim())
              ? { sourceUrl: webPreview?.sourceUrl || webUrl.trim() }
              : {}),
          },
          activeParsed.chapters
        );

        await onSuccess(
          `Đã thêm "${cleanTitle}" (${activeParsed.chapters.length} chương).`,
          uniqueId
        );
        setSavedNovel({
          id: uniqueId,
          title: cleanTitle,
          chapterIndex: 1,
        });
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Không thể lưu truyện vào thiết bị."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Thêm truyện hoặc chương mới"
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border shadow-2xl sm:rounded-3xl"
        style={{
          backgroundColor: "var(--reader-surface, #1F2127)",
          borderColor: "var(--reader-border, #2E313B)",
          color: "var(--reader-text, #C4C8D0)",
          overscrollBehavior: "contain",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-4 sm:px-6"
          style={{ borderColor: "var(--reader-border, #2E313B)" }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor:
                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 14%, transparent))",
                borderColor: "var(--reader-border, #2E313B)",
                color: "var(--reader-accent, #D99B52)",
              }}
            >
              <BookPlus className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-reader-literata truncate text-lg font-semibold leading-tight tracking-[-0.01em]">
                Thêm truyện / Chương mới
              </h2>
              <p
                className="mt-0.5 truncate text-xs"
                style={{ color: "var(--reader-muted, #848B98)" }}
              >
                Tải nhiều file .TXT/.EPUB hoặc dán văn bản trực tiếp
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

        {/* Scrollable Body */}
        <div
          className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6"
          style={{ overscrollBehavior: "contain" }}
        >
          {savedNovel ? (
            <div
              className="rounded-2xl border p-7 text-center"
              style={{
                backgroundColor:
                  "var(--reader-surface-elevated, var(--reader-bg, #16171A))",
                borderColor: "var(--reader-accent, #D99B52)",
              }}
            >
              <div
                className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-sm"
                style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
              >
                <BookOpen className="h-6 w-6" />
              </div>
              <h3 className="font-reader-literata text-lg font-semibold">
                Đã lưu thành công!
              </h3>
              <p
                className="mt-1.5 text-sm"
                style={{ color: "var(--reader-muted, #848B98)" }}
              >
                &ldquo;{savedNovel.title}&rdquo; đã sẵn sàng để đọc và nghe nền.
              </p>
              <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    router.push(
                      `/read/${savedNovel.id}/${savedNovel.chapterIndex}`
                    );
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white"
                  style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                >
                  <BookOpen className="h-4 w-4" />
                  <span>Đọc ngay (Chương {savedNovel.chapterIndex})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSavedNovel(null);
                    setFileParsed(null);
                    setPasteRawText("");
                    setPasteChapterTitle("");
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-full border px-5 py-2.5 text-sm font-semibold"
                  style={{ borderColor: "var(--reader-border, #2E313B)" }}
                >
                  <span>Thêm tiếp</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Source Tabs: File vs Paste */}
              <div
                className="grid grid-cols-3 gap-1.5 rounded-2xl border p-1"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setSourceTab("file")}
                  className="inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors sm:text-sm"
                  style={{
                    backgroundColor:
                      sourceTab === "file"
                        ? "var(--reader-accent, #D99B52)"
                        : "transparent",
                    color: sourceTab === "file" ? "#FFFFFF" : "inherit",
                  }}
                >
                  <Upload className="h-4 w-4" />
                  <span>Tải tệp (.EPUB/.TXT)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab("paste")}
                  className="inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors sm:text-sm"
                  style={{
                    backgroundColor:
                      sourceTab === "paste"
                        ? "var(--reader-accent, #D99B52)"
                        : "transparent",
                    color: sourceTab === "paste" ? "#FFFFFF" : "inherit",
                  }}
                >
                  <ClipboardPaste className="h-4 w-4" />
                  <span>Dán văn bản</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab("web")}
                  className="inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors sm:text-sm"
                  style={{
                    backgroundColor:
                      sourceTab === "web"
                        ? "var(--reader-accent, #D99B52)"
                        : "transparent",
                    color: sourceTab === "web" ? "#FFFFFF" : "inherit",
                  }}
                >
                  <Globe className="h-4 w-4" />
                  <span>Từ liên kết Web</span>
                </button>
              </div>

              {/* Tab 1: File Picker */}
              {sourceTab === "file" ? (
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (e.dataTransfer.files?.length) {
                      void handleFilesSelected(e.dataTransfer.files);
                    }
                  }}
                  className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-5 py-8 text-center transition-colors"
                  style={{
                    borderColor: isDragging
                      ? "var(--reader-accent, #D99B52)"
                      : "var(--reader-border, #2E313B)",
                    backgroundColor: isDragging
                      ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 12%, transparent))"
                      : "var(--reader-bg, #16171A)",
                  }}
                >
                  {parsingFile ? (
                    <Loader2 className="h-7 w-7 animate-spin" />
                  ) : (
                    <Upload
                      className="h-7 w-7"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    />
                  )}
                  <p className="mt-3 text-sm font-semibold">
                    Chọn 1 hoặc nhiều file từ máy / iPhone Files
                  </p>
                  <p
                    className="mt-1 text-xs"
                    style={{ color: "var(--reader-muted, #848B98)" }}
                  >
                    Hỗ trợ .epub, .txt (nhiều file tự ghép), .json · Tự tách
                    chương & lọc rác
                  </p>
                  <input
                    type="file"
                    multiple
                    accept=".epub,.txt,.json,application/epub+zip,text/plain,application/json"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void handleFilesSelected(e.target.files);
                      }
                      e.target.value = "";
                    }}
                  />
                </label>
              ) : sourceTab === "paste" ? (
                /* Tab 2: Paste / Write text directly */
                <div className="space-y-3.5">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium">
                      Tên chương (tùy chọn — bỏ trống nếu văn bản đã có
                      &ldquo;Chương 1&rdquo;, &ldquo;Chương 2&rdquo;...)
                    </label>
                    <input
                      type="text"
                      value={pasteChapterTitle}
                      onChange={(e) => setPasteChapterTitle(e.target.value)}
                      placeholder="VD: Chương 4: Đêm Đại Khư"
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
                      Nội dung truyện (dán 1 chương hoặc nhiều chương liên tiếp)
                    </label>
                    <textarea
                      rows={6}
                      value={pasteRawText}
                      onChange={(e) => setPasteRawText(e.target.value)}
                      placeholder={
                        "Chương 1: Khởi đầu\nNội dung đoạn thứ nhất...\n\nChương 2: Lên đường\nNội dung chương tiếp theo..."
                      }
                      className="w-full rounded-xl border px-3.5 py-2.5 text-base leading-relaxed outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor: "var(--reader-bg, #16171A)",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium">
                      Liên kết trang truyện (Mục lục hoặc Chương)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        value={webUrl}
                        onChange={(e) => setWebUrl(e.target.value)}
                        placeholder="https://truyenfull.vn/..."
                        className="flex-1 rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-[var(--reader-accent)]"
                        style={{
                          backgroundColor: "var(--reader-bg, #16171A)",
                          borderColor: "var(--reader-border, #2E313B)",
                          color: "var(--reader-text, #C4C8D0)",
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => void handleWebPreview()}
                        disabled={webLoadingPreview || webFetchingChapters || !webUrl.trim()}
                        className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition-opacity disabled:opacity-50"
                        style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                      >
                        {webLoadingPreview ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Globe className="h-4 w-4" />
                        )}
                        <span>Phân tích</span>
                      </button>
                    </div>
                  </div>

                  {webPreview && (
                    <div
                      className="space-y-3 rounded-2xl border p-4"
                      style={{
                        backgroundColor: "var(--reader-bg, #16171A)",
                        borderColor: "var(--reader-border, #2E313B)",
                      }}
                    >
                      <div>
                        <p className="text-sm font-semibold">{webPreview.title}</p>
                        <p
                          className="mt-0.5 text-xs"
                          style={{ color: "var(--reader-muted, #848B98)" }}
                        >
                          {webPreview.author || "Chưa rõ tác giả"} ·{" "}
                          {webPreview.chapters.length} chương khả dụng
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="text-xs font-medium"
                          style={{ color: "var(--reader-muted, #848B98)" }}
                        >
                          Phạm vi tải:
                        </span>
                        {(
                          [
                            { id: "1-50", label: "1–50 chương" },
                            { id: "1-100", label: "1–100 chương" },
                            { id: "all", label: `Tất cả (${webPreview.chapters.length})` },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setWebRange(opt.id)}
                            disabled={webFetchingChapters}
                            className="rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors"
                            style={{
                              borderColor:
                                webRange === opt.id
                                  ? "var(--reader-accent, #D99B52)"
                                  : "var(--reader-border, #2E313B)",
                              backgroundColor:
                                webRange === opt.id
                                  ? "var(--reader-accent, #D99B52)"
                                  : "transparent",
                              color: webRange === opt.id ? "#FFFFFF" : "inherit",
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      {webProgress && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span>Đang tải nội dung chương...</span>
                            <span>
                              {webProgress.current} / {webProgress.total}
                            </span>
                          </div>
                          <div
                            className="h-2 w-full overflow-hidden rounded-full"
                            style={{ backgroundColor: "var(--reader-surface, #1A1D24)" }}
                          >
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${Math.round(
                                  (webProgress.current / Math.max(1, webProgress.total)) * 100
                                )}%`,
                                backgroundColor: "var(--reader-accent, #D99B52)",
                              }}
                            />
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleWebFetchChapters()}
                        disabled={webFetchingChapters}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition-opacity disabled:opacity-60"
                        style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                      >
                        {webFetchingChapters ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Đang tải chương...</span>
                          </>
                        ) : (
                          <span>
                            {webParsed ? "Tải lại chương đã chọn" : "Tải chương về máy"}
                          </span>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Live Parse Summary */}
              {activeParsed && activeParsed.chapters.length > 0 && (
                <div
                  className="rounded-2xl border p-4"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-bg, #16171A))",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                    <span className="flex items-center gap-1.5">
                      <FileText
                        className="h-4 w-4"
                        style={{ color: "var(--reader-accent, #D99B52)" }}
                      />
                      Phát hiện {activeParsed.chapters.length} chương
                      {activeParsed.removedSpamLines > 0
                        ? ` · Lọc ${activeParsed.removedSpamLines} dòng rác`
                        : ""}
                    </span>
                    {sourceTab === "file" && fileSummary && (
                      <span
                        className="max-w-[200px] truncate"
                        style={{ color: "var(--reader-muted, #848B98)" }}
                      >
                        {fileSummary}
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 max-h-24 space-y-1 overflow-y-auto text-xs">
                    {activeParsed.chapters.slice(0, 6).map((ch) => (
                      <div
                        key={ch.index}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="truncate opacity-90">{ch.title}</span>
                        <span
                          className="shrink-0 tabular-nums"
                          style={{ color: "var(--reader-muted, #848B98)" }}
                        >
                          {ch.wordCount} từ
                        </span>
                      </div>
                    ))}
                    {activeParsed.chapters.length > 6 && (
                      <div
                        className="text-center opacity-75"
                        style={{ color: "var(--reader-muted, #848B98)" }}
                      >
                        ... và {activeParsed.chapters.length - 6} chương nữa
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Destination Mode: New Novel vs Append Chapters */}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSaveMode("new")}
                  className="flex-1 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor:
                      saveMode === "new"
                        ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 16%, transparent))"
                        : "var(--reader-bg, #16171A)",
                    borderColor:
                      saveMode === "new"
                        ? "var(--reader-accent, #D99B52)"
                        : "var(--reader-border, #2E313B)",
                  }}
                >
                  Tạo bộ truyện mới
                </button>
                <button
                  type="button"
                  onClick={() => setSaveMode("append")}
                  disabled={novels.length === 0}
                  className="flex-1 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors disabled:opacity-40"
                  style={{
                    backgroundColor:
                      saveMode === "append"
                        ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 16%, transparent))"
                        : "var(--reader-bg, #16171A)",
                    borderColor:
                      saveMode === "append"
                        ? "var(--reader-accent, #D99B52)"
                        : "var(--reader-border, #2E313B)",
                  }}
                >
                  Thêm chương vào truyện có sẵn
                </button>
              </div>

              {saveMode === "append" ? (
                <div>
                  <label className="mb-1.5 block text-xs font-medium">
                    Chọn bộ truyện đích
                  </label>
                  <select
                    value={effectiveTargetId}
                    onChange={(e) => setTargetNovelId(e.target.value)}
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  >
                    {novels.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title} ({n.chapterCount} chương hiện tại)
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {/* Cover Preview + Palette + Image Upload */}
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
                        src={customCoverUrl ?? generatedPreview.coverUrl}
                        alt="Xem trước bìa"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold">
                          Ảnh bìa truyện
                        </span>
                        {coverSourceLabel && customCoverUrl && (
                          <span
                            className="rounded-md px-2 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor:
                                "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 16%, transparent))",
                              color: "var(--reader-accent, #D99B52)",
                            }}
                          >
                            {coverSourceLabel}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {COVER_PALETTES.map((p) => {
                          const selected =
                            !customCoverUrl && paletteId === p.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              title={p.label}
                              onClick={() => {
                                setCustomCoverUrl(null);
                                setCoverSourceLabel(null);
                                setPaletteId(p.id);
                              }}
                              className="h-6 w-6 rounded-full border-2 transition-transform active:scale-90"
                              style={{
                                background: `linear-gradient(135deg, ${p.from}, ${p.via})`,
                                borderColor: selected
                                  ? p.accent
                                  : "transparent",
                                boxShadow: selected
                                  ? `0 0 0 1px ${p.accent}`
                                  : undefined,
                              }}
                            />
                          );
                        })}
                        <label
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium hover:opacity-85"
                          style={{
                            borderColor: "var(--reader-border, #2E313B)",
                          }}
                        >
                          <ImagePlus className="h-3.5 w-3.5" />
                          <span>Chọn ảnh</span>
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
                        placeholder="VD: Phàm Nhân Tu Tiên"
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
                        placeholder="VD: Vong Ngữ"
                        className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                        style={{
                          backgroundColor: "var(--reader-bg, #16171A)",
                          borderColor: "var(--reader-border, #2E313B)",
                          color: "var(--reader-text, #C4C8D0)",
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium">
                      Thể loại (phân cách bằng dấu phẩy)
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
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label className="text-xs font-medium">
                        Mô tả truyện
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleAiFillMetadata()}
                        disabled={aiLoading || !activeParsed}
                        className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-45"
                        style={{
                          borderColor: "var(--reader-accent, #D99B52)",
                          color: "var(--reader-accent, #D99B52)",
                        }}
                      >
                        {aiLoading ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Wand2 className="h-3 w-3" />
                        )}
                        <span>AI tự điền thông tin</span>
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Tóm tắt ngắn nội dung truyện..."
                      className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor: "var(--reader-bg, #16171A)",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    />
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-red-500/60 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-400">
                  {errorMsg}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer CTA */}
        {!savedNovel && (
          <div
            className="border-t px-5 pt-3.5 sm:px-6"
            style={{
              borderColor: "var(--reader-border, #2E313B)",
              paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
            }}
          >
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={
                saving || !activeParsed || activeParsed.chapters.length === 0
              }
              className="inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-45"
              style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <BookPlus className="h-4 w-4" />
              )}
              <span>
                {saveMode === "append"
                  ? `Thêm ${activeParsed?.chapters.length ?? 0} chương vào truyện`
                  : `Lưu bộ truyện (${activeParsed?.chapters.length ?? 0} chương)`}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
