import type { NovelSearchMatch, ParsedImportResult } from "@/types/novel";

interface MacthanhWasmExports {
  default: (moduleOrPath?: unknown) => Promise<unknown>;
  strip_vietnamese_diacritics: (input: string) => string;
  count_words: (text: string) => number;
  strip_spam_lines_json: (rawText: string) => string;
  parse_txt_chapters_json: (rawText: string, fallbackTitle: string) => string;
  search_novel_paragraphs_json: (chaptersJson: string, query: string, limit: number) => string;
}

export interface SearchableChapterBatchItem {
  index: number;
  title: string;
  paragraphs: string[];
}

const SPAM_PATTERNS_FALLBACK: RegExp[] = [
  /truyện\s*(được\s*)?(đăng(?:\s*tải)?|cập\s*nhật|tải|chia\s*sẻ)\s*tại/i,
  /đọc\s*(truyện\s*)?(full|nhanh\s*nhất|mới\s*nhất)?\s*tại/i,
  /^nguồn\s*[:：]/i,
  /https?:\/\/\S+/i,
  /\bwww\.[a-z0-9-]+(\.[a-z]{2,})+/i,
  /(hãy\s*)?(vote|bình\s*chọn|đề\s*cử|tặng\s*hoa|nạp\s*đậu|thả\s*tim)/i,
  /(like|theo\s*dõi)\s*(fanpage|page|kênh)/i,
  /^[=\-*~_#]{4,}$/,
  /^(chúc\s*các\s*bạn\s*đọc\s*truyện\s*vui\s*vẻ|cảm\s*ơn\s*đã\s*đọc)/i,
  /^(bạn\s*đang\s*đọc\s*truyện\s*tại|mời\s*bạn\s*đọc\s*tiếp\s*tại)/i,
];
const SPAM_PATTERN_FALLBACK = new RegExp(
  SPAM_PATTERNS_FALLBACK.map((p) => `(?:${p.source})`).join("|"),
  "i"
);

export const WASM_ASSET_VERSION = "2";

let wasmModule: MacthanhWasmExports | null = null;
let wasmInitPromise: Promise<boolean> | null = null;

function isImageMarker(paragraph: string): boolean {
  const trimmed = paragraph.trim();
  return trimmed.startsWith("[[img:") && trimmed.endsWith("]]");
}

function stripDiacriticsFallback(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function countWordsFallback(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/[\s\uFEFF]+/).filter(Boolean).length;
}

/**
 * Runtime-only dynamic import so Turbopack/webpack never attempts to bundle
 * the prebuilt `/wasm/macthanh_wasm.js` module served from `public/wasm/`.
 */
async function importPublicWasmModule(url: string): Promise<MacthanhWasmExports> {
  const dynamicImport = new Function("u", "return import(u)") as (
    u: string
  ) => Promise<MacthanhWasmExports>;
  return dynamicImport(url);
}

export async function initMacthanhWasm(): Promise<boolean> {
  if (wasmModule) return true;
  if (typeof window === "undefined" && typeof self === "undefined") {
    return false;
  }
  if (typeof WebAssembly === "undefined" || typeof fetch !== "function") {
    return false;
  }
  if (wasmInitPromise) return wasmInitPromise;

  wasmInitPromise = (async () => {
    try {
      const origin =
        typeof self !== "undefined" && self.location?.origin ? self.location.origin : "";
      if (!origin || origin === "null") {
        return false;
      }
      const jsUrl = `${origin}/wasm/macthanh_wasm.js?v=${WASM_ASSET_VERSION}`;
      const bgUrl = `${origin}/wasm/macthanh_wasm_bg.wasm?v=${WASM_ASSET_VERSION}`;
      const mod = await importPublicWasmModule(jsUrl);
      await mod.default({ module_or_path: bgUrl });
      wasmModule = mod;
      return true;
    } catch {
      wasmModule = null;
      return false;
    }
  })();

  return wasmInitPromise;
}

export function isWasmLoaded(): boolean {
  return wasmModule !== null;
}

export function preloadMacthanhWasm(): void {
  if (typeof window === "undefined" || wasmModule || wasmInitPromise) return;
  const start = () => {
    void initMacthanhWasm();
  };
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
  };
  if (typeof win.requestIdleCallback === "function") {
    win.requestIdleCallback(start, { timeout: 2500 });
  } else {
    window.setTimeout(start, 600);
  }
}

