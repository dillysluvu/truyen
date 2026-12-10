"use client";

import { MarkdownText } from "@/components/common/MarkdownText";
import React, { useState } from "react";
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
} from "lucide-react";
import type { AIActionType, AIRequestPayload, AIResponsePayload, Chapter } from "@/types/novel";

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
}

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
}: AIAssistDrawerProps) {
  const [term, setTerm] = useState("");
  const [loadingAction, setLoadingAction] = useState<AIActionType | null>(null);
  const [resultText, setResultText] = useState<string>("");
  const [resultHeading, setResultHeading] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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

  const callAI = async (payload: AIRequestPayload): Promise<AIResponsePayload> => {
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
  };

  const handleSummarize = async () => {
    const target = previousChapter ?? currentChapter;
    setLoadingAction("summarize-chapter");
    setError(null);
    try {
      const data = await callAI({
        action: "summarize-chapter",
        novelTitle,
        chapterTitle: target.title,
        content: target.paragraphs.join("\n\n").slice(0, 12000),
      });
      setResultHeading(
        previousChapter
          ? `Tóm tắt chương trước (${target.title})`
          : `Tóm tắt ${target.title}`
      );
      setResultText(data.result || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi gọi AI.");
    } finally {
      setLoadingAction(null);
    }
  };

  const handleExplainTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedTerm = term.trim();
    if (!cleanedTerm) return;

    setLoadingAction("explain-term");
    setError(null);
    try {
      const data = await callAI({
        action: "explain-term",
        novelTitle,
        chapterTitle: currentChapter.title,
        term: cleanedTerm,
        content: currentChapter.paragraphs.join("\n\n").slice(0, 8000),
      });
      setResultHeading(`Giải thích: ${cleanedTerm}`);
      setResultText(data.result || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi gọi AI.");
    } finally {
      setLoadingAction(null);
    }
  };

  const handleSmoothConvert = async () => {
    setLoadingAction("smooth-convert");
    setError(null);
    try {
      const data = await callAI({
        action: "smooth-convert",
        novelTitle,
        chapterTitle: currentChapter.title,
        content: currentChapter.paragraphs.join("\n\n").slice(0, 14000),
      });
      const smoothed = (data.result || "")
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);

      if (smoothed.length > 0) {
        onApplySmoothed(smoothed);
        onToggleSmoothedView(true);
        setResultHeading("Đã biên tập mượt chương hiện tại");
        setResultText(
          `Đã làm mượt ${smoothed.length} đoạn văn và bật chế độ xem bản biên tập.`
        );
      }
    } catch (err) {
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
      <div
        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
        onClick={onClose}
      />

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
          className="safe-top flex items-center justify-between border-b px-4 pb-3 pt-3"
          style={{ borderColor: "var(--reader-border)" }}
        >
          <div className="flex items-center gap-2 font-semibold">
            <Sparkles className="h-4 w-4" style={{ color: "var(--reader-accent)" }} />
            <span>Trợ lý AI Gemini</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Trợ lý AI"
            className="flex h-9 w-9 items-center justify-center rounded-xl transition hover:opacity-80"
            style={{ backgroundColor: "var(--reader-bg)" }}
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
              className="flex min-h-[46px] w-full items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm font-medium transition hover:opacity-90 disabled:opacity-60"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
              }}
            >
              <span className="flex items-center gap-2.5">
                <BookText className="h-4 w-4" style={{ color: "var(--reader-accent)" }} />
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
              className="flex min-h-[46px] w-full items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm font-medium transition hover:opacity-90 disabled:opacity-60"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
              }}
            >
              <span className="flex items-center gap-2.5">
                <Wand2 className="h-4 w-4" style={{ color: "var(--reader-accent)" }} />
                <span>AI Biên tập mượt văn convert</span>
              </span>
              {loadingAction === "smooth-convert" && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
            </button>

            {smoothedParagraphs && (
              <button
                type="button"
                onClick={() => onToggleSmoothedView(!useSmoothedView)}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-white transition"
                style={{ backgroundColor: "var(--reader-accent)" }}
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
            className="space-y-2 rounded-2xl border p-3.5"
            style={{
              backgroundColor: "var(--reader-bg)",
              borderColor: "var(--reader-border)",
            }}
          >
            <label className="block text-xs font-semibold uppercase tracking-wide opacity-75">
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
                  backgroundColor: "var(--reader-surface)",
                  borderColor: "var(--reader-border)",
                }}
              />
              <button
                type="submit"
                disabled={loadingAction !== null || !term.trim()}
                className="flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--reader-accent)" }}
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
                <div
                  className="text-xs font-bold uppercase tracking-wide"
                  style={{ color: "var(--reader-accent)" }}
                >
                  {resultHeading}
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyResult()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition hover:opacity-80"
                  style={{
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
              <MarkdownText text={resultText} />
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
