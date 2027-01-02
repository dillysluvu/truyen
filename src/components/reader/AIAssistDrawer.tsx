"use client";

import { MarkdownText } from "@/components/common/MarkdownText";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  X,
  Sparkles,
  BookText,
  Wand2,
  Search,
  Loader2,
  Eye,
  EyeOff,
  Copy,
  Check,
  RefreshCw,
  BookMarked,
  ChevronDown,
  ChevronUp,
  Users,
} from "lucide-react";
import {
  deleteAICache,
  getAICache,
  getChapter,
  getNovelGlossary,
  getVisibleCharacterLore,
  makeSummaryCacheKey,
  makeTermCacheKey,
  setAICache,
  upsertCharacterLoreEntries,
  type AICacheEntry,
} from "@/lib/db/database";
import type {
  AIActionType,
  AIRequestPayload,
  AIResponsePayload,
  Chapter,
  CharacterLoreCategory,
  CharacterLoreEntry,
} from "@/types/novel";
import { stripChapterImageMarkers } from "@/lib/reading/chapterImages";

interface AIAssistDrawerProps {
  open: boolean;
  onClose: () => void;
  novelTitle: string;
  currentChapter: Chapter;
  previousChapter?: Chapter;
  geminiApiKey?: string;
  smoothedParagraphs: string[] | null;
  useSmoothedView: boolean;
  onApplySmoothed: (paragraphs: string[]) => void;
  onToggleSmoothedView: (enabled: boolean) => void;
  initialTerm?: string;
  autoExplainNonce?: number;
}

type LastCachedAction = { kind: "summary" } | { kind: "term"; term: string } | null;