export function stripDiacriticsFast(input: string): string {
  if (wasmModule) {
    try {
      return wasmModule.strip_vietnamese_diacritics(input);
    } catch {
      // Fallback below
    }
  }
  return stripDiacriticsFallback(input);
}

export function countWordsFast(text: string): number {
  if (wasmModule) {
    try {
      return wasmModule.count_words(text);
    } catch {
      // Fallback below
    }
  }
  return countWordsFallback(text);
}

export function stripSpamLinesFast(rawText: string): {
  cleaned: string[];
  removedCount: number;
} {
  if (wasmModule) {
    try {
      const parsed = JSON.parse(wasmModule.strip_spam_lines_json(rawText)) as {
        cleaned?: string[];
        removedCount?: number;
      };
      if (Array.isArray(parsed.cleaned) && typeof parsed.removedCount === "number") {
        return {
          cleaned: parsed.cleaned,
          removedCount: parsed.removedCount,
        };
      }
    } catch {
      // Fallback below
    }
  }

  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const cleaned: string[] = [];
  let removedCount = 0;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      cleaned.push("");
      continue;
    }
    if (SPAM_PATTERN_FALLBACK.test(trimmed)) {
      removedCount += 1;
      continue;
    }
    cleaned.push(trimmed);
  }
  return { cleaned, removedCount };
}

export function parseTxtFast(
  rawText: string,
  fallbackTitle = "Truyện mới nhập"
): ParsedImportResult | null {
  if (!wasmModule) return null;
  try {
    const raw = wasmModule.parse_txt_chapters_json(rawText, fallbackTitle);
    const parsed = JSON.parse(raw) as ParsedImportResult;
    if (parsed && Array.isArray(parsed.chapters)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function searchChaptersFallback(
  chapters: SearchableChapterBatchItem[],
  rawQuery: string,
  limit = 40
): NovelSearchMatch[] {
  const query = rawQuery.normalize("NFC").trim();
  if (query.length < 2) return [];
  const maxResults = Math.max(1, Math.min(100, limit));
  const queryLower = query.toLocaleLowerCase("vi-VN");
  const queryFold = stripDiacriticsFallback(queryLower);
  const queryHasDiacritics = queryLower !== queryFold;
  const matches: NovelSearchMatch[] = [];

  for (const ch of chapters) {
    if (matches.length >= maxResults) break;
    const paragraphs = ch.paragraphs ?? [];
    for (let pIdx = 0; pIdx < paragraphs.length; pIdx += 1) {
      if (matches.length >= maxResults) break;
      const para = paragraphs[pIdx];
      if (!para || isImageMarker(para)) continue;

      const paraNfc = para.normalize("NFC");
      const haystack = queryHasDiacritics
        ? paraNfc.toLocaleLowerCase("vi-VN")
        : stripDiacriticsFallback(paraNfc.toLocaleLowerCase("vi-VN"));
      const needle = queryHasDiacritics ? queryLower : queryFold;
      const hitIdx = haystack.indexOf(needle);
      if (hitIdx < 0) continue;

      const matchEnd = hitIdx + query.length;
      const beforeStart = Math.max(0, hitIdx - 48);
      const afterEnd = Math.min(paraNfc.length, matchEnd + 64);
      matches.push({
        chapterIndex: ch.index,
        chapterTitle: ch.title,
        paragraphIndex: pIdx,
        before: `${beforeStart > 0 ? "…" : ""}${paraNfc.slice(beforeStart, hitIdx)}`,
        match: paraNfc.slice(hitIdx, matchEnd),
        after: `${paraNfc.slice(matchEnd, afterEnd)}${afterEnd < paraNfc.length ? "…" : ""}`,
      });
    }
  }

  return matches;
}

export function searchChaptersWasm(
  chapters: SearchableChapterBatchItem[],
  rawQuery: string,
  limit = 40
): NovelSearchMatch[] {
  if (chapters.length === 0) return [];
  if (wasmModule) {
    try {
      const raw = wasmModule.search_novel_paragraphs_json(
        JSON.stringify(chapters),
        rawQuery,
        limit
      );
      const parsed = JSON.parse(raw) as NovelSearchMatch[];
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Fallback below
    }
  }
  return searchChaptersFallback(chapters, rawQuery, limit);
}
