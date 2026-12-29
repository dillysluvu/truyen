"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Mic,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import {
  VIETNAMESE_NEURAL_VOICES,
  type CustomGeminiVoice,
} from "@/types/novel";
import { getSettings } from "@/lib/db/database";
import {
  loadCustomGeminiVoices,
  removeCustomGeminiVoice,
  upsertCustomGeminiVoice,
} from "@/lib/tts/voicePreferences";

type StudioTab = "library" | "design" | "replicate";

interface RemoteGeminiVoice {
  id: string;
  displayName: string;
  type: "prebuilt" | "prompted" | "replicated";
  gender: "female" | "male";
  languageCode: string;
  accent?: string;
  pitch?: string;
  description: string;
  baseVoice?: string;
  sampleAudioBase64?: string;
  sampleAudioMimeType?: string;
}

const DESIGN_PROMPT_PRESETS = [
  {
    label: "Kiếm hiệp · Kiếm Lai",
    gender: "male" as const,
    name: "Nam Kể · Kiếm Lai",
    prompt:
      "A calm, resonant northern Vietnamese male audiobook narrator in his 30s, poetic wuxia storytelling tone, steady measured pacing, clear Sino-Vietnamese diction, subtle warmth and depth.",
  },
  {
    label: "Đêm khuya · Ấm dịu",
    gender: "female" as const,
    name: "Nữ Đêm Khuya · Dịu Nhẹ",
    prompt:
      "A soft, soothing southern Vietnamese female storyteller speaking gently for late-night listening, warm intimate timbre, relaxed cadence, calm natural pauses.",
  },
  {
    label: "Cổ trang · Thanh thoát",
    gender: "female" as const,
    name: "Nữ Cổ Trang · Thanh Tao",
    prompt:
      "A poised, graceful northern Vietnamese female narrator for historical romance novels, clear refined articulation, gentle expressive warmth in dialogue.",
  },
];

interface GeminiVoiceStudioModalProps {
  open: boolean;
  onClose: () => void;
  geminiApiKey?: string;
  onSelectVoice?: (voiceId: string) => void;
}

async function fileToBase64Payload(file: File): Promise<{
  data: string;
  mimeType: string;
  name: string;
}> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return {
    data: btoa(binary),
    mimeType: file.type || "audio/wav",
    name: file.name,
  };
}

function toCustomGeminiVoice(v: RemoteGeminiVoice): CustomGeminiVoice {
  const localId =
    v.type === "prebuilt" ? `gemini-ext:${v.id}` : `gemini-custom:${v.id}`;
  return {
    id: localId,
    upstreamId: v.id,
    name: v.displayName,
    gender: v.gender,
    voiceType: v.type,
    description:
      v.description ||
      (v.type === "replicated"
        ? "Giọng nhân bản Gemini 3.8"
        : v.type === "prompted"
          ? "Giọng thiết kế riêng Gemini 3.8"
          : `Kho giọng mở rộng (${v.languageCode})`),
    baseVoice: v.baseVoice,
    languageCode: v.languageCode,
    createdAt: Date.now(),
  };
}

