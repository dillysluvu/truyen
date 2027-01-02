"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Download,
  Flame,
  Loader2,
  Moon,
  Pin,
  Plus,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  Wind,
  X,
} from "lucide-react";
import {
  resolveVoiceSpec,
  VIETNAMESE_NEURAL_VOICES,
  type AmbientSoundMode,
  type CustomGeminiVoice,
  type GeminiTTSModelMode,
  type GoogleCloudTTSTier,
  type NarrationStyleId,
  type PronunciationRule,
  type TTSVoiceOption,
} from "@/types/novel";
import {
  deletePronunciationRule,
  getPronunciationRules,
  savePronunciationRule,
} from "@/lib/db/database";
import { useTTS } from "@/lib/tts/TTSContext";
import { audioEngine } from "@/lib/tts/audioEngine";
import {
  AMBIENT_MAX_VOLUME,
  AMBIENT_MIN_VOLUME,
  ambientAudio,
  DEFAULT_AMBIENT_VOLUME,
} from "@/lib/tts/ambientAudio";
import {
  foldVietnameseForSearch,
  loadCustomGeminiVoices,
  loadFavoriteVoices,
  loadNovelVoiceMap,
  loadRecentVoices,
  recordRecentVoice,
  removeCustomGeminiVoice,
  saveFavoriteVoices,
  setNovelVoiceBinding,
} from "@/lib/tts/voicePreferences";
import { GeminiVoiceStudioModal } from "./GeminiVoiceStudioModal";

const PRESET_SPEEDS = [0.9, 1.0, 1.1, 1.25, 1.5];
const PRESET_TIMERS = [15, 30, 45, 60];

const ENGINE_LABELS = {
  edge: "Edge Neural",
  tiktok: "TikTok Neural",
  gemini: "Gemini AI Studio",
  gcloud: "Google Chirp 3",
  elevenlabs: "ElevenLabs",
  fpt: "FPT.AI",
  vieneu: "VieNeu 48kHz",
} as const;

const REGION_LABELS = {
  bac: "Miền Bắc",
  trung: "Miền Trung",
  nam: "Miền Nam",
  "quoc-te": "Giọng quốc tế",
} as const;

type VoiceCategoryFilter =
  | "all"
  | "native"
  | "bac"
  | "nam"
  | "ai"
  | "pro"
  | "favorite";

const AMBIENT_MODES: Array<{
  id: AmbientSoundMode;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "off", label: "Tắt", Icon: VolumeX },
  { id: "rain", label: "Mưa đêm", Icon: CloudRain },
  { id: "wind", label: "Gió núi", Icon: Wind },
  { id: "fireplace", label: "Lửa ấm", Icon: Flame },
];

interface ReadingStylePreset {
  id: NarrationStyleId;
  label: string;
  subtitle: string;
  rate: number;
  pitch: number;
}

const READING_STYLE_PRESETS: ReadingStylePreset[] = [
  {
    id: "natural",
    label: "Tự nhiên",
    subtitle: "Nhịp đọc chuẩn ~245 từ/phút",
    rate: 1.05,
    pitch: 0,
  },
  {
    id: "wuxia",
    label: "Tiên hiệp · Hào sảng",
    subtitle: "Khí thế, dứt khoát",
    rate: 1.1,
    pitch: -2,
  },
  {
    id: "bedtime",
    label: "Đêm khuya dễ ngủ",
    subtitle: "Êm dịu, chậm rãi",
    rate: 0.95,
    pitch: -2,
  },
  {
    id: "dramatic",
    label: "Truyền cảm · Kịch tính",
    subtitle: "Giàu biểu cảm",
    rate: 1.1,
    pitch: 0,
  },
];

