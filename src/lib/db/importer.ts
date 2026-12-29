import JSZip from "jszip";
import {
  isChapterImageMarker,
  makeChapterImageMarker,
  parseChapterImageMarker,
  resolveChapterImageRole,
  type ChapterHeadLayout,
} from "@/lib/reading/chapterImages";
import type {
  BackupPayload,
  ParsedChapterInput,
  ParsedImportResult,
} from "@/types/novel";

const SPAM_PATTERNS: RegExp[] = [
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
const SPAM_PATTERN = new RegExp(
  SPAM_PATTERNS.map((pattern) => `(?:${pattern.source})`).join("|"),
  "i"
);

const CHAPTER_HEADING_REGEX =
  /^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+(?:\s*[:：.\-–—·]\s*.*)?$/i;

const BARE_CHAPTER_LABEL_REGEX =
  /^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*$/i;

const DIALOGUE_QUOTE_START_REGEX = /^[“"«'「『]/;

const VOLUME_DIVIDER_REGEX =
  /^(?:quyển|tập|phần|bộ|volume|vol\.?|book|part)\s*(?:thứ\s*)?(?:\d+|[IVXLCDM]+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)(?:\s*[:：.\-–—·]\s*.*)?$/i;

const TOC_ENTRY_LINE_REGEX =
  /^(?:(?:quyển|tập|phần|bộ)\s*(?:thứ\s*)?(?:\d+|[IVXLCDM]+)|(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+)(?:\s*[:：.\-–—·]|\s|$)/i;

const METADATA_LINE_REGEX =
  /^(?:tác\s*giả|thể\s*loại|nguồn|ebook|convert|converter|dịch\s*giả|nhóm\s*dịch|biên\s*tập|trạng\s*thái|tình\s*trạng|số\s*chương|thực\s*hiện|tên\s*truyện|tác\s*phẩm|bản\s*quyền|nhà\s*xuất\s*bản|nxb|ngày\s*(?:tạo|cập\s*nhật|đăng)|editor|beta|uploader|poster|copyright|author|genre|source|status|publisher|translator|title)\s*[:：\-–—]/i;

const NON_CHAPTER_HEADING_REGEX =
  /^(?:mục\s*lục|table\s*of\s*contents|contents|bìa(?:\s*sách|\s*truyện)?|trang\s*bìa|cover(?:\s*page)?|title\s*page|thông\s*tin(?:\s*(?:truyện|sách|ebook|tác\s*phẩm))?|book\s*info(?:rmation)?|giới\s*thiệu(?:\s*(?:truyện|sách|tác\s*phẩm|tác\s*giả))?|văn\s*án|tóm\s*tắt(?:\s*(?:truyện|nội\s*dung))?|synopsis|summary|lời\s*(?:mở\s*đầu|nói\s*đầu|tựa|tác\s*giả|dịch\s*giả|người\s*dịch|kết|cảm\s*ơn)|bản\s*quyền|copyright(?:\s*(?:page|notice))?|colophon|credits?|cảm\s*ơn|acknowledgm?ents?|dedication|preface|foreword|introduction|about(?:\s*(?:the\s*)?(?:book|author))?|ghi\s*chú|chú\s*thích|lưu\s*ý|hết|kết\s*thúc|toàn\s*văn\s*hoàn|the\s*end)$/i;

const EXCLUDED_GUIDE_TYPES = new Set([
  "cover",
  "toc",
  "title-page",
  "titlepage",
  "copyright-page",
  "copyright",
  "colophon",
  "dedication",
  "acknowledgements",
  "acknowledgments",
  "preface",
  "foreword",
  "bibliography",
  "index",
  "glossary",
  "loi",
  "lot",
  "epigraph",
  "notes",
]);

const EXPLICIT_CHAPTER_STEM_REGEX =
  /(?:^|-)(?:ch|chap|chapter|chuong|hoi|tiet|c)-?\d+(?:$|-)/i;

const EXCLUDED_FILENAME_TOKEN_REGEX =
  /(?:^|[-0-9])(cover|bia|titlepage|title-page|title|toc|nav|mucluc|muc-luc|contents|table-of-contents|copyright|ban-quyen|banquyen|colophon|info|bookinfo|book-info|thongtin|thong-tin|gioithieu|gioi-thieu|vanan|van-an|about|credits?|notice|dedication|preface|foreword|loi-noi-dau|loinoidau|loi-mo-dau|loimodau|cam-on|camon|the-end|theend|end)(?:$|[-0-9])/i;

const MIN_EPUB_CHAPTER_WORDS = 25;

function stripVietnameseDiacritics(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function normalizeTitleForCompare(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .toLowerCase()
    .replace(/[:：\-–—·•.,;!?()[\]{}«»"'“”‘’/\\|_~*]+/g, " ")
    .replace(/\b0+(\d+)\b/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

interface ChapterTitleParts {
  full: string;
  volumePrefix: string;
  chapterLabel: string;
  volumeAndChapter: string;
  withoutVolume: string;
  subtitle: string;
}

function parseChapterTitleParts(rawTitle: string): ChapterTitleParts {
  const full = normalizeTitleForCompare(rawTitle);
  if (!full) {
    return {
      full: "",
      volumePrefix: "",
      chapterLabel: "",
      volumeAndChapter: "",
      withoutVolume: "",
      subtitle: "",
    };
  }

  const match = full.match(
    /^(?:((?:quyển|tập|phần)\s*(?:thứ\s*)?\d+)\s+)?((?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+)(?:\s+(.*))?$/i
  );

  if (!match) {
    return {
      full,
      volumePrefix: "",
      chapterLabel: "",
      volumeAndChapter: "",
      withoutVolume: full,
      subtitle: "",
    };
  }

  const volumePrefix = (match[1] ?? "").trim();
  const chapterLabel = (match[2] ?? "").trim();
  const subtitle = (match[3] ?? "").trim();
  const volumeAndChapter = volumePrefix
    ? `${volumePrefix} ${chapterLabel}`
    : chapterLabel;
  const withoutVolume = subtitle ? `${chapterLabel} ${subtitle}` : chapterLabel;

  return {
    full,
    volumePrefix,
    chapterLabel,
    volumeAndChapter,
    withoutVolume,
    subtitle,
  };
}

/**
 * Removes redundant leading chapter heading paragraph(s) that duplicate `title`
 * (including punctuation/case variants and 2-line split headers like
 * ["Chương 1", "Trời Tối Đừng Đi Ra Ngoài"]) while preserving all story prose.
 */
function stripDuplicateChapterTitleCore(
  title: string,
  paragraphs: string[]
): string[] {
  if (paragraphs.length === 0) return [];
  const parts = parseChapterTitleParts(title);
  if (!parts.full) return paragraphs.slice();

  let startIndex = 0;

  const isFullOrPrefixDuplicate = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 200) return false;
    const norm = normalizeTitleForCompare(trimmed);
    if (!norm) return false;

    if (
      norm === parts.full ||
      (parts.withoutVolume && norm === parts.withoutVolume)
    ) {
      return true;
    }

    if (
      parts.chapterLabel &&
      (norm === parts.chapterLabel || norm === parts.volumeAndChapter)
    ) {
      return true;
    }

    if (!parts.chapterLabel && CHAPTER_HEADING_REGEX.test(trimmed)) {
      const lineParts = parseChapterTitleParts(trimmed);
      if (lineParts.subtitle && lineParts.subtitle === parts.full) {
        return true;
      }
    }

    return false;
  };

  const isSubtitleDuplicate = (line: string): boolean => {
    if (!parts.subtitle) return false;
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 180) return false;
    if (DIALOGUE_QUOTE_START_REGEX.test(trimmed)) return false;
    return normalizeTitleForCompare(trimmed) === parts.subtitle;
  };

  // Handle 2-line split headers (e.g. ["Chương 1", "Trời Tối Đừng Đi Ra Ngoài"])
  if (paragraphs.length >= 2) {
    const p0 = paragraphs[0].trim();
    const p1 = paragraphs[1].trim();
    if (
      p0.length > 0 &&
      p1.length > 0 &&
      p0.length <= 160 &&
      p1.length <= 180 &&
      !DIALOGUE_QUOTE_START_REGEX.test(p0) &&
      !DIALOGUE_QUOTE_START_REGEX.test(p1)
    ) {
      const combinedNorm = normalizeTitleForCompare(`${p0} ${p1}`);
      if (
        combinedNorm === parts.full ||
        (parts.withoutVolume && combinedNorm === parts.withoutVolume)
      ) {
        startIndex = 2;
      }
    }
  }

  // Strip up to 2 redundant leading title/prefix/subtitle lines
  if (startIndex === 0) {
    let strippedPrefix = false;
    let iterations = 0;
    while (startIndex < paragraphs.length && iterations < 2) {
      const current = paragraphs[startIndex];
      if (isFullOrPrefixDuplicate(current)) {
        const norm = normalizeTitleForCompare(current);
        if (
          parts.chapterLabel &&
          (norm === parts.chapterLabel || norm === parts.volumeAndChapter)
        ) {
          strippedPrefix = true;
        }
        startIndex += 1;
        iterations += 1;
        continue;
      }
      if (isSubtitleDuplicate(current) && (startIndex === 0 || strippedPrefix)) {
        startIndex += 1;
        iterations += 1;
        continue;
      }
      break;
    }
  }

  // If a 2-line split header was followed by a repeated full heading, strip it too
  if (
    startIndex > 0 &&
    startIndex < paragraphs.length &&
    isFullOrPrefixDuplicate(paragraphs[startIndex])
  ) {
    startIndex += 1;
  }

  return paragraphs.slice(startIndex);
}

/**
 * Image-aware wrapper: ignores illustration marker paragraphs when matching
 * leading title duplicates, then drops only the duplicate text lines so
 * chapter header art/scene ornaments stay in place.
 */
export function stripDuplicateChapterTitle(
  title: string,
  paragraphs: string[]
): string[] {
  if (!paragraphs.some(isChapterImageMarker)) {
    return stripDuplicateChapterTitleCore(title, paragraphs);
  }
  const textOnly = paragraphs.filter((p) => !isChapterImageMarker(p));
  const strippedText = stripDuplicateChapterTitleCore(title, textOnly);
  const dropCount = textOnly.length - strippedText.length;
  if (dropCount <= 0) return paragraphs.slice();

  let remaining = dropCount;
  const result: string[] = [];
  for (const paragraph of paragraphs) {
    if (isChapterImageMarker(paragraph)) {
      result.push(paragraph);
      continue;
    }
    if (remaining > 0) {
      remaining -= 1;
      continue;
    }
    result.push(paragraph);
  }
  return result;
}

function isWhitespaceCode(code: number): boolean {
  return (
    (code >= 0x09 && code <= 0x0d) ||
    code === 0x20 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

function countWordsInText(text: string): number {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const isWs =
      code === 0x20 ||
      (code >= 0x09 && code <= 0x0d) ||
      code === 0xa0 ||
      code === 0x1680 ||
      (code >= 0x2000 && code <= 0x200a) ||
      code === 0x2028 ||
      code === 0x2029 ||
      code === 0x202f ||
      code === 0x205f ||
      code === 0x3000 ||
      code === 0xfeff;
    if (isWs) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      count += 1;
    }
  }
  return count;
}

function hasAtLeastWords(text: string, minWords: number): boolean {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    if (isWhitespaceCode(text.charCodeAt(i))) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      count += 1;
      if (count >= minWords) return true;
    }
  }
  return false;
}

function countWords(paragraphs: string[]): number {
  let count = 0;
  for (const paragraph of paragraphs) {
    if (isChapterImageMarker(paragraph)) continue;
    count += countWordsInText(paragraph);
  }
  return count;
}

export function stripSpamLines(lines: string[]): {
  cleaned: string[];
  removedCount: number;
} {
  const cleaned: string[] = [];
  let removedCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      cleaned.push("");
      continue;
    }

    const isSpam = SPAM_PATTERN.test(trimmed);
    if (isSpam) {
      removedCount += 1;
      continue;
    }

    cleaned.push(trimmed);
  }

  return { cleaned, removedCount };
}

function splitParagraphs(lines: string[]): string[] {
  const paragraphs: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) {
      paragraphs.push(trimmed);
    }
  }
  return paragraphs;
}

