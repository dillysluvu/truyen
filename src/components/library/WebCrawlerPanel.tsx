"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  Search,
  Square,
  X,
} from "lucide-react";
import { parseImportedFileInWorker } from "@/lib/workers/importWorkerClient";
import type {
  ScrapeAccessGate,
  ScrapeSearchItem,
  ScrapedEbookLink,
  ScrapedPreview,
  SourceSearchStatus,
} from "@/lib/scraper/types";
import type { ParsedChapterInput, ParsedImportResult } from "@/types/novel";

const CUSTOM_DOMAINS_KEY = "macthanh:custom-scrape-domains";

const SEARCHABLE_SOURCES = [
  { id: "wikisource", label: "Wikisource VN" },
  { id: "truyenfull", label: "TruyenFull" },
  { id: "truyenhh", label: "TruyenHH" },
  { id: "sstruyen", label: "SSTruyen" },
  { id: "tangthuvien", label: "Tàng Thư Viện" },
  { id: "dtv-ebook", label: "DTV-eBook" },
  { id: "gutendex", label: "Gutenberg" },
] as const;

interface WebCrawlerPanelProps {
  webUrl: string;
  onWebUrlChange: (url: string) => void;
  onApplyMetadata: (meta: {
    title?: string;
    author?: string;
    description?: string;
    genres?: string[];
    coverUrl?: string;
    sourceLabel?: string;
  }) => void;
  onParsed: (result: ParsedImportResult, sourceLabel?: string) => void;
  onError: (msg: string | null) => void;
  hasParsedResult: boolean;
}

function loadSavedDomains(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_DOMAINS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function saveCustomDomains(domains: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CUSTOM_DOMAINS_KEY, JSON.stringify(domains));
  } catch {
    // ignore storage quota errors
  }
}

function isDirectEbookUrl(rawUrl: string): boolean {
  const clean = rawUrl.trim().toLowerCase();
  return /\.(?:epub|txt)(?:\?|$)/i.test(clean) || /[?&]format=epub\b/i.test(clean);
}

