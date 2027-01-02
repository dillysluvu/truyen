import { stripSpamLines } from "@/lib/db/chapterTitleUtils";
import { decodeHtmlEntities, normalizeSameDomainUrl, stripTags } from "./httpClient";
import type { ScrapedChapterLink, ScrapedEbookLink } from "./types";

const EXTRA_SCRAPE_SPAM_PATTERNS: RegExp[] = [
  /đọc truyện (?:tại|online|hay|mới nhất)/i,
  /nguồn\s*[:：]\s*(?:truyenfull|metruyenchu|tangthuvien|wikidich|sstruyen|truyenhh|http)/i,
  /(?:truyenfull|metruyenchu|tangthuvien|wikidich|sstruyen|truyenhh)\.(?:vn|com|net|org|io|top|vision|bio)/i,
  /bạn đang đọc truyện tại/i,
  /chương này có thể bị lỗi/i,
  /nếu thấy hay hãy (?:bình luận|chia sẻ|vote)/i,
  /mời bạn đón đọc/i,
  /cập nhật nhanh nhất tại/i,
  /báo lỗi chương/i,
];

const VIETNAMESE_CHAR_RE =
  /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/g;

export function isScrapeSpamLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (trimmed.length < 2 && !/[a-zA-Z0-9\u00C0-\u1EF9]/.test(trimmed)) {
    return true;
  }
  return EXTRA_SCRAPE_SPAM_PATTERNS.some((re) => re.test(trimmed));
}

export function extractMetaContent(html: string, nameOrProp: string): string {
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

export function extractFirstMatch(html: string, patterns: RegExp[]): string {
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) {
      const text = stripTags(m[1]);
      if (text) return text;
    }
  }
  return "";
}

export function resolveSafeImageUrl(
  rawUrl: string | undefined,
  pageUrl: string
): string | undefined {
  if (!rawUrl?.trim()) return undefined;
  try {
    const resolved = new URL(rawUrl.trim(), pageUrl);
    if (resolved.protocol === "http:" || resolved.protocol === "https:") {
      return resolved.toString();
    }
  } catch {
    // ignore invalid image URL
  }
  return undefined;
}

export interface ExtractedMetadata {
  title: string;
  author: string;
  description: string;
  coverUrl?: string;
  genres?: string[];
  status?: "ongoing" | "completed";
}

function extractJsonLdBook(html: string): Partial<ExtractedMetadata> {
  const result: Partial<ExtractedMetadata> = {};
  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(scriptRe)) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const items = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && "@graph" in parsed
          ? ((parsed as { "@graph"?: unknown[] })["@graph"] ?? [parsed])
          : [parsed];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const type = String(rec["@type"] ?? "").toLowerCase();
        if (
          !type.includes("book") &&
          !type.includes("novel") &&
          !type.includes("article") &&
          !type.includes("creativework")
        ) {
          continue;
        }
        if (!result.title && typeof rec.name === "string") {
          result.title = rec.name.trim();
        }
        if (!result.description && typeof rec.description === "string") {
          result.description = stripTags(rec.description);
        }
        if (!result.coverUrl && typeof rec.image === "string") {
          result.coverUrl = rec.image.trim();
        } else if (
          !result.coverUrl &&
          rec.image &&
          typeof rec.image === "object" &&
          typeof (rec.image as { url?: unknown }).url === "string"
        ) {
          result.coverUrl = (rec.image as { url: string }).url.trim();
        }
        if (!result.author && rec.author) {
          if (typeof rec.author === "string") {
            result.author = rec.author.trim();
          } else if (typeof rec.author === "object") {
            const authorObj = Array.isArray(rec.author) ? rec.author[0] : rec.author;
            if (
              authorObj &&
              typeof authorObj === "object" &&
              typeof (authorObj as { name?: unknown }).name === "string"
            ) {
              result.author = (authorObj as { name: string }).name.trim();
            }
          }
        }
        if (!result.genres && rec.genre) {
          if (typeof rec.genre === "string") {
            result.genres = rec.genre
              .split(/[,/|]/)
              .map((g) => g.trim())
              .filter(Boolean)
              .slice(0, 6);
          } else if (Array.isArray(rec.genre)) {
            result.genres = rec.genre
              .filter((g): g is string => typeof g === "string")
              .map((g) => g.trim())
              .filter(Boolean)
              .slice(0, 6);
          }
        }
      }
    } catch {
      // ignore malformed JSON-LD
    }
  }
  return result;
}