export function parseTxtToChapters(
  rawText: string,
  fallbackTitle = "Truyện mới nhập"
): ParsedImportResult {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const { cleaned, removedCount } = stripSpamLines(rawLines);

  const chapters: ParsedChapterInput[] = [];
  let currentTitle = "";
  let currentLines: string[] = [];
  let preambleLines: string[] = [];
  let hasFoundHeading = false;

  for (const line of cleaned) {
    const trimmed = line.trim();
    if (trimmed && CHAPTER_HEADING_REGEX.test(trimmed)) {
      if (!hasFoundHeading) {
        hasFoundHeading = true;
        // Ignore short preamble metadata if headings exist, or keep if substantial
        if (preambleLines.filter(Boolean).length > 12) {
          const preTitle = "Mở đầu";
          const preParagraphs = stripDuplicateChapterTitle(
            preTitle,
            splitParagraphs(preambleLines)
          );
          if (preParagraphs.length > 0) {
            chapters.push({
              index: chapters.length + 1,
              title: preTitle,
              paragraphs: preParagraphs,
              wordCount: countWords(preParagraphs),
            });
          }
        }
        preambleLines = [];
      } else {
        const chapterTitle = currentTitle || `Chương ${chapters.length + 1}`;
        const paragraphs = stripDuplicateChapterTitle(
          chapterTitle,
          splitParagraphs(currentLines)
        );
        if (paragraphs.length > 0) {
          chapters.push({
            index: chapters.length + 1,
            title: chapterTitle,
            paragraphs,
            wordCount: countWords(paragraphs),
          });
        }
      }
      currentTitle = trimmed;
      currentLines = [];
    } else if (!hasFoundHeading) {
      preambleLines.push(trimmed);
    } else {
      currentLines.push(trimmed);
    }
  }

  if (hasFoundHeading) {
    const chapterTitle = currentTitle || `Chương ${chapters.length + 1}`;
    const paragraphs = stripDuplicateChapterTitle(
      chapterTitle,
      splitParagraphs(currentLines)
    );
    if (paragraphs.length > 0) {
      chapters.push({
        index: chapters.length + 1,
        title: chapterTitle,
        paragraphs,
        wordCount: countWords(paragraphs),
      });
    }
  } else {
    const fallbackChapterTitle = "Chương 1";
    const allParagraphs = stripDuplicateChapterTitle(
      fallbackChapterTitle,
      splitParagraphs(preambleLines)
    );
    if (allParagraphs.length > 0) {
      chapters.push({
        index: 1,
        title: fallbackChapterTitle,
        paragraphs: allParagraphs,
        wordCount: countWords(allParagraphs),
      });
    }
  }

  const cleanBaseName = fallbackTitle.replace(/\.(txt|epub|json)$/i, "").trim();

  return {
    suggestedTitle: cleanBaseName || "Truyện mới nhập",
    chapters,
    removedSpamLines: removedCount,
    sourceType: "txt",
  };
}