export default function WebCrawlerPanel({
  webUrl,
  onWebUrlChange,
  onApplyMetadata,
  onParsed,
  onError,
  hasParsedResult,
}: WebCrawlerPanelProps) {
  const [subMode, setSubMode] = useState<"search" | "url">("url");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSources, setSelectedSources] = useState<string[]>([
    "wikisource",
    "truyenfull",
    "truyenhh",
    "dtv-ebook",
  ]);
  const [customDomains, setCustomDomains] = useState<string[]>(() => loadSavedDomains());
  const [newDomain, setNewDomain] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<ScrapeSearchItem[]>([]);
  const [sourceStatuses, setSourceStatuses] = useState<SourceSearchStatus[]>([]);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [scanningAllToc, setScanningAllToc] = useState(false);
  const [fetchingChapters, setFetchingChapters] = useState(false);
  const [downloadingEbookUrl, setDownloadingEbookUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    current: number;
    total: number;
    label?: string;
  } | null>(null);
  const [rangeMode, setRangeMode] = useState<"1-50" | "1-200" | "custom" | "all">("1-50");
  const [customStart, setCustomStart] = useState(1);
  const [customEnd, setCustomEnd] = useState(100);
  const [walkCount, setWalkCount] = useState<50 | 100 | 200>(50);
  const [preview, setPreview] = useState<ScrapedPreview | null>(null);
  const [activeGate, setActiveGate] = useState<ScrapeAccessGate | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const toggleSource = (id: string) => {
    setSelectedSources((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleAddCustomDomain = () => {
    const clean = newDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "");
    if (!clean || !clean.includes(".") || customDomains.includes(clean)) return;
    const next = [...customDomains, clean].slice(0, 5);
    setCustomDomains(next);
    saveCustomDomains(next);
    setNewDomain("");
  };

  const handleRemoveCustomDomain = (domain: string) => {
    const next = customDomains.filter((d) => d !== domain);
    setCustomDomains(next);
    saveCustomDomains(next);
  };

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      onError("Vui lòng nhập ít nhất 2 ký tự tên truyện để tìm.");
      return;
    }
    setSearching(true);
    onError(null);
    setActiveGate(null);
    try {
      const res = await fetch("/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "search",
          query: q,
          sources: selectedSources,
          customDomains,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        items?: ScrapeSearchItem[];
        sourceStatuses?: SourceSearchStatus[];
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Không thể tìm kiếm truyện.");
      }
      setSearchResults(data.items ?? []);
      setSourceStatuses(data.sourceStatuses ?? []);
      if ((data.items ?? []).length === 0) {
        onError("Không tìm thấy kết quả phù hợp ở các nguồn đang bật.");
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Lỗi tìm kiếm đa nguồn.");
    } finally {
      setSearching(false);
    }
  };

  const runPreview = async (targetUrl: string, maxTocPages = 12) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      onError("Vui lòng nhập liên kết truyện hoặc file EPUB/TXT.");
      return;
    }
    if (maxTocPages > 12) {
      setScanningAllToc(true);
    } else {
      setLoadingPreview(true);
      setPreview(null);
    }
    onError(null);
    setActiveGate(null);
    setProgress(null);

    try {
      const res = await fetch("/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", url: trimmed, maxTocPages }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        gate?: ScrapeAccessGate;
        preview?: ScrapedPreview;
      };
      if (data.gate) {
        setActiveGate(data.gate);
      }
      if (!res.ok || !data.ok || !data.preview) {
        throw new Error(data.error || "Không thể phân tích liên kết này.");
      }
      setPreview(data.preview);
      setCustomStart(1);
      setCustomEnd(Math.min(100, Math.max(1, data.preview.chapters.length)));
      if (data.preview.gate) {
        setActiveGate(data.preview.gate);
      }
      onApplyMetadata({
        title: data.preview.title,
        author: data.preview.author,
        description: data.preview.description,
        genres: data.preview.genres,
        coverUrl: data.preview.coverUrl,
        sourceLabel: data.preview.coverUrl ? `Ảnh bìa từ ${data.preview.adapterLabel}` : undefined,
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Lỗi khi tải thông tin truyện.");
    } finally {
      setLoadingPreview(false);
      setScanningAllToc(false);
    }
  };

  const handleDownloadDirectEbook = async (ebookUrl: string, referer?: string) => {
    setDownloadingEbookUrl(ebookUrl);
    onError(null);
    setActiveGate(null);
    try {
      const res = await fetch("/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "download-ebook",
          url: ebookUrl,
          referer,
        }),
      });
      const ct = (res.headers.get("content-type") ?? "").toLowerCase();
      if (!res.ok || ct.includes("application/json")) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          gate?: ScrapeAccessGate;
        };
        if (data.gate) setActiveGate(data.gate);
        throw new Error(data.error || `Không thể tải tệp (HTTP ${res.status}).`);
      }

      const blob = await res.blob();
      const rawName = res.headers.get("x-ebook-filename") || "ebook.epub";
      let filename = "ebook.epub";
      try {
        filename = decodeURIComponent(rawName);
      } catch {
        filename = rawName;
      }
      const file = new File([blob], filename, {
        type: ct || "application/epub+zip",
      });
      const parsed = await parseImportedFileInWorker(file);
      if ("version" in parsed && "novels" in parsed) {
        throw new Error("Tệp tải về là bản sao lưu JSON, không phải ebook truyện.");
      }
      const importResult = parsed as ParsedImportResult;
      if (importResult.chapters.length === 0) {
        throw new Error("Không trích xuất được chương nào từ tệp ebook đã tải.");
      }
      onApplyMetadata({
        title: importResult.suggestedTitle,
        author: importResult.suggestedAuthor,
        description: importResult.suggestedDescription,
        coverUrl: importResult.suggestedCoverUrl,
        sourceLabel: importResult.suggestedCoverUrl ? "Ảnh bìa từ tệp EPUB tải về" : undefined,
      });
      onParsed(importResult, filename);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Lỗi tải tệp ebook.");
    } finally {
      setDownloadingEbookUrl(null);
    }
  };

  const handleStopFetching = () => {
    abortRef.current?.abort();
  };

  const handleFetchChapters = async () => {
    if (!preview) return;
    const totalAvailable = preview.chapters.length;
    if (totalAvailable === 0) {
      onError("Không tìm thấy chương nào từ liên kết này.");
      return;
    }

    const startChap =
      rangeMode === "custom"
        ? Math.max(1, Math.min(totalAvailable, Math.floor(customStart) || 1))
        : 1;
    const endChap =
      rangeMode === "1-50"
        ? Math.min(50, totalAvailable)
        : rangeMode === "1-200"
          ? Math.min(200, totalAvailable)
          : rangeMode === "custom"
            ? Math.max(startChap, Math.min(totalAvailable, Math.floor(customEnd) || startChap))
            : totalAvailable;

    const selectedLinks = preview.chapters.slice(startChap - 1, endChap);
    const total = selectedLinks.length;
    const controller = new AbortController();
    abortRef.current = controller;

    setFetchingChapters(true);
    onError(null);
    setActiveGate(null);
    setProgress({ current: 0, total, label: "Đang tải nội dung chương..." });

    const collected: ParsedChapterInput[] = [];
    try {
      const batchSize = 20;
      for (let offset = 0; offset < total; offset += batchSize) {
        if (controller.signal.aborted) break;
        const slice = selectedLinks.slice(offset, offset + batchSize);
        const res = await fetch("/api/scrape", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "chapters",
            url: preview.sourceUrl || webUrl.trim(),
            chapters: slice,
          }),
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          chapters?: ParsedChapterInput[];
          stoppedByGate?: ScrapeAccessGate;
        };
        if (!res.ok || !data.ok || !data.chapters) {
          throw new Error(data.error || "Lỗi khi tải lô chương.");
        }
        collected.push(...data.chapters);
        setProgress({
          current: Math.min(offset + slice.length, total),
          total,
          label: "Đang tải nội dung chương...",
        });
        if (data.stoppedByGate) {
          setActiveGate(data.stoppedByGate);
          break;
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        onError(err instanceof Error ? err.message : "Lỗi khi tải nội dung chương.");
      }
    } finally {
      abortRef.current = null;
      setFetchingChapters(false);
    }

    if (collected.length > 0) {
      onParsed({
        suggestedTitle: preview.title || "Truyện mới",
        suggestedAuthor: preview.author || undefined,
        suggestedDescription: preview.description || undefined,
        chapters: collected,
        removedSpamLines: 0,
        sourceType: "txt",
      });
    } else if (!controller.signal.aborted) {
      onError("Không tải được nội dung chương công khai nào.");
    }
  };

  const handleWalkNextChapters = async () => {
    if (!preview) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setFetchingChapters(true);
    onError(null);
    setActiveGate(null);
    setProgress({
      current: 0,
      total: walkCount,
      label: "Đang lần theo nút Chương tiếp...",
    });

    const collected: ParsedChapterInput[] = [];
    let nextUrl: string | undefined = preview.sourceUrl || webUrl.trim();
    let nextIndex = 1;

    try {
      while (nextUrl && collected.length < walkCount && !controller.signal.aborted) {
        const remaining = walkCount - collected.length;
        const stepCount = Math.min(10, remaining);
        const res = await fetch("/api/scrape", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "walk",
            url: nextUrl,
            startIndex: nextIndex,
            count: stepCount,
          }),
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          chapters?: ParsedChapterInput[];
          nextUrl?: string;
          stoppedByGate?: ScrapeAccessGate;
        };
        if (!res.ok || !data.ok || !data.chapters) {
          throw new Error(data.error || "Lỗi khi lần theo chương tiếp.");
        }
        collected.push(...data.chapters);
        nextIndex += data.chapters.length;
        nextUrl = data.nextUrl;
        setProgress({
          current: collected.length,
          total: walkCount,
          label: "Đang lần theo nút Chương tiếp...",
        });
        if (data.stoppedByGate) {
          setActiveGate(data.stoppedByGate);
          break;
        }
        if (data.chapters.length === 0) break;
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        onError(err instanceof Error ? err.message : "Lỗi khi lần theo chương tiếp.");
      }
    } finally {
      abortRef.current = null;
      setFetchingChapters(false);
    }

    if (collected.length > 0) {
      onParsed({
        suggestedTitle: preview.title || "Truyện mới",
        suggestedAuthor: preview.author || undefined,
        suggestedDescription: preview.description || undefined,
        chapters: collected,
        removedSpamLines: 0,
        sourceType: "txt",
      });
    }
  };

  const handleSelectSearchResult = (item: ScrapeSearchItem) => {
    onWebUrlChange(item.url);
    setSubMode("url");
    if (isDirectEbookUrl(item.url)) {
      void handleDownloadDirectEbook(item.url);
    } else {
      void runPreview(item.url);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-mode switch: Dán URL vs Tìm đa nguồn */}
      <div
        className="grid grid-cols-2 gap-1 rounded-xl border p-1 text-xs font-semibold"
        style={{
          backgroundColor: "var(--reader-bg, #16171A)",
          borderColor: "var(--reader-border, #2E313B)",
        }}
      >
        <button
          type="button"
          onClick={() => setSubMode("url")}
          className="rounded-lg py-1.5 transition"
          style={{
            backgroundColor:
              subMode === "url"
                ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 18%, transparent))"
                : "transparent",
            color:
              subMode === "url" ? "var(--reader-accent, #D99B52)" : "var(--reader-muted, #848B98)",
          }}
        >
          Dán URL / EPUB
        </button>
        <button
          type="button"
          onClick={() => setSubMode("search")}
          className="rounded-lg py-1.5 transition"
          style={{
            backgroundColor:
              subMode === "search"
                ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 18%, transparent))"
                : "transparent",
            color:
              subMode === "search"
                ? "var(--reader-accent, #D99B52)"
                : "var(--reader-muted, #848B98)",
          }}
        >
          Tìm truyện đa nguồn
        </button>
      </div>

      {subMode === "search" ? (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSearch();
                }
              }}
              placeholder="Tìm tên truyện, tác giả (VD: Kiếm Lai, Tam Quốc)..."
              className="flex-1 rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-[var(--reader-accent)]"
              style={{
                backgroundColor: "var(--reader-bg, #16171A)",
                borderColor: "var(--reader-border, #2E313B)",
                color: "var(--reader-text, #C4C8D0)",
              }}
            />
            <button
              type="button"
              onClick={() => void handleSearch()}
              disabled={searching || searchQuery.trim().length < 2}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition-opacity disabled:opacity-50"
              style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
            >
              {searching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              <span>Tìm</span>
            </button>
          </div>

          {/* Source chips */}
          <div className="flex flex-wrap gap-1.5">
            {SEARCHABLE_SOURCES.map((src) => {
              const active = selectedSources.includes(src.id);
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => toggleSource(src.id)}
                  className="rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    borderColor: active
                      ? "var(--reader-accent, #D99B52)"
                      : "var(--reader-border, #2E313B)",
                    backgroundColor: active
                      ? "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 16%, transparent))"
                      : "transparent",
                    color: active
                      ? "var(--reader-accent, #D99B52)"
                      : "var(--reader-muted, #848B98)",
                  }}
                >
                  {src.label}
                </button>
              );
            })}
            {customDomains.map((dom) => (
              <span
                key={dom}
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
                style={{
                  borderColor: "var(--reader-accent, #D99B52)",
                  color: "var(--reader-accent, #D99B52)",
                }}
              >
                {dom}
                <button
                  type="button"
                  onClick={() => handleRemoveCustomDomain(dom)}
                  aria-label={`Xóa nguồn ${dom}`}
                  className="opacity-70 hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>

          {/* Add custom domain */}
          <div className="flex gap-2">
            <input
              type="text"
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddCustomDomain();
                }
              }}
              placeholder="Thêm domain nguồn tùy chỉnh (vd: truyenabc.com)"
              className="flex-1 rounded-xl border px-3 py-1.5 text-xs outline-none focus:border-[var(--reader-accent)]"
              style={{
                backgroundColor: "var(--reader-bg, #16171A)",
                borderColor: "var(--reader-border, #2E313B)",
                color: "var(--reader-text, #C4C8D0)",
              }}
            />
            <button
              type="button"
              onClick={handleAddCustomDomain}
              className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium hover:opacity-85"
              style={{ borderColor: "var(--reader-border, #2E313B)" }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Thêm</span>
            </button>
          </div>

          {/* Search status chips */}
          {sourceStatuses.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              {sourceStatuses.map((st) => (
                <span
                  key={st.sourceId}
                  title={st.error || undefined}
                  className="rounded-md px-1.5 py-0.5 font-medium"
                  style={{
                    backgroundColor: st.ok ? "rgba(34, 197, 94, 0.14)" : "rgba(245, 158, 11, 0.14)",
                    color: st.ok ? "#4ade80" : "#fbbf24",
                  }}
                >
                  {st.label}: {st.ok ? `${st.count} kq` : st.gate ? st.gate.type : "lỗi"}
                </span>
              ))}
            </div>
          )}

          {/* Results list */}
          {searchResults.length > 0 && (
            <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
              {searchResults.map((item) => (
                <button
                  key={item.url}
                  type="button"
                  onClick={() => handleSelectSearchResult(item)}
                  className="flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition hover:opacity-90"
                  style={{
                    backgroundColor: "var(--reader-bg, #16171A)",
                    borderColor: "var(--reader-border, #2E313B)",
                  }}
                >
                  {item.coverUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={item.coverUrl}
                      alt={item.title}
                      className="h-12 w-8 shrink-0 rounded object-cover"
                    />
                  ) : (
                    <div
                      className="flex h-12 w-8 shrink-0 items-center justify-center rounded text-[10px] font-bold"
                      style={{
                        backgroundColor: "var(--reader-surface, #1A1D24)",
                        color: "var(--reader-accent, #D99B52)",
                      }}
                    >
                      <Globe className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold">{item.title}</div>
                    <div
                      className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]"
                      style={{ color: "var(--reader-muted, #848B98)" }}
                    >
                      <span>{item.sourceLabel}</span>
                      {item.author && <span>· {item.author}</span>}
                      {item.badge && (
                        <span
                          className="rounded px-1.5 py-0.2 text-[10px] font-semibold"
                          style={{
                            backgroundColor:
                              "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 16%, transparent))",
                            color: "var(--reader-accent, #D99B52)",
                          }}
                        >
                          {item.badge}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* URL / Direct EPUB Input */
        <div className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium">
              Liên kết trang truyện, Chương 1, Ebook (dtv-ebook, tve-4u, wikisource...) hoặc link
              .epub trực tiếp
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={webUrl}
                onChange={(e) => onWebUrlChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (isDirectEbookUrl(webUrl)) {
                      void handleDownloadDirectEbook(webUrl);
                    } else {
                      void runPreview(webUrl);
                    }
                  }
                }}
                placeholder="https://truyenhh.com/... hoặc https://.../sach.epub"
                className="flex-1 rounded-xl border px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-[var(--reader-accent)]"
                style={{
                  backgroundColor: "var(--reader-bg, #16171A)",
                  borderColor: "var(--reader-border, #2E313B)",
                  color: "var(--reader-text, #C4C8D0)",
                }}
              />
              {isDirectEbookUrl(webUrl) ? (
                <button
                  type="button"
                  onClick={() => void handleDownloadDirectEbook(webUrl)}
                  disabled={Boolean(downloadingEbookUrl)}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition-opacity disabled:opacity-50"
                  style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                >
                  {downloadingEbookUrl ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>Tải EPUB</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void runPreview(webUrl)}
                  disabled={loadingPreview || fetchingChapters || !webUrl.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition-opacity disabled:opacity-50"
                  style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                >
                  {loadingPreview ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Globe className="h-4 w-4" />
                  )}
                  <span>Phân tích</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Honest Gate Warning */}
      {activeGate && (
        <div className="space-y-2 rounded-xl border border-amber-500/45 bg-amber-500/10 p-3 text-xs text-amber-300">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="leading-relaxed">{activeGate.message}</p>
          </div>
          <a
            href={activeGate.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/15"
          >
            <ExternalLink className="h-3 w-3" />
            <span>Mở trang gốc trên trình duyệt</span>
          </a>
        </div>
      )}

      {/* Preview Card */}
      {preview && (
        <div
          className="space-y-3 rounded-2xl border p-4"
          style={{
            backgroundColor: "var(--reader-bg, #16171A)",
            borderColor: "var(--reader-border, #2E313B)",
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="truncate text-sm font-semibold">{preview.title}</p>
                <span
                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor:
                      "var(--reader-accent-soft, color-mix(in srgb, var(--reader-accent, #D99B52) 16%, transparent))",
                    color: "var(--reader-accent, #D99B52)",
                  }}
                >
                  {preview.adapterLabel}
                </span>
              </div>
              <p className="mt-0.5 text-xs" style={{ color: "var(--reader-muted, #848B98)" }}>
                {preview.author || "Chưa rõ tác giả"} · {preview.chapters.length} chương khả dụng
                {preview.scannedTocPages && preview.scannedTocPages > 1
                  ? ` (quét ${preview.scannedTocPages} trang mục lục)`
                  : ""}
              </p>
            </div>
            {preview.hasMoreTocPages && (
              <button
                type="button"
                onClick={() => void runPreview(preview.sourceUrl, 80)}
                disabled={scanningAllToc || fetchingChapters}
                className="shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold hover:opacity-85 disabled:opacity-50"
                style={{
                  borderColor: "var(--reader-accent, #D99B52)",
                  color: "var(--reader-accent, #D99B52)",
                }}
              >
                {scanningAllToc ? "Đang quét..." : "Quét hết mục lục"}
              </button>
            )}
          </div>

          {/* Detected Ebook Links */}
          {preview.ebookLinks && preview.ebookLinks.length > 0 && (
            <div className="space-y-1.5">
              <div
                className="text-[11px] font-semibold"
                style={{ color: "var(--reader-muted, #848B98)" }}
              >
                Liên kết Ebook phát hiện được:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {preview.ebookLinks.map((link: ScrapedEbookLink) =>
                  link.direct ? (
                    <button
                      key={link.url}
                      type="button"
                      disabled={Boolean(downloadingEbookUrl)}
                      onClick={() => void handleDownloadDirectEbook(link.url, preview.sourceUrl)}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white transition-opacity disabled:opacity-50"
                      style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                    >
                      {downloadingEbookUrl === link.url ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {link.format.toUpperCase()} · {link.label}
                      </span>
                    </button>
                  ) : (
                    <a
                      key={link.url}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium hover:opacity-85"
                      style={{ borderColor: "var(--reader-border, #2E313B)" }}
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>
                        {link.format.toUpperCase()}
                        {link.requiresLogin ? " (cần đăng nhập)" : ""} · {link.label}
                      </span>
                    </a>
                  )
                )}
              </div>
            </div>
          )}

          {/* Chapter download options */}
          {preview.isSingleChapter && preview.nextChapterUrl ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="text-xs font-medium"
                  style={{ color: "var(--reader-muted, #848B98)" }}
                >
                  Tự lần theo nút Chương tiếp:
                </span>
                {([50, 100, 200] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    disabled={fetchingChapters}
                    onClick={() => setWalkCount(cnt)}
                    className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                    style={{
                      borderColor:
                        walkCount === cnt
                          ? "var(--reader-accent, #D99B52)"
                          : "var(--reader-border, #2E313B)",
                      backgroundColor:
                        walkCount === cnt ? "var(--reader-accent, #D99B52)" : "transparent",
                      color: walkCount === cnt ? "#FFFFFF" : "inherit",
                    }}
                  >
                    {cnt} chương
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={fetchingChapters}
                onClick={() => void handleWalkNextChapters()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition-opacity disabled:opacity-60"
                style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
              >
                {fetchingChapters ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Đang lần theo chương...</span>
                  </>
                ) : (
                  <span>Bắt đầu bò {walkCount} chương từ trang này</span>
                )}
              </button>
            </div>
          ) : (
            preview.chapters.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="text-xs font-medium"
                    style={{ color: "var(--reader-muted, #848B98)" }}
                  >
                    Phạm vi tải:
                  </span>
                  {(
                    [
                      { id: "1-50", label: "1–50" },
                      { id: "1-200", label: "1–200" },
                      { id: "custom", label: "Tùy chọn" },
                      { id: "all", label: `Tất cả (${preview.chapters.length})` },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRangeMode(opt.id)}
                      disabled={fetchingChapters}
                      className="rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors"
                      style={{
                        borderColor:
                          rangeMode === opt.id
                            ? "var(--reader-accent, #D99B52)"
                            : "var(--reader-border, #2E313B)",
                        backgroundColor:
                          rangeMode === opt.id ? "var(--reader-accent, #D99B52)" : "transparent",
                        color: rangeMode === opt.id ? "#FFFFFF" : "inherit",
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {rangeMode === "custom" && (
                  <div className="flex items-center gap-2 text-xs">
                    <span>Từ</span>
                    <input
                      type="number"
                      min={1}
                      max={preview.chapters.length}
                      value={customStart}
                      onChange={(e) => setCustomStart(Number(e.target.value))}
                      className="w-20 rounded-lg border px-2 py-1 text-center"
                      style={{
                        backgroundColor: "var(--reader-surface, #1A1D24)",
                        borderColor: "var(--reader-border, #2E313B)",
                      }}
                    />
                    <span>đến</span>
                    <input
                      type="number"
                      min={1}
                      max={preview.chapters.length}
                      value={customEnd}
                      onChange={(e) => setCustomEnd(Number(e.target.value))}
                      className="w-20 rounded-lg border px-2 py-1 text-center"
                      style={{
                        backgroundColor: "var(--reader-surface, #1A1D24)",
                        borderColor: "var(--reader-border, #2E313B)",
                      }}
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleFetchChapters()}
                  disabled={fetchingChapters}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition-opacity disabled:opacity-60"
                  style={{ backgroundColor: "var(--reader-accent, #D99B52)" }}
                >
                  {fetchingChapters ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Đang tải chương...</span>
                    </>
                  ) : (
                    <span>{hasParsedResult ? "Tải lại chương đã chọn" : "Tải chương về máy"}</span>
                  )}
                </button>
              </>
            )
          )}

          {progress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span>{progress.label || "Đang tải..."}</span>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums">
                    {progress.current} / {progress.total}
                  </span>
                  {fetchingChapters && (
                    <button
                      type="button"
                      onClick={handleStopFetching}
                      className="inline-flex items-center gap-1 rounded-md border border-red-400/50 px-2 py-0.5 text-[10px] font-semibold text-red-400 hover:bg-red-500/10"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      <span>Dừng & Giữ</span>
                    </button>
                  )}
                </div>
              </div>
              <div
                className="h-2 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: "var(--reader-surface, #1A1D24)" }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                    backgroundColor: "var(--reader-accent, #D99B52)",
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
