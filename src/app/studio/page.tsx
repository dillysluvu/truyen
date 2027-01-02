"use client";

import { useCallback, useEffect, useState, ViewTransition } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookPlus,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileText,
  KeyRound,
  Library,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
  Volume2,
  Wand2,
} from "lucide-react";
import { BrandLogo } from "@/components/common/BrandLogo";
import { MarkdownText } from "@/components/common/MarkdownText";
import { GeminiVoiceStudioModal } from "@/components/audio/GeminiVoiceStudioModal";
import AddNovelModal from "@/components/library/AddNovelModal";
import ManageNovelModal from "@/components/library/ManageNovelModal";
import { SEED_NOVELS } from "@/data/seedNovels";
import {
  addNovelWithChapters,
  appendChaptersToNovel,
  ensureSeeded,
  exportBackup,
  getAllNovels,
  getChapter,
  getChapterSummariesByNovel,
  getSettings,
  importBackup,
  restoreSeedNovels,
  saveSettings,
} from "@/lib/db/database";
import { buildGeneratedCoverSvg } from "@/lib/db/coverGenerator";
import { parseImportedFile, parseTxtToChapters } from "@/lib/db/importer";
import { stripChapterImageMarkers } from "@/lib/reading/chapterImages";
import { createLocalSyncCode, importSyncCode } from "@/lib/db/syncCode";
import type {
  AIActionType,
  AIResponsePayload,
  BackupPayload,
  ChapterSummary,
  Novel,
  ParsedImportResult,
  ReaderSettings,
} from "@/types/novel";

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isSupportedBackupPayload(
  result: ParsedImportResult | BackupPayload
): result is BackupPayload {
  return "version" in result && (result.appName === "Mặc Thanh" || result.appName === "Truyện Âm");
}