export function extractRichMetadata(html: string, pageUrl: string): ExtractedMetadata {
  const ld = extractJsonLdBook(html);

  const title =
    extractFirstMatch(html, [
      /<h3[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i,
      /<h1[^>]*class=["'][^"']*(?:title|p-title-value)[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i,
      /<h1[^>]*>([\s\S]*?)<\/h1>/i,
      /<title[^>]*>([\s\S]*?)<\/title>/i,
    ]) ||
    ld.title ||
    extractMetaContent(html, "og:title") ||
    "Truyện chưa đặt tên";

  const author =
    extractFirstMatch(html, [
      /<a[^>]*itemprop=["']author["'][^>]*>([\s\S]*?)<\/a>/i,
      /<span[^>]*class=["'][^"']*author[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
      /Tác\s*giả\s*[:：]\s*<a[^>]*>([\s\S]*?)<\/a>/i,
      /Tác\s*giả\s*[:：]\s*([^<\n]+)/i,
    ]) ||
    ld.author ||
    extractMetaContent(html, "book:author") ||
    "Khuyết danh";

  const description =
    extractFirstMatch(html, [
      /<div[^>]*class=["'][^"']*desc-text[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
      /<div[^>]*itemprop=["']description["'][^>]*>([\s\S]*?)<\/div>/i,
      /<div[^>]*class=["'][^"']*(?:book-intro|story-desc|synopsis|gioi-thieu)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    ]) ||
    ld.description ||
    extractMetaContent(html, "og:description") ||
    extractMetaContent(html, "description");

  const rawCover =
    ld.coverUrl ||
    extractMetaContent(html, "og:image") ||
    extractMetaContent(html, "twitter:image") ||
    extractFirstMatch(html, [
      /<div[^>]*class=["'][^"']*(?:book|cover)[^"']*["'][^>]*>[\s\S]*?<img[^>]+src=["']([^"']+)["']/i,
    ]);
  // Check raw img src directly since extractFirstMatch calls stripTags
  const imgSrcMatch = html.match(
    /<div[^>]*class=["'][^"']*(?:book-cover|books|cover|info-holder)[^"']*["'][^>]*>[\s\S]{0,600}?<img[^>]+(?:data-src|src)=["']([^"']+)["']/i
  );
  const coverUrl = resolveSafeImageUrl(imgSrcMatch?.[1] || rawCover || undefined, pageUrl);

  const genreMatches = [...html.matchAll(/<a[^>]+itemprop=["']genre["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map((m) => stripTags(m[1]))
    .filter(Boolean);
  const genres =
    genreMatches.length > 0 ? Array.from(new Set(genreMatches)).slice(0, 6) : ld.genres;

  const statusText = extractFirstMatch(html, [
    /Trạng\s*thái\s*[:：]\s*<[^>]+>([\s\S]*?)<\/[^>]+>/i,
    /Tình\s*trạng\s*[:：]\s*<[^>]+>([\s\S]*?)<\/[^>]+>/i,
    /Trạng\s*thái\s*[:：]\s*([^<\n]+)/i,
  ]).toLowerCase();

  let status: "ongoing" | "completed" | undefined;
  if (/hoàn\s*thành|\bfull\b|completed|đã hoàn/i.test(statusText)) {
    status = "completed";
  } else if (/đang\s*ra|ongoing|cập\s*nhật/i.test(statusText)) {
    status = "ongoing";
  }

  return {
    title,
    author,
    description,
    ...(coverUrl ? { coverUrl } : {}),
    ...(genres && genres.length > 0 ? { genres } : {}),
    ...(status ? { status } : {}),
  };
}

export function extractParagraphsFromContainer(containerHtml: string): string[] {
  const cleaned = containerHtml
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(
      /<div[^>]*class=["'][^"']*(?:ads|ad-|banner|notice|nav-chapter|chapter-nav)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi,
      ""
    );

  const pMatches = [...cleaned.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)];
  let rawLines: string[] = [];

  if (pMatches.length >= 3) {
    rawLines = pMatches.map((m) => stripTags(m[1].replace(/<br\s*\/?>/gi, "\n")));
  } else {
    const withNewlines = cleaned
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n");
    rawLines = decodeHtmlEntities(withNewlines.replace(/<[^>]+>/g, "")).split(/\n+/);
  }

  const normalized = rawLines
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => !isScrapeSpamLine(line));

  return stripSpamLines(normalized).cleaned.filter(Boolean);
}

function scoreVietnameseTextBlock(innerHtml: string): number {
  const plain = stripTags(innerHtml);
  if (plain.length < 180) return -1;
  const viCount = (plain.match(VIETNAMESE_CHAR_RE) ?? []).length;
  const punctCount = (plain.match(/[.!?…;:,]/g) ?? []).length;
  let linkTextLen = 0;
  for (const m of innerHtml.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)) {
    linkTextLen += stripTags(m[1]).length;
  }
  return viCount + punctCount * 12 - linkTextLen * 3;
}

export function extractParagraphsSmart(html: string): string[] {
  const containerPatterns: RegExp[] = [
    /<div[^>]*id=["']chapter-c["'][^>]*>([\s\S]*?)<\/div>\s*(?:<div|<hr|<section|<footer)/i,
    /<div[^>]*class=["'][^"']*chapter-c[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*(?:<div|<hr|<section|<footer)/i,
    /<div[^>]*id=["']chapter-content["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*chapter-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*box-chap[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*id=["']bookContentBody["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*vung-doc[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*content\s+container1[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*cha-words[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*chapter_content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*reading-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*id=["']mw-content-text["'][^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*bbWrapper[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<main[^>]*>([\s\S]*?)<\/main>/i,
  ];

  let best: string[] = [];
  for (const re of containerPatterns) {
    const m = html.match(re);
    if (m?.[1]) {
      const candidate = extractParagraphsFromContainer(m[1]);
      if (candidate.length > best.length) {
        best = candidate;
      }
      if (best.length >= 5) return best;
    }
  }

  // Fallback Vietnamese density scoring across <div> / <section> blocks
  const blockRe = /<(div|section)[^>]*>([\s\S]{250,40000}?)<\/\1>/gi;
  let bestScore = 0;
  let bestHtml = "";
  for (const m of html.matchAll(blockRe)) {
    const inner = m[2];
    const score = scoreVietnameseTextBlock(inner);
    if (score > bestScore) {
      bestScore = score;
      bestHtml = inner;
    }
  }
  if (bestHtml) {
    const scoredParagraphs = extractParagraphsFromContainer(bestHtml);
    if (scoredParagraphs.length > best.length) {
      best = scoredParagraphs;
    }
  }

  if (best.length === 0) {
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch?.[1]) {
      best = extractParagraphsFromContainer(bodyMatch[1]);
    }
  }

  return best;
}

export function isPaywalledChapter(html: string, paragraphs: string[]): boolean {
  const words = paragraphs.join(" ").trim().split(/\s+/).filter(Boolean).length;
  if (words >= 45) return false;
  return /(?:chương\s*vip|mở\s*khóa\s*chương|mua\s*chương|nạp\s*(?:xu|đậu|linh\s*thạch)\s*để\s*đọc|locked[-_]chapter|vip[-_]chapter|premium[-_]chapter)/i.test(
    html
  );
}

export function extractChapterLinksFromHtml(html: string, baseUrl: string): ScrapedChapterLink[] {
  const containerPatterns: RegExp[] = [
    /<ul[^>]*class=["'][^"']*list-chapter[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi,
    /<div[^>]*id=["']list-chapter["'][^>]*>([\s\S]*?)<\/div>/gi,
    /<div[^>]*class=["'][^"']*(?:chapter-list|list-chapters|list-chap|chapters)[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi,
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

  const scanningFullPage = !searchArea;
  if (scanningFullPage) {
    searchArea = html;
  }

  const linkRe = /<a([^>]+href=["']([^"'#]+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  const seen = new Set<string>();
  const chapters: ScrapedChapterLink[] = [];

  for (const m of searchArea.matchAll(linkRe)) {
    const attrs = m[1];
    const rawHref = m[2].trim();
    const rawTitle = stripTags(m[3]);
    if (!rawHref || !rawTitle) continue;

    const resolved = normalizeSameDomainUrl(rawHref, baseUrl);
    if (!resolved || seen.has(resolved)) continue;

    if (scanningFullPage) {
      const looksLikeChapter =
        /(?:chương|hồi|tiết|chapter)\s*\d+|chuong-\d+|hoi-\d+|chapter[-_/]\d+/i.test(rawTitle) ||
        /(?:chuong|hoi|chapter)[-_/\s]*\d+/i.test(resolved);
      if (!looksLikeChapter) continue;
    }

    if (/^(trang|page|\d+|đầu|cuối|tiếp|trước)$/i.test(rawTitle)) continue;

    const locked =
      /\b(?:vip|locked|lock|is-vip|chapter-lock)\b/i.test(attrs) ||
      /🔒|\[vip\]|\(vip\)/i.test(rawTitle);

    seen.add(resolved);
    chapters.push({
      index: chapters.length + 1,
      title: rawTitle,
      url: resolved,
      ...(locked ? { locked: true } : {}),
    });
  }

  return chapters;
}

/**
 * Extracts paginated TOC URLs (page 2..maxDetected) for multi-page novel pages.
 * Returns empty array for single-page novels (preserving 1-fetch behavior).
 */
export function extractTocPageLinks(html: string, baseUrl: string): string[] {
  const pagAreaMatch = html.match(
    /<(?:ul|div|nav)[^>]*class=["'][^"']*(?:pagination|paging|pager|page-numbers)[^"']*["'][^>]*>([\s\S]*?)<\/(?:ul|div|nav)>/gi
  );
  if (!pagAreaMatch || pagAreaMatch.length === 0) return [];

  const area = pagAreaMatch.join("\n");
  const baseNormalized = normalizeSameDomainUrl(baseUrl, baseUrl) ?? baseUrl;
  const pageUrlsByNum = new Map<number, string>();
  let templateFn: ((pageNum: number) => string) | null = null;

  const linkRe = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of area.matchAll(linkRe)) {
    const resolved = normalizeSameDomainUrl(m[1], baseUrl);
    if (!resolved || resolved === baseNormalized) continue;

    const parsed = new URL(resolved);
    const pageQuery = parsed.searchParams.get("page");
    let pageNum = 0;

    if (pageQuery && /^\d+$/.test(pageQuery)) {
      pageNum = Number(pageQuery);
      if (!templateFn && pageNum >= 2) {
        const templateUrl = new URL(resolved);
        templateFn = (n: number) => {
          const copy = new URL(templateUrl.toString());
          copy.searchParams.set("page", String(n));
          return copy.toString();
        };
      }
    } else {
      const pathMatch = resolved.match(/^(.*\/(?:trang|page)[-/])(\d+)(\/?(?:\?.*)?)$/i);
      if (pathMatch) {
        pageNum = Number(pathMatch[2]);
        if (!templateFn && pageNum >= 2) {
          const prefix = pathMatch[1];
          const suffix = pathMatch[3];
          templateFn = (n: number) => `${prefix}${n}${suffix}`;
        }
      } else {
        const pMatch = resolved.match(/^(.*\/p)(\d+)(\/?(?:\?.*)?)$/i);
        if (pMatch) {
          pageNum = Number(pMatch[2]);
          if (!templateFn && pageNum >= 2) {
            const prefix = pMatch[1];
            const suffix = pMatch[3];
            templateFn = (n: number) => `${prefix}${n}${suffix}`;
          }
        }
      }
    }

    if (pageNum >= 2 && pageNum <= 500) {
      pageUrlsByNum.set(pageNum, resolved);
    }
  }

  if (pageUrlsByNum.size === 0) return [];
  const maxPage = Math.max(...pageUrlsByNum.keys());
  const out: string[] = [];
  for (let p = 2; p <= maxPage; p += 1) {
    const url = pageUrlsByNum.get(p) ?? templateFn?.(p);
    if (url && !out.includes(url)) {
      out.push(url);
    }
  }
  return out;
}

export function extractNextChapterUrl(html: string, currentUrl: string): string | undefined {
  const currentNorm = normalizeSameDomainUrl(currentUrl, currentUrl) ?? currentUrl;

  const headLinkMatch =
    html.match(/<link[^>]+rel=["']next["'][^>]+href=["']([^"']+)["']/i) ??
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']next["']/i);
  if (headLinkMatch?.[1]) {
    const candidate = normalizeSameDomainUrl(headLinkMatch[1], currentUrl);
    if (candidate && candidate !== currentNorm) return candidate;
  }

  const linkRe = /<a([^>]+)>([\s\S]*?)<\/a>/gi;
  let labelFallback: string | undefined;

  for (const m of html.matchAll(linkRe)) {
    const attrs = m[1];
    const label = stripTags(m[2]);
    if (/\bdisabled\b/i.test(attrs)) continue;
    const hrefMatch = attrs.match(/\bhref=["']([^"'#]+)["']/i);
    if (!hrefMatch?.[1]) continue;

    const candidate = normalizeSameDomainUrl(hrefMatch[1], currentUrl);
    if (!candidate || candidate === currentNorm) continue;

    if (
      /\brel=["'][^"']*next[^"']*["']/i.test(attrs) ||
      /\b(?:id|class)=["'][^"']*(?:next[-_]?chap|btn-next|chapter-next)[^"']*["']/i.test(attrs)
    ) {
      return candidate;
    }

    if (
      !labelFallback &&
      /^(?:chương\s*(?:tiếp|sau)|tiếp\s*theo|hồi\s*sau|tập\s*sau|next(?:\s*chapter)?)(?:\s*[›»→>])?$/i.test(
        label
      )
    ) {
      labelFallback = candidate;
    }
  }

  return labelFallback;
}

const EXTERNAL_STORAGE_HOSTS = [
  "drive.google.com",
  "mediafire.com",
  "fshare.vn",
  "mega.nz",
  "onedrive.live.com",
  "dropbox.com",
  "1drv.ms",
];

export function extractEbookDownloadLinks(html: string, baseUrl: string): ScrapedEbookLink[] {
  const pageRequiresLogin =
    /(?:bạn phải đăng nhập hoặc đăng ký|đăng nhập để tải|you must be logged[- ]in)/i.test(
      html.slice(0, 60000)
    );
  const seen = new Set<string>();
  const links: ScrapedEbookLink[] = [];
  const linkRe = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;

  for (const m of html.matchAll(linkRe)) {
    const rawHref = m[1].trim();
    const label = stripTags(m[2]) || "Tải Ebook";
    if (!rawHref || rawHref.startsWith("javascript:") || rawHref.startsWith("mailto:")) {
      continue;
    }

    let resolved: string;
    let host = "";
    try {
      const parsed = new URL(rawHref, baseUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      resolved = parsed.toString();
      host = parsed.hostname.toLowerCase();
    } catch {
      continue;
    }

    if (seen.has(resolved)) continue;
    const lowerUrl = resolved.toLowerCase();
    const lowerLabel = label.toLowerCase();

    if (/\.epub(?:\?|$)/i.test(lowerUrl) || /[?&]format=epub\b/i.test(lowerUrl)) {
      seen.add(resolved);
      links.push({
        format: "epub",
        url: resolved,
        label: label.length <= 64 ? label : "Tải file EPUB",
        direct: true,
      });
      continue;
    }

    if (/\.txt(?:\?|$)/i.test(lowerUrl)) {
      seen.add(resolved);
      links.push({
        format: "txt",
        url: resolved,
        label: label.length <= 64 ? label : "Tải file TXT",
        direct: true,
      });
      continue;
    }

    if (/\/attachments\//i.test(lowerUrl)) {
      const format: ScrapedEbookLink["format"] = /\.epub/i.test(lowerLabel)
        ? "epub"
        : /\.txt/i.test(lowerLabel)
          ? "txt"
          : /\.pdf/i.test(lowerLabel)
            ? "pdf"
            : /\.mobi/i.test(lowerLabel)
              ? "mobi"
              : /\.azw3/i.test(lowerLabel)
                ? "azw3"
                : /\.prc/i.test(lowerLabel)
                  ? "prc"
                  : "external";
      seen.add(resolved);
      links.push({
        format,
        url: resolved,
        label: label.length <= 64 ? label : "Tệp đính kèm diễn đàn",
        direct: !pageRequiresLogin && (format === "epub" || format === "txt"),
        ...(pageRequiresLogin ? { requiresLogin: true } : {}),
      });
      continue;
    }

    const otherFmt = /\.(mobi|azw3|prc|pdf)(?:\?|$)/i.exec(lowerUrl);
    if (otherFmt) {
      seen.add(resolved);
      links.push({
        format: otherFmt[1].toLowerCase() as ScrapedEbookLink["format"],
        url: resolved,
        label: label.length <= 64 ? label : `Tải ${otherFmt[1].toUpperCase()}`,
        direct: false,
      });
      continue;
    }

    if (
      EXTERNAL_STORAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) &&
      /(?:tải|download|epub|mobi|azw3|prc|pdf|ebook|drive|mediafire|fshare)/i.test(
        `${lowerLabel} ${lowerUrl}`
      )
    ) {
      seen.add(resolved);
      links.push({
        format: "external",
        url: resolved,
        label: label.length <= 64 ? label : host,
        direct: false,
      });
    }
  }

  // Prioritize direct EPUB/TXT links first
  return links.sort((a, b) => Number(b.direct) - Number(a.direct)).slice(0, 12);
}