export function AIAssistDrawer({
  open,
  onClose,
  novelTitle,
  currentChapter,
  previousChapter,
  geminiApiKey,
  smoothedParagraphs,
  useSmoothedView,
  onApplySmoothed,
  onToggleSmoothedView,
  initialTerm,
  autoExplainNonce,
}: AIAssistDrawerProps) {
  const novelId = currentChapter.novelId;
  const [term, setTerm] = useState("");
  const [loadingAction, setLoadingAction] = useState<AIActionType | null>(null);
  const [resultText, setResultText] = useState<string>("");
  const [resultHeading, setResultHeading] = useState<string>("");
  const [resultModelUsed, setResultModelUsed] = useState<string>("");
  const [resultFromCache, setResultFromCache] = useState<boolean>(false);
  const [lastAction, setLastAction] = useState<LastCachedAction>(null);
  const [glossary, setGlossary] = useState<AICacheEntry[]>([]);
  const [glossaryExpanded, setGlossaryExpanded] = useState<boolean>(true);
  const [loreEntries, setLoreEntries] = useState<CharacterLoreEntry[]>([]);
  const [loreCategory, setLoreCategory] = useState<"all" | CharacterLoreCategory>("all");
  const [loreExpanded, setLoreExpanded] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const lastHandledNonceRef = useRef<number>(0);
  const streamAbortRef = useRef<AbortController | null>(null);

  const abortActiveStream = useCallback(() => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      abortActiveStream();
    }
  }, [open, abortActiveStream]);

  useEffect(() => {
    return () => {
      abortActiveStream();
    };
  }, [abortActiveStream]);

  const callAI = useCallback(
    async (payload: AIRequestPayload): Promise<AIResponsePayload> => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (geminiApiKey?.trim()) {
        headers["x-gemini-api-key"] = geminiApiKey.trim();
      }

      const res = await fetch("/api/ai", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as AIResponsePayload;
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Không thể kết nối Trợ lý AI.");
      }
      return data;
    },
    [geminiApiKey]
  );

  const streamAI = useCallback(
    async (
      payload: AIRequestPayload,
      handlers: {
        onMeta?: (modelUsed: string) => void;
        onDelta?: (chunk: string, accumulated: string) => void;
      }
    ): Promise<{ result: string; modelUsed: string }> => {
      abortActiveStream();
      const controller = new AbortController();
      streamAbortRef.current = controller;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (geminiApiKey?.trim()) {
        headers["x-gemini-api-key"] = geminiApiKey.trim();
      }

      try {
        const res = await fetch("/api/ai", {
          method: "POST",
          headers,
          body: JSON.stringify({ ...payload, stream: true }),
          signal: controller.signal,
        });

        const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
        if (res.ok && contentType.includes("text/event-stream") && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let accumulated = "";
          let modelUsed = "";

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const rawJson = trimmed.slice(5).trim();
              if (!rawJson) continue;
              let event: {
                type?: string;
                modelUsed?: string;
                text?: string;
                error?: string;
              };
              try {
                event = JSON.parse(rawJson) as typeof event;
              } catch {
                continue;
              }
              if (event.type === "meta" && event.modelUsed) {
                modelUsed = event.modelUsed;
                handlers.onMeta?.(modelUsed);
              } else if (event.type === "delta" && event.text) {
                accumulated += event.text;
                handlers.onDelta?.(event.text, accumulated);
              } else if (event.type === "error") {
                throw new Error(event.error || "Luồng phản hồi AI bị gián đoạn.");
              }
            }
          }

          return { result: accumulated.trim(), modelUsed };
        }

        const data = (await res.json()) as AIResponsePayload;
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Không thể kết nối Trợ lý AI.");
        }
        const text = (data.result || "").trim();
        if (data.modelUsed) handlers.onMeta?.(data.modelUsed);
        if (text) handlers.onDelta?.(text, text);
        return { result: text, modelUsed: data.modelUsed || "" };
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null;
        }
      }
    },
    [abortActiveStream, geminiApiKey]
  );

  const runSummarize = useCallback(
    async (bypassCache = false) => {
      const target = previousChapter ?? currentChapter;
      const heading = previousChapter
        ? `Tóm tắt chương trước (${target.title})`
        : `Tóm tắt ${target.title}`;
      const cacheKey = makeSummaryCacheKey(novelId, target.index);

      setError(null);

      if (!bypassCache) {
        try {
          const cached = await getAICache(cacheKey);
          if (cached?.result) {
            setResultHeading(heading);
            setResultText(cached.result);
            setResultFromCache(true);
            setLastAction({ kind: "summary" });
            return;
          }
        } catch {
          // Proceed to live AI call if IndexedDB read fails
        }
      }

      setLoadingAction("summarize-chapter");
      setResultHeading(heading);
      setResultText("");
      setResultModelUsed("");
      setResultFromCache(false);
      setLastAction({ kind: "summary" });
      try {
        const { result, modelUsed } = await streamAI(
          {
            action: "summarize-chapter",
            novelTitle,
            chapterTitle: target.title,
            content: stripChapterImageMarkers(target.paragraphs).join("\n\n").slice(0, 12000),
          },
          {
            onMeta: (m) => setResultModelUsed(m),
            onDelta: (_chunk, acc) => setResultText(acc),
          }
        );
        setResultText(result);
        setResultModelUsed(modelUsed);

        if (result) {
          try {
            await setAICache({
              id: cacheKey,
              novelId,
              kind: "summary",
              chapterIndex: target.index,
              result,
            });
          } catch {
            // Ignore cache write errors
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Lỗi gọi AI.");
      } finally {
        setLoadingAction(null);
      }
    },
    [currentChapter, novelId, novelTitle, previousChapter, streamAI]
  );

  const runExplainTerm = useCallback(
    async (rawTerm: string, bypassCache = false) => {
      const cleanedTerm = rawTerm.trim();
      if (!cleanedTerm) return;

      const cacheKey = makeTermCacheKey(novelId, cleanedTerm);
      setError(null);

      if (!bypassCache) {
        try {
          const cached = await getAICache(cacheKey);
          if (cached?.result) {
            const displayTerm = cached.term || cleanedTerm;
            setResultHeading(`Giải thích: ${displayTerm}`);
            setResultText(cached.result);
            setResultFromCache(true);
            setLastAction({ kind: "term", term: displayTerm });
            return;
          }
        } catch {
          // Proceed to live AI call if IndexedDB read fails
        }
      }

      setLoadingAction("explain-term");
      setResultHeading(`Giải thích: ${cleanedTerm}`);
      setResultText("");
      setResultModelUsed("");
      setResultFromCache(false);
      setLastAction({ kind: "term", term: cleanedTerm });
      try {
        const { result, modelUsed } = await streamAI(
          {
            action: "explain-term",
            novelTitle,
            chapterTitle: currentChapter.title,
            term: cleanedTerm,
            content: stripChapterImageMarkers(currentChapter.paragraphs)
              .join("\n\n")
              .slice(0, 8000),
          },
          {
            onMeta: (m) => setResultModelUsed(m),
            onDelta: (_chunk, acc) => setResultText(acc),
          }
        );
        setResultText(result);
        setResultModelUsed(modelUsed);

        if (result) {
          try {
            const saved = await setAICache({
              id: cacheKey,
              novelId,
              kind: "term",
              chapterIndex: currentChapter.index,
              term: cleanedTerm,
              result,
            });
            setGlossary((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
          } catch {
            // Ignore cache write errors
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Lỗi gọi AI.");
      } finally {
        setLoadingAction(null);
      }
    },
    [currentChapter, novelId, novelTitle, streamAI]
  );

  // Load saved novel glossary & anti-spoiler character lore whenever drawer opens
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.all([getNovelGlossary(novelId), getVisibleCharacterLore(novelId, currentChapter.index)])
      .then(([entries, visibleLore]) => {
        if (!cancelled) {
          setGlossary(entries);
          setLoreEntries(visibleLore);
        }
      })
      .catch(() => {
        // ignore IndexedDB errors
      });
    return () => {
      cancelled = true;
    };
  }, [open, novelId, currentChapter.index]);

  // Auto-explain term triggered from text selection popover
  useEffect(() => {
    if (!open) return;
    if (
      typeof autoExplainNonce !== "number" ||
      autoExplainNonce <= 0 ||
      autoExplainNonce === lastHandledNonceRef.current
    ) {
      return;
    }

    lastHandledNonceRef.current = autoExplainNonce;
    const cleaned = initialTerm?.trim() ?? "";
    if (!cleaned) return;

    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setTerm(cleaned);
      void runExplainTerm(cleaned, false);
    });

    return () => {
      cancelled = true;
    };
  }, [open, initialTerm, autoExplainNonce, runExplainTerm]);

  if (!open) return null;

  const handleCopyResult = async () => {
    if (!resultText) return;
    try {
      await navigator.clipboard.writeText(resultText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard permission issues
    }
  };

  const handleSummarize = () => {
    void runSummarize(false);
  };

  const handleExplainTerm = (e: React.FormEvent) => {
    e.preventDefault();
    void runExplainTerm(term, false);
  };

  const handleRefreshCachedResult = () => {
    if (!lastAction || loadingAction !== null) return;
    if (lastAction.kind === "summary") {
      void runSummarize(true);
    } else {
      void runExplainTerm(lastAction.term, true);
    }
  };

  const handleSelectGlossaryEntry = (entry: AICacheEntry) => {
    const label = entry.term || "";
    setTerm(label);
    setError(null);
    setResultHeading(`Giải thích: ${label}`);
    setResultText(entry.result);
    setResultFromCache(true);
    setLastAction({ kind: "term", term: label });
  };

  const handleDeleteGlossaryEntry = async (e: React.MouseEvent, entry: AICacheEntry) => {
    e.stopPropagation();
    try {
      await deleteAICache(entry.id);
    } catch {
      // ignore DB delete errors
    }
    setGlossary((prev) => prev.filter((item) => item.id !== entry.id));
    if (
      resultFromCache &&
      lastAction?.kind === "term" &&
      makeTermCacheKey(novelId, lastAction.term) === entry.id
    ) {
      setResultFromCache(false);
    }
  };

  const handleExtractLore = async () => {
    setLoadingAction("extract-lore");
    setError(null);
    try {
      // Anti-spoiler guard: ONLY collect excerpts from chapters <= currentChapter.index
      const maxIdx = currentChapter.index;
      const sampleIndices = Array.from(
        new Set(
          [1, Math.max(1, maxIdx - 2), Math.max(1, maxIdx - 1), maxIdx].filter(
            (idx) => idx >= 1 && idx <= maxIdx
          )
        )
      ).sort((a, b) => a - b);

      const excerpts: string[] = [];
      for (const idx of sampleIndices) {
        const ch =
          idx === currentChapter.index
            ? currentChapter
            : previousChapter?.index === idx
              ? previousChapter
              : await getChapter(novelId, idx);
        if (!ch) continue;
        const body = stripChapterImageMarkers(ch.paragraphs).join("\n").slice(0, 5200);
        excerpts.push(`### Chương ${ch.index}: ${ch.title}\n${body}`);
      }

      const data = await callAI({
        action: "extract-lore",
        novelTitle,
        chapterTitle: currentChapter.title,
        maxChapterIndex: maxIdx,
        content: excerpts.join("\n\n").slice(0, 22000),
      });

      setResultModelUsed(data.modelUsed || "");
      if (data.lore && data.lore.length > 0) {
        const updated = await upsertCharacterLoreEntries(novelId, data.lore, maxIdx);
        setLoreEntries(updated);
        setLoreExpanded(true);
        setResultHeading(`Đã cập nhật Sổ tay (≤ Ch. ${maxIdx})`);
        setResultText(
          `Đã trích xuất và lưu ${data.lore.length} mục nhân vật / cảnh giới / thế lực an toàn chống spoil.`
        );
        setResultFromCache(false);
        setLastAction(null);
      } else {
        setResultHeading(`Sổ tay (≤ Ch. ${maxIdx})`);
        setResultText("Không tìm thấy thực thể mới nổi bật trong phạm vi các chương này.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi trích xuất sổ tay.");
    } finally {
      setLoadingAction(null);
    }
  };

  const handleSmoothConvert = async () => {
    setLoadingAction("smooth-convert");
    setError(null);
    setResultHeading("Đang biên tập mượt chương hiện tại...");
    setResultText("");
    setResultModelUsed("");
    setResultFromCache(false);
    setLastAction(null);
    try {
      const { result, modelUsed } = await streamAI(
        {
          action: "smooth-convert",
          novelTitle,
          chapterTitle: currentChapter.title,
          content: stripChapterImageMarkers(currentChapter.paragraphs).join("\n\n").slice(0, 14000),
        },
        {
          onMeta: (m) => setResultModelUsed(m),
          onDelta: (_chunk, acc) => setResultText(acc),
        }
      );
      const smoothed = result
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);

      if (smoothed.length > 0) {
        onApplySmoothed(smoothed);
        onToggleSmoothedView(true);
        setResultHeading("Đã biên tập mượt chương hiện tại");
        setResultText(`Đã làm mượt ${smoothed.length} đoạn văn và bật chế độ xem bản biên tập.`);
        setResultModelUsed(modelUsed);
        setResultFromCache(false);
        setLastAction(null);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Lỗi gọi AI.");
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Trợ lý AI đọc truyện"
    >
      <div className="fixed inset-0 bg-black/60" onClick={onClose} />

      <aside
        className="overscroll-contain-sheet gpu-transition relative z-10 flex h-dvh-safe w-[90vw] max-w-md flex-col border-l shadow-2xl"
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
                borderColor: "color-mix(in srgb, var(--reader-accent) 28%, transparent)",
                color: "var(--reader-accent)",
              }}
            >
              <Sparkles className="h-4 w-4" />
            </span>
            <h2 className="font-reader-literata text-base font-bold tracking-tight">
              Trợ lý AI Gemini
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Trợ lý AI"
            className="flex h-9 w-9 items-center justify-center rounded-xl border transition-opacity hover:opacity-80 active:scale-95"
            style={{
              backgroundColor: "var(--reader-surface-elevated, var(--reader-bg))",
              borderColor: "var(--reader-border)",
            }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overscroll-contain-sheet safe-bottom flex-1 space-y-4 overflow-y-auto p-4">
          {/* Quick Actions */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleSummarize}
              disabled={loadingAction !== null}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-sm font-medium transition hover:opacity-90 active:scale-[0.99] disabled:opacity-60"
              style={{
                backgroundColor: "var(--reader-surface-elevated, var(--reader-bg))",
                borderColor: "var(--reader-border)",
              }}
            >
              <span className="flex items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor:
                      "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 14%, transparent))",
                    color: "var(--reader-accent)",
                  }}
                >
                  <BookText className="h-4 w-4" />
                </span>
                <span>
                  {previousChapter
                    ? `Tóm tắt chương trước (Ch. ${previousChapter.index})`
                    : `Tóm tắt chương hiện tại`}
                </span>
              </span>
              {loadingAction === "summarize-chapter" && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
            </button>

            <button
              type="button"
              onClick={handleSmoothConvert}
              disabled={loadingAction !== null}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-sm font-medium transition hover:opacity-90 active:scale-[0.99] disabled:opacity-60"
              style={{
                backgroundColor: "var(--reader-surface-elevated, var(--reader-bg))",
                borderColor: "var(--reader-border)",
              }}
            >
              <span className="flex items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor:
                      "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 14%, transparent))",
                    color: "var(--reader-accent)",
                  }}
                >
                  <Wand2 className="h-4 w-4" />
                </span>
                <span>AI Biên tập mượt văn convert</span>
              </span>
              {loadingAction === "smooth-convert" && <Loader2 className="h-4 w-4 animate-spin" />}
            </button>

            <button
              type="button"
              onClick={() => void handleExtractLore()}
              disabled={loadingAction !== null}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left text-sm font-medium transition hover:opacity-90 active:scale-[0.99] disabled:opacity-60"
              style={{
                backgroundColor: "var(--reader-surface-elevated, var(--reader-bg))",
                borderColor: "var(--reader-border)",
              }}
            >
              <span className="flex items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor:
                      "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent) 14%, transparent))",
                    color: "var(--reader-accent)",
                  }}
                >
                  <Users className="h-4 w-4" />
                </span>
                <span>Sổ tay Nhân vật &amp; Cảnh giới (≤ Ch. {currentChapter.index})</span>
              </span>
              {loadingAction === "extract-lore" && <Loader2 className="h-4 w-4 animate-spin" />}
            </button>

            {smoothedParagraphs && (
              <button
                type="button"
                onClick={() => onToggleSmoothedView(!useSmoothedView)}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition active:scale-[0.99]"
                style={{
                  backgroundColor: "var(--reader-accent)",
                  color: "var(--reader-bg)",
                }}
              >
                {useSmoothedView ? (
                  <>
                    <EyeOff className="h-4 w-4" />
                    Đang xem bản AI biên tập · Chuyển về bản gốc
                  </>
                ) : (
                  <>
                    <Eye className="h-4 w-4" />
                    Đang xem bản gốc · Bật bản AI biên tập
                  </>
                )}
              </button>
            )}
          </div>

          {/* Explain term / character / realm */}
          <form
            onSubmit={handleExplainTerm}
            className="space-y-2.5 rounded-2xl border p-3.5"
            style={{
              backgroundColor: "var(--reader-bg)",
              borderColor: "var(--reader-border)",
            }}
          >
            <label className="block text-xs font-semibold" style={{ color: "var(--reader-muted)" }}>
              Giải thích nhân vật / Cảnh giới / Thuật ngữ
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="VD: Trúc Cơ, Tần Mục, Kiếm Ý..."
                className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-base outline-none placeholder:opacity-50"
                style={{
                  backgroundColor: "var(--reader-surface-elevated, var(--reader-surface))",
                  borderColor: "var(--reader-border)",
                }}
              />
              <button
                type="submit"
                disabled={loadingAction !== null || !term.trim()}
                className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition-opacity hover:opacity-90 active:scale-95 disabled:opacity-50"
                style={{
                  backgroundColor: "var(--reader-accent)",
                  color: "var(--reader-bg)",
                }}
              >
                {loadingAction === "explain-term" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Search className="h-4 w-4" />
                )}
                Hỏi
              </button>
            </div>
          </form>

          {/* Anti-Spoiler Character Lore Wiki */}
          {loreEntries.length > 0 && (
            <div
              className="rounded-2xl border p-3.5"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
              }}
            >
              <button
                type="button"
                onClick={() => setLoreExpanded((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold"
                style={{ color: "var(--reader-muted)" }}
                aria-expanded={loreExpanded}
              >
                <span className="flex items-center gap-1.5">
                  <Users
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: "var(--reader-accent)" }}
                  />
                  <span>
                    Sổ tay chống spoil ≤ Ch. {currentChapter.index} ({loreEntries.length})
                  </span>
                </span>
                {loreExpanded ? (
                  <ChevronUp className="h-4 w-4 shrink-0" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0" />
                )}
              </button>

              {loreExpanded && (
                <div className="mt-2.5 space-y-2">
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: "all", label: "Tất cả" },
                        { id: "character", label: "Nhân vật" },
                        { id: "realm", label: "Cảnh giới" },
                        { id: "faction", label: "Thế lực" },
                      ] as const
                    ).map((tab) => {
                      const active = loreCategory === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setLoreCategory(tab.id)}
                          className="rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                          style={{
                            borderColor: active ? "var(--reader-accent)" : "var(--reader-border)",
                            color: active ? "var(--reader-accent)" : "var(--reader-muted)",
                          }}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                    {loreEntries
                      .filter((e) => loreCategory === "all" || e.category === loreCategory)
                      .map((entry) => (
                        <div
                          key={entry.id}
                          className="rounded-xl border p-2.5 text-xs"
                          style={{
                            backgroundColor:
                              "var(--reader-surface-elevated, var(--reader-surface))",
                            borderColor: "var(--reader-border)",
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="font-semibold"
                              style={{ color: "var(--reader-accent)" }}
                            >
                              {entry.name}
                            </span>
                            <span
                              className="shrink-0 text-[10px] tabular-nums"
                              style={{ color: "var(--reader-muted)" }}
                            >
                              Ch. {entry.firstSeenChapterIndex}
                            </span>
                          </div>
                          <div
                            className="mt-0.5 text-[11px]"
                            style={{ color: "var(--reader-muted)" }}
                          >
                            {entry.role}
                            {entry.realmOrTitle ? ` · ${entry.realmOrTitle}` : ""}
                          </div>
                          {entry.summary && <p className="mt-1 leading-relaxed">{entry.summary}</p>}
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Saved Novel Glossary */}
          {glossary.length > 0 && (
            <div
              className="rounded-2xl border p-3.5"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
              }}
            >
              <button
                type="button"
                onClick={() => setGlossaryExpanded((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold"
                style={{ color: "var(--reader-muted)" }}
                aria-expanded={glossaryExpanded}
              >
                <span className="flex items-center gap-1.5">
                  <BookMarked
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: "var(--reader-accent)" }}
                  />
                  <span>Từ điển truyện đã lưu ({glossary.length})</span>
                </span>
                {glossaryExpanded ? (
                  <ChevronUp className="h-4 w-4 shrink-0" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0" />
                )}
              </button>

              {glossaryExpanded && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {glossary.map((entry) => {
                    const label = entry.term || entry.id;
                    return (
                      <div
                        key={entry.id}
                        className="inline-flex max-w-full items-center rounded-full border text-xs transition"
                        style={{
                          backgroundColor: "var(--reader-surface-elevated, var(--reader-surface))",
                          borderColor: "var(--reader-border)",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectGlossaryEntry(entry)}
                          className="min-w-0 max-w-[200px] truncate py-1 pl-2.5 pr-1.5 text-left font-medium hover:opacity-80"
                          title={`Xem lại: ${label}`}
                        >
                          {label}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => void handleDeleteGlossaryEntry(e, entry)}
                          aria-label={`Xóa thuật ngữ ${label}`}
                          title="Xóa khỏi từ điển"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-60 transition hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Error state */}
          {error && (
            <div className="rounded-2xl border border-red-500/40 bg-red-500/10 p-3.5 text-sm text-red-300">
              {error}
            </div>
          )}

          {/* Result */}
          {resultText && (
            <div
              className="space-y-3 overflow-x-hidden rounded-2xl border p-4"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
              }}
            >
              <div
                className="flex items-center justify-between gap-2 border-b pb-2.5"
                style={{ borderColor: "var(--reader-border)" }}
              >
                <div className="min-w-0">
                  <div
                    className="font-reader-literata text-sm font-bold leading-snug"
                    style={{ color: "var(--reader-accent)" }}
                  >
                    {resultHeading}
                  </div>
                  {resultModelUsed && !resultFromCache && (
                    <div
                      className="mt-0.5 font-mono text-[10px]"
                      style={{ color: "var(--reader-muted)" }}
                    >
                      {resultModelUsed}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyResult()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition hover:opacity-80"
                  style={{
                    backgroundColor: "var(--reader-surface-elevated, var(--reader-surface))",
                    borderColor: "var(--reader-border)",
                    color: copied ? "var(--reader-accent)" : "var(--reader-muted)",
                  }}
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3" />
                      <span>Đã chép</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Sao chép</span>
                    </>
                  )}
                </button>
              </div>
              {resultFromCache && lastAction && (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleRefreshCachedResult}
                    disabled={loadingAction !== null}
                    className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition hover:opacity-85 disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--reader-surface-elevated, var(--reader-surface))",
                      borderColor: "var(--reader-border)",
                      color: "var(--reader-muted)",
                    }}
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Từ bộ nhớ đệm · Hỏi lại AI</span>
                  </button>
                </div>
              )}
              <MarkdownText text={resultText} />
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
