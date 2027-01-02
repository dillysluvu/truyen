import { NextRequest, NextResponse } from "next/server";
import { stripDuplicateChapterTitle } from "@/lib/db/importer";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;

interface ScrapeRequestBody {
  action?: "preview" | "chapters";
  url?: string;
  start?: number;
  end?: number;
  chapters?: ScrapedChapterLink[];
}

interface ScrapedChapterLink {
  index: number;
  title: string;
  url: string;
}

interface ScrapedPreview {
  title: string;
  author: string;
  description: string;
  sourceUrl: string;
  chapters: ScrapedChapterLink[];
  isSingleChapter: boolean;
}

interface ScrapedChapterContent {
  index: number;
  title: string;
  paragraphs: string[];
  wordCount: number;
}

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#39": "'",
  hellip: "...",
  mdash: "—",
  ndash: "–",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-zA-Z0-9#]+);/g, (match, name: string) => {
      return NAMED_ENTITIES[name] ?? match;
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

const SPAM_PATTERNS: RegExp[] = [
  /đọc truyện (?:tại|online|hay|mới nhất)/i,
  /nguồn\s*[:：]\s*(?:truyenfull|metruyenchu|tangthuvien|wikidich|http)/i,
  /(?:truyenfull|metruyenchu|tangthuvien|wikidich)\.(?:vn|com|net|org)/i,
  /bạn đang đọc truyện tại/i,
  /chương này có thể bị lỗi/i,
  /nếu thấy hay hãy (?:bình luận|chia sẻ|vote)/i,
  /mời bạn đón đọc/i,
  /cập nhật nhanh nhất tại/i,
];

function isSpamLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (trimmed.length < 2 && !/[a-zA-Z0-9\u00C0-\u1EF9]/.test(trimmed)) {
    return true;
  }
  return SPAM_PATTERNS.some((re) => re.test(trimmed));
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!clean) return true;
  if (
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal")
  ) {
    return true;
  }
  // Block decimal / hex single-token IP representations (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/.test(clean)) {
    return true;
  }
  // Block loopback, link-local, unique-local, and IPv4-mapped IPv6 addresses
  if (
    clean === "::" ||
    clean === "::1" ||
    clean === "0:0:0:0:0:0:0:1" ||
    clean.startsWith("::ffff:") ||
    /^f[cd][0-9a-f]{2}:/.test(clean) ||
    /^fe[89ab][0-9a-f]:/.test(clean)
  ) {
    return true;
  }
  // Block IPv4 private / loopback / link-local / CGNAT / unspecified ranges
  if (
    /^0\./.test(clean) ||
    /^10\./.test(clean) ||
    /^127\./.test(clean) ||
    /^169\.254\./.test(clean) ||
    /^192\.168\./.test(clean)
  ) {
    return true;
  }
  const m172 = clean.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  const m100 = clean.match(/^100\.(\d+)\./);
  if (m100) {
    const second = Number(m100[1]);
    if (second >= 64 && second <= 127) return true;
  }
  return false;
}

function validateUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("URL không hợp lệ.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Chỉ hỗ trợ URL HTTP hoặc HTTPS.");
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error("Không hỗ trợ truy cập địa chỉ nội bộ.");
  }
  return parsed;
}