export function GeminiVoiceStudioModal({
  open,
  onClose,
  geminiApiKey: geminiApiKeyProp,
  onSelectVoice,
}: GeminiVoiceStudioModalProps) {
  const [tab, setTab] = useState<StudioTab>("library");
  const [resolvedKey, setResolvedKey] = useState<string>(geminiApiKeyProp ?? "");
  const [customVoices, setCustomVoices] = useState<CustomGeminiVoice[]>([]);
  const [remoteVoices, setRemoteVoices] = useState<RemoteGeminiVoice[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [langFilter, setLangFilter] = useState<"vi-VN" | "all">("vi-VN");
  const [genderFilter, setGenderFilter] = useState<"all" | "female" | "male">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Design / Remix state
  const [designMode, setDesignMode] = useState<"design" | "remix">("design");
  const [designName, setDesignName] = useState("");
  const [designGender, setDesignGender] = useState<"female" | "male">("male");
  const [designLang, setDesignLang] = useState("vi-VN");
  const [designBaseVoice, setDesignBaseVoice] = useState("Charon");
  const [designPrompt, setDesignPrompt] = useState("");
  const [designBusy, setDesignBusy] = useState(false);
  const [designError, setDesignError] = useState<string | null>(null);
  const [designSuccess, setDesignSuccess] = useState<string | null>(null);
  const [sampleAudioUrl, setSampleAudioUrl] = useState<string | null>(null);

  // Replication state
  const [repName, setRepName] = useState("");
  const [repGender, setRepGender] = useState<"female" | "male">("female");
  const [sourcePayload, setSourcePayload] = useState<{
    data: string;
    mimeType: string;
    name: string;
  } | null>(null);
  const [consentPayload, setConsentPayload] = useState<{
    data: string;
    mimeType: string;
    name: string;
  } | null>(null);
  const [repBusy, setRepBusy] = useState(false);
  const [repError, setRepError] = useState<string | null>(null);
  const [repSuccess, setRepSuccess] = useState<string | null>(null);
  const [recordingTarget, setRecordingTarget] = useState<
    "source" | "consent" | null
  >(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);

  const supportsRecorder =
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setCustomVoices(loadCustomGeminiVoices());
      if (geminiApiKeyProp?.trim()) {
        setResolvedKey(geminiApiKeyProp.trim());
      } else {
        getSettings()
          .then((s) => {
            if (active) setResolvedKey((s.geminiApiKey ?? "").trim());
          })
          .catch(() => {});
      }
    });
    return () => {
      active = false;
    };
  }, [open, geminiApiKeyProp]);

  useEffect(() => {
    return () => {
      if (sampleAudioUrl) {
        URL.revokeObjectURL(sampleAudioUrl);
      }
      if (mediaRecorderRef.current?.state === "recording") {
        mediaRecorderRef.current.stop();
      }
    };
  }, [sampleAudioUrl]);

  const buildHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (resolvedKey.trim()) {
      h["x-gemini-api-key"] = resolvedKey.trim();
    }
    return h;
  }, [resolvedKey]);

  const fetchLibrary = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const qs = new URLSearchParams({
        includeCustom: "1",
        language_code: langFilter,
        page_size: "100",
      });
      if (genderFilter !== "all") qs.set("gender", genderFilter);
      if (searchQuery.trim()) qs.set("search", searchQuery.trim());

      const res = await fetch(`/api/tts/voices?${qs.toString()}`, {
        method: "GET",
        headers: resolvedKey.trim()
          ? { "x-gemini-api-key": resolvedKey.trim() }
          : undefined,
      });
      const json = (await res.json()) as {
        ok?: boolean;
        voices?: RemoteGeminiVoice[];
        error?: string;
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setRemoteVoices(json.voices ?? []);
    } catch (err) {
      setListError(
        err instanceof Error
          ? err.message
          : "Không thể tải kho giọng mở rộng. Kiểm tra GEMINI_API_KEY tại trang Studio."
      );
    } finally {
      setLoadingList(false);
    }
  }, [langFilter, genderFilter, searchQuery, resolvedKey]);

  useEffect(() => {
    if (!open || tab !== "library") return;
    const timer = window.setTimeout(() => {
      void fetchLibrary();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open, tab, langFilter, genderFilter, resolvedKey, fetchLibrary]);

  const saveAndSelectRemoteVoice = (v: RemoteGeminiVoice) => {
    const entry = toCustomGeminiVoice(v);
    const next = upsertCustomGeminiVoice(entry);
    setCustomVoices(next);
    onSelectVoice?.(entry.id);
  };

  const handleDeleteCustomVoice = async (upstreamId: string, localId: string) => {
    setDeletingId(upstreamId);
    try {
      const res = await fetch(
        `/api/tts/voices?id=${encodeURIComponent(upstreamId)}`,
        {
          method: "DELETE",
          headers: resolvedKey.trim()
            ? { "x-gemini-api-key": resolvedKey.trim() }
            : undefined,
        }
      );
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      const next = removeCustomGeminiVoice(localId);
      setCustomVoices(next);
      setRemoteVoices((prev) => prev.filter((v) => v.id !== upstreamId));
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : "Không thể xóa giọng tùy chỉnh."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreateDesign = async (e: React.FormEvent) => {
    e.preventDefault();
    setDesignBusy(true);
    setDesignError(null);
    setDesignSuccess(null);
    try {
      const res = await fetch("/api/tts/voices", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify({
          mode: designMode,
          displayName: designName.trim(),
          gender: designGender,
          languageCode: designLang,
          ...(designMode === "remix" ? { baseVoice: designBaseVoice } : {}),
          prompt: designPrompt.trim(),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        voice?: RemoteGeminiVoice;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.voice) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }

      if (json.voice.sampleAudioBase64) {
        const raw = atob(json.voice.sampleAudioBase64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        const blob = new Blob([bytes], {
          type: json.voice.sampleAudioMimeType || "audio/wav",
        });
        if (sampleAudioUrl) URL.revokeObjectURL(sampleAudioUrl);
        const url = URL.createObjectURL(blob);
        setSampleAudioUrl(url);
        setTimeout(() => {
          void audioPreviewRef.current?.play().catch(() => {});
        }, 50);
      }

      saveAndSelectRemoteVoice(json.voice);
      setDesignSuccess(
        `Đã tạo và chọn giọng "${json.voice.displayName}" (${json.voice.id}).`
      );
    } catch (err) {
      setDesignError(
        err instanceof Error ? err.message : "Không thể tạo giọng thiết kế."
      );
    } finally {
      setDesignBusy(false);
    }
  };

  const startRecording = async (target: "source" | "consent") => {
    if (!supportsRecorder) return;
    setRepError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecordingTarget(null);
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        const file = new File(
          [blob],
          target === "source" ? "ghi-am-mau.webm" : "ghi-am-xac-nhan.webm",
          { type: blob.type }
        );
        const payload = await fileToBase64Payload(file);
        if (target === "source") setSourcePayload(payload);
        else setConsentPayload(payload);
      };
      setRecordingTarget(target);
      recorder.start();
    } catch (err) {
      setRepError(
        err instanceof Error
          ? `Không mở được micro: ${err.message}`
          : "Không thể truy cập micro."
      );
      setRecordingTarget(null);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    }
  };

  const handleReplicate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourcePayload || !consentPayload) {
      setRepError("Vui lòng cung cấp đủ file giọng mẫu và file xác nhận.");
      return;
    }
    setRepBusy(true);
    setRepError(null);
    setRepSuccess(null);
    try {
      const res = await fetch("/api/tts/voices", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify({
          mode: "replicate",
          displayName: repName.trim(),
          gender: repGender,
          sourceAudio: {
            data: sourcePayload.data,
            mimeType: sourcePayload.mimeType,
          },
          consentAudio: {
            data: consentPayload.data,
            mimeType: consentPayload.mimeType,
          },
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        voice?: RemoteGeminiVoice;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.voice) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      saveAndSelectRemoteVoice({ ...json.voice, gender: repGender });
      setRepSuccess(
        `Đã nhân bản và lưu giọng "${json.voice.displayName}" (${json.voice.id}).`
      );
    } catch (err) {
      setRepError(
        err instanceof Error ? err.message : "Không thể nhân bản giọng."
      );
    } finally {
      setRepBusy(false);
    }
  };

  if (!open) return null;

  const savedIds = new Set(customVoices.map((v) => v.upstreamId));
  const remixBaseOptions = [
    ...VIETNAMESE_NEURAL_VOICES.filter(
      (v) => v.engine === "gemini" && v.geminiVoice
    ).map((v) => ({ id: v.geminiVoice!, label: `${v.name} (${v.geminiVoice})` })),
    ...customVoices
      .filter((v) => v.voiceType === "prompted")
      .map((v) => ({ id: v.upstreamId, label: `${v.name} (Tự tạo)` })),
  ];

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Phòng thu giọng Gemini 3.8"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border shadow-2xl"
        style={{
          backgroundColor: "var(--reader-surface, #1A1D24)",
          borderColor: "var(--reader-border, #2A2F3A)",
          color: "var(--reader-text, #D4D7DF)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-2xl"
              style={{
                backgroundColor:
                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))",
                color: "var(--reader-accent, #CFA25F)",
              }}
            >
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-bold">
                Phòng thu giọng Gemini 3.8
              </h2>
              <p
                className="text-[11px]"
                style={{ color: "var(--reader-muted, #8A909E)" }}
              >
                Kho giọng mở rộng · Thiết kế &amp; Remix · Nhân bản giọng nói
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng Phòng thu giọng"
            className="rounded-xl p-2 transition hover:opacity-80"
            style={{ color: "var(--reader-muted, #8A909E)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div
          className="grid grid-cols-3 gap-1 border-b p-2"
          style={{
            borderColor: "var(--reader-border, #2A2F3A)",
            backgroundColor: "var(--reader-bg, #121418)",
          }}
        >
          {(
            [
              { id: "library", label: "Kho mở rộng", Icon: Volume2 },
              { id: "design", label: "Thiết kế & Remix", Icon: Wand2 },
              { id: "replicate", label: "Nhân bản giọng", Icon: Mic },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className="flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition"
                style={{
                  backgroundColor: active
                    ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                    : "transparent",
                  color: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-muted, #8A909E)",
                }}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {tab === "library" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[160px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={{ color: "var(--reader-muted, #8A909E)" }}
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void fetchLibrary();
                    }}
                    placeholder="Tìm tên hoặc mô tả giọng..."
                    className="w-full rounded-xl border py-1.5 pl-8 pr-3 text-xs outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #121418)",
                      borderColor: "var(--reader-border, #2A2F3A)",
                    }}
                  />
                </div>
                <select
                  value={langFilter}
                  onChange={(e) =>
                    setLangFilter(e.target.value === "all" ? "all" : "vi-VN")
                  }
                  className="rounded-xl border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #121418)",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                >
                  <option value="vi-VN">Tiếng Việt</option>
                  <option value="all">Tất cả ngôn ngữ</option>
                </select>
                <select
                  value={genderFilter}
                  onChange={(e) =>
                    setGenderFilter(
                      e.target.value === "male"
                        ? "male"
                        : e.target.value === "female"
                          ? "female"
                          : "all"
                    )
                  }
                  className="rounded-xl border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #121418)",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                >
                  <option value="all">Tất cả giới tính</option>
                  <option value="female">Nữ</option>
                  <option value="male">Nam</option>
                </select>
                <button
                  type="button"
                  onClick={() => void fetchLibrary()}
                  disabled={loadingList}
                  className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold hover:opacity-85"
                  style={{
                    borderColor: "var(--reader-border, #2A2F3A)",
                    color: "var(--reader-accent, #CFA25F)",
                  }}
                >
                  {loadingList ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Tải lại
                </button>
              </div>

              {listError && (
                <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  {listError}
                </p>
              )}

              {loadingList ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Đang tải kho giọng Gemini 3.8...</span>
                </div>
              ) : remoteVoices.length === 0 ? (
                <div
                  className="rounded-2xl border p-6 text-center text-xs"
                  style={{
                    borderColor: "var(--reader-border, #2A2F3A)",
                    color: "var(--reader-muted, #8A909E)",
                  }}
                >
                  Không tìm thấy giọng phù hợp. Thử chuyển sang &ldquo;Tất cả ngôn ngữ&rdquo; hoặc kiểm tra Gemini API Key tại Studio.
                </div>
              ) : (
                <div className="grid max-h-[50vh] grid-cols-1 gap-2 overflow-y-auto pr-0.5">
                  {remoteVoices.map((v) => {
                    const isSaved = savedIds.has(v.id);
                    const isCustomRemote =
                      v.type === "prompted" || v.type === "replicated";
                    const localId =
                      v.type === "prebuilt"
                        ? `gemini-ext:${v.id}`
                        : `gemini-custom:${v.id}`;
                    return (
                      <div
                        key={v.id}
                        className="flex items-start justify-between gap-2 rounded-2xl border p-3"
                        style={{
                          backgroundColor: "var(--reader-bg, #121418)",
                          borderColor: "var(--reader-border, #2A2F3A)",
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold">
                              {v.displayName}
                            </span>
                            <span
                              className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor:
                                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))",
                                color: "var(--reader-accent, #CFA25F)",
                              }}
                            >
                              {v.type === "replicated"
                                ? "Nhân bản"
                                : v.type === "prompted"
                                  ? "Tự tạo"
                                  : "Mở rộng"}
                            </span>
                            <span
                              className="text-[10px]"
                              style={{ color: "var(--reader-muted, #8A909E)" }}
                            >
                              {v.gender === "male" ? "Nam" : "Nữ"} ·{" "}
                              {v.languageCode}
                            </span>
                          </div>
                          {v.description && (
                            <p
                              className="mt-1 line-clamp-2 text-[11px]"
                              style={{ color: "var(--reader-muted, #8A909E)" }}
                            >
                              {v.description}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              saveAndSelectRemoteVoice(v);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition hover:opacity-90"
                            style={{
                              backgroundColor:
                                "var(--reader-accent, #CFA25F)",
                              color:
                                "var(--reader-on-accent, var(--reader-bg, #121418))",
                            }}
                          >
                            {isSaved && <CheckCircle2 className="h-3 w-3" />}
                            {isSaved ? "Dùng giọng" : "Lưu & Chọn"}
                          </button>
                          {isCustomRemote && (
                            <button
                              type="button"
                              disabled={deletingId === v.id}
                              onClick={() =>
                                void handleDeleteCustomVoice(v.id, localId)
                              }
                              aria-label={`Xóa giọng ${v.displayName}`}
                              className="rounded-xl border p-1.5 text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                              style={{
                                borderColor: "var(--reader-border, #2A2F3A)",
                              }}
                            >
                              {deletingId === v.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === "design" && (
            <form onSubmit={(e) => void handleCreateDesign(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: "design", label: "Thiết kế giọng mới" },
                    { id: "remix", label: "Remix từ giọng có sẵn" },
                  ] as const
                ).map((m) => {
                  const active = designMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setDesignMode(m.id)}
                      className="rounded-xl border px-3 py-2 text-xs font-semibold transition"
                      style={{
                        backgroundColor: active
                          ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                          : "var(--reader-bg, #121418)",
                        borderColor: active
                          ? "var(--reader-accent, #CFA25F)"
                          : "var(--reader-border, #2A2F3A)",
                        color: active
                          ? "var(--reader-accent, #CFA25F)"
                          : "var(--reader-text, #D4D7DF)",
                      }}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {DESIGN_PROMPT_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setDesignName(preset.name);
                      setDesignGender(preset.gender);
                      setDesignPrompt(preset.prompt);
                    }}
                    className="rounded-full border px-2.5 py-1 text-[11px] font-medium hover:opacity-85"
                    style={{
                      borderColor: "var(--reader-border, #2A2F3A)",
                      color: "var(--reader-accent, #CFA25F)",
                    }}
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={designName}
                  onChange={(e) => setDesignName(e.target.value)}
                  placeholder="Tên giọng (vd: Nam Kiếm Lai)"
                  className="rounded-xl border px-3 py-2 text-xs outline-none sm:col-span-1"
                  style={{
                    backgroundColor: "var(--reader-bg, #121418)",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                />
                <select
                  value={designGender}
                  onChange={(e) =>
                    setDesignGender(e.target.value === "male" ? "male" : "female")
                  }
                  className="rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #121418)",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                >
                  <option value="male">Giọng Nam</option>
                  <option value="female">Giọng Nữ</option>
                </select>
                <select
                  value={designLang}
                  onChange={(e) => setDesignLang(e.target.value)}
                  className="rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #121418)",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                >
                  <option value="vi-VN">vi-VN (Tiếng Việt)</option>
                  <option value="en-US">en-US (Đa ngôn ngữ)</option>
                </select>
              </div>

              {designMode === "remix" && (
                <div className="space-y-1">
                  <label
                    className="text-[11px] font-semibold"
                    style={{ color: "var(--reader-muted, #8A909E)" }}
                  >
                    Giọng nền để Remix
                  </label>
                  <select
                    value={designBaseVoice}
                    onChange={(e) => setDesignBaseVoice(e.target.value)}
                    className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
                    style={{
                      backgroundColor: "var(--reader-bg, #121418)",
                      borderColor: "var(--reader-border, #2A2F3A)",
                    }}
                  >
                    {remixBaseOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <textarea
                required
                rows={4}
                value={designPrompt}
                onChange={(e) => setDesignPrompt(e.target.value)}
                placeholder={
                  designMode === "remix"
                    ? "Ví dụ: Slightly deeper, calmer pacing, warmer intimate storytelling voice..."
                    : "Mô tả chất giọng, vùng miền, độ tuổi, nhịp đọc (mô tả tiếng Anh thường cho kết quả chính xác nhất)..."
                }
                className="w-full rounded-xl border px-3 py-2.5 text-xs leading-relaxed outline-none"
                style={{
                  backgroundColor: "var(--reader-bg, #121418)",
                  borderColor: "var(--reader-border, #2A2F3A)",
                }}
              />

              {designError && (
                <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  {designError}
                </p>
              )}
              {designSuccess && (
                <div className="space-y-2 rounded-xl bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-400">
                  <p>{designSuccess}</p>
                  {sampleAudioUrl && (
                    <audio
                      ref={audioPreviewRef}
                      src={sampleAudioUrl}
                      controls
                      className="h-9 w-full"
                    />
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={designBusy}
                className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-60"
                style={{
                  backgroundColor: "var(--reader-accent, #CFA25F)",
                  color: "var(--reader-on-accent, var(--reader-bg, #121418))",
                }}
              >
                {designBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="h-4 w-4" />
                )}
                {designBusy
                  ? "Đang tạo giọng Gemini 3.8..."
                  : designMode === "remix"
                    ? "Remix & Lưu giọng"
                    : "Tạo & Nghe thử giọng"}
              </button>
            </form>
          )}

          {tab === "replicate" && (
            <form onSubmit={(e) => void handleReplicate(e)} className="space-y-3.5">
              <p
                className="rounded-xl border px-3 py-2 text-[11px] leading-relaxed"
                style={{
                  backgroundColor: "var(--reader-bg, #121418)",
                  borderColor: "var(--reader-border, #2A2F3A)",
                  color: "var(--reader-muted, #8A909E)",
                }}
              >
                Gemini 3.8 Voice Replication yêu cầu cả <strong>file giọng mẫu</strong> (WAV/MP3/WebM rõ tiếng, ~10–30 giây) và <strong>file ghi âm xác nhận đồng ý</strong> của chính người nói. Giọng lưu trên project Gemini API của bạn (tối đa 200 giọng, tự gia hạn 1 năm mỗi lần dùng).
              </p>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  value={repName}
                  onChange={(e) => setRepName(e.target.value)}
                  placeholder="Tên giọng nhân bản (vd: Giọng của tôi)"
                  className="rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #121418)",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                />
                <select
                  value={repGender}
                  onChange={(e) =>
                    setRepGender(e.target.value === "male" ? "male" : "female")
                  }
                  className="rounded-xl border px-3 py-2 text-xs outline-none"
                  style={{
                    backgroundColor: "var(--reader-bg, #121418)",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                >
                  <option value="female">Giọng Nữ</option>
                  <option value="male">Giọng Nam</option>
                </select>
              </div>

              {(
                [
                  {
                    target: "source" as const,
                    label: "1. File giọng mẫu (source_audio)",
                    payload: sourcePayload,
                    setPayload: setSourcePayload,
                  },
                  {
                    target: "consent" as const,
                    label: "2. File xác nhận đồng ý (consent_audio)",
                    payload: consentPayload,
                    setPayload: setConsentPayload,
                  },
                ]
              ).map(({ target, label, payload, setPayload }) => (
                <div
                  key={target}
                  className="space-y-2 rounded-2xl border p-3"
                  style={{
                    backgroundColor: "var(--reader-bg, #121418)",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{label}</span>
                    {payload && (
                      <span className="truncate text-[11px] text-emerald-400">
                        ✓ {payload.name}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-semibold hover:opacity-85"
                      style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Chọn file audio
                      <input
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const data = await fileToBase64Payload(file);
                          setPayload(data);
                        }}
                      />
                    </label>
                    {supportsRecorder && (
                      <button
                        type="button"
                        onClick={() =>
                          recordingTarget === target
                            ? stopRecording()
                            : void startRecording(target)
                        }
                        disabled={
                          recordingTarget !== null && recordingTarget !== target
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50"
                        style={{
                          borderColor:
                            recordingTarget === target
                              ? "#ef4444"
                              : "var(--reader-border, #2A2F3A)",
                          color:
                            recordingTarget === target
                              ? "#ef4444"
                              : "var(--reader-accent, #CFA25F)",
                        }}
                      >
                        {recordingTarget === target ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            Dừng ghi âm
                          </>
                        ) : (
                          <>
                            <Mic className="h-3.5 w-3.5" />
                            Ghi âm trực tiếp
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {repError && (
                <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  {repError}
                </p>
              )}
              {repSuccess && (
                <p className="rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
                  {repSuccess}
                </p>
              )}

              <button
                type="submit"
                disabled={repBusy || !sourcePayload || !consentPayload}
                className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-60"
                style={{
                  backgroundColor: "var(--reader-accent, #CFA25F)",
                  color: "var(--reader-on-accent, var(--reader-bg, #121418))",
                }}
              >
                {repBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
                {repBusy ? "Đang nhân bản giọng..." : "Nhân bản & Lưu giọng"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