export default function StudioPage() {
  const [novels, setNovels] = useState<Novel[]>([]);
  const [settings, setSettings] = useState<ReaderSettings | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [googleTtsKeyInput, setGoogleTtsKeyInput] = useState("");
  const [savingGoogleTts, setSavingGoogleTts] = useState(false);
  const [azureKeyInput, setAzureKeyInput] = useState("");
  const [azureRegionInput, setAzureRegionInput] = useState("southeastasia");
  const [savingAzure, setSavingAzure] = useState(false);
  const [elevenLabsKeyInput, setElevenLabsKeyInput] = useState("");
  const [savingElevenLabs, setSavingElevenLabs] = useState(false);
  const [fptAiKeyInput, setFptAiKeyInput] = useState("");
  const [savingFptAi, setSavingFptAi] = useState(false);
  const [voiceStudioOpen, setVoiceStudioOpen] = useState(false);

  // Quick cross-device sync code state
  const [generatedSyncCode, setGeneratedSyncCode] = useState("");
  const [creatingSyncCode, setCreatingSyncCode] = useState(false);
  const [syncCopied, setSyncCopied] = useState(false);
  const [syncCodeInput, setSyncCodeInput] = useState("");
  const [importingSyncCode, setImportingSyncCode] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  // Import state
  const [importInputTab, setImportInputTab] = useState<"file" | "paste">("file");
  const [pasteInputText, setPasteInputText] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [parsedImport, setParsedImport] = useState<ParsedImportResult | null>(null);
  const [managingNovel, setManagingNovel] = useState<Novel | null>(null);
  const [quickAddTargetId, setQuickAddTargetId] = useState<string | null>(null);
  const [quickAddKey, setQuickAddKey] = useState(0);
  const [importMode, setImportMode] = useState<"new" | "append">("new");
  const [targetNovelId, setTargetNovelId] = useState<string>("");
  const [newTitle, setNewTitle] = useState("");
  const [newAuthor, setNewAuthor] = useState("");
  const [newGenres, setNewGenres] = useState("Tiên Hiệp, Huyền Huyễn");
  const [newDescription, setNewDescription] = useState("");
  const [aiGeneratingMeta, setAiGeneratingMeta] = useState(false);
  const [savingImport, setSavingImport] = useState(false);

  // AI Workbench state
  const [workbenchNovelId, setWorkbenchNovelId] = useState<string>("");
  const [workbenchChapters, setWorkbenchChapters] = useState<ChapterSummary[]>([]);
  const [workbenchChapterIndex, setWorkbenchChapterIndex] = useState<number>(1);
  const [workbenchAction, setWorkbenchAction] = useState<AIActionType>("summarize-chapter");
  const [workbenchTerm, setWorkbenchTerm] = useState("");
  const [workbenchResult, setWorkbenchResult] = useState("");
  const [workbenchLoading, setWorkbenchLoading] = useState(false);

  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const refreshData = useCallback(async () => {
    await ensureSeeded();
    const [allNovels, currentSettings] = await Promise.all([getAllNovels(), getSettings()]);
    setNovels(allNovels);
    setSettings(currentSettings);
    setApiKeyInput(currentSettings.geminiApiKey ?? "");
    setGoogleTtsKeyInput(currentSettings.googleCloudApiKey ?? "");
    setAzureKeyInput(currentSettings.azureSpeechKey ?? "");
    setAzureRegionInput(currentSettings.azureSpeechRegion || "southeastasia");
    setElevenLabsKeyInput(currentSettings.elevenLabsApiKey ?? "");
    setFptAiKeyInput(currentSettings.fptAiApiKey ?? "");

    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-reader-theme", currentSettings.theme);
    }

    if (allNovels.length > 0) {
      setTargetNovelId((prev) => prev || allNovels[0].id);
      setWorkbenchNovelId((prev) => prev || allNovels[0].id);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await ensureSeeded();
      const [allNovels, currentSettings] = await Promise.all([getAllNovels(), getSettings()]);
      if (cancelled) return;

      setNovels(allNovels);
      setSettings(currentSettings);
      setApiKeyInput(currentSettings.geminiApiKey ?? "");
      setGoogleTtsKeyInput(currentSettings.googleCloudApiKey ?? "");
      setAzureKeyInput(currentSettings.azureSpeechKey ?? "");
      setAzureRegionInput(currentSettings.azureSpeechRegion || "southeastasia");

      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-reader-theme", currentSettings.theme);
      }

      if (allNovels.length > 0) {
        setTargetNovelId((prev) => prev || allNovels[0].id);
        setWorkbenchNovelId((prev) => prev || allNovels[0].id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!workbenchNovelId) return;
    let cancelled = false;
    void (async () => {
      const chs = await getChapterSummariesByNovel(workbenchNovelId);
      if (cancelled) return;
      setWorkbenchChapters(chs);
      if (chs.length > 0) {
        setWorkbenchChapterIndex(chs[0].index);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workbenchNovelId]);

  const notify = (type: "success" | "error", text: string) => {
    setStatusMessage({ type, text });
  };

  const handleFileProcess = async (file: File) => {
    setParsingFile(true);
    setStatusMessage(null);

    try {
      const result = await parseImportedFile(file);
      if (isSupportedBackupPayload(result)) {
        const res = await importBackup(result);
        await refreshData();
        notify(
          "success",
          `Đã khôi phục bản sao lưu: ${res.novelsImported} truyện (${res.chaptersImported} chương).`
        );
        setParsedImport(null);
      } else {
        const parsed = result as ParsedImportResult;
        if (parsed.chapters.length === 0) {
          notify("error", "Không trích xuất được chương nào từ file này.");
          return;
        }
        setParsedImport(parsed);
        setNewTitle(parsed.suggestedTitle);
        setNewAuthor(parsed.suggestedAuthor ?? "Chưa rõ");
        setNewDescription(
          parsed.suggestedDescription ??
            `Truyện được nhập từ file ${parsed.sourceType.toUpperCase()} (${parsed.chapters.length} chương).`
        );
        notify(
          "success",
          `Đã phân tích ${parsed.chapters.length} chương (lọc ${parsed.removedSpamLines} dòng quảng cáo).`
        );
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Không thể đọc file đã chọn.");
    } finally {
      setParsingFile(false);
    }
  };

  const handleAiGenerateMetadata = async () => {
    if (!parsedImport || parsedImport.chapters.length === 0) return;
    setAiGeneratingMeta(true);
    setStatusMessage(null);

    try {
      const sampleText = stripChapterImageMarkers(parsedImport.chapters[0].paragraphs)
        .slice(0, 8)
        .join("\n");
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKeyInput.trim() ? { "x-gemini-api-key": apiKeyInput.trim() } : {}),
        },
        body: JSON.stringify({
          action: "generate-metadata",
          novelTitle: newTitle,
          content: sampleText,
        }),
      });
      const data = (await res.json()) as AIResponsePayload;
      if (!data.ok || !data.metadata) {
        notify("error", data.error ?? "AI chưa tạo được metadata.");
        return;
      }

      setNewTitle(data.metadata.title || newTitle);
      setNewAuthor(data.metadata.author || newAuthor);
      setNewGenres(data.metadata.genres.join(", "));
      setNewDescription(data.metadata.description);
      notify("success", "AI đã tự động điền tên truyện, tác giả, thể loại và mô tả.");
    } catch {
      notify("error", "Không thể kết nối tới API AI.");
    } finally {
      setAiGeneratingMeta(false);
    }
  };

  const handleSaveImportedNovel = async () => {
    if (!parsedImport || parsedImport.chapters.length === 0) return;
    setSavingImport(true);
    setStatusMessage(null);

    try {
      if (importMode === "append") {
        if (!targetNovelId) {
          notify("error", "Vui lòng chọn bộ truyện đích.");
          return;
        }
        const addedCount = await appendChaptersToNovel(
          targetNovelId,
          parsedImport.chapters,
          parsedImport.images
        );
        await refreshData();
        setParsedImport(null);
        notify("success", `Đã nối thêm ${addedCount} chương mới vào bộ truyện.`);
      } else {
        const cleanTitle = newTitle.trim() || "Truyện mới";
        const cleanAuthor = newAuthor.trim() || "Chưa rõ";
        const baseSlug = slugify(cleanTitle) || "truyen";
        const uniqueId = novels.some((n) => n.id === baseSlug)
          ? `${baseSlug}-${Date.now().toString(36)}`
          : baseSlug;

        const genres = newGenres
          .split(",")
          .map((g) => g.trim())
          .filter(Boolean);

        const generatedCover = buildGeneratedCoverSvg(cleanTitle, cleanAuthor);
        const finalCoverUrl = parsedImport.suggestedCoverUrl ?? generatedCover.coverUrl;
        await addNovelWithChapters(
          {
            id: uniqueId,
            title: cleanTitle,
            author: cleanAuthor,
            genres: genres.length > 0 ? genres : ["Tiên Hiệp"],
            description: newDescription.trim() || "Truyện đọc offline trên Mặc Thanh.",
            coverUrl: finalCoverUrl,
            coverAccent: generatedCover.coverAccent,
            ...(parsedImport.images ? { images: parsedImport.images } : {}),
            status: "ongoing",
            isSeeded: false,
          },
          parsedImport.chapters
        );
        await refreshData();
        setParsedImport(null);
        notify(
          "success",
          `Đã tạo bộ truyện "${cleanTitle}" (${parsedImport.chapters.length} chương).`
        );
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Lỗi khi lưu truyện vào bộ nhớ.");
    } finally {
      setSavingImport(false);
    }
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
      notify("success", `Đã tải xuống mac-thanh-backup-${dateStr}.json.`);
    } catch {
      notify("error", "Không thể xuất file sao lưu.");
    }
  };

  const handleSaveApiKey = async () => {
    setSavingKey(true);
    try {
      const updated = await saveSettings({ geminiApiKey: apiKeyInput.trim() });
      setSettings(updated);
      notify("success", "Đã lưu Gemini API Key an toàn trên thiết bị.");
    } finally {
      setSavingKey(false);
    }
  };

  const handleSaveGoogleTts = async () => {
    setSavingGoogleTts(true);
    try {
      const updated = await saveSettings({
        googleCloudApiKey: googleTtsKeyInput.trim(),
      });
      setSettings(updated);
      notify(
        "success",
        googleTtsKeyInput.trim()
          ? "Đã lưu Google Cloud TTS Neural2 cục bộ trên thiết bị."
          : "Đã xóa khóa Google Cloud TTS khỏi thiết bị."
      );
    } finally {
      setSavingGoogleTts(false);
    }
  };

  const handleSaveAzureSpeech = async () => {
    setSavingAzure(true);
    try {
      const cleanRegion = azureRegionInput.trim() || "southeastasia";
      const updated = await saveSettings({
        azureSpeechKey: azureKeyInput.trim(),
        azureSpeechRegion: cleanRegion,
      });
      setSettings(updated);
      setAzureRegionInput(cleanRegion);
      notify(
        "success",
        azureKeyInput.trim()
          ? `Đã lưu Azure Speech F0 (${cleanRegion}) cục bộ trên thiết bị.`
          : "Đã xóa khóa Azure Speech khỏi thiết bị."
      );
    } finally {
      setSavingAzure(false);
    }
  };

  const handleSaveElevenLabs = async () => {
    setSavingElevenLabs(true);
    try {
      const updated = await saveSettings({
        elevenLabsApiKey: elevenLabsKeyInput.trim(),
      });
      setSettings(updated);
      notify(
        "success",
        elevenLabsKeyInput.trim()
          ? "Đã lưu khóa ElevenLabs Multilingual cục bộ trên thiết bị."
          : "Đã xóa khóa ElevenLabs khỏi thiết bị."
      );
    } finally {
      setSavingElevenLabs(false);
    }
  };

  const handleSaveFptAi = async () => {
    setSavingFptAi(true);
    try {
      const updated = await saveSettings({
        fptAiApiKey: fptAiKeyInput.trim(),
      });
      setSettings(updated);
      notify(
        "success",
        fptAiKeyInput.trim()
          ? "Đã lưu khóa FPT.AI Voices cục bộ trên thiết bị."
          : "Đã xóa khóa FPT.AI khỏi thiết bị."
      );
    } finally {
      setSavingFptAi(false);
    }
  };

  const handleCreateAndCopySyncCode = async () => {
    setCreatingSyncCode(true);
    setSyncFeedback(null);
    setSyncCopied(false);
    try {
      const { code, payload } = await createLocalSyncCode();
      setGeneratedSyncCode(code);

      let copied = false;
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(code);
          copied = true;
        } catch {
          copied = false;
        }
      }
      setSyncCopied(copied);
      const summary = `${copied ? "Đã tạo & sao chép mã đồng bộ" : "Đã tạo mã đồng bộ"} (${code.length} ký tự · ${payload.progress.length} tiến độ, ${payload.bookmarks.length} dấu trang).`;
      setSyncFeedback(summary);
      notify("success", summary);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Không thể tạo mã đồng bộ.");
    } finally {
      setCreatingSyncCode(false);
    }
  };

  const handleImportSyncCode = async () => {
    if (!syncCodeInput.trim()) {
      notify("error", "Vui lòng dán mã đồng bộ TRUYENAM1 trước khi nhập.");
      return;
    }
    setImportingSyncCode(true);
    setSyncFeedback(null);
    try {
      const res = await importSyncCode(syncCodeInput);
      await refreshData();
      setSyncCodeInput("");
      const msg = `Đã đồng bộ ${res.progressMerged} tiến độ đọc và ${res.bookmarksAdded} dấu trang${res.settingsUpdated ? " (đã cập nhật cài đặt giao diện/giọng đọc, giữ nguyên khóa API)" : ""}.`;
      setSyncFeedback(msg);
      notify("success", msg);
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Mã đồng bộ không hợp lệ.");
    } finally {
      setImportingSyncCode(false);
    }
  };

  const handleRunWorkbench = async () => {
    const selectedNovel = novels.find((n) => n.id === workbenchNovelId);
    const selectedChapter = workbenchNovelId
      ? await getChapter(workbenchNovelId, workbenchChapterIndex)
      : undefined;
    if (!selectedChapter) {
      notify("error", "Vui lòng chọn chương để chạy trợ lý AI.");
      return;
    }

    if (workbenchAction === "explain-term" && !workbenchTerm.trim()) {
      notify("error", "Hãy nhập thuật ngữ hoặc tên nhân vật cần giải thích.");
      return;
    }

    setWorkbenchLoading(true);
    setWorkbenchResult("");
    setStatusMessage(null);

    try {
      const cleanChapterParagraphs = stripChapterImageMarkers(selectedChapter.paragraphs);
      const content =
        workbenchAction === "smooth-convert"
          ? cleanChapterParagraphs.slice(0, 4).join("\n\n")
          : cleanChapterParagraphs.join("\n\n");

      const res = await fetch("/api/ai", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKeyInput.trim() ? { "x-gemini-api-key": apiKeyInput.trim() } : {}),
        },
        body: JSON.stringify({
          action: workbenchAction,
          novelTitle: selectedNovel?.title,
          chapterTitle: selectedChapter.title,
          content,
          term: workbenchTerm.trim() || undefined,
        }),
      });

      const data = (await res.json()) as AIResponsePayload;
      if (!data.ok) {
        notify("error", data.error ?? "AI xử lý thất bại.");
        return;
      }

      setWorkbenchResult(data.result ?? "");
    } catch {
      notify("error", "Không thể kết nối tới /api/ai.");
    } finally {
      setWorkbenchLoading(false);
    }
  };

  return (
    <ViewTransition
      enter={{
        "nav-forward": "nav-forward",
        "nav-back": "nav-back",
        default: "none",
      }}
      exit={{
        "nav-forward": "nav-forward",
        "nav-back": "nav-back",
        default: "none",
      }}
      default="none"
    >
      <div
        className="min-h-[100dvh] w-full overflow-x-hidden transition-colors duration-200"
        style={{
          backgroundColor: "var(--reader-bg, #16171A)",
          color: "var(--reader-text, #C4C8D0)",
        }}
      >
        {/* Crisp Opaque Sticky Header (zero backdrop-blur) */}
        <header
          className="sticky top-0 z-30 border-b"
          style={{
            backgroundColor: "var(--reader-bg, #16171A)",
            borderColor: "var(--reader-border, #2E313B)",
            paddingTop: "env(safe-area-inset-top)",
          }}
        >
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-8 sm:py-3.5">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
              <Link
                href="/"
                transitionTypes={["nav-back"]}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors hover:border-[var(--reader-accent)]"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
                aria-label="Quay lại tủ truyện"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>

              <Link href="/" transitionTypes={["nav-back"]} className="shrink-0">
                <BrandLogo compact />
              </Link>

              <span
                aria-hidden="true"
                className="hidden h-5 w-px sm:block"
                style={{ backgroundColor: "var(--reader-border, #2E313B)" }}
              />

              <div className="min-w-0">
                <h1 className="font-reader-literata truncate text-base font-semibold tracking-[-0.01em] sm:text-lg">
                  Studio biên tập & đồng bộ
                </h1>
                <p className="truncate text-xs" style={{ color: "var(--reader-muted, #848B98)" }}>
                  Nhập EPUB/TXT, đồng bộ thiết bị & Trợ lý AI
                </p>
              </div>
            </div>

            <Link
              href="/"
              transitionTypes={["nav-back"]}
              className="hidden shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-opacity hover:opacity-85 sm:inline-flex"
              style={{
                backgroundColor: "var(--reader-surface, #1F2127)",
                borderColor: "var(--reader-border, #2E313B)",
              }}
            >
              <Library className="h-3.5 w-3.5" />
              <span>Tủ truyện</span>
            </Link>
          </div>
        </header>

        <main
          className="mx-auto max-w-6xl space-y-7 px-4 py-6 sm:px-8 sm:py-8"
          style={{ paddingBottom: "calc(5.75rem + env(safe-area-inset-bottom))" }}
        >
          {/* Quick-Jump Anchor Bar */}
          <nav
            aria-label="Điều hướng nhanh Studio"
            className="scrollbar-none flex items-center gap-2 overflow-x-auto pb-1"
          >
            {[
              { href: "#studio-import", label: "Nhập truyện" },
              { href: "#studio-manage", label: "Quản lý tủ sách" },
              { href: "#studio-sync", label: "Đồng bộ & Sao lưu" },
              { href: "#studio-ai", label: "AI & Kho giọng" },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors hover:border-[var(--reader-accent)]"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: "var(--reader-border, #2E313B)",
                  color: "var(--reader-text, #C4C8D0)",
                }}
              >
                {item.label}
              </a>
            ))}
          </nav>

          {statusMessage && (
            <div
              className="flex items-start gap-2.5 rounded-2xl border p-4 text-sm"
              style={{
                backgroundColor: "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                borderColor: statusMessage.type === "success" ? "#10B981" : "#EF4444",
              }}
            >
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{
                  color: statusMessage.type === "success" ? "#10B981" : "#EF4444",
                }}
              />
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* Section: Smart Importer */}
          <section
            id="studio-import"
            className="scroll-mt-24 rounded-3xl border p-5 sm:p-7"
            style={{
              backgroundColor: "var(--reader-surface, #1F2127)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span
                  className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    backgroundColor:
                      "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 15%, transparent))",
                    color: "var(--reader-accent, #D99B52)",
                  }}
                >
                  <Upload className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-reader-literata text-lg font-semibold tracking-[-0.01em] sm:text-xl">
                    Nhập truyện thông minh
                  </h2>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--reader-muted, #848B98)" }}>
                    Hỗ trợ .EPUB, .TXT, sao lưu .JSON hoặc dán văn bản trực tiếp
                  </p>
                </div>
              </div>

              <div
                className="flex gap-1 rounded-full border p-1"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setImportInputTab("file")}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor:
                      importInputTab === "file" ? "var(--reader-accent, #D99B52)" : "transparent",
                    color: importInputTab === "file" ? "#FFFFFF" : "inherit",
                  }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Tải tệp</span>
                </button>
                <button
                  type="button"
                  onClick={() => setImportInputTab("paste")}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor:
                      importInputTab === "paste" ? "var(--reader-accent, #D99B52)" : "transparent",
                    color: importInputTab === "paste" ? "#FFFFFF" : "inherit",
                  }}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  <span>Dán văn bản</span>
                </button>
              </div>
            </div>

            {importInputTab === "file" ? (
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleFileProcess(file);
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed p-7 text-center transition-colors"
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
                  <Loader2 className="h-8 w-8 animate-spin" />
                ) : (
                  <Upload className="h-8 w-8" style={{ color: "var(--reader-accent, #D99B52)" }} />
                )}
                <p className="mt-3 text-sm font-semibold">
                  Chọn file từ iPhone Files hoặc kéo thả từ máy tính
                </p>
                <p className="mt-1 text-xs" style={{ color: "var(--reader-muted, #848B98)" }}>
                  Hỗ trợ .epub, .txt, .json — tự động tách chương & lọc dòng quảng cáo
                </p>
                <input
                  type="file"
                  accept=".epub,.txt,.json,application/epub+zip,text/plain,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void handleFileProcess(file);
                  }}
                />
              </label>
            ) : (
              <div className="space-y-3.5">
                <textarea
                  rows={6}
                  value={pasteInputText}
                  onChange={(e) => setPasteInputText(e.target.value)}
                  placeholder={
                    'Dán nội dung 1 hoặc nhiều chương (tự tách theo "Chương X", "Hồi X")...'
                  }
                  className="w-full rounded-2xl border px-3.5 py-3 text-base leading-relaxed outline-none transition-colors focus:border-[var(--reader-accent)]"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                    color: "var(--reader-text, #C4C8D0)",
                  }}
                />
                <button
                  type="button"
                  disabled={!pasteInputText.trim()}
                  onClick={() => {
                    const parsed = parseTxtToChapters(
                      pasteInputText,
                      newTitle.trim() || "Truyện dán tay"
                    );
                    if (parsed.chapters.length === 0) {
                      notify("error", "Không trích xuất được chương nào từ văn bản đã dán.");
                      return;
                    }
                    setParsedImport(parsed);
                    if (!newTitle.trim()) setNewTitle(parsed.suggestedTitle);
                    notify(
                      "success",
                      `Đã tách ${parsed.chapters.length} chương từ văn bản dán (lọc ${parsed.removedSpamLines} dòng rác).`
                    );
                  }}
                  className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-45"
                  style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                >
                  <FileText className="h-4 w-4" />
                  <span>Phân tích & tách chương</span>
                </button>
              </div>
            )}

            {/* Parsed Preview & Save Options */}
            {parsedImport && (
              <div
                className="mt-5 space-y-4 rounded-2xl border p-4 sm:p-5"
                style={{
                  backgroundColor: "var(--reader-surface-elevated, var(--reader-bg, #16171A))",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <FileText
                      className="h-4 w-4"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    />
                    <span>
                      Phát hiện {parsedImport.chapters.length} chương · Đã lọc{" "}
                      {parsedImport.removedSpamLines} dòng rác
                    </span>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setImportMode("new")}
                      className="rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor:
                          importMode === "new" ? "var(--reader-accent, #D99B52)" : "transparent",
                        borderColor:
                          importMode === "new"
                            ? "var(--reader-accent, #D99B52)"
                            : "var(--reader-border, #2E313B)",
                        color: importMode === "new" ? "#FFFFFF" : "inherit",
                      }}
                    >
                      Tạo truyện mới
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode("append")}
                      className="rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor:
                          importMode === "append" ? "var(--reader-accent, #D99B52)" : "transparent",
                        borderColor:
                          importMode === "append"
                            ? "var(--reader-accent, #D99B52)"
                            : "var(--reader-border, #2E313B)",
                        color: importMode === "append" ? "#FFFFFF" : "inherit",
                      }}
                    >
                      Thêm vào truyện có sẵn
                    </button>
                  </div>
                </div>

                {importMode === "append" ? (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium">
                      Chọn bộ truyện muốn nối thêm chương:
                    </label>
                    <select
                      value={targetNovelId}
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
                    {parsedImport.suggestedCoverUrl && (
                      <div
                        className="flex items-center gap-3.5 rounded-xl border p-3"
                        style={{
                          backgroundColor: "var(--reader-bg, #16171A)",
                          borderColor: "var(--reader-border, #2E313B)",
                        }}
                      >
                        <div className="book-cover-frame relative aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-r-md rounded-l-[2px] shadow">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={parsedImport.suggestedCoverUrl}
                            alt="Ảnh bìa từ EPUB"
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="text-xs">
                          <div className="font-semibold">
                            Đã trích xuất ảnh bìa sẵn từ file EPUB
                          </div>
                          <div className="mt-0.5" style={{ color: "var(--reader-muted, #848B98)" }}>
                            Ảnh bìa này sẽ tự động được dùng khi lưu bộ truyện.
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-medium">Tên truyện</label>
                        <input
                          type="text"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                          style={{
                            backgroundColor: "var(--reader-bg, #16171A)",
                            borderColor: "var(--reader-border, #2E313B)",
                            color: "var(--reader-text, #C4C8D0)",
                          }}
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-medium">Tác giả</label>
                        <input
                          type="text"
                          value={newAuthor}
                          onChange={(e) => setNewAuthor(e.target.value)}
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
                        value={newGenres}
                        onChange={(e) => setNewGenres(e.target.value)}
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
                        <label className="text-xs font-medium">Mô tả truyện</label>
                        <button
                          type="button"
                          onClick={() => void handleAiGenerateMetadata()}
                          disabled={aiGeneratingMeta}
                          className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                          style={{
                            borderColor: "var(--reader-accent, #D99B52)",
                            color: "var(--reader-accent, #D99B52)",
                          }}
                        >
                          {aiGeneratingMeta ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Wand2 className="h-3 w-3" />
                          )}
                          <span>AI tự tạo mô tả & thể loại</span>
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        value={newDescription}
                        onChange={(e) => setNewDescription(e.target.value)}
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

                {/* Chapter Preview List */}
                <div
                  className="max-h-36 overflow-y-auto rounded-xl border p-3 text-xs"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  {parsedImport.chapters.slice(0, 12).map((ch) => (
                    <div key={ch.index} className="flex items-center justify-between py-1">
                      <span className="truncate font-medium">{ch.title}</span>
                      <span
                        className="shrink-0 pl-2 tabular-nums"
                        style={{ color: "var(--reader-muted, #848B98)" }}
                      >
                        {ch.wordCount} từ
                      </span>
                    </div>
                  ))}
                  {parsedImport.chapters.length > 12 && (
                    <div
                      className="pt-1 text-center"
                      style={{ color: "var(--reader-muted, #848B98)" }}
                    >
                      ... và {parsedImport.chapters.length - 12} chương nữa
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleSaveImportedNovel()}
                  disabled={savingImport}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                >
                  {savingImport ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <BookPlus className="h-4 w-4" />
                  )}
                  <span>
                    {importMode === "append"
                      ? `Thêm ${parsedImport.chapters.length} chương vào truyện`
                      : `Lưu bộ truyện (${parsedImport.chapters.length} chương)`}
                  </span>
                </button>
              </div>
            )}
          </section>

          {/* Section: Novel & Chapter Manager */}
          <section
            id="studio-manage"
            className="scroll-mt-24 rounded-3xl border p-5 sm:p-7"
            style={{
              backgroundColor: "var(--reader-surface, #1F2127)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span
                  className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    backgroundColor:
                      "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 15%, transparent))",
                    color: "var(--reader-accent, #D99B52)",
                  }}
                >
                  <Library className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-reader-literata text-lg font-semibold tracking-[-0.01em] sm:text-xl">
                    Quản lý & Dọn chương ({novels.length} bộ)
                  </h2>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--reader-muted, #848B98)" }}>
                    Đổi bìa, dọn chương rác EPUB, nối thêm chương hoặc xóa truyện
                  </p>
                </div>
              </div>

              {SEED_NOVELS.some((s) => !novels.some((n) => n.id === s.id)) && (
                <button
                  type="button"
                  onClick={() =>
                    void (async () => {
                      const count = await restoreSeedNovels();
                      await refreshData();
                      notify("success", `Đã khôi phục ${count} bộ truyện mẫu.`);
                    })()
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-opacity hover:opacity-85"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Khôi phục truyện mẫu</span>
                </button>
              )}
            </div>

            {novels.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--reader-muted, #848B98)" }}>
                Chưa có bộ truyện nào. Hãy tải tệp hoặc dán nội dung ở mục 01.
              </p>
            ) : (
              <div
                className="divide-y overflow-hidden rounded-2xl border"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                {novels.map((n) => (
                  <div
                    key={n.id}
                    className="flex items-center justify-between gap-3 px-4 py-3.5"
                    style={{ borderColor: "var(--reader-border, #2E313B)" }}
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className="book-cover-frame relative aspect-[2/3] w-10 shrink-0 overflow-hidden rounded-r-md rounded-l-[2px] shadow-sm">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={n.coverUrl}
                          alt={n.title}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="font-reader-literata truncate text-sm font-semibold">
                          {n.title}
                        </div>
                        <div
                          className="mt-0.5 truncate text-xs tabular-nums"
                          style={{ color: "var(--reader-muted, #848B98)" }}
                        >
                          {n.author} · {n.chapterCount} chương
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setQuickAddTargetId(n.id);
                          setQuickAddKey((k) => k + 1);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-85"
                        style={{
                          borderColor: "var(--reader-border, #2E313B)",
                        }}
                      >
                        <BookPlus className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Thêm chương</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setManagingNovel(n)}
                        className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-85"
                        style={{
                          backgroundColor:
                            "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                          borderColor: "var(--reader-border, #2E313B)",
                        }}
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                        <span>Quản lý / Xóa</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Section: Backup & Sync */}
          <section
            id="studio-sync"
            className="scroll-mt-24 rounded-3xl border p-5 sm:p-7"
            style={{
              backgroundColor: "var(--reader-surface, #1F2127)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            <div className="mb-4 flex items-start gap-3">
              <span
                className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor:
                    "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 15%, transparent))",
                  color: "var(--reader-accent, #D99B52)",
                }}
              >
                <RefreshCw className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-reader-literata text-lg font-semibold tracking-[-0.01em] sm:text-xl">
                  Sao lưu & Chuyển dữ liệu nhanh
                </h2>
                <p
                  className="mt-1 text-xs leading-relaxed sm:text-sm"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  Xuất toàn bộ tủ truyện, tiến độ đọc, bookmark và cài đặt giao diện thành 1 file{" "}
                  <code>.json</code> để chuyển qua AirDrop / iCloud / Zalo giữa máy tính và điện
                  thoại.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => void handleExportBackup()}
                className="inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-3.5 text-sm font-semibold transition-opacity hover:opacity-85"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <Download className="h-4 w-4" style={{ color: "var(--reader-accent, #D99B52)" }} />
                <span>Xuất file sao lưu (.json)</span>
              </button>

              <label
                className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-2xl border px-4 py-3.5 text-sm font-semibold transition-opacity hover:opacity-85"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <Upload className="h-4 w-4" style={{ color: "var(--reader-accent, #D99B52)" }} />
                <span>Nhập file sao lưu (.json)</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void handleFileProcess(file);
                  }}
                />
              </label>
            </div>

            {/* Quick Cross-Device Sync Code Card */}
            <div
              className="mt-5 space-y-3.5 rounded-2xl border p-4 sm:p-5"
              style={{
                backgroundColor: "var(--reader-bg, #16171A)",
                borderColor: "var(--reader-border, #2E313B)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <RefreshCw
                    className="h-4 w-4"
                    style={{ color: "var(--reader-accent, #D99B52)" }}
                  />
                  <h3 className="font-reader-literata text-base font-semibold">
                    Đồng bộ nhanh Laptop ↔ Điện thoại
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCreateAndCopySyncCode()}
                  disabled={creatingSyncCode}
                  className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                >
                  {creatingSyncCode ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : syncCopied ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{syncCopied ? "Đã sao chép mã đồng bộ" : "Tạo & sao chép mã đồng bộ"}</span>
                </button>
              </div>

              <p
                className="text-xs leading-relaxed"
                style={{ color: "var(--reader-muted, #848B98)" }}
              >
                Chuyển nhanh tiến độ đọc, dấu trang & cài đặt giao diện qua 1 chuỗi gọn nhẹ (không
                chứa API Key cá nhân, không xóa truyện có sẵn trên thiết bị đích).
              </p>

              {generatedSyncCode && (
                <div className="space-y-1.5">
                  <div
                    className="flex items-center justify-between text-[11px]"
                    style={{ color: "var(--reader-muted, #848B98)" }}
                  >
                    <span className="tabular-nums">
                      Mã đồng bộ vừa tạo ({generatedSyncCode.length} ký tự)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
                          void navigator.clipboard
                            .writeText(generatedSyncCode)
                            .then(() => setSyncCopied(true));
                        }
                      }}
                      className="font-semibold underline"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    >
                      Sao chép lại
                    </button>
                  </div>
                  <textarea
                    readOnly
                    rows={2}
                    value={generatedSyncCode}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Mã đồng bộ vừa tạo"
                    className="w-full rounded-xl border px-3 py-2 font-mono text-base outline-none"
                    style={{
                      backgroundColor:
                        "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
              )}

              <div className="space-y-2 pt-1">
                <label htmlFor="sync-code-import-input" className="block text-xs font-semibold">
                  Dán mã đồng bộ từ thiết bị khác
                </label>
                <textarea
                  id="sync-code-import-input"
                  rows={2}
                  value={syncCodeInput}
                  onChange={(e) => setSyncCodeInput(e.target.value)}
                  placeholder="Dán mã bắt đầu bằng TRUYENAM1: hoặc TRUYENAM1Z:..."
                  className="w-full rounded-xl border px-3 py-2 font-mono text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                    borderColor: "var(--reader-border, #2E313B)",
                    color: "var(--reader-text, #C4C8D0)",
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleImportSyncCode()}
                    disabled={importingSyncCode || !syncCodeInput.trim()}
                    className="inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-45"
                    style={{
                      backgroundColor:
                        "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                      borderColor: "var(--reader-accent, #D99B52)",
                      color: "var(--reader-accent, #D99B52)",
                    }}
                  >
                    {importingSyncCode ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>Nhập mã đồng bộ</span>
                  </button>
                  {syncFeedback && (
                    <span
                      className="text-xs font-medium"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    >
                      {syncFeedback}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Section: Gemini API Config, Azure Speech F0 & AI Workbench */}
          <section
            id="studio-ai"
            className="scroll-mt-24 rounded-3xl border p-5 sm:p-7"
            style={{
              backgroundColor: "var(--reader-surface, #1F2127)",
              borderColor: "var(--reader-border, #2E313B)",
            }}
          >
            <div className="mb-5 flex items-start gap-3">
              <span
                className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor:
                    "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 15%, transparent))",
                  color: "var(--reader-accent, #D99B52)",
                }}
              >
                <Sparkles className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-reader-literata text-lg font-semibold tracking-[-0.01em] sm:text-xl">
                  Cấu hình & Trợ lý AI đọc truyện
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: "var(--reader-muted, #848B98)" }}>
                  Gemini 4 Neon → Argon → Hydrogen → 3.5 Flash-Lite (`store: false`) · Khóa cá nhân
                  lưu 100% cục bộ
                </p>
              </div>
            </div>

            {/* API Keys Grid: Gemini + Azure Speech F0 + Google Cloud Neural2 */}
            <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* Gemini API Key Card */}
              <div
                className="flex flex-col justify-between rounded-2xl border p-4"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <div>
                  <label className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                    <KeyRound
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    />
                    <span>Gemini API Key cá nhân (tùy chọn — máy chủ đã tích hợp sẵn)</span>
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder="AIzaSy... (hoặc dùng GEMINI_API_KEY)"
                      className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor:
                          "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveApiKey()}
                      disabled={savingKey}
                      className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                      style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                    >
                      {savingKey ? "Đang lưu..." : "Lưu khóa API"}
                    </button>
                  </div>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <p
                    className="text-xs leading-relaxed"
                    style={{ color: "var(--reader-muted, #848B98)" }}
                  >
                    {settings?.geminiApiKey
                      ? "Đã cấu hình khóa Gemini cá nhân cục bộ trên thiết bị này."
                      : "Lưu 100% cục bộ trong IndexedDB để tóm tắt chương & giải thích thuật ngữ không giới hạn."}
                  </p>
                  <button
                    type="button"
                    onClick={() => setVoiceStudioOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition hover:opacity-90"
                    style={{
                      borderColor: "var(--reader-accent, #D99B52)",
                      color: "var(--reader-accent, #D99B52)",
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Phòng thu giọng Gemini 3.8
                  </button>
                </div>
              </div>

              {/* Azure Speech F0 Setup Card */}
              <div
                className="flex flex-col justify-between rounded-2xl border p-4"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold">
                    <Volume2
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    />
                    <span>Azure Speech F0 (Miễn phí 500k ký tự/tháng · &lt;350ms)</span>
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto]">
                    <input
                      type="password"
                      value={azureKeyInput}
                      onChange={(e) => setAzureKeyInput(e.target.value)}
                      placeholder="Azure Speech Key (tùy chọn)..."
                      aria-label="Azure Speech Key"
                      className="min-w-0 rounded-xl border px-3 py-2 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor:
                          "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    />
                    <select
                      value={azureRegionInput}
                      onChange={(e) => setAzureRegionInput(e.target.value)}
                      aria-label="Azure Speech Region"
                      className="rounded-xl border px-3 py-2 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor:
                          "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    >
                      <option value="southeastasia">southeastasia (SG)</option>
                      <option value="eastasia">eastasia (HK)</option>
                      <option value="japaneast">japaneast (JP)</option>
                      <option value="koreacentral">koreacentral (KR)</option>
                      <option value="eastus">eastus (US)</option>
                      <option value="westus2">westus2 (US)</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleSaveAzureSpeech()}
                      disabled={savingAzure}
                      className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                      style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                    >
                      {savingAzure ? "Đang lưu..." : "Lưu khóa Azure"}
                    </button>
                  </div>
                </div>
                <p
                  className="mt-2.5 text-xs leading-relaxed"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  {settings?.azureSpeechKey
                    ? `Đã kích hoạt Azure Speech F0 (${settings.azureSpeechRegion || "southeastasia"}) cục bộ — tự động bật giọng Neural tiếng Việt <350ms.`
                    : "Khóa chỉ lưu 100% cục bộ trong IndexedDB (không bao giờ đồng bộ ra ngoài). Nhập khóa F0 miễn phí để tự động bật giọng Neural tiếng Việt siêu mượt <350ms."}
                </p>
              </div>

              {/* Google Cloud TTS Neural2 Setup Card */}
              <div
                className="flex flex-col justify-between rounded-2xl border p-4"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold">
                    <Volume2
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    />
                    <span>Google Cloud TTS Chirp 3: HD &amp; Neural2 (1 triệu ký tự/tháng)</span>
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="password"
                      value={googleTtsKeyInput}
                      onChange={(e) => setGoogleTtsKeyInput(e.target.value)}
                      placeholder="Google Cloud TTS API Key..."
                      aria-label="Google Cloud TTS API Key"
                      className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor:
                          "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveGoogleTts()}
                      disabled={savingGoogleTts}
                      className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                      style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                    >
                      {savingGoogleTts ? "Đang lưu..." : "Lưu khóa Google"}
                    </button>
                  </div>
                </div>
                <p
                  className="mt-2.5 text-xs leading-relaxed"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  {settings?.googleCloudApiKey
                    ? "Đã kích hoạt Google Cloud Chirp 3: HD (tự dự phòng vi-VN-Neural2-A/D nếu lỗi) cục bộ."
                    : "Lưu 100% cục bộ trong IndexedDB (không bao giờ đồng bộ ra ngoài). Hỗ trợ Chirp 3: HD & Neural2 tiếng Việt."}
                </p>
              </div>

              {/* ElevenLabs Multilingual v2 Setup Card */}
              <div
                className="flex flex-col justify-between rounded-2xl border p-4"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold">
                    <Volume2
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    />
                    <span>ElevenLabs Multilingual v2 (Giọng điện ảnh)</span>
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="password"
                      value={elevenLabsKeyInput}
                      onChange={(e) => setElevenLabsKeyInput(e.target.value)}
                      placeholder="ElevenLabs API Key..."
                      aria-label="ElevenLabs API Key"
                      className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor:
                          "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveElevenLabs()}
                      disabled={savingElevenLabs}
                      className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                      style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                    >
                      {savingElevenLabs ? "Đang lưu..." : "Lưu khóa"}
                    </button>
                  </div>
                </div>
                <p
                  className="mt-2.5 text-xs leading-relaxed"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  {settings?.elevenLabsApiKey
                    ? "Đã kích hoạt ElevenLabs Multilingual v2 cục bộ trên thiết bị."
                    : "Lưu 100% cục bộ trong IndexedDB (không đồng bộ ra ngoài). Dùng cho các giọng Rachel & Adam."}
                </p>
              </div>

              {/* FPT.AI Voices v5 Setup Card */}
              <div
                className="flex flex-col justify-between rounded-2xl border p-4"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold">
                    <Volume2
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--reader-accent, #D99B52)" }}
                    />
                    <span>FPT.AI Voices (Thuần Việt · Ban Mai / Lê Minh)</span>
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="password"
                      value={fptAiKeyInput}
                      onChange={(e) => setFptAiKeyInput(e.target.value)}
                      placeholder="FPT.AI API Key..."
                      aria-label="FPT.AI API Key"
                      className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                      style={{
                        backgroundColor:
                          "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                        borderColor: "var(--reader-border, #2E313B)",
                        color: "var(--reader-text, #C4C8D0)",
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveFptAi()}
                      disabled={savingFptAi}
                      className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                      style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                    >
                      {savingFptAi ? "Đang lưu..." : "Lưu khóa"}
                    </button>
                  </div>
                </div>
                <p
                  className="mt-2.5 text-xs leading-relaxed"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  {settings?.fptAiApiKey
                    ? "Đã kích hoạt FPT.AI Voices (Ban Mai, Linh San, Lê Minh, Gia Hào) cục bộ."
                    : "Lưu 100% cục bộ trong IndexedDB (không đồng bộ ra ngoài). Phát âm Hán-Việt chuẩn xác."}
                </p>
              </div>
            </div>

            {/* AI Workbench */}
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium">Chọn truyện</label>
                  <select
                    value={workbenchNovelId}
                    onChange={(e) => setWorkbenchNovelId(e.target.value)}
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  >
                    {novels.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium">Chọn chương</label>
                  <select
                    value={workbenchChapterIndex}
                    onChange={(e) => setWorkbenchChapterIndex(Number(e.target.value))}
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  >
                    {workbenchChapters.map((ch) => (
                      <option key={ch.id} value={ch.index}>
                        {ch.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium">Tác vụ AI</label>
                  <select
                    value={workbenchAction}
                    onChange={(e) => setWorkbenchAction(e.target.value as AIActionType)}
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  >
                    <option value="summarize-chapter">Tóm tắt chương</option>
                    <option value="explain-term">Giải thích thuật ngữ</option>
                    <option value="smooth-convert">Biên tập mượt văn convert</option>
                  </select>
                </div>
              </div>

              {workbenchAction === "explain-term" && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium">
                    Thuật ngữ / Cảnh giới / Nhân vật cần giải thích
                  </label>
                  <input
                    type="text"
                    value={workbenchTerm}
                    onChange={(e) => setWorkbenchTerm(e.target.value)}
                    placeholder="Ví dụ: Linh Thai bích lũy, Đan Dương Tử, Ly Châu Động Thiên..."
                    className="w-full rounded-xl border px-3.5 py-2.5 text-base outline-none transition-colors focus:border-[var(--reader-accent)]"
                    style={{
                      backgroundColor: "var(--reader-bg, #16171A)",
                      borderColor: "var(--reader-border, #2E313B)",
                      color: "var(--reader-text, #C4C8D0)",
                    }}
                  />
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleRunWorkbench()}
                disabled={workbenchLoading}
                className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
              >
                {workbenchLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="h-4 w-4" />
                )}
                <span>Chạy Trợ lý AI</span>
              </button>

              {workbenchResult && (
                <div
                  className="mt-3 rounded-2xl border p-5"
                  style={{
                    backgroundColor: "var(--reader-surface-elevated, var(--reader-bg, #16171A))",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  <MarkdownText text={workbenchResult} />
                </div>
              )}
            </div>
          </section>
        </main>

        {/* Mobile Bottom Navigation (Opaque surface — zero backdrop-blur) */}
        <nav
          className="fixed inset-x-0 bottom-0 z-30 border-t sm:hidden"
          style={{
            backgroundColor: "var(--reader-surface, #1F2127)",
            borderColor: "var(--reader-border, #2E313B)",
            paddingBottom: "env(safe-area-inset-bottom)",
          }}
        >
          <div className="grid grid-cols-2 py-1.5">
            <Link
              href="/"
              className="flex flex-col items-center gap-0.5 py-1 text-[11px] font-medium"
              style={{ color: "var(--reader-text, #C4C8D0)" }}
            >
              <Library className="h-5 w-5" />
              <span>Tủ truyện</span>
            </Link>
            <Link
              href="/studio"
              className="flex flex-col items-center gap-0.5 py-1 text-[11px] font-semibold"
              style={{ color: "var(--reader-accent, #D99B52)" }}
            >
              <Sparkles className="h-5 w-5" />
              <span>Studio</span>
            </Link>
          </div>
        </nav>

        {/* Quick Append Chapters Modal */}
        <AddNovelModal
          key={quickAddKey}
          open={quickAddTargetId !== null}
          novels={novels}
          initialMode="append"
          initialTargetNovelId={quickAddTargetId ?? undefined}
          geminiApiKey={apiKeyInput}
          onClose={() => setQuickAddTargetId(null)}
          onSuccess={async (msg) => {
            await refreshData();
            notify("success", msg);
          }}
        />

        {/* Manage Novel Modal */}
        <ManageNovelModal
          novel={managingNovel}
          onClose={() => setManagingNovel(null)}
          onRequestAddChapters={(novelId) => {
            setQuickAddTargetId(novelId);
            setQuickAddKey((k) => k + 1);
          }}
          onChanged={async (msg) => {
            await refreshData();
            notify("success", msg);
          }}
        />
        <GeminiVoiceStudioModal
          open={voiceStudioOpen}
          onClose={() => setVoiceStudioOpen(false)}
          geminiApiKey={apiKeyInput}
          onSelectVoice={(voiceId) => {
            void (async () => {
              const current = await getSettings();
              const updated = await saveSettings({
                tts: { ...current.tts, voiceId, provider: "edge-tts", pitch: 0 },
              });
              setSettings(updated);
              notify("success", "Đã lưu & chọn giọng Gemini 3.8 mới.");
            })();
          }}
        />
      </div>
    </ViewTransition>
  );
}