function formatCountdown(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${secs
      .toString()
      .padStart(2, "0")}`;
  }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function AudioSettingsPanel() {
  const {
    settings,
    sleepTimer,
    offlineDownload,
    activeNovel,
    activeChapter,
    currentParagraphIndex,
    isActive,
    isPlaying,
    isSwitchingVoice,
    serverFallback,
    updateSettings,
    prewarmVoiceForCurrentChunk,
    downloadUpcomingChapters,
    cancelOfflineDownload,
    setSleepTimerDuration,
    setSleepTimerEndOfChapter,
    cancelSleepTimer,
    previewVoice,
    stopPreview,
    previewingVoiceId,
    previewLoading,
    previewError,
  } = useTTS();

  // Speculatively pre-warm top unlimited free voices (Edge/TikTok, max 2) for the short
  // current slice as soon as the voice panel opens while active, without burning paid/quota APIs.
  useEffect(() => {
    if (!isActive) return;
    const candidates = VIETNAMESE_NEURAL_VOICES.filter(
      (voice) =>
        (voice.engine === "tiktok" || voice.engine === "edge") &&
        voice.id !== settings.voiceId
    );
    const prioritized = [
      ...candidates.filter((v) => v.engine === "tiktok"),
      ...candidates.filter((v) => v.engine === "edge"),
    ].slice(0, 2);
    for (const voice of prioritized) {
      prewarmVoiceForCurrentChunk(voice.id);
    }
  }, [isActive, settings.voiceId, prewarmVoiceForCurrentChunk]);

  const [customGeminiVoices, setCustomGeminiVoices] = useState<
    CustomGeminiVoice[]
  >(() => loadCustomGeminiVoices());
  const [studioModalOpen, setStudioModalOpen] = useState(false);

  useEffect(() => {
    const syncCustomVoices = () => {
      setCustomGeminiVoices(loadCustomGeminiVoices());
    };
    window.addEventListener("truyenam:custom-voices-updated", syncCustomVoices);
    return () => {
      window.removeEventListener(
        "truyenam:custom-voices-updated",
        syncCustomVoices
      );
    };
  }, []);

  const allVoices: TTSVoiceOption[] = [
    ...customGeminiVoices.map((v) => resolveVoiceSpec(v.id, customGeminiVoices)),
    ...VIETNAMESE_NEURAL_VOICES,
  ];

  const selectedVoice =
    allVoices.find((v) => v.id === settings.voiceId) ??
    resolveVoiceSpec(settings.voiceId, customGeminiVoices);
  const isEdgeSelected = selectedVoice.engine === "edge";
  const pitchSupported = isEdgeSelected;

  const [customMinutes, setCustomMinutes] = useState("20");
  const [genderFilter, setGenderFilter] = useState<"all" | "female" | "male">(
    "all"
  );
  const [categoryFilter, setCategoryFilter] =
    useState<VoiceCategoryFilter>("all");
  const [voiceSearch, setVoiceSearch] = useState("");
  const [previewSource, setPreviewSource] = useState<"sample" | "paragraph">(
    "sample"
  );
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(
    () => new Set(loadFavoriteVoices())
  );
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    loadRecentVoices()
  );
  const [novelVoiceMap, setNovelVoiceMap] = useState<Record<string, string>>(
    () => loadNovelVoiceMap()
  );
  const boundNovelVoiceId = activeNovel
    ? (novelVoiceMap[activeNovel.id] ?? null)
    : null;

  // Pronunciation dictionary state
  const [pronRulesExpanded, setPronRulesExpanded] = useState(false);
  const [pronRules, setPronRules] = useState<PronunciationRule[]>([]);
  const [newPronPattern, setNewPronPattern] = useState("");
  const [newPronReplacement, setNewPronReplacement] = useState("");
  const [newPronScope, setNewPronScope] = useState<"global" | "novel">("novel");

  useEffect(() => {
    let active = true;
    const loadRules = () => {
      getPronunciationRules(activeNovel?.id)
        .then((list) => {
          if (active) setPronRules(list);
        })
        .catch(() => {});
    };
    loadRules();
    window.addEventListener("truyenam:pronunciation-updated", loadRules);
    return () => {
      active = false;
      window.removeEventListener("truyenam:pronunciation-updated", loadRules);
    };
  }, [activeNovel?.id]);

  const handleAddPronRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPronPattern.trim() || !newPronReplacement.trim()) return;
    try {
      await savePronunciationRule({
        novelId:
          newPronScope === "novel" && activeNovel ? activeNovel.id : undefined,
        pattern: newPronPattern.trim(),
        replacement: newPronReplacement.trim(),
        isEnabled: true,
      });
      setNewPronPattern("");
      setNewPronReplacement("");
    } catch {
      // Ignore duplicate/empty errors
    }
  };

  const handleTogglePronRule = async (rule: PronunciationRule) => {
    await savePronunciationRule({
      ...rule,
      isEnabled: !rule.isEnabled,
    }).catch(() => {});
  };

  const handleDeletePronRule = async (id: string) => {
    await deletePronunciationRule(id).catch(() => {});
  };

  const toggleFavorite = (voiceId: string) => {
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(voiceId)) next.delete(voiceId);
      else next.add(voiceId);
      saveFavoriteVoices(next);
      return next;
    });
  };

  const toggleBindToNovel = () => {
    if (!activeNovel) return;
    const isCurrentlyBound = boundNovelVoiceId === selectedVoice.id;
    const nextVoiceId = isCurrentlyBound ? null : selectedVoice.id;
    setNovelVoiceMap(setNovelVoiceBinding(activeNovel.id, nextVoiceId));
  };

  const currentParagraphText =
    activeChapter?.paragraphs[currentParagraphIndex]?.trim() ?? "";

  const handlePreview = (voiceId: string) => {
    if (previewingVoiceId === voiceId) {
      stopPreview();
      return;
    }
    const targetVoice = allVoices.find((v) => v.id === voiceId);
    const pitch = targetVoice?.engine === "edge" ? settings.pitch : 0;
    const customText =
      previewSource === "paragraph" && currentParagraphText
        ? currentParagraphText
        : undefined;
    void previewVoice(voiceId, settings.rate, pitch, customText);
  };

  const handleSelectVoice = (voiceId: string) => {
    if (settings.voiceId === voiceId) return;
    const targetVoice =
      allVoices.find((v) => v.id === voiceId) ??
      resolveVoiceSpec(voiceId, loadCustomGeminiVoices());
    if (!targetVoice) return;
    stopPreview();
    setRecentIds(recordRecentVoice(targetVoice.id));
    void updateSettings({
      voiceId: targetVoice.id,
      provider: "edge-tts",
      pitch: targetVoice.engine === "edge" ? settings.pitch : 0,
    });
  };

  const handleRemoveCustomVoice = (voiceId: string) => {
    const next = removeCustomGeminiVoice(voiceId);
    setCustomGeminiVoices(next);
    if (settings.voiceId === voiceId) {
      void updateSettings({
        voiceId: "tiktok-huong",
        provider: "edge-tts",
        pitch: 0,
      });
    }
  };

  const handleCustomTimerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(customMinutes, 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      setSleepTimerDuration(Math.min(480, parsed));
    }
  };

  const foldedSearch = foldVietnameseForSearch(voiceSearch);
  const filteredVoices = allVoices.filter((v) => {
    if (genderFilter !== "all" && v.gender !== genderFilter) return false;
    if (categoryFilter === "native" && !v.nativeVietnamese) return false;
    if (categoryFilter === "bac" && v.region !== "bac") return false;
    if (categoryFilter === "nam" && v.region !== "nam") return false;
    if (categoryFilter === "ai" && v.engine !== "gemini") return false;
    if (
      categoryFilter === "pro" &&
      v.engine !== "gcloud" &&
      v.engine !== "elevenlabs" &&
      v.engine !== "fpt"
    ) {
      return false;
    }
    if (categoryFilter === "favorite" && !favoriteIds.has(v.id)) return false;
    if (!foldedSearch) return true;
    const haystack = foldVietnameseForSearch(
      [
        v.name,
        v.description,
        v.badge ?? "",
        ENGINE_LABELS[v.engine],
        v.region ? REGION_LABELS[v.region] : "",
        v.nativeVietnamese ? "thuan viet" : "da ngon ngu quoc te",
        v.gender === "female" ? "nu female" : "nam male",
        ...(v.recommendedGenres ?? []),
      ].join(" ")
    );
    return haystack.includes(foldedSearch);
  }).sort((a, b) => {
    const aFav = favoriteIds.has(a.id) ? 1 : 0;
    const bFav = favoriteIds.has(b.id) ? 1 : 0;
    if (aFav !== bFav) return bFav - aFav;
    return 0;
  });

  const recentSwitchVoices = recentIds
    .filter((id) => id !== settings.voiceId)
    .map((id) => allVoices.find((v) => v.id === id))
    .filter((v): v is TTSVoiceOption => Boolean(v))
    .slice(0, 3);

  const resetVoiceFilters = () => {
    setGenderFilter("all");
    setCategoryFilter("all");
    setVoiceSearch("");
  };
  const hasActiveVoiceFilter =
    genderFilter !== "all" ||
    categoryFilter !== "all" ||
    foldedSearch.length > 0;

  const activeStyle = settings.narrationStyle ?? "natural";
  const ambientMode: AmbientSoundMode = settings.ambientMode ?? "off";
  const ambientVolume = settings.ambientVolume ?? DEFAULT_AMBIENT_VOLUME;

  const isClientRateVoice =
    selectedVoice.engine === "gemini" ||
    selectedVoice.engine === "tiktok" ||
    selectedVoice.engine === "elevenlabs";

  const [draftRate, setDraftRate] = useState<number | null>(null);
  const [draftPitch, setDraftPitch] = useState<number | null>(null);
  const [draftAmbientVolume, setDraftAmbientVolume] = useState<number | null>(
    null
  );
  const rateCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pitchCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const ambientCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  useEffect(() => {
    return () => {
      if (rateCommitTimerRef.current) clearTimeout(rateCommitTimerRef.current);
      if (pitchCommitTimerRef.current)
        clearTimeout(pitchCommitTimerRef.current);
      if (ambientCommitTimerRef.current)
        clearTimeout(ambientCommitTimerRef.current);
    };
  }, []);

  const displayedRate = draftRate ?? settings.rate;
  const displayedPitch = draftPitch ?? settings.pitch;
  const displayedAmbientVolume = draftAmbientVolume ?? ambientVolume;

  const commitRate = (nextValue: number | null) => {
    if (rateCommitTimerRef.current) {
      clearTimeout(rateCommitTimerRef.current);
      rateCommitTimerRef.current = null;
    }
    if (nextValue === null) return;
    setDraftRate(null);
    if (Math.abs(nextValue - settings.rate) >= 0.001) {
      void updateSettings({ rate: nextValue });
    }
  };

  const commitPitch = (nextValue: number | null) => {
    if (pitchCommitTimerRef.current) {
      clearTimeout(pitchCommitTimerRef.current);
      pitchCommitTimerRef.current = null;
    }
    if (nextValue === null) return;
    setDraftPitch(null);
    if (nextValue !== settings.pitch) {
      void updateSettings({ pitch: nextValue });
    }
  };

  const commitAmbientVolume = (nextValue: number | null) => {
    if (ambientCommitTimerRef.current) {
      clearTimeout(ambientCommitTimerRef.current);
      ambientCommitTimerRef.current = null;
    }
    if (nextValue === null) return;
    setDraftAmbientVolume(null);
    if (Math.abs(nextValue - ambientVolume) >= 0.001) {
      void updateSettings({ ambientVolume: nextValue });
    }
  };
  const offlineProgressPct =
    offlineDownload.total > 0
      ? Math.min(
          100,
          Math.round((offlineDownload.done / offlineDownload.total) * 100)
        )
      : 0;

  return (
    <div className="space-y-5">
      {/* 1. Unified Vietnamese Voice List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <label
              className="text-xs font-semibold"
              style={{ color: "var(--reader-muted)" }}
            >
              Giọng đọc AI tiếng Việt
            </label>
            <p
              className="mt-0.5 text-[11px]"
              style={{ color: "var(--reader-muted, #8A909E)" }}
            >
              {filteredVoices.length}/{allVoices.length} giọng
              {favoriteIds.size > 0 ? ` · ${favoriteIds.size} yêu thích` : ""}
            </p>
          </div>
          <div
            className="inline-flex shrink-0 items-center gap-0.5 rounded-xl border p-0.5"
            style={{
              backgroundColor: "var(--reader-bg, #121418)",
              borderColor: "var(--reader-border, #2A2F3A)",
            }}
          >
            {(
              [
                { id: "all", label: "Tất cả" },
                { id: "female", label: "Nữ" },
                { id: "male", label: "Nam" },
              ] as const
            ).map((tab) => {
              const active = genderFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setGenderFilter(tab.id)}
                  aria-pressed={active}
                  className="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition"
                  style={{
                    backgroundColor: active
                      ? "var(--reader-surface-elevated, var(--reader-surface, #222630))"
                      : "transparent",
                    color: active
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-muted, #8A909E)",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected voice summary */}
        <div
          className="rounded-2xl border p-3"
          style={{
            backgroundColor:
              "var(--reader-surface-elevated, var(--reader-surface, #1F2229))",
            borderColor:
              "color-mix(in srgb, var(--reader-accent, #CFA25F) 42%, var(--reader-border, #2A2F3A))",
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                  style={{
                    backgroundColor:
                      "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))",
                    color: "var(--reader-accent, #CFA25F)",
                  }}
                >
                  Đang sử dụng
                </span>
                <span style={{ color: "var(--reader-muted, #8A909E)" }}>
                  {selectedVoice.gender === "female" ? "Nữ" : "Nam"} ·{" "}
                  {selectedVoice.region
                    ? REGION_LABELS[selectedVoice.region]
                    : "Tiếng Việt"}
                </span>
              </div>
              <p
                className="mt-1 truncate text-sm font-semibold"
                style={{ color: "var(--reader-text, #D4D7DF)" }}
              >
                {selectedVoice.name}
              </p>
              <p
                className="mt-0.5 text-[11px] leading-relaxed"
                style={{ color: "var(--reader-muted, #8A909E)" }}
              >
                {selectedVoice.description}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handlePreview(selectedVoice.id)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition active:scale-95"
              style={{
                backgroundColor: "var(--reader-bg, #121418)",
                borderColor: "var(--reader-border, #2A2F3A)",
                color: "var(--reader-accent, #CFA25F)",
              }}
            >
              {previewingVoiceId === selectedVoice.id ? (
                previewLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Square className="h-3.5 w-3.5 fill-current" />
                )
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              {previewingVoiceId === selectedVoice.id
                ? previewLoading
                  ? "Đang tải..."
                  : "Dừng thử"
                : "Nghe thử"}
            </button>
          </div>

          <div
            className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
            style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
          >
            {activeNovel ? (
              <button
                type="button"
                onClick={toggleBindToNovel}
                aria-pressed={boundNovelVoiceId === selectedVoice.id}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95"
                style={{
                  backgroundColor:
                    boundNovelVoiceId === selectedVoice.id
                      ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                      : "var(--reader-bg, #121418)",
                  borderColor:
                    boundNovelVoiceId === selectedVoice.id
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-border, #2A2F3A)",
                  color:
                    boundNovelVoiceId === selectedVoice.id
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-muted, #8A909E)",
                }}
              >
                <Pin className="h-3 w-3" />
                <span>
                  {boundNovelVoiceId === selectedVoice.id
                    ? "Đã ghim cho truyện này"
                    : "Ghim giọng cho truyện này"}
                </span>
              </button>
            ) : (
              <span />
            )}

            {currentParagraphText && (
              <div
                className="inline-flex items-center gap-0.5 rounded-lg border p-0.5 text-[10px] font-semibold"
                style={{
                  backgroundColor: "var(--reader-bg, #121418)",
                  borderColor: "var(--reader-border, #2A2F3A)",
                }}
              >
                {(
                  [
                    { id: "sample", label: "Câu mẫu" },
                    { id: "paragraph", label: "Đoạn đang đọc" },
                  ] as const
                ).map((mode) => {
                  const active = previewSource === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setPreviewSource(mode.id)}
                      aria-pressed={active}
                      className="rounded-md px-2 py-0.5 transition"
                      style={{
                        backgroundColor: active
                          ? "var(--reader-surface-elevated, var(--reader-surface, #222630))"
                          : "transparent",
                        color: active
                          ? "var(--reader-accent, #CFA25F)"
                          : "var(--reader-muted, #8A909E)",
                      }}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {previewError && (
            <p className="mt-2 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-400">
              {previewError}
            </p>
          )}
        </div>

        {/* Recent voices quick-switch strip for fast A/B comparison */}
        {recentSwitchVoices.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="text-[11px] font-medium"
              style={{ color: "var(--reader-muted, #8A909E)" }}
            >
              Gần đây:
            </span>
            {recentSwitchVoices.map((rv) => (
              <button
                key={rv.id}
                type="button"
                onClick={() => handleSelectVoice(rv.id)}
                onPointerEnter={() => {
                  if (isActive && rv.engine !== "gemini") {
                    prewarmVoiceForCurrentChunk(rv.id);
                  }
                }}
                className="rounded-full border px-2.5 py-1 text-[11px] font-medium transition hover:opacity-90 active:scale-95"
                style={{
                  backgroundColor: "var(--reader-bg, #121418)",
                  borderColor: "var(--reader-border, #2A2F3A)",
                  color: "var(--reader-text, #D4D7DF)",
                }}
              >
                {rv.name}
              </button>
            ))}
          </div>
        )}

        {/* Search */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: "var(--reader-muted, #8A909E)" }}
          />
          <input
            type="search"
            value={voiceSearch}
            onChange={(e) => setVoiceSearch(e.target.value)}
            placeholder="Tìm giọng: nu bac, tram am, tien hiep, AI..."
            aria-label="Tìm giọng đọc"
            className="w-full rounded-xl border py-2 pl-8 pr-8 text-xs outline-none"
            style={{
              backgroundColor: "var(--reader-bg, #121418)",
              borderColor: "var(--reader-border, #2A2F3A)",
              color: "var(--reader-text, #D4D7DF)",
            }}
          />
          {voiceSearch && (
            <button
              type="button"
              onClick={() => setVoiceSearch("")}
              aria-label="Xóa tìm kiếm giọng"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-0.5"
              style={{ color: "var(--reader-muted, #8A909E)" }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Quick filters */}
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: "all", label: "Tất cả" },
              { id: "native", label: "Thuần Việt" },
              { id: "bac", label: "Miền Bắc" },
              { id: "nam", label: "Miền Nam" },
              { id: "ai", label: "AI Studio" },
              { id: "pro", label: "Cao cấp" },
              {
                id: "favorite",
                label: `Yêu thích${favoriteIds.size > 0 ? ` (${favoriteIds.size})` : ""}`,
              },
            ] as const
          ).map((chip) => {
            const active = categoryFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setCategoryFilter(chip.id)}
                aria-pressed={active}
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition"
                style={{
                  backgroundColor: active
                    ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                    : "transparent",
                  borderColor: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-border, #2A2F3A)",
                  color: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-muted, #8A909E)",
                }}
              >
                {chip.id === "favorite" && (
                  <Star className="h-3 w-3 fill-current" />
                )}
                {chip.label}
              </button>
            );
          })}
        </div>

        {/* Gemini 3.8 Voice Studio Trigger */}
        <button
          type="button"
          onClick={() => setStudioModalOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-xs font-semibold transition hover:opacity-90 active:scale-[0.99]"
          style={{
            backgroundColor:
              "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 12%, transparent))",
            borderColor:
              "color-mix(in srgb, var(--reader-accent, #CFA25F) 38%, transparent)",
            color: "var(--reader-accent, #CFA25F)",
          }}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Phòng thu giọng Gemini 3.8 · Tạo &amp; Nhân bản</span>
        </button>

        {filteredVoices.length === 0 ? (
          <div
            className="rounded-2xl border p-5 text-center"
            style={{
              backgroundColor: "var(--reader-bg, #121418)",
              borderColor: "var(--reader-border, #2A2F3A)",
            }}
          >
            <p
              className="text-xs font-semibold"
              style={{ color: "var(--reader-text, #D4D7DF)" }}
            >
              Không tìm thấy giọng phù hợp
            </p>
            <p
              className="mt-1 text-[11px]"
              style={{ color: "var(--reader-muted, #8A909E)" }}
            >
              Thử từ khóa khác hoặc xóa bộ lọc để xem toàn bộ giọng đọc.
            </p>
            {hasActiveVoiceFilter && (
              <button
                type="button"
                onClick={resetVoiceFilters}
                className="mt-3 rounded-xl border px-3 py-1.5 text-[11px] font-semibold"
                style={{
                  borderColor: "var(--reader-border, #2A2F3A)",
                  color: "var(--reader-accent, #CFA25F)",
                }}
              >
                Xóa bộ lọc
              </button>
            )}
          </div>
        ) : (
          <div className="grid max-h-[440px] grid-cols-1 gap-2 overflow-y-auto overscroll-contain pr-0.5">
            {filteredVoices.map((voice) => {
              const selected = settings.voiceId === voice.id;
              const previewing = previewingVoiceId === voice.id;
              const favorite = favoriteIds.has(voice.id);
              const engineLabel = ENGINE_LABELS[voice.engine];
              const regionLabel = voice.region
                ? REGION_LABELS[voice.region]
                : "Tiếng Việt";
              return (
                <div
                  key={voice.id}
                  data-voice-id={voice.id}
                  data-voice-selected={selected ? "true" : "false"}
                  className="rounded-2xl border p-2.5 transition"
                  style={{
                    backgroundColor: selected
                      ? "var(--reader-surface-elevated, var(--reader-bg, #121418))"
                      : "var(--reader-bg, #121418)",
                    borderColor: selected
                      ? "var(--reader-accent, #CFA25F)"
                      : previewing
                        ? "color-mix(in srgb, var(--reader-accent, #CFA25F) 50%, var(--reader-border, #2A2F3A))"
                        : "var(--reader-border, #2A2F3A)",
                    boxShadow: selected
                      ? "0 0 0 1px color-mix(in srgb, var(--reader-accent, #CFA25F) 35%, transparent)"
                      : "none",
                  }}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onPointerEnter={() => {
                        if (
                          isActive &&
                          !selected &&
                          (voice.engine === "tiktok" || voice.engine === "edge")
                        ) {
                          prewarmVoiceForCurrentChunk(voice.id);
                        }
                      }}
                      onFocus={() => {
                        if (
                          isActive &&
                          !selected &&
                          (voice.engine === "tiktok" || voice.engine === "edge")
                        ) {
                          prewarmVoiceForCurrentChunk(voice.id);
                        }
                      }}
                      onClick={() => handleSelectVoice(voice.id)}
                      aria-pressed={selected}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
                          style={{
                            borderColor: selected
                              ? "var(--reader-accent, #CFA25F)"
                              : "var(--reader-border, #2A2F3A)",
                            backgroundColor: selected
                              ? "var(--reader-accent, #CFA25F)"
                              : "transparent",
                            color: "var(--reader-on-accent, var(--reader-bg, #121418))",
                          }}
                        >
                          {selected && <CheckCircle2 className="h-3 w-3" />}
                        </span>
                        <p
                          className="truncate text-sm font-semibold"
                          style={{
                            color: selected
                              ? "var(--reader-accent, #CFA25F)"
                              : "var(--reader-text, #D4D7DF)",
                          }}
                        >
                          {voice.name}
                        </p>
                        {selected && isSwitchingVoice ? (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor:
                                "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))",
                              color: "var(--reader-accent, #CFA25F)",
                            }}
                          >
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            Đang chuyển…
                          </span>
                        ) : selected && serverFallback ? (
                          <span
                            title={
                              serverFallback === "gtranslate-tts"
                                ? "Các máy chủ giọng chính tạm bận, đang dùng giọng dự phòng khẩn"
                                : "Giọng chính tạm bận/hết lượt, đang dùng giọng neural dự phòng cùng giới tính"
                            }
                            className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400"
                          >
                            {serverFallback === "gtranslate-tts"
                              ? "Dự phòng khẩn"
                              : "Dự phòng"}
                          </span>
                        ) : (
                          voice.badge && (
                            <span
                              className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor:
                                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))",
                                color: "var(--reader-accent, #CFA25F)",
                              }}
                            >
                              {voice.badge}
                            </span>
                          )
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        <span
                          className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor:
                              "var(--reader-surface, rgba(255,255,255,0.05))",
                            color: "var(--reader-muted, #8A909E)",
                          }}
                        >
                          {voice.gender === "female" ? "Nữ" : "Nam"} ·{" "}
                          {regionLabel}
                        </span>
                        <span
                          className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: voice.nativeVietnamese
                              ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 14%, transparent))"
                              : "var(--reader-surface, rgba(255,255,255,0.05))",
                            color: voice.nativeVietnamese
                              ? "var(--reader-accent, #CFA25F)"
                              : "var(--reader-muted, #8A909E)",
                          }}
                        >
                          {voice.nativeVietnamese ? "Thuần Việt" : "Đa ngôn ngữ"}
                        </span>
                        <span
                          className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor:
                              "var(--reader-surface, rgba(255,255,255,0.05))",
                            color: "var(--reader-muted, #8A909E)",
                          }}
                        >
                          {engineLabel}
                        </span>
                        {voice.recommendedGenres?.slice(0, 2).map((genre) => (
                          <span
                            key={genre}
                            className="rounded-md px-1.5 py-0.5 text-[10px]"
                            style={{
                              backgroundColor:
                                "var(--reader-surface, rgba(255,255,255,0.05))",
                              color: "var(--reader-muted, #8A909E)",
                            }}
                          >
                            {genre}
                          </span>
                        ))}
                      </div>
                      <p
                        className="mt-1 text-[11px] leading-snug"
                        style={{ color: "var(--reader-muted, #8A909E)" }}
                      >
                        {voice.description}
                      </p>
                    </button>

                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <div className="flex items-center gap-1">
                        {voice.isCustom && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomVoice(voice.id)}
                            aria-label={`Gỡ giọng ${voice.name}`}
                            className="rounded-lg p-1.5 text-red-400 transition hover:bg-red-500/10 active:scale-90"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleFavorite(voice.id)}
                          aria-label={
                            favorite
                              ? `Bỏ yêu thích ${voice.name}`
                              : `Yêu thích ${voice.name}`
                          }
                          aria-pressed={favorite}
                          className="rounded-lg p-1.5 transition active:scale-90"
                          style={{
                            color: favorite
                              ? "var(--reader-accent, #CFA25F)"
                              : "var(--reader-muted, #8A909E)",
                          }}
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${favorite ? "fill-current" : ""}`}
                          />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePreview(voice.id)}
                        aria-label={
                          previewing
                            ? `Dừng nghe thử ${voice.name}`
                            : `Nghe thử ${voice.name}`
                        }
                        className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition active:scale-95 disabled:opacity-60"
                        style={{
                          backgroundColor: previewing
                            ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                            : "var(--reader-surface-elevated, var(--reader-surface, #222630))",
                          borderColor: previewing
                            ? "var(--reader-accent, #CFA25F)"
                            : "var(--reader-border, #2A2F3A)",
                          color: "var(--reader-accent, #CFA25F)",
                        }}
                      >
                        {previewing ? (
                          previewLoading ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Square className="h-3 w-3 fill-current" />
                          )
                        ) : (
                          <Volume2 className="h-3 w-3" />
                        )}
                        {previewing
                          ? previewLoading
                            ? "Đang thử"
                            : "Dừng"
                          : "Nghe thử"}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Storytelling Style Presets */}
      <div
        className="space-y-2.5 border-t pt-5"
        style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
      >
        <label
          className="text-xs font-semibold"
          style={{ color: "var(--reader-muted)" }}
        >
          Phong cách kể chuyện
        </label>
        <div className="grid grid-cols-2 gap-2">
          {READING_STYLE_PRESETS.map((preset) => {
            const active = isEdgeSelected
              ? Math.abs(settings.rate - preset.rate) < 0.01 &&
                settings.pitch === preset.pitch
              : activeStyle === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  void updateSettings({
                    narrationStyle: preset.id,
                    rate: preset.rate,
                    ...(pitchSupported ? { pitch: preset.pitch } : {}),
                  });
                }}
                className="rounded-2xl border px-3 py-2.5 text-left text-xs font-semibold transition"
                style={{
                  backgroundColor: active
                    ? "var(--reader-surface-elevated, var(--reader-bg, #121418))"
                    : "var(--reader-bg, #121418)",
                  borderColor: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-border, #2A2F3A)",
                }}
              >
                <div
                  style={{
                    color: active
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-text, #D4D7DF)",
                  }}
                >
                  {preset.label}
                </div>
                <div
                  className="mt-0.5 text-[11px] font-normal tabular-nums"
                  style={{ color: "var(--reader-muted, #8A909E)" }}
                >
                  {isEdgeSelected
                    ? `${preset.rate}x · ${preset.pitch >= 0 ? `+${preset.pitch}` : preset.pitch}Hz`
                    : `${preset.rate}x · ${preset.subtitle}`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2b. 2-Voice Dialogue Mode & Gemini Model Tier */}
      <div
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Users
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: "var(--reader-accent, #CFA25F)" }}
            />
            <div>
              <div className="text-xs font-semibold">
                Đọc phân vai 2 giọng (Dẫn truyện &amp; Hội thoại)
              </div>
              <p
                className="mt-0.5 text-[11px] leading-relaxed"
                style={{ color: "var(--reader-muted, #8A909E)" }}
              >
                Tự tách lời thoại trong ngoặc kép để đọc bằng giọng đối ứng Nam/Nữ.
                Với Gemini AI vẫn chỉ tốn 1 lượt gọi API.
              </p>
            </div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(settings.dialogueMode)}
            onChange={(e) => {
              void updateSettings({ dialogueMode: e.target.checked });
            }}
            className="h-4 w-4 shrink-0 cursor-pointer"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
          />
        </label>

        {selectedVoice.engine === "gemini" && (
          <div
            className="space-y-2 border-t pt-3"
            style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
          >
            <div className="text-xs font-semibold">Mô hình Gemini TTS</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "auto", label: "Tự động", hint: "Mở đầu nhanh" },
                  { id: "flash", label: "3.8 Flash", hint: "Phòng thu" },
                  { id: "flash-lite", label: "Flash-Lite", hint: "Siêu tốc" },
                ] as Array<{ id: GeminiTTSModelMode; label: string; hint: string }>
              ).map((opt) => {
                const active = (settings.geminiModelMode ?? "auto") === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      void updateSettings({ geminiModelMode: opt.id });
                    }}
                    className="rounded-xl border px-2 py-2 text-center transition"
                    style={{
                      backgroundColor: active
                        ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                        : "transparent",
                      borderColor: active
                        ? "var(--reader-accent, #CFA25F)"
                        : "var(--reader-border, #2A2F3A)",
                    }}
                  >
                    <div
                      className="text-[11px] font-semibold"
                      style={{
                        color: active
                          ? "var(--reader-accent, #CFA25F)"
                          : "var(--reader-text, #D4D7DF)",
                      }}
                    >
                      {opt.label}
                    </div>
                    <div
                      className="text-[10px]"
                      style={{ color: "var(--reader-muted, #8A909E)" }}
                    >
                      {opt.hint}
                    </div>
                  </button>
                );
              })}
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-3 pt-1">
              <div>
                <div className="text-xs font-semibold">
                  Phát trực tiếp siêu nhanh (Streaming TTS)
                </div>
                <p
                  className="mt-0.5 text-[11px]"
                  style={{ color: "var(--reader-muted, #8A909E)" }}
                >
                  Cất tiếng ngay từ chunk PCM đầu tiên (&lt;1s), tự lưu WAV sau khi đọc xong.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.geminiStreaming !== false}
                onChange={(e) => {
                  void updateSettings({ geminiStreaming: e.target.checked });
                }}
                className="h-4 w-4 shrink-0 cursor-pointer"
                style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
              />
            </label>
          </div>
        )}

        {selectedVoice.engine === "gcloud" && (
          <div
            className="space-y-2 border-t pt-3"
            style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
          >
            <div className="text-xs font-semibold">
              Chất lượng Google Cloud TTS
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  {
                    id: "chirp3-hd",
                    label: "Chirp 3: HD",
                    hint: "Tự nhiên nhất",
                  },
                  {
                    id: "neural2",
                    label: "Neural2",
                    hint: "Ổn định & tiết kiệm",
                  },
                ] as Array<{
                  id: GoogleCloudTTSTier;
                  label: string;
                  hint: string;
                }>
              ).map((opt) => {
                const active =
                  (settings.googleCloudTier ?? "chirp3-hd") === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      void updateSettings({ googleCloudTier: opt.id });
                    }}
                    className="rounded-xl border px-2 py-2 text-center transition"
                    style={{
                      backgroundColor: active
                        ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                        : "transparent",
                      borderColor: active
                        ? "var(--reader-accent, #CFA25F)"
                        : "var(--reader-border, #2A2F3A)",
                    }}
                  >
                    <div
                      className="text-[11px] font-semibold"
                      style={{
                        color: active
                          ? "var(--reader-accent, #CFA25F)"
                          : "var(--reader-text, #D4D7DF)",
                      }}
                    >
                      {opt.label}
                    </div>
                    <div
                      className="text-[10px]"
                      style={{ color: "var(--reader-muted, #8A909E)" }}
                    >
                      {opt.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2c. Pronunciation Dictionary (Hán-Việt / Character names) */}
      <div
        className="rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <button
          type="button"
          onClick={() => setPronRulesExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold"
          aria-expanded={pronRulesExpanded}
        >
          <span>
            Từ điển sửa phát âm (Hán-Việt / Tên riêng)
            {pronRules.length > 0 ? ` · ${pronRules.length}` : ""}
          </span>
          {pronRulesExpanded ? (
            <ChevronUp className="h-4 w-4 shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0" />
          )}
        </button>

        {pronRulesExpanded && (
          <div className="mt-3 space-y-2.5">
            <form onSubmit={(e) => void handleAddPronRule(e)} className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newPronPattern}
                  onChange={(e) => setNewPronPattern(e.target.value)}
                  placeholder="Từ gốc (VD: Trúc Cơ)"
                  className="min-w-0 rounded-xl border px-2.5 py-1.5 text-base outline-none"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                />
                <input
                  type="text"
                  value={newPronReplacement}
                  onChange={(e) => setNewPronReplacement(e.target.value)}
                  placeholder="Cách đọc (VD: chút cơ)"
                  className="min-w-0 rounded-xl border px-2.5 py-1.5 text-base outline-none"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <select
                  value={newPronScope}
                  onChange={(e) =>
                    setNewPronScope(e.target.value as "global" | "novel")
                  }
                  className="rounded-xl border px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor:
                      "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                    borderColor: "var(--reader-border, #2A2F3A)",
                  }}
                >
                  {activeNovel && <option value="novel">Chỉ truyện này</option>}
                  <option value="global">Mọi truyện</option>
                </select>
                <button
                  type="submit"
                  disabled={!newPronPattern.trim() || !newPronReplacement.trim()}
                  className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-45"
                  style={{
                    backgroundColor: "var(--reader-accent, #CFA25F)",
                    color: "var(--reader-bg, #121418)",
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Thêm
                </button>
              </div>
            </form>

            {pronRules.length > 0 && (
              <div className="max-h-40 space-y-1.5 overflow-y-auto pt-1">
                {pronRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
                    style={{
                      borderColor: "var(--reader-border, #2A2F3A)",
                      opacity: rule.isEnabled ? 1 : 0.55,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => void handleTogglePronRule(rule)}
                      className="min-w-0 flex-1 truncate text-left"
                      title="Bật/tắt quy tắc"
                    >
                      <span className="font-semibold">{rule.pattern}</span>
                      <span style={{ color: "var(--reader-muted, #8A909E)" }}>
                        {" "}
                        → {rule.replacement}{" "}
                        {rule.novelId ? "(Truyện)" : "(Chung)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeletePronRule(rule.id)}
                      aria-label={`Xóa quy tắc ${rule.pattern}`}
                      className="rounded-lg p-1 opacity-70 hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Speed & Pitch Controls */}
      <div
        className="space-y-4 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <div>
          <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold">
            <span>Tốc độ đọc</span>
            <div className="flex items-center gap-1.5">
              {Math.abs(displayedRate - selectedVoice.recommendedRate) >=
                0.01 && (
                <button
                  type="button"
                  onClick={() => {
                    if (rateCommitTimerRef.current) {
                      clearTimeout(rateCommitTimerRef.current);
                      rateCommitTimerRef.current = null;
                    }
                    setDraftRate(null);
                    void updateSettings({
                      rate: selectedVoice.recommendedRate,
                    });
                  }}
                  className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition hover:opacity-85"
                  style={{
                    borderColor: "var(--reader-border, #2A2F3A)",
                    color: "var(--reader-muted, #8A909E)",
                  }}
                >
                  Khuyên dùng {selectedVoice.recommendedRate.toFixed(2)}x
                </button>
              )}
              <span
                className="rounded-md px-1.5 py-0.5 font-mono tabular-nums"
                style={{
                  backgroundColor:
                    "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 14%, transparent))",
                  color: "var(--reader-accent, #CFA25F)",
                }}
              >
                {displayedRate.toFixed(2)}x
              </span>
            </div>
          </div>
          <div className="mb-2.5 grid grid-cols-5 gap-1.5">
            {PRESET_SPEEDS.map((spd) => {
              const active = Math.abs(displayedRate - spd) < 0.01;
              return (
                <button
                  key={spd}
                  type="button"
                  onClick={() => {
                    if (rateCommitTimerRef.current) {
                      clearTimeout(rateCommitTimerRef.current);
                      rateCommitTimerRef.current = null;
                    }
                    setDraftRate(null);
                    void updateSettings({ rate: spd });
                  }}
                  className="rounded-xl border py-1.5 text-xs font-semibold tabular-nums transition"
                  style={{
                    backgroundColor: active
                      ? "var(--reader-surface-elevated, var(--reader-surface, #222630))"
                      : "transparent",
                    borderColor: active
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-border, #2A2F3A)",
                    color: active
                      ? "var(--reader-accent, #CFA25F)"
                      : "var(--reader-muted, #8A909E)",
                  }}
                >
                  {spd}x
                </button>
              );
            })}
          </div>
          <input
            type="range"
            min={0.75}
            max={2.5}
            step={0.05}
            value={displayedRate}
            onChange={(e) => {
              const next = parseFloat(e.target.value);
              setDraftRate(next);
              if (isClientRateVoice) {
                audioEngine.applyPlaybackRate(selectedVoice.id, next, true);
              }
              if (rateCommitTimerRef.current) {
                clearTimeout(rateCommitTimerRef.current);
              }
              rateCommitTimerRef.current = setTimeout(() => {
                commitRate(next);
              }, 260);
            }}
            onPointerUp={() => commitRate(draftRate)}
            onTouchEnd={() => commitRate(draftRate)}
            onBlur={() => commitRate(draftRate)}
            className="w-full cursor-pointer"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
            aria-label="Tốc độ đọc"
          />
        </div>

        {pitchSupported && (
          <div
            className="border-t pt-3.5"
            style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
          >
            <div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
              <span>Cao độ (Pitch)</span>
              <span
                className="font-mono tabular-nums"
                style={{ color: "var(--reader-accent, #CFA25F)" }}
              >
                {displayedPitch >= 0 ? `+${displayedPitch}` : displayedPitch} Hz
              </span>
            </div>
            <input
              type="range"
              min={-20}
              max={20}
              step={2}
              value={displayedPitch}
              onChange={(e) => {
                const next = parseInt(e.target.value, 10);
                setDraftPitch(next);
                if (pitchCommitTimerRef.current) {
                  clearTimeout(pitchCommitTimerRef.current);
                }
                pitchCommitTimerRef.current = setTimeout(() => {
                  commitPitch(next);
                }, 300);
              }}
              onPointerUp={() => commitPitch(draftPitch)}
              onTouchEnd={() => commitPitch(draftPitch)}
              onBlur={() => commitPitch(draftPitch)}
              className="w-full cursor-pointer"
              style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
              aria-label="Cao độ giọng đọc"
            />
          </div>
        )}
      </div>

      {/* 4. Procedural Ambient BGM Section */}
      <div
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold">
            Âm thanh thư phòng (Ambient)
          </span>
          {ambientMode !== "off" && (
            <span
              className="font-mono text-[11px] font-semibold tabular-nums"
              style={{ color: "var(--reader-accent, #CFA25F)" }}
            >
              {Math.round(displayedAmbientVolume * 100)}%
            </span>
          )}
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {AMBIENT_MODES.map(({ id, label, Icon }) => {
            const active = ambientMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  void updateSettings({ ambientMode: id });
                }}
                className="flex flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-[11px] font-semibold transition"
                style={{
                  backgroundColor: active
                    ? "var(--reader-surface-elevated, var(--reader-surface, #222630))"
                    : "transparent",
                  borderColor: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-border, #2A2F3A)",
                  color: active
                    ? "var(--reader-accent, #CFA25F)"
                    : "var(--reader-muted, #8A909E)",
                }}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {ambientMode !== "off" && (
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span style={{ color: "var(--reader-muted, #8A909E)" }}>
                Âm lượng nhạc nền
              </span>
              <span
                className="font-mono font-semibold tabular-nums"
                style={{ color: "var(--reader-accent, #CFA25F)" }}
              >
                {Math.round(displayedAmbientVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={AMBIENT_MIN_VOLUME}
              max={AMBIENT_MAX_VOLUME}
              step={0.01}
              value={displayedAmbientVolume}
              onChange={(e) => {
                const next = parseFloat(e.target.value);
                setDraftAmbientVolume(next);
                ambientAudio.sync({
                  mode: ambientMode,
                  volume: next,
                  playing: isPlaying,
                });
                if (ambientCommitTimerRef.current) {
                  clearTimeout(ambientCommitTimerRef.current);
                }
                ambientCommitTimerRef.current = setTimeout(() => {
                  commitAmbientVolume(next);
                }, 240);
              }}
              onPointerUp={() => commitAmbientVolume(draftAmbientVolume)}
              onTouchEnd={() => commitAmbientVolume(draftAmbientVolume)}
              onBlur={() => commitAmbientVolume(draftAmbientVolume)}
              className="w-full cursor-pointer"
              style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
              aria-label="Âm lượng nhạc nền nhẹ"
            />
          </div>
        )}
      </div>

      {/* 4b. Offline Pre-Download Next 3 Chapters */}
      <div
        className="space-y-2.5 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Download
              className="h-4 w-4"
              style={{ color: "var(--reader-accent, #CFA25F)" }}
            />
            <span className="text-xs font-semibold">Nghe ngoại tuyến</span>
          </div>
          {offlineDownload.active && (
            <button
              type="button"
              onClick={cancelOfflineDownload}
              className="inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold text-red-400 hover:opacity-85"
              style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
            >
              <X className="h-3 w-3" />
              Hủy
            </button>
          )}
        </div>

        {selectedVoice.engine === "gemini" && (
          <p className="rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-300">
            Giọng Gemini AI giới hạn 10 lượt/ngày — nên chuyển sang giọng không giới hạn (như Nữ Bắc · Trầm Ấm hoặc Nữ · Tải Nhanh) trước khi tải trước 3 chương.
          </p>
        )}

        {offlineDownload.active ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span
                className="truncate"
                style={{ color: "var(--reader-muted, #8A909E)" }}
              >
                {offlineDownload.label || "Đang tải..."}
              </span>
              <span
                className="ml-2 shrink-0 font-mono text-xs font-semibold tabular-nums"
                style={{ color: "var(--reader-accent, #CFA25F)" }}
              >
                {offlineProgressPct}%
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full"
              style={{
                backgroundColor: "var(--reader-surface, #1A1D24)",
              }}
            >
              <div
                className="h-full rounded-full transition-all duration-200"
                style={{
                  width: `${offlineProgressPct}%`,
                  backgroundColor: "var(--reader-accent, #CFA25F)",
                }}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              disabled={!activeNovel || !activeChapter}
              onClick={() => {
                void downloadUpcomingChapters(3);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor:
                  "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 14%, transparent))",
                borderColor:
                  "color-mix(in srgb, var(--reader-accent, #CFA25F) 42%, transparent)",
                color: "var(--reader-accent, #CFA25F)",
              }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Tải trước 3 chương tới</span>
            </button>
            <button
              type="button"
              disabled={!activeNovel || !activeChapter}
              onClick={() => {
                void downloadUpcomingChapters(10);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor:
                  "var(--reader-surface-elevated, var(--reader-surface, #1F2127))",
                borderColor: "var(--reader-border, #2A2F3A)",
                color: "var(--reader-text, #D4D7DF)",
              }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Tải trước 10 chương tới</span>
            </button>
            {offlineDownload.label && (
              <div
                className="flex items-center gap-1.5 text-[11px]"
                style={{ color: "var(--reader-muted, #8A909E)" }}
              >
                <CheckCircle2
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: "var(--reader-accent, #CFA25F)" }}
                />
                <span>{offlineDownload.label}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 5. Sleep Timer Section */}
      <div
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Moon
              className="h-4 w-4"
              style={{ color: "var(--reader-accent, #CFA25F)" }}
            />
            <span className="text-xs font-semibold">Hẹn giờ tắt</span>
          </div>

          {sleepTimer.mode !== "off" && (
            <button
              type="button"
              onClick={cancelSleepTimer}
              className="text-xs font-medium text-red-400 hover:underline"
            >
              Hủy hẹn giờ
            </button>
          )}
        </div>

        {sleepTimer.mode !== "off" && (
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: "var(--reader-muted, #8A909E)" }}>
              {sleepTimer.mode === "end-of-chapter"
                ? "Sẽ tự dừng khi hết chương hiện tại"
                : sleepTimer.isFadingOut
                  ? "Đang hạ âm lượng trước khi tắt..."
                  : "Thời gian còn lại:"}
            </span>
            {sleepTimer.mode === "duration" && (
              <span
                className="font-mono text-sm font-bold tabular-nums"
                style={{ color: "var(--reader-accent, #CFA25F)" }}
              >
                {formatCountdown(sleepTimer.remainingSeconds)}
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {PRESET_TIMERS.map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => setSleepTimerDuration(mins)}
              className="rounded-xl border px-3 py-1.5 text-xs font-semibold tabular-nums transition-opacity hover:opacity-85"
              style={{
                backgroundColor:
                  "var(--reader-surface-elevated, var(--reader-surface, #222630))",
                borderColor: "var(--reader-border, #2A2F3A)",
              }}
            >
              {mins}p
            </button>
          ))}
          <button
            type="button"
            onClick={setSleepTimerEndOfChapter}
            className="rounded-xl border px-3 py-1.5 text-xs font-semibold transition"
            style={{
              backgroundColor:
                sleepTimer.mode === "end-of-chapter"
                  ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #CFA25F) 16%, transparent))"
                  : "var(--reader-surface-elevated, var(--reader-surface, #222630))",
              borderColor:
                sleepTimer.mode === "end-of-chapter"
                  ? "var(--reader-accent, #CFA25F)"
                  : "var(--reader-border, #2A2F3A)",
              color:
                sleepTimer.mode === "end-of-chapter"
                  ? "var(--reader-accent, #CFA25F)"
                  : "inherit",
            }}
          >
            Hết chương
          </button>
        </div>

        <form
          onSubmit={handleCustomTimerSubmit}
          className="flex items-center gap-2 pt-1"
        >
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={480}
            value={customMinutes}
            onChange={(e) => setCustomMinutes(e.target.value)}
            className="w-24 rounded-xl border px-3 py-1.5 text-base font-medium focus:outline-none"
            style={{
              backgroundColor:
                "var(--reader-surface-elevated, var(--reader-surface, #222630))",
              borderColor: "var(--reader-border, #2A2F3A)",
              fontSize: "16px",
            }}
            aria-label="Số phút hẹn giờ tùy chỉnh"
          />
          <span
            className="text-xs"
            style={{ color: "var(--reader-muted, #8A909E)" }}
          >
            phút
          </span>
          <button
            type="submit"
            className="ml-auto rounded-xl px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90 active:scale-95"
            style={{
              backgroundColor: "var(--reader-accent, #CFA25F)",
              color: "var(--reader-on-accent, var(--reader-bg, #121418))",
            }}
          >
            Đặt giờ
          </button>
        </form>
      </div>

      {/* 6. Playback Behavior Toggles */}
      <div
        className="divide-y rounded-2xl border px-4 text-sm"
        style={{
          backgroundColor: "var(--reader-bg, #121418)",
          borderColor: "var(--reader-border, #2A2F3A)",
        }}
      >
        <label className="flex cursor-pointer items-center justify-between py-3">
          <span>Tự động chuyển chương tiếp theo</span>
          <input
            type="checkbox"
            checked={settings.autoAdvanceChapter}
            onChange={(e) => {
              void updateSettings({ autoAdvanceChapter: e.target.checked });
            }}
            className="h-4 w-4"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
          />
        </label>
        <label
          className="flex cursor-pointer items-center justify-between py-3"
          style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
        >
          <span>Tự động cuộn theo đoạn đang đọc</span>
          <input
            type="checkbox"
            checked={settings.autoScroll}
            onChange={(e) => {
              void updateSettings({ autoScroll: e.target.checked });
            }}
            className="h-4 w-4"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
          />
        </label>
        <label
          className="flex cursor-pointer items-center justify-between py-3"
          style={{ borderColor: "var(--reader-border, #2A2F3A)" }}
        >
          <span>Giữ sáng màn hình khi nghe (Wake Lock)</span>
          <input
            type="checkbox"
            checked={settings.keepAwake}
            onChange={(e) => {
              void updateSettings({ keepAwake: e.target.checked });
            }}
            className="h-4 w-4"
            style={{ accentColor: "var(--reader-accent, #CFA25F)" }}
          />
        </label>
      </div>
      <GeminiVoiceStudioModal
        open={studioModalOpen}
        onClose={() => setStudioModalOpen(false)}
        onSelectVoice={(voiceId) => {
          setCustomGeminiVoices(loadCustomGeminiVoices());
          handleSelectVoice(voiceId);
        }}
      />
    </div>
  );
}