function decodeNumericCodePoint(rawCode: number, fallback: string): string {
  if (
    !Number.isInteger(rawCode) ||
    rawCode < 0 ||
    rawCode > 0x10ffff ||
    (rawCode >= 0xd800 && rawCode <= 0xdfff)
  ) {
    return fallback;
  }
  return String.fromCodePoint(rawCode);
}

function decodeXmlEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (match, num) =>
      decodeNumericCodePoint(Number(num), match)
    )
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) =>
      decodeNumericCodePoint(parseInt(hex, 16), match)
    );
}

function extractTagText(xml: string, tagName: string): string | undefined {
  const regex = new RegExp(
    `<(?:[a-z0-9_-]+:)?${tagName}[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${tagName}>`,
    "i"
  );
  const match = xml.match(regex);
  if (!match) return undefined;
  return decodeXmlEntities(match[1].replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

interface ParsedHtmlPage {
  headingTitle?: string;
  headTitle?: string;
  lines: string[];
  bodyHtml: string;
}

function cleanHeadingForMatch(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .toLowerCase()
    .replace(/^[\s:：\-–—·•.,;!?()[\]{}«»"'“”‘’*#~_=]+/, "")
    .replace(/[\s:：\-–—·•.,;!?()[\]{}«»"'“”‘’*#~_=]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function collapseWhitespace(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return "";
  if (!/[^\S ]| {2,}/.test(trimmed)) return trimmed;
  return trimmed.replace(/\s+/g, " ");
}

function htmlToLines(html: string): ParsedHtmlPage {
  const headTitleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const headTitle = headTitleMatch
    ? decodeXmlEntities(headTitleMatch[1].replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim()
    : undefined;

  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const rawBodyHtml = bodyMatch ? bodyMatch[1] : html;

  const bodyHtml = rawBodyHtml
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");

  const headings: string[] = [];
  const headingRegex = /<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let headingMatch: RegExpExecArray | null;
  while ((headingMatch = headingRegex.exec(bodyHtml)) !== null && headings.length < 2) {
    const text = decodeXmlEntities(headingMatch[2].replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (text) {
      headings.push(text);
    }
  }

  let headingTitle: string | undefined = headings[0];
  if (
    headingTitle &&
    headings[1] &&
    BARE_CHAPTER_LABEL_REGEX.test(headingTitle) &&
    headings[1].length <= 120 &&
    !CHAPTER_HEADING_REGEX.test(headings[1])
  ) {
    headingTitle = `${headingTitle.replace(/[\s:：\-–—·]+$/, "")}: ${headings[1]}`;
  }

  const withBreaks = bodyHtml
    .replace(/<(?:br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|li|blockquote|section|article|tr)>/gi, "\n");

  const plainText = decodeXmlEntities(withBreaks.replace(/<[^>]+>/g, ""));
  const lines: string[] = [];
  for (const rawLine of plainText.split("\n")) {
    const line = collapseWhitespace(rawLine);
    if (line) lines.push(line);
  }

  return { headingTitle, headTitle, lines, bodyHtml };
}

function getFileStem(hrefOrPath: string): string {
  const clean = decodeURIComponent(hrefOrPath.split("#")[0].trim());
  const base = clean.includes("/") ? clean.slice(clean.lastIndexOf("/") + 1) : clean;
  return base.replace(/\.(x?html?|htm)$/i, "");
}

function normalizeTokenName(name: string): string {
  return stripVietnameseDiacritics(name)
    .toLowerCase()
    .replace(/[\s_.]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isExcludedFilenameOrId(hrefOrPath: string, itemId = ""): boolean {
  const stem = normalizeTokenName(getFileStem(hrefOrPath));
  if (stem && EXPLICIT_CHAPTER_STEM_REGEX.test(stem)) {
    return false;
  }
  if (stem && EXCLUDED_FILENAME_TOKEN_REGEX.test(stem)) {
    return true;
  }

  const idNorm = normalizeTokenName(itemId);
  if (
    idNorm &&
    !EXPLICIT_CHAPTER_STEM_REGEX.test(idNorm) &&
    EXCLUDED_FILENAME_TOKEN_REGEX.test(idNorm)
  ) {
    return true;
  }

  return false;
}

function setTocLabelIfBetter(
  map: Map<string, string>,
  resolvedPath: string,
  label: string
): void {
  const cleanLabel = label.replace(/\s+/g, " ").trim();
  if (!cleanLabel) return;
  const key = resolvedPath.toLowerCase();
  const existing = map.get(key);
  if (!existing) {
    map.set(key, cleanLabel);
    return;
  }
  // Prefer a chapter heading label with subtitle over a bare/generic label
  if (
    !CHAPTER_HEADING_REGEX.test(existing) &&
    CHAPTER_HEADING_REGEX.test(cleanLabel)
  ) {
    map.set(key, cleanLabel);
  } else if (
    BARE_CHAPTER_LABEL_REGEX.test(existing) &&
    CHAPTER_HEADING_REGEX.test(cleanLabel) &&
    !BARE_CHAPTER_LABEL_REGEX.test(cleanLabel)
  ) {
    map.set(key, cleanLabel);
  }
}

function parseNavTocLabels(navHtml: string, navDir: string): Map<string, string> {
  const labels = new Map<string, string>();
  const tocNavMatch =
    navHtml.match(
      /<nav\b[^>]*\b(?:epub:)?type=["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i
    ) || navHtml.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/i);
  const scope = tocNavMatch ? tocNavMatch[1] : navHtml;

  const anchorRegex = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(scope)) !== null) {
    const href = match[1].trim();
    if (!href || /^https?:|^mailto:|^#/i.test(href)) continue;
    const label = decodeXmlEntities(match[2].replace(/<[^>]+>/g, " "));
    const resolved = resolveZipPath(navDir, href);
    setTocLabelIfBetter(labels, resolved, label);
  }
  return labels;
}

function parseNcxTocLabels(ncxXml: string, ncxDir: string): Map<string, string> {
  const labels = new Map<string, string>();
  const navPointRegex =
    /<navLabel\b[^>]*>[\s\S]*?<text\b[^>]*>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>(?:(?!<navPoint\b)[\s\S])*?<content\b[^>]*\bsrc=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = navPointRegex.exec(ncxXml)) !== null) {
    const label = decodeXmlEntities(match[1].replace(/<[^>]+>/g, " "));
    const src = match[2].trim();
    if (!src) continue;
    const resolved = resolveZipPath(ncxDir, src);
    setTocLabelIfBetter(labels, resolved, label);
  }
  return labels;
}

function isTocLikeHtml(bodyHtml: string, rawLines: string[]): boolean {
  // 1) Explicit <nav epub:type="toc"> or role="doc-toc"
  if (
    /<nav\b[^>]*\b(?:epub:)?type=["'][^"']*\btoc\b[^"']*["']/i.test(bodyHtml) ||
    /<nav\b[^>]*\brole=["'][^"']*\bdoc-toc\b[^"']*["']/i.test(bodyHtml)
  ) {
    return true;
  }

  // 2) High <a> link density (navigation / table of contents page)
  let linkCount = 0;
  let linkChars = 0;
  if (bodyHtml.includes("<a")) {
    const anchorRegex = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
    let anchorMatch: RegExpExecArray | null;
    while ((anchorMatch = anchorRegex.exec(bodyHtml)) !== null) {
      const text = decodeXmlEntities(anchorMatch[1].replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, "")
        .trim();
      if (text.length > 0) {
        linkCount += 1;
        linkChars += text.length;
      }
    }
  }

  if (linkCount >= 3) {
    const totalBodyChars = rawLines.join("").replace(/\s+/g, "").length;
    if (totalBodyChars > 0 && linkChars / totalBodyChars >= 0.45) {
      return true;
    }
  }
  if (linkCount >= 5 && rawLines.length > 0 && linkCount >= rawLines.length * 0.5) {
    return true;
  }

  // 3) >= 50% of paragraphs look like short chapter/volume list entries without narrative prose
  if (rawLines.length >= 3) {
    let tocEntryCount = 0;
    let hasNarrative = false;
    for (const line of rawLines) {
      if (line.length <= 120 && TOC_ENTRY_LINE_REGEX.test(line)) {
        tocEntryCount += 1;
      } else if (
        !hasNarrative &&
        !isChapterImageMarker(line) &&
        hasAtLeastWords(line, 18)
      ) {
        hasNarrative = true;
      }
    }
    const ratio = tocEntryCount / rawLines.length;
    if (tocEntryCount >= 2 && ratio >= 0.5 && !hasNarrative) {
      return true;
    }
    if (tocEntryCount >= 4 && ratio >= 0.5) {
      return true;
    }
  }

  return false;
}

function isNonChapterEpubPage(params: {
  rawHtml: string;
  parsed: ParsedHtmlPage;
  tocLabel?: string;
  cleanedParagraphs: string[];
  suggestedTitle: string;
  suggestedAuthor?: string;
}): boolean {
  const {
    rawHtml,
    parsed,
    tocLabel,
    cleanedParagraphs,
    suggestedTitle,
    suggestedAuthor,
  } = params;

  // 1) Semantic epub:type on <body> or <nav epub:type="toc">
  if (
    /<body\b[^>]*\b(?:epub:)?type=["'][^"']*\b(?:cover|titlepage|halftitlepage|toc|copyright-page|colophon|dedication|acknowledgm?ents?|preface|foreword|imprint|landmarks|glossary|bibliography|index)\b/i.test(
      rawHtml
    )
  ) {
    return true;
  }

  // 2) TOC / link-list heuristic
  if (isTocLikeHtml(parsed.bodyHtml, parsed.lines)) {
    return true;
  }

  // 3) Non-chapter heading / title / NCX-NAV label match
  const hasExplicitChapterHeading = Boolean(
    (parsed.headingTitle && CHAPTER_HEADING_REGEX.test(parsed.headingTitle)) ||
      (tocLabel && CHAPTER_HEADING_REGEX.test(tocLabel))
  );

  if (!hasExplicitChapterHeading) {
    const headingCandidates = [
      parsed.headingTitle,
      tocLabel,
      !parsed.headingTitle ? parsed.headTitle : undefined,
      cleanedParagraphs[0] && cleanedParagraphs[0].length <= 60
        ? cleanedParagraphs[0]
        : undefined,
    ].filter((value): value is string => Boolean(value));

    for (const candidate of headingCandidates) {
      const cleanedHeading = cleanHeadingForMatch(candidate);
      if (cleanedHeading && NON_CHAPTER_HEADING_REGEX.test(cleanedHeading)) {
        return true;
      }
    }
  }

  // 4) Metadata-only page (Tác giả:, Thể loại:, Nguồn:, Ebook:, Convert:, Dịch giả:, ...)
  let metadataLineCount = 0;
  for (const line of parsed.lines) {
    if (METADATA_LINE_REGEX.test(line)) metadataLineCount += 1;
  }

  if (metadataLineCount > 0) {
    const normBookTitle = normalizeTitleForCompare(suggestedTitle);
    const normAuthor = suggestedAuthor
      ? normalizeTitleForCompare(suggestedAuthor)
      : "";
    const nonMetadataLines: string[] = [];

    for (const line of parsed.lines) {
      if (METADATA_LINE_REGEX.test(line)) continue;
      const normLine = normalizeTitleForCompare(line);
      if (
        normLine &&
        (normLine === normBookTitle || (normAuthor && normLine === normAuthor))
      ) {
        continue;
      }
      if (SPAM_PATTERNS.some((pattern) => pattern.test(line))) {
        continue;
      }
      nonMetadataLines.push(line);
    }

    const proseWords = countWords(nonMetadataLines);
    if (
      metadataLineCount >= 2 &&
      (proseWords < 40 || metadataLineCount >= parsed.lines.length * 0.45)
    ) {
      return true;
    }
    if (proseWords < MIN_EPUB_CHAPTER_WORDS) {
      return true;
    }
  }

  // 5) Standalone volume / part divider page (e.g. "Quyển 1: Khởi Nguyên")
  if (!hasExplicitChapterHeading) {
    const primaryLabel =
      parsed.headingTitle || tocLabel || cleanedParagraphs[0] || "";
    if (
      primaryLabel &&
      VOLUME_DIVIDER_REGEX.test(primaryLabel) &&
      !CHAPTER_HEADING_REGEX.test(primaryLabel)
    ) {
      const remainder = stripDuplicateChapterTitle(primaryLabel, cleanedParagraphs);
      if (countWords(remainder) < 40) {
        return true;
      }
    }
  }

  return false;
}

function resolveEpubChapterTitle(params: {
  chapterIndex: number;
  headingTitle?: string;
  headTitle?: string;
  tocLabel?: string;
  firstParagraph?: string;
  suggestedTitle: string;
}): string {
  const {
    chapterIndex,
    headingTitle,
    headTitle,
    tocLabel,
    firstParagraph,
    suggestedTitle,
  } = params;
  const normBookTitle = normalizeTitleForCompare(suggestedTitle);

  const isUsable = (candidate?: string): candidate is string => {
    if (!candidate) return false;
    const trimmed = candidate.trim();
    if (!trimmed || trimmed.length > 140) return false;
    const norm = normalizeTitleForCompare(trimmed);
    if (!norm || norm === normBookTitle) return false;
    if (
      !CHAPTER_HEADING_REGEX.test(trimmed) &&
      NON_CHAPTER_HEADING_REGEX.test(cleanHeadingForMatch(trimmed))
    ) {
      return false;
    }
    return true;
  };

  const candidates = [
    headingTitle,
    tocLabel,
    firstParagraph && CHAPTER_HEADING_REGEX.test(firstParagraph)
      ? firstParagraph
      : undefined,
    headTitle,
  ].filter(isUsable);

  // Prefer a full descriptive chapter heading (with both chapter number and subtitle)
  const descriptiveChapterHeading = candidates.find(
    (c) => CHAPTER_HEADING_REGEX.test(c) && !BARE_CHAPTER_LABEL_REGEX.test(c)
  );
  if (descriptiveChapterHeading) {
    return descriptiveChapterHeading.trim();
  }

  if (candidates.length > 0) {
    return candidates[0].trim();
  }

  return `Chương ${chapterIndex}`;
}

function resolveZipPath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split("#")[0].trim());
  if (!baseDir) return cleanHref.replace(/^\/+/, "");

  const parts = `${baseDir}/${cleanHref}`.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join("/");
}

function inferImageMimeType(path: string, declaredMediaType?: string): string {
  if (declaredMediaType && declaredMediaType.toLowerCase().startsWith("image/")) {
    return declaredMediaType.toLowerCase();
  }
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "image/jpeg";
}

function isImagePathOrType(href: string, mediaType?: string): boolean {
  if (mediaType && mediaType.toLowerCase().startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|gif|svg)$/i.test(href);
}

function findZipFileCaseInsensitive(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const direct = zip.file(targetPath);
  if (direct && !direct.dir) return direct;
  const lowerTarget = targetPath.toLowerCase();
  const matchedKey = Object.keys(zip.files).find(
    (k) => !zip.files[k].dir && k.toLowerCase() === lowerTarget
  );
  return matchedKey ? zip.files[matchedKey] : null;
}

function parseTagAttributes(attrs: string): Record<string, string> {
  const map: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrs)) !== null) {
    map[match[1].toLowerCase()] = decodeXmlEntities(match[2] ?? match[3] ?? "");
  }
  return map;
}

function findEnclosingHeadLayout(
  html: string,
  pos: number
): ChapterHeadLayout | undefined {
  const before = html.slice(0, pos);
  const headOpenRegex =
    /<div\b[^>]*\bclass=["']([^"']*\bhead\b[^"']*)["'][^>]*>/gi;
  let lastMatch: RegExpExecArray | null = null;
  let match: RegExpExecArray | null;
  while ((match = headOpenRegex.exec(before)) !== null) {
    lastMatch = match;
  }
  if (!lastMatch) return undefined;

  let depth = 0;
  const divRegex = /<\/?div\b[^>]*>/gi;
  const segment = html.slice(lastMatch.index + lastMatch[0].length, pos);
  let divMatch: RegExpExecArray | null;
  while ((divMatch = divRegex.exec(segment)) !== null) {
    if (/^<\//.test(divMatch[0])) depth -= 1;
    else depth += 1;
    if (depth < 0) return undefined;
  }
  const layoutMatch = lastMatch[1].toLowerCase().match(/\b(high|left|middle|right|low)\b/);
  return layoutMatch ? (layoutMatch[1] as ChapterHeadLayout) : undefined;
}

/**
 * Replaces <img>/<svg image> tags in an EPUB chapter with lightweight
 * `[[img:role:key]]` marker lines and stores each unique image once at the
 * novel level (shared across all chapters instead of duplicated per chapter).
 */
async function injectImageMarkersIntoHtml(params: {
  html: string;
  htmlPath: string;
  zip: JSZip;
  images: Record<string, string>;
  cache: Map<string, string | null>;
}): Promise<string> {
  const { html, htmlPath, zip, images, cache } = params;
  const tagRegex = /<(img|image)\b([^>]*?)\/?>/gi;
  const tokens: Array<{
    start: number;
    end: number;
    attrs: Record<string, string>;
  }> = [];
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(html)) !== null) {
    tokens.push({
      start: match.index,
      end: match.index + match[0].length,
      attrs: parseTagAttributes(match[2]),
    });
  }
  if (tokens.length === 0) return html;

  const htmlDir = htmlPath.includes("/")
    ? htmlPath.slice(0, htmlPath.lastIndexOf("/"))
    : "";

  const resolvedTokens = await Promise.all(
    tokens.map(async (token) => {
      const headLayout = findEnclosingHeadLayout(html, token.start);
      const rawSrc = (
        token.attrs.src ??
        token.attrs["xlink:href"] ??
        token.attrs.href ??
        ""
      ).trim();
      if (!rawSrc || /^(?:https?:)?\/\//i.test(rawSrc)) {
        return { ...token, marker: "" };
      }
      if (/^data:image\//i.test(rawSrc)) {
        const key = `inline-${htmlPath.toLowerCase()}-${token.start}`;
        images[key] = rawSrc;
        const role = resolveChapterImageRole(token.attrs.class ?? "", "");
        return {
          ...token,
          marker: makeChapterImageMarker(role, key, token.attrs.alt, headLayout),
        };
      }

      const cleanSrc = rawSrc.split("#")[0].split("?")[0];
      const resolved = resolveZipPath(htmlDir, cleanSrc);
      const key = resolved.toLowerCase();
      let dataUrl = cache.get(key);
      if (dataUrl === undefined) {
        const entry = findZipFileCaseInsensitive(zip, resolved);
        if (entry) {
          try {
            const mime = inferImageMimeType(resolved);
            const base64 = await entry.async("base64");
            dataUrl = base64 ? `data:${mime};base64,${base64}` : null;
          } catch {
            dataUrl = null;
          }
        } else {
          dataUrl = null;
        }
        cache.set(key, dataUrl);
      }
      if (!dataUrl) {
        return { ...token, marker: "" };
      }
      images[key] = dataUrl;
      const role = resolveChapterImageRole(token.attrs.class ?? "", resolved);
      return {
        ...token,
        marker: makeChapterImageMarker(role, key, token.attrs.alt, headLayout),
      };
    })
  );

  let out = "";
  let cursor = 0;
  for (const token of resolvedTokens) {
    out += html.slice(cursor, token.start);
    if (token.marker) {
      out += `\n${token.marker}\n`;
    }
    cursor = token.end;
  }
  out += html.slice(cursor);
  return out;
}

async function extractImageFromCoverHtml(
  zip: JSZip,
  htmlPath: string
): Promise<{ entry: JSZip.JSZipObject; path: string } | null> {
  const htmlEntry = findZipFileCaseInsensitive(zip, htmlPath);
  if (!htmlEntry) return null;
  const html = await htmlEntry.async("string");
  const imgMatch =
    html.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i) ||
    html.match(/<image\b[^>]*\b(?:xlink:)?href=["']([^"']+)["']/i);
  if (!imgMatch) return null;

  const htmlDir = htmlPath.includes("/")
    ? htmlPath.slice(0, htmlPath.lastIndexOf("/"))
    : "";
  const resolvedImgPath = resolveZipPath(htmlDir, imgMatch[1]);
  const entry = findZipFileCaseInsensitive(zip, resolvedImgPath);
  if (!entry) return null;
  return { entry, path: resolvedImgPath };
}

export async function parseEpubBuffer(
  buffer: ArrayBuffer,
  fallbackTitle = "Truyện EPUB"
): Promise<ParsedImportResult> {
  const zip = await JSZip.loadAsync(buffer);
  let opfPath: string | null = null;

  const containerFile = zip.file("META-INF/container.xml");
  if (containerFile) {
    const containerXml = await containerFile.async("string");
    const rootfileMatch = containerXml.match(/full-path=["']([^"']+)["']/i);
    if (rootfileMatch) {
      opfPath = rootfileMatch[1];
    }
  }

  if (!opfPath) {
    const opfEntry = Object.keys(zip.files).find((name) =>
      name.toLowerCase().endsWith(".opf")
    );
    opfPath = opfEntry ?? null;
  }

  let suggestedTitle = fallbackTitle.replace(/\.epub$/i, "").trim() || "Truyện EPUB";
  let suggestedAuthor: string | undefined;
  let suggestedDescription: string | undefined;
  let suggestedCoverUrl: string | undefined;
  interface SpineCandidate {
    id: string;
    href: string;
    path: string;
    properties: string;
  }

  const orderedSpineItems: SpineCandidate[] = [];
  const excludedPaths = new Set<string>();
  const tocLabelByPath = new Map<string, string>();

  interface ManifestItem {
    id: string;
    href: string;
    mediaType: string;
    properties: string;
  }

  let coverCandidate: { entry: JSZip.JSZipObject; path: string; mediaType?: string } | null = null;

  if (opfPath && zip.file(opfPath)) {
    const opfXml = await zip.file(opfPath)!.async("string");
    const opfDir = opfPath.includes("/")
      ? opfPath.slice(0, opfPath.lastIndexOf("/"))
      : "";

    const titleFromOpf = extractTagText(opfXml, "title");
    const authorFromOpf = extractTagText(opfXml, "creator");
    const descFromOpf = extractTagText(opfXml, "description");

    if (titleFromOpf) suggestedTitle = titleFromOpf;
    if (authorFromOpf) suggestedAuthor = authorFromOpf;
    if (descFromOpf) suggestedDescription = descFromOpf;

    const manifest = new Map<string, ManifestItem>();
    const itemRegex = /<item\b([^>]+)\/?>/gi;
    let itemMatch: RegExpExecArray | null;
    while ((itemMatch = itemRegex.exec(opfXml)) !== null) {
      const attrs = itemMatch[1];
      const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
      const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
      const typeMatch = attrs.match(/\bmedia-type=["']([^"']+)["']/i);
      const propMatch = attrs.match(/\bproperties=["']([^"']+)["']/i);
      if (idMatch && hrefMatch) {
        manifest.set(idMatch[1], {
          id: idMatch[1],
          href: hrefMatch[1],
          mediaType: typeMatch?.[1] ?? "",
          properties: propMatch?.[1] ?? "",
        });
      }
    }

    // Parse EPUB 3 NAV & EPUB 2 NCX for clean chapter labels and exclude nav docs
    const spineTocIdMatch = opfXml.match(/<spine\b[^>]*\btoc=["']([^"']+)["']/i);
    const spineTocId = spineTocIdMatch?.[1];
    let ncxPath: string | null = null;

    for (const item of manifest.values()) {
      const resolved = resolveZipPath(opfDir, item.href);
      if (/\bnav\b/i.test(item.properties)) {
        excludedPaths.add(resolved.toLowerCase());
        const navEntry = findZipFileCaseInsensitive(zip, resolved);
        if (navEntry) {
          const navHtml = await navEntry.async("string");
          const navDir = resolved.includes("/")
            ? resolved.slice(0, resolved.lastIndexOf("/"))
            : "";
          for (const [k, v] of parseNavTocLabels(navHtml, navDir)) {
            setTocLabelIfBetter(tocLabelByPath, k, v);
          }
        }
      }
      if (
        !ncxPath &&
        (item.id === spineTocId ||
          item.mediaType.toLowerCase() === "application/x-dtbncx+xml" ||
          item.href.toLowerCase().endsWith(".ncx"))
      ) {
        ncxPath = resolved;
      }
    }

    if (ncxPath) {
      excludedPaths.add(ncxPath.toLowerCase());
      const ncxEntry = findZipFileCaseInsensitive(zip, ncxPath);
      if (ncxEntry) {
        const ncxXml = await ncxEntry.async("string");
        const ncxDir = ncxPath.includes("/")
          ? ncxPath.slice(0, ncxPath.lastIndexOf("/"))
          : "";
        for (const [k, v] of parseNcxTocLabels(ncxXml, ncxDir)) {
          setTocLabelIfBetter(tocLabelByPath, k, v);
        }
      }
    }

    // Parse OPF <guide> references to exclude frontmatter/backmatter & locate cover
    let coverGuidePath: string | null = null;
    const guideRefRegex = /<reference\b([^>]+)\/?>/gi;
    let guideRefMatch: RegExpExecArray | null;
    while ((guideRefMatch = guideRefRegex.exec(opfXml)) !== null) {
      const attrs = guideRefMatch[1];
      const typeMatch = attrs.match(/\btype=["']([^"']+)["']/i);
      const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
      if (!typeMatch || !hrefMatch) continue;
      const guideType = typeMatch[1].trim().toLowerCase();
      const resolved = resolveZipPath(opfDir, hrefMatch[1]);
      if (EXCLUDED_GUIDE_TYPES.has(guideType)) {
        excludedPaths.add(resolved.toLowerCase());
      }
      if (guideType === "cover" && !coverGuidePath) {
        coverGuidePath = resolved;
      }
    }

    // 1) EPUB 3: properties="cover-image"
    for (const item of manifest.values()) {
      if (/\bcover-image\b/i.test(item.properties)) {
        const resolved = resolveZipPath(opfDir, item.href);
        const entry = findZipFileCaseInsensitive(zip, resolved);
        if (entry) {
          coverCandidate = { entry, path: resolved, mediaType: item.mediaType };
          break;
        }
      }
    }

    // 2) EPUB 2: <meta name="cover" content="cover-id" />
    if (!coverCandidate) {
      const metaTagRegex = /<meta\b([^>]+)\/?>/gi;
      let metaMatch: RegExpExecArray | null;
      while ((metaMatch = metaTagRegex.exec(opfXml)) !== null) {
        const attrs = metaMatch[1];
        const nameMatch = attrs.match(/\bname=["']cover["']/i);
        const contentMatch = attrs.match(/\bcontent=["']([^"']+)["']/i);
        if (nameMatch && contentMatch) {
          const coverIdOrHref = contentMatch[1].trim();
          const item = manifest.get(coverIdOrHref);
          if (item) {
            const resolved = resolveZipPath(opfDir, item.href);
            if (isImagePathOrType(item.href, item.mediaType)) {
              const entry = findZipFileCaseInsensitive(zip, resolved);
              if (entry) {
                coverCandidate = { entry, path: resolved, mediaType: item.mediaType };
                break;
              }
            } else {
              const fromHtml = await extractImageFromCoverHtml(zip, resolved);
              if (fromHtml) {
                coverCandidate = fromHtml;
                break;
              }
            }
          } else {
            const resolved = resolveZipPath(opfDir, coverIdOrHref);
            const entry = findZipFileCaseInsensitive(zip, resolved);
            if (entry && isImagePathOrType(resolved)) {
              coverCandidate = { entry, path: resolved };
              break;
            }
          }
        }
      }
    }

    // 3) Manifest image item whose id or href mentions cover/bia
    if (!coverCandidate) {
      for (const item of manifest.values()) {
        if (
          isImagePathOrType(item.href, item.mediaType) &&
          /(?:^|[/_-])(cover|bia)(?:[._-]|$)/i.test(`${item.id} ${item.href}`)
        ) {
          const resolved = resolveZipPath(opfDir, item.href);
          const entry = findZipFileCaseInsensitive(zip, resolved);
          if (entry) {
            coverCandidate = { entry, path: resolved, mediaType: item.mediaType };
            break;
          }
        }
      }
    }

    // 4) Guide <reference type="cover" href="...xhtml" />
    if (!coverCandidate && coverGuidePath) {
      const fromHtml = await extractImageFromCoverHtml(zip, coverGuidePath);
      if (fromHtml) {
        coverCandidate = fromHtml;
      }
    }

    const itemrefRegex = /<itemref\b([^>]+)\/?>/gi;
    let refMatch: RegExpExecArray | null;
    while ((refMatch = itemrefRegex.exec(opfXml)) !== null) {
      const idrefMatch = refMatch[1].match(/\bidref=["']([^"']+)["']/i);
      if (!idrefMatch) continue;
      const item = manifest.get(idrefMatch[1]);
      if (!item) continue;
      if (
        item.mediaType.toLowerCase().includes("html") ||
        /\.(x?html?|htm)$/i.test(item.href)
      ) {
        orderedSpineItems.push({
          id: item.id,
          href: item.href,
          path: resolveZipPath(opfDir, item.href),
          properties: item.properties,
        });
      }
    }

    // 5) Check first spine page (often cover.xhtml / titlepage.xhtml) if still no cover
    if (!coverCandidate && orderedSpineItems.length > 0) {
      const firstPath = orderedSpineItems[0].path;
      if (/cover|title|bia/i.test(firstPath)) {
        const fromHtml = await extractImageFromCoverHtml(zip, firstPath);
        if (fromHtml) {
          coverCandidate = fromHtml;
        }
      }
    }
  }

  // 6) Fallback scan of ZIP image entries
  if (!coverCandidate) {
    const allImageKeys = Object.keys(zip.files)
      .filter((name) => !zip.files[name].dir && /\.(jpe?g|png|webp|gif)$/i.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const preferredKey =
      allImageKeys.find((name) => /cover|bia/i.test(name)) ??
      (allImageKeys.length === 1 ? allImageKeys[0] : undefined);

    if (preferredKey) {
      coverCandidate = { entry: zip.files[preferredKey], path: preferredKey };
    }
  }

  if (coverCandidate) {
    try {
      const mime = inferImageMimeType(coverCandidate.path, coverCandidate.mediaType);
      const base64 = await coverCandidate.entry.async("base64");
      if (base64) {
        suggestedCoverUrl = `data:${mime};base64,${base64}`;
      }
    } catch {
      // Non-fatal: fall back to generated cover if image entry is corrupt
    }
  }

  if (orderedSpineItems.length === 0) {
    const fallbackEntries = Object.keys(zip.files)
      .filter(
        (name) =>
          !zip.files[name].dir &&
          /\.(x?html?|htm)$/i.test(name) &&
          !isExcludedFilenameOrId(name)
      )
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    for (const path of fallbackEntries) {
      orderedSpineItems.push({ id: "", href: path, path, properties: "" });
    }
  }

  const chapters: ParsedChapterInput[] = [];
  let totalRemovedSpam = 0;
  const novelImages: Record<string, string> = {};
  const imageDataCache = new Map<string, string | null>();

  for (const spineItem of orderedSpineItems) {
    const lowerPath = spineItem.path.toLowerCase();
    if (excludedPaths.has(lowerPath)) continue;
    if (/\bnav\b/i.test(spineItem.properties)) continue;
    if (isExcludedFilenameOrId(spineItem.href, spineItem.id)) continue;

    const entry = findZipFileCaseInsensitive(zip, spineItem.path);
    if (!entry) continue;

    const html = await entry.async("string");
    const htmlWithImages = await injectImageMarkersIntoHtml({
      html,
      htmlPath: spineItem.path,
      zip,
      images: novelImages,
      cache: imageDataCache,
    });
    const parsed = htmlToLines(htmlWithImages);
    const { cleaned, removedCount } = stripSpamLines(parsed.lines);
    const rawParagraphs = splitParagraphs(cleaned);
    const textParagraphs = rawParagraphs.filter(
      (paragraph) => !isChapterImageMarker(paragraph)
    );
    const tocLabel = tocLabelByPath.get(lowerPath);

    if (
      isNonChapterEpubPage({
        rawHtml: html,
        parsed: { ...parsed, lines: parsed.lines.filter((l) => !isChapterImageMarker(l)) },
        tocLabel,
        cleanedParagraphs: textParagraphs,
        suggestedTitle,
        suggestedAuthor,
      })
    ) {
      continue;
    }

    const chapterIndex = chapters.length + 1;
    const resolvedTitle = resolveEpubChapterTitle({
      chapterIndex,
      headingTitle: parsed.headingTitle,
      headTitle: parsed.headTitle,
      tocLabel,
      firstParagraph: textParagraphs[0],
      suggestedTitle,
    });

    const paragraphs = stripDuplicateChapterTitle(resolvedTitle, rawParagraphs);
    const textOnlyParagraphs = paragraphs.filter(
      (paragraph) => !isChapterImageMarker(paragraph)
    );
    const wordCount = countWords(paragraphs);
    if (textOnlyParagraphs.length === 0 || wordCount < MIN_EPUB_CHAPTER_WORDS) {
      continue;
    }

    totalRemovedSpam += removedCount;
    chapters.push({
      index: chapterIndex,
      title: resolvedTitle,
      paragraphs,
      wordCount,
    });
  }

  const usedImageKeys = new Set<string>();
  for (const chapter of chapters) {
    for (const paragraph of chapter.paragraphs) {
      const marker = parseChapterImageMarker(paragraph);
      if (marker) {
        usedImageKeys.add(marker.key);
      }
    }
  }
  const prunedImages: Record<string, string> = {};
  for (const key of usedImageKeys) {
    const dataUrl = novelImages[key];
    if (dataUrl) {
      prunedImages[key] = dataUrl;
    }
  }

  return {
    suggestedTitle,
    suggestedAuthor,
    suggestedDescription,
    suggestedCoverUrl,
    ...(Object.keys(prunedImages).length > 0 ? { images: prunedImages } : {}),
    chapters,
    removedSpamLines: totalRemovedSpam,
    sourceType: "epub",
  };
}

export async function parseImportedFile(
  file: File
): Promise<ParsedImportResult | BackupPayload> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith(".json")) {
    const raw = await file.text();
    const parsed = JSON.parse(raw) as unknown;

    if (
      parsed &&
      typeof parsed === "object" &&
      "version" in parsed &&
      (parsed as BackupPayload).version === 1 &&
      "novels" in parsed
    ) {
      const backup = parsed as BackupPayload;
      if (Array.isArray(backup.chapters)) {
        return {
          ...backup,
          chapters: backup.chapters.map((ch) => {
            const cleanedParagraphs = stripDuplicateChapterTitle(
              ch.title,
              Array.isArray(ch.paragraphs) ? ch.paragraphs : []
            );
            return {
              ...ch,
              paragraphs: cleanedParagraphs,
              wordCount: countWords(cleanedParagraphs),
            };
          }),
        };
      }
      return backup;
    }

    if (
      parsed &&
      typeof parsed === "object" &&
      "chapters" in parsed &&
      Array.isArray((parsed as { chapters: unknown[] }).chapters)
    ) {
      const obj = parsed as {
        title?: string;
        author?: string;
        description?: string;
        chapters: Array<{
          title?: string;
          paragraphs?: string[];
          content?: string;
        }>;
      };

      let removedSpamLines = 0;
      const chapters: ParsedChapterInput[] = [];
      for (let idx = 0; idx < obj.chapters.length; idx += 1) {
        const ch = obj.chapters[idx];
        const rawLines = Array.isArray(ch.paragraphs)
          ? ch.paragraphs
          : typeof ch.content === "string"
            ? ch.content.split(/\r?\n/)
            : [];
        const { cleaned, removedCount } = stripSpamLines(rawLines);
        removedSpamLines += removedCount;
        const chapterTitle = ch.title?.trim() || `Chương ${chapters.length + 1}`;
        const paragraphs = stripDuplicateChapterTitle(
          chapterTitle,
          splitParagraphs(cleaned)
        );
        if (paragraphs.length === 0) continue;
        chapters.push({
          index: chapters.length + 1,
          title: chapterTitle,
          paragraphs,
          wordCount: countWords(paragraphs),
        });
      }

      return {
        suggestedTitle:
          obj.title?.trim() || file.name.replace(/\.json$/i, "") || "Truyện JSON",
        suggestedAuthor: obj.author?.trim(),
        suggestedDescription: obj.description?.trim(),
        chapters,
        removedSpamLines,
        sourceType: "json",
      };
    }

    throw new Error("File JSON không phải định dạng sao lưu hoặc truyện hợp lệ.");
  }

  if (lowerName.endsWith(".epub")) {
    const buffer = await file.arrayBuffer();
    return parseEpubBuffer(buffer, file.name);
  }

  const text = await file.text();
  return parseTxtToChapters(text, file.name);
}
