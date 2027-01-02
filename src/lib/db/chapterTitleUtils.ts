import { isChapterImageMarker } from "@/lib/reading/chapterImages";
import { countWordsFast, isWasmLoaded, stripDiacriticsFast } from "@/lib/wasm/macthanhWasm";

export const SPAM_PATTERNS: RegExp[] = [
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

export const SPAM_PATTERN = new RegExp(
  SPAM_PATTERNS.map((pattern) => `(?:${pattern.source})`).join("|"),
  "i"
);

export const CHAPTER_HEADING_REGEX =
  /^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+(?:\s*[:：.\-–—·]\s*.*)?$/i;

export const BARE_CHAPTER_LABEL_REGEX =
  /^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*$/i;

export const DIALOGUE_QUOTE_START_REGEX = /^[“"«'「『]/;

export const VOLUME_DIVIDER_REGEX =
  /^(?:quyển|tập|phần|bộ|volume|vol\.?|book|part)\s*(?:thứ\s*)?(?:\d+|[IVXLCDM]+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)(?:\s*[:：.\-–—·]\s*.*)?$/i;

export const TOC_ENTRY_LINE_REGEX =
  /^(?:(?:quyển|tập|phần|bộ)\s*(?:thứ\s*)?(?:\d+|[IVXLCDM]+)|(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+)(?:\s*[:：.\-–—·]|\s|$)/i;

export const METADATA_LINE_REGEX =
  /^(?:tác\s*giả|thể\s*loại|nguồn|ebook|convert|converter|dịch\s*giả|nhóm\s*dịch|biên\s*tập|trạng\s*thái|tình\s*trạng|số\s*chương|thực\s*hiện|tên\s*truyện|tác\s*phẩm|bản\s*quyền|nhà\s*xuất\s*bản|nxb|ngày\s*(?:tạo|cập\s*nhật|đăng)|editor|beta|uploader|poster|copyright|author|genre|source|status|publisher|translator|title)\s*[:：\-–—]/i;

export const NON_CHAPTER_HEADING_REGEX =
  /^(?:mục\s*lục|table\s*of\s*contents|contents|bìa(?:\s*sách|\s*truyện)?|trang\s*bìa|cover(?:\s*page)?|title\s*page|thông\s*tin(?:\s*(?:truyện|sách|ebook|tác\s*phẩm))?|book\s*info(?:rmation)?|giới\s*thiệu(?:\s*(?:truyện|sách|tác\s*phẩm|tác\s*giả))?|văn\s*án|tóm\s*tắt(?:\s*(?:truyện|nội\s*dung))?|synopsis|summary|lời\s*(?:mở\s*đầu|nói\s*đầu|tựa|tác\s*giả|dịch\s*giả|người\s*dịch|kết|cảm\s*ơn)|bản\s*quyền|copyright(?:\s*(?:page|notice))?|colophon|credits?|cảm\s*ơn|acknowledgm?ents?|dedication|preface|foreword|introduction|about(?:\s*(?:the\s*)?(?:book|author))?|ghi\s*chú|chú\s*thích|lưu\s*ý|hết|kết\s*thúc|toàn\s*văn\s*hoàn|the\s*end)$/i;

export const MIN_EPUB_CHAPTER_WORDS = 25;

export function stripVietnameseDiacritics(text: string): string {
  if (isWasmLoaded()) {
    return stripDiacriticsFast(text);
  }
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

export function normalizeTitleForCompare(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .toLowerCase()
    .replace(/[:：\-–—·•.,;!?()[\]{}«»"'“”‘’/\\|_~*]+/g, " ")
    .replace(/\b0+(\d+)\b/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export interface ChapterTitleParts {
  full: string;
  volumePrefix: string;
  chapterLabel: string;
  volumeAndChapter: string;
  withoutVolume: string;
  subtitle: string;
}

export function parseChapterTitleParts(rawTitle: string): ChapterTitleParts {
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
  const volumeAndChapter = volumePrefix ? `${volumePrefix} ${chapterLabel}` : chapterLabel;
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
function stripDuplicateChapterTitleCore(title: string, paragraphs: string[]): string[] {
  if (paragraphs.length === 0) return [];
  const parts = parseChapterTitleParts(title);
  if (!parts.full) return paragraphs.slice();

  let startIndex = 0;

  const isFullOrPrefixDuplicate = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 200) return false;
    const norm = normalizeTitleForCompare(trimmed);
    if (!norm) return false;

    if (norm === parts.full || (parts.withoutVolume && norm === parts.withoutVolume)) {
      return true;
    }

    if (parts.chapterLabel && (norm === parts.chapterLabel || norm === parts.volumeAndChapter)) {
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
export function stripDuplicateChapterTitle(title: string, paragraphs: string[]): string[] {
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

export function isWhitespaceCode(code: number): boolean {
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

export function countWordsInText(text: string): number {
  if (isWasmLoaded()) {
    return countWordsFast(text);
  }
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

export function hasAtLeastWords(text: string, minWords: number): boolean {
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

export function countWords(paragraphs: string[]): number {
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