async function fetchHtml(initialUrl: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    let currentUrl = validateUrl(initialUrl).toString();
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const res = await fetch(currentUrl, {
        method: "GET",
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
        },
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          throw new Error(`Redirect thiếu Location từ ${currentUrl}`);
        }
        if (redirects >= MAX_REDIRECTS) {
          throw new Error("Quá số lần chuyển hướng cho phép.");
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = validateUrl(nextUrl).toString();
        continue;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} khi tải ${currentUrl}`);
      }

      const contentLengthHeader = res.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredBytes = Number(contentLengthHeader);
        if (Number.isFinite(declaredBytes) && declaredBytes > MAX_HTML_BYTES) {
          throw new Error("Nội dung trang vượt quá giới hạn kích thước 8 MB.");
        }
      }

      const text = await res.text();
      if (text.length > MAX_HTML_BYTES) {
        throw new Error("Nội dung trang vượt quá giới hạn kích thước 8 MB.");
      }
      return text;
    }

    throw new Error("Quá số lần chuyển hướng cho phép.");
  } finally {
    clearTimeout(timeout);
  }
}

function extractMetaContent(html: string, nameOrProp: string): string {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`,
    "i"
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`,
    "i"
  );
  const m = html.match(re1) ?? html.match(re2);
  return m ? decodeHtmlEntities(m[1]).trim() : "";
}

function extractFirstMatch(html: string, patterns: RegExp[]): string {
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) {
      const text = stripTags(m[1]);
      if (text) return text;
    }
  }
  return "";
}

function extractChapterLinks(html: string, baseUrl: string): ScrapedChapterLink[] {
  const host = new URL(baseUrl).hostname.toLowerCase();

  // Try to narrow down to chapter list container first
  const containerPatterns: RegExp[] = [
    /<ul[^>]*class=["'][^"']*list-chapter[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi,
    /<div[^>]*id=["']list-chapter["'][^>]*>([\s\S]*?)<\/div>/gi,
    /<div[^>]*class=["'][^"']*(?:chapter-list|list-chap|chapters)[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi,
    /<ul[^>]*id=["']chapter-list["'][^>]*>([\s\S]*?)<\/ul>/gi,
  ];

  let searchArea = "";
  for (const re of containerPatterns) {
    const matches = [...html.matchAll(re)];
    if (matches.length > 0) {
      searchArea = matches.map((m) => m[1]).join("\n");
      break;
    }
  }

  if (!searchArea) {
    searchArea = html;
  }

  const linkRe = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const seen = new Set<string>();
  const chapters: ScrapedChapterLink[] = [];

  for (const m of searchArea.matchAll(linkRe)) {
    const rawHref = m[1].trim();
    const rawTitle = stripTags(m[2]);
    if (!rawHref || !rawTitle) continue;
    if (rawHref.startsWith("javascript:") || rawHref.startsWith("mailto:")) continue;

    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      continue;
    }

    if (seen.has(resolved)) continue;

    // Filter heuristic when scanning full page
    if (searchArea === html) {
      const looksLikeChapter =
        /chương\s+\d+|chuong-\d+|chapter[-_/]\d+/i.test(rawTitle) ||
        /chương\s+\d+|chuong-\d+|chapter[-_/]\d+/i.test(resolved);
      if (!looksLikeChapter) continue;
    }

    // Ignore pagination links
    if (/^(trang|page|\d+|đầu|cuối|tiếp|trước)$/i.test(rawTitle)) continue;

    // Keep same host for safety
    try {
      const linkHost = new URL(resolved).hostname.toLowerCase();
      if (linkHost !== host && !linkHost.endsWith(`.${host}`)) continue;
    } catch {
      continue;
    }

    seen.add(resolved);
    chapters.push({
      index: chapters.length + 1,
      title: rawTitle,
      url: resolved,
    });
  }

  return chapters;
}

function extractParagraphsFromContainer(containerHtml: string): string[] {
  const cleaned = containerHtml
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<div[^>]*class=["'][^"']*(?:ads|ad-|banner|notice)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, "");

  // Prefer <p> tags if present
  const pMatches = [...cleaned.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)];
  let rawLines: string[] = [];

  if (pMatches.length >= 3) {
    rawLines = pMatches.map((m) =>
      stripTags(m[1].replace(/<br\s*\/?>/gi, "\n"))
    );
  } else {
    const withNewlines = cleaned
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n");
    rawLines = decodeHtmlEntities(withNewlines.replace(/<[^>]+>/g, ""))
      .split(/\n+/);
  }

  return rawLines
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => !isSpamLine(line));
}

function extractChapterContent(html: string, index: number, fallbackTitle: string): ScrapedChapterContent {
  const title =
    extractFirstMatch(html, [
      /<a[^>]*class=["'][^"']*chapter-title[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
      /<h2[^>]*class=["'][^"']*chapter-title[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i,
      /<h1[^>]*class=["'][^"']*chapter-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i,
      /<h1[^>]*>([\s\S]*?)<\/h1>/i,
      /<h2[^>]*>([\s\S]*?)<\/h2>/i,
    ]) || fallbackTitle;

  const containerPatterns: RegExp[] = [
    /<div[^>]*id=["']chapter-c["'][^>]*>([\s\S]*?)<\/div>\s*(?:<div|<hr|<section|<footer)/i,
    /<div[^>]*class=["'][^"']*chapter-c[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*(?:<div|<hr|<section|<footer)/i,
    /<div[^>]*id=["']chapter-content["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*chapter-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*box-chap[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*id=["']bookContentBody["'][^>]*>([\s\S]*?)<\/div>/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<main[^>]*>([\s\S]*?)<\/main>/i,
  ];

  let paragraphs: string[] = [];
  for (const re of containerPatterns) {
    const m = html.match(re);
    if (m && m[1]) {
      const candidate = extractParagraphsFromContainer(m[1]);
      if (candidate.length > paragraphs.length) {
        paragraphs = candidate;
      }
      if (paragraphs.length >= 5) break;
    }
  }

  if (paragraphs.length === 0) {
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch && bodyMatch[1]) {
      paragraphs = extractParagraphsFromContainer(bodyMatch[1]);
    }
  }

  const resolvedTitle = title || `Chương ${index}`;
  const cleanedParagraphs = stripDuplicateChapterTitle(resolvedTitle, paragraphs);
  const wordCount = cleanedParagraphs
    .join(" ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  return {
    index,
    title: resolvedTitle,
    paragraphs: cleanedParagraphs,
    wordCount,
  };
}

async function buildPreview(url: string): Promise<ScrapedPreview> {
  const html = await fetchHtml(url);

  const title =
    extractFirstMatch(html, [
      /<h3[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i,
      /<h1[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i,
      /<h1[^>]*>([\s\S]*?)<\/h1>/i,
      /<title[^>]*>([\s\S]*?)<\/title>/i,
    ]) ||
    extractMetaContent(html, "og:title") ||
    "Truyện chưa đặt tên";

  const author =
    extractFirstMatch(html, [
      /<a[^>]*itemprop=["']author["'][^>]*>([\s\S]*?)<\/a>/i,
      /<span[^>]*class=["'][^"']*author[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
      /Tác giả\s*[:：]\s*<a[^>]*>([\s\S]*?)<\/a>/i,
      /Tác giả\s*[:：]\s*([^<\n]+)/i,
    ]) || "Khuyết danh";

  const description =
    extractFirstMatch(html, [
      /<div[^>]*class=["'][^"']*desc-text[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
      /<div[^>]*itemprop=["']description["'][^>]*>([\s\S]*?)<\/div>/i,
    ]) ||
    extractMetaContent(html, "og:description") ||
    extractMetaContent(html, "description");

  const chapters = extractChapterLinks(html, url);
  const isSingleChapter = chapters.length === 0;

  return {
    title,
    author,
    description,
    sourceUrl: url,
    chapters: isSingleChapter
      ? [{ index: 1, title: title || "Chương 1", url }]
      : chapters,
    isSingleChapter,
  };
}

export async function POST(request: NextRequest) {
  let body: ScrapeRequestBody;
  try {
    body = (await request.json()) as ScrapeRequestBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload JSON không hợp lệ." },
      { status: 400 }
    );
  }

  const action = body.action;
  if (action !== "preview" && action !== "chapters") {
    return NextResponse.json(
      { ok: false, error: "action phải là 'preview' hoặc 'chapters'." },
      { status: 400 }
    );
  }

  if (!body.url || typeof body.url !== "string") {
    return NextResponse.json(
      { ok: false, error: "Thiếu URL nguồn truyện." },
      { status: 400 }
    );
  }

  let validatedUrl: URL;
  try {
    validatedUrl = validateUrl(body.url);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "URL không hợp lệ.",
      },
      { status: 400 }
    );
  }

  try {
    if (action === "preview") {
      const preview = await buildPreview(validatedUrl.toString());
      return NextResponse.json({ ok: true, preview });
    }

    let targets: ScrapedChapterLink[];
    if (Array.isArray(body.chapters) && body.chapters.length > 0) {
      const baseHost = validatedUrl.hostname.toLowerCase();
      targets = body.chapters.slice(0, 50).map((item, idx) => {
        if (!item || typeof item.url !== "string") {
          throw new Error("Danh sách chương chứa URL không hợp lệ.");
        }
        const validatedTarget = validateUrl(item.url);
        const targetHost = validatedTarget.hostname.toLowerCase();
        if (targetHost !== baseHost && !targetHost.endsWith(`.${baseHost}`)) {
          throw new Error("URL chương phải cùng tên miền với nguồn truyện.");
        }
        const parsedIdx = Number(item.index);
        return {
          index:
            Number.isFinite(parsedIdx) && parsedIdx >= 1
              ? Math.floor(parsedIdx)
              : idx + 1,
          title:
            typeof item.title === "string" && item.title.trim()
              ? item.title.trim()
              : `Chương ${idx + 1}`,
          url: validatedTarget.toString(),
        };
      });
    } else {
      const preview = await buildPreview(validatedUrl.toString());
      const startIdx = Math.max(1, Math.floor(body.start ?? 1));
      const requestedEnd =
        body.end !== undefined ? Math.floor(body.end) : startIdx + 9;
      const endIdx = Math.min(
        preview.chapters.length,
        Math.max(startIdx, Math.min(requestedEnd, startIdx + 49))
      );
      targets = preview.chapters.slice(startIdx - 1, endIdx);
    }
    const results: ScrapedChapterContent[] = [];

    const CONCURRENCY = 4;
    for (let i = 0; i < targets.length; i += CONCURRENCY) {
      const batch = targets.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.all(
        batch.map(async (target) => {
          const chHtml = await fetchHtml(target.url);
          return extractChapterContent(chHtml, target.index, target.title);
        })
      );
      results.push(...batchResults);
    }

    return NextResponse.json({ ok: true, chapters: results });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Không thể tải nội dung từ URL.";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
