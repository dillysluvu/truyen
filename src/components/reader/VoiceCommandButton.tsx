"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Loader2,
  Mic,
  MicOff,
  Trash2,
  X,
} from "lucide-react";
import {
  parseVietnameseVoiceCommand,
  type ParsedVoiceCommand,
} from "@/lib/stt/voiceCommands";
import {
  clearTinyAsrVietnameseModel,
  downloadTinyAsrVietnameseModel,
  getTinyAsrModelStatus,
  type TinyAsrModelStatus,
} from "@/lib/stt/tinyAsrEngine";
import {
  isWebSpeechRecognitionSupported,
  startVietnameseVoiceCapture,
  type ActiveVoiceSession,
} from "@/lib/stt/voiceController";
import { useTTS } from "@/lib/tts/TTSContext";

export interface VoiceCommandButtonProps {
  hasPrevChapter: boolean;
  hasNextChapter: boolean;
  onNavigatePrevChapter: () => void;
  onNavigateNextChapter: () => void;
  onQuickBookmark: (note: string) => void;
  onAskAI: (prompt: string) => void;
  onToast: (message: string, ms?: number) => void;
}

function formatBytesMB(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const VoiceCommandButton = React.memo(function VoiceCommandButton({
  hasPrevChapter,
  hasNextChapter,
  onNavigatePrevChapter,
  onNavigateNextChapter,
  onQuickBookmark,
  onAskAI,
  onToast,
}: VoiceCommandButtonProps) {
  const {
    isActive,
    isPlaying,
    currentParagraphIndex,
    activeChapter,
    settings,
    togglePlay,
    playFromParagraph,
    updateSettings,
    setSleepTimerDuration,
    setSleepTimerEndOfChapter,
    cancelSleepTimer,
  } = useTTS();

  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [panelOpen, setPanelOpen] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [modelStatus, setModelStatus] = useState<TinyAsrModelStatus>({
    cached: false,
    bytes: 0,
    storage: "none",
  });
  const [downloadingModel, setDownloadingModel] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number>(0);

  const sessionRef = useRef<ActiveVoiceSession | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let mounted = true;
    getTinyAsrModelStatus()
      .then((status) => {
        if (mounted) setModelStatus(status);
      })
      .catch(() => {});
    return () => {
      mounted = false;
      sessionRef.current?.stop();
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!panelOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(e.target as Node)
      ) {
        setPanelOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPanelOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [panelOpen]);

  const executeCommand = (cmd: ParsedVoiceCommand) => {
    switch (cmd.type) {
      case "play":
        if (!isPlaying) void togglePlay();
        onToast("Giọng nói: Đang đọc tiếp", 1800);
        setLastFeedback("Đã phát tiếp");
        break;
      case "pause":
        if (isPlaying) void togglePlay();
        onToast("Giọng nói: Đã tạm dừng", 1800);
        setLastFeedback("Đã tạm dừng");
        break;
      case "next-chapter":
        if (hasNextChapter) {
          onNavigateNextChapter();
          setLastFeedback("Đã chuyển chương sau");
        } else {
          onToast("Đang ở chương cuối cùng", 1800);
          setLastFeedback("Đã ở chương cuối");
        }
        break;
      case "prev-chapter":
        if (hasPrevChapter) {
          onNavigatePrevChapter();
          setLastFeedback("Đã quay lại chương trước");
        } else {
          onToast("Đang ở chương đầu tiên", 1800);
          setLastFeedback("Đã ở chương đầu");
        }
        break;
      case "next-paragraph": {
        if (!isActive || !activeChapter) {
          onToast("Chưa bật phát audio", 1800);
          setLastFeedback("Chưa bật phát audio");
          break;
        }
        const nextIdx = Math.min(
          Math.max(0, activeChapter.paragraphs.length - 1),
          currentParagraphIndex + 1
        );
        void playFromParagraph(nextIdx);
        onToast(`Chuyển sang đoạn ${nextIdx + 1}`, 1600);
        setLastFeedback(`Đã nhảy tới đoạn ${nextIdx + 1}`);
        break;
      }
      case "prev-paragraph": {
        if (!isActive) {
          onToast("Chưa bật phát audio", 1800);
          setLastFeedback("Chưa bật phát audio");
          break;
        }
        const prevIdx = Math.max(0, currentParagraphIndex - 1);
        void playFromParagraph(prevIdx);
        onToast(`Lùi về đoạn ${prevIdx + 1}`, 1600);
        setLastFeedback(`Đã lùi về đoạn ${prevIdx + 1}`);
        break;
      }
      case "bookmark":
        onQuickBookmark(cmd.note || "Đánh dấu bằng giọng nói");
        onToast("Đã đánh dấu đoạn hiện tại", 2000);
        setLastFeedback(
          cmd.note ? `Đã ghi chú: ${cmd.note}` : "Đã lưu dấu trang"
        );
        break;
      case "sleep-timer":
        if (cmd.minutes === 0) {
          cancelSleepTimer();
          onToast("Đã hủy hẹn giờ ngủ", 1800);
          setLastFeedback("Đã hủy hẹn giờ");
        } else if (cmd.minutes === "end-of-chapter") {
          setSleepTimerEndOfChapter();
          onToast("Hẹn giờ: dừng khi hết chương", 2000);
          setLastFeedback("Hẹn dừng cuối chương");
        } else {
          setSleepTimerDuration(cmd.minutes);
          onToast(`Hẹn giờ ngủ ${cmd.minutes} phút`, 2000);
          setLastFeedback(`Hẹn giờ ${cmd.minutes} phút`);
        }
        break;
      case "speed": {
        const nextRate =
          cmd.delta === "reset"
            ? 1.0
            : cmd.delta === "faster"
              ? Math.min(2.0, Number((settings.rate + 0.15).toFixed(2)))
              : Math.max(0.75, Number((settings.rate - 0.15).toFixed(2)));
        updateSettings({ rate: nextRate });
        onToast(`Tốc độ đọc: ${nextRate.toFixed(2)}x`, 1800);
        setLastFeedback(`Tốc độ ${nextRate.toFixed(2)}x`);
        break;
      }
      case "ask-ai":
        onAskAI(cmd.prompt);
        setPanelOpen(false);
        setLastFeedback("Đã mở Trợ lý AI");
        break;
      default:
        setLastFeedback(
          cmd.raw ? `Chưa hiểu: "${cmd.raw}"` : "Không nghe rõ câu lệnh"
        );
        break;
    }
  };

  const handleToggleListen = async () => {
    if (listening) {
      sessionRef.current?.stop();
      setListening(false);
      return;
    }

    if (!modelStatus.cached && !isWebSpeechRecognitionSupported()) {
      setPanelOpen(true);
      setLastFeedback("Trình duyệt chưa hỗ trợ Web Speech API");
      return;
    }

    setPanelOpen(true);
    setInterimText("");
    setLastFeedback("Đang lắng nghe tiếng Việt...");
    setListening(true);

    const session = startVietnameseVoiceCapture({
      preferTinyAsr: modelStatus.cached,
      lang: "vi-VN",
      maxDurationMs: 5000,
      onInterim: (text) => setInterimText(text),
    });
    sessionRef.current = session;

    try {
      const result = await session.promise;
      setInterimText(result.transcript);
      if (!result.transcript) {
        setLastFeedback("Không thu được giọng nói");
        return;
      }
      const command = parseVietnameseVoiceCommand(result.transcript);
      executeCommand(command);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Lỗi nhận diện giọng nói";
      setLastFeedback(msg);
      onToast(msg, 2500);
    } finally {
      setListening(false);
      sessionRef.current = null;
    }
  };

  const handleDownloadModel = async () => {
    if (downloadingModel) return;
    setDownloadingModel(true);
    setDownloadProgress(0);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await downloadTinyAsrVietnameseModel((loaded, total) => {
        if (total > 0) {
          setDownloadProgress(Math.min(100, Math.round((loaded / total) * 100)));
        }
      }, controller.signal);
      setModelStatus({ cached: true, bytes: res.bytes, storage: res.storage });
      onToast(
        `Đã tải TinyASR tiếng Việt (${formatBytesMB(res.bytes)}) vào ${res.storage.toUpperCase()}`,
        2600
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg =
          err instanceof Error ? err.message : "Không thể tải mô hình TinyASR";
        setLastFeedback(msg);
      }
    } finally {
      setDownloadingModel(false);
      abortRef.current = null;
    }
  };

  const handleRemoveModel = async () => {
    await clearTinyAsrVietnameseModel();
    setModelStatus({ cached: false, bytes: 0, storage: "none" });
    onToast("Đã xóa bộ nhớ đệm TinyASR offline", 1800);
  };

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => void handleToggleListen()}
        aria-label="Điều khiển bằng giọng nói"
        title="Điều khiển rảnh tay (TinyASR / Web Speech tiếng Việt)"
        className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-all hover:opacity-85 active:scale-95 sm:h-10 sm:w-10 ${
          listening ? "animate-pulse" : ""
        }`}
        style={{
          backgroundColor: listening
            ? "var(--reader-accent)"
            : "var(--reader-surface-elevated, var(--reader-bg))",
          borderColor: listening
            ? "var(--reader-accent)"
            : "var(--reader-border)",
          color: listening
            ? "var(--reader-on-accent, #ffffff)"
            : "var(--reader-text)",
        }}
      >
        {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </button>

      {panelOpen && (
        <div
          className="absolute right-0 top-12 z-50 w-72 rounded-2xl border p-3.5 shadow-xl"
          style={{
            backgroundColor: "var(--reader-surface-elevated, var(--reader-surface))",
            borderColor: "var(--reader-border)",
            color: "var(--reader-text)",
          }}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold tracking-wide">
              Lệnh giọng nói (Tiếng Việt)
            </span>
            <button
              type="button"
              onClick={() => setPanelOpen(false)}
              aria-label="Đóng"
              className="rounded-lg p-1 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {interimText && (
            <div
              className="mb-2 rounded-lg border px-2.5 py-1.5 text-xs italic"
              style={{
                backgroundColor: "var(--reader-bg)",
                borderColor: "var(--reader-border)",
              }}
            >
              “{interimText}”
            </div>
          )}

          {lastFeedback && (
            <div
              className="mb-2.5 text-xs font-medium"
              style={{ color: "var(--reader-accent)" }}
            >
              {lastFeedback}
            </div>
          )}

          <p
            className="mb-3 text-[11px] leading-relaxed"
            style={{ color: "var(--reader-muted)" }}
          >
            Thử nói: <b>“đọc tiếp”</b>, <b>“tạm dừng”</b>, <b>“chương sau”</b>,{" "}
            <b>“lùi lại”</b>, <b>“đánh dấu …”</b>, <b>“hẹn giờ 30 phút”</b>,{" "}
            <b>“tóm tắt chương”</b>.
          </p>

          <div
            className="rounded-xl border p-2.5"
            style={{
              backgroundColor: "var(--reader-bg)",
              borderColor: "var(--reader-border)",
            }}
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold">
                Telegram TinyASR (vi.tzf.gz)
              </span>
              {modelStatus.cached && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-500">
                  <CheckCircle2 className="h-3 w-3" />
                  {formatBytesMB(modelStatus.bytes)}
                </span>
              )}
            </div>

            {modelStatus.cached ? (
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[10px]"
                  style={{ color: "var(--reader-muted)" }}
                >
                  Đã lưu offline ({modelStatus.storage.toUpperCase()})
                </span>
                <button
                  type="button"
                  onClick={() => void handleRemoveModel()}
                  className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium hover:opacity-80"
                  style={{ borderColor: "var(--reader-border)" }}
                >
                  <Trash2 className="h-3 w-3" />
                  Xóa
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={downloadingModel}
                onClick={() => void handleDownloadModel()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-60"
                style={{
                  borderColor: "var(--reader-accent)",
                  color: "var(--reader-accent)",
                }}
              >
                {downloadingModel ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Đang tải {downloadProgress}%
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" />
                    Tải gói offline (~35 MB)
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
