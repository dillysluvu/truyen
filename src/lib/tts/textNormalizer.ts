/**
 * Vietnamese TTS Text Normalizer
 * Cleans web-novel formatting artifacts, homoglyphs, sticky-Shift casing,
 * and punctuation glitches, preserves dialogue quotes and paragraph boundaries
 * for natural audiobook pacing, expands Roman numerals & abbreviations, and
 * prepares clean text for neural TTS engines without altering on-screen text.
 */

const ROMAN_MAP: Record<string, number> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
  C: 100,
};

function romanToInt(roman: string): number | null {
  const upper = roman.toUpperCase();
  if (!/^[IVXLC]+$/.test(upper)) return null;
  let total = 0;
  let prev = 0;
  for (let i = upper.length - 1; i >= 0; i--) {
    const val = ROMAN_MAP[upper[i]];
    if (!val) return null;
    if (val < prev) total -= val;
    else {
      total += val;
      prev = val;
    }
  }
  return total > 0 && total <= 399 ? total : null;
}

const PRESERVED_ACRONYMS = new Set([
  "AI",
  "API",
  "APP",
  "ATM",
  "AV",
  "CEO",
  "CPU",
  "DJ",
  "DNA",
  "DVD",
  "EQ",
  "EXP",
  "FAQ",
  "FBI",
  "FPS",
  "GDP",
  "GM",
  "GMT",
  "GPS",
  "GPU",
  "HCM",
  "HD",
  "HDMI",
  "HP",
  "ID",
  "IQ",
  "IT",
  "KB",
  "KO",
  "KW",
  "LED",
  "LV",
  "MB",
  "MC",
  "MK",
  "MP",
  "MVP",
  "NBA",
  "NFC",
  "NGO",
  "NPC",
  "OK",
  "PC",
  "PDF",
  "PK",
  "RAM",
  "RMB",
  "RNA",
  "ROM",
  "RPG",
  "SIM",
  "SMS",
  "SSD",
  "TV",
  "UK",
  "URL",
  "USA",
  "USB",
  "USD",
  "VIP",
  "VN",
  "VND",
  "WIFI",
  "WWW",
]);

const PRESERVED_BRAND_WORDS = new Set([
  "iPhone",
  "iPad",
  "MacBook",
  "YouTube",
  "TikTok",
  "WiFi",
  "ChatGPT",
  "JavaScript",
  "TypeScript",
  "GitHub",
]);

const HOMOGLYPH_MAP: Record<string, string> = {
  // Lowercase Cyrillic & IPA lookalikes commonly injected by anti-crawl scrapers
  "\u0430": "a", // Cyrillic а
  "\u0435": "e", // Cyrillic е
  "\u043E": "o", // Cyrillic о
  "\u0440": "p", // Cyrillic р
  "\u0441": "c", // Cyrillic с
  "\u0445": "x", // Cyrillic х
  "\u0456": "i", // Cyrillic і
  "\u0443": "y", // Cyrillic у
  "\u0458": "j", // Cyrillic ј
  "\u0455": "s", // Cyrillic ѕ
  "\u0501": "d", // Cyrillic ԁ
  "\u0261": "g", // Latin script g (ɡ)
  // Uppercase Cyrillic lookalikes
  "\u0410": "A", // Cyrillic А
  "\u0412": "B", // Cyrillic В
  "\u0415": "E", // Cyrillic Е
  "\u041A": "K", // Cyrillic К
  "\u041C": "M", // Cyrillic М
  "\u041D": "H", // Cyrillic Н
  "\u041E": "O", // Cyrillic О
  "\u0420": "P", // Cyrillic Р
  "\u0421": "C", // Cyrillic С
  "\u0422": "T", // Cyrillic Т
  "\u0425": "X", // Cyrillic Х
  "\u0406": "I", // Cyrillic І
  "\u0408": "J", // Cyrillic Ј
  "\u0405": "S", // Cyrillic Ѕ
};

const HOMOGLYPH_RE = new RegExp(
  `[${Object.keys(HOMOGLYPH_MAP).join("")}]`,
  "g"
);

/**
 * Replaces Cyrillic/lookalike homoglyph characters with their standard Latin
 * equivalents so TTS engines do not switch scripts or spell out words.
 */
export function sanitizeHomoglyphs(text: string): string {
  return text.replace(HOMOGLYPH_RE, (ch) => HOMOGLYPH_MAP[ch] ?? ch);
}

const VIETNAMESE_VOWEL_CHARS =
  "aàáạảãăằắặẳẵâầấậẩẫeèéẹẻẽêềếệểễiìíịỉĩoòóọỏõôồốộổỗơờớợởỡuùúụủũưừứựửữyỳýỵỷỹ";

const VIETNAMESE_LOWERCASE_VOWELS = new Set(Array.from(VIETNAMESE_VOWEL_CHARS));

const VIETNAMESE_SYLLABLE_RE = new RegExp(
  `^(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdđghklmnpqrstvx])?[${VIETNAMESE_VOWEL_CHARS}]{1,3}(?:ch|ng|nh|[cmnpt])?$`
);

/**
 * Checks whether a lowercase token follows Vietnamese syllable orthography
 * (valid native onset + 1-3 Vietnamese vowels + valid Vietnamese coda).
 */
export function isValidVietnameseSyllable(rawLowered: string): boolean {
  const nfc = rawLowered.normalize("NFC");
  return VIETNAMESE_SYLLABLE_RE.test(nfc);
}

const ALL_CAPS_WORD_RE = /(^|[^\p{L}])(\p{Lu}{2,})(?=$|[^\p{L}])/gu;
const MIXED_CASE_WORD_RE = /(^|[^\p{L}\p{N}])(\p{L}{2,})(?=$|[^\p{L}\p{N}])/gu;
const ROMAN_NUMERAL_WORD_RE = /^[IVXLC]{2,5}$/;

function isAllCapsVietnameseWord(word: string): boolean {
  if (PRESERVED_ACRONYMS.has(word)) return false;
  if (ROMAN_NUMERAL_WORD_RE.test(word)) return false;
  const lowered = word.toLocaleLowerCase("vi-VN");
  return Array.from(lowered).some((ch) =>
    VIETNAMESE_LOWERCASE_VOWELS.has(ch)
  );
}

/**
 * Converts ALL-CAPS Vietnamese words ("LONG", "KHÔNG", "THANH LONG", "PHẠM VI")
 * to lowercase so TTS engines pronounce them as words instead of spelling out
 * each letter (e.g. "lờ o nờ gi"). Preserves common acronyms, initialisms
 * (no vowel), and standalone Roman numerals not adjacent to ALL-CAPS VN words.
 */
function normalizeAllCapsVietnamese(text: string): string {
  const matches = Array.from(text.matchAll(ALL_CAPS_WORD_RE));
  if (matches.length === 0) return text;

  const shouldLowercase = matches.map((m) => isAllCapsVietnameseWord(m[2]));

  // Also lowercase Roman-looking Vietnamese words (e.g. VI, LI, XI) when
  // immediately preceded or followed by another ALL-CAPS Vietnamese word
  // within whitespace/hyphen gaps (e.g. "PHẠM VI", "HÀNH VI", "CHIA LI").
  for (let i = 0; i < matches.length; i++) {
    const word = matches[i][2];
    if (shouldLowercase[i]) continue;
    if (PRESERVED_ACRONYMS.has(word)) continue;
    if (!ROMAN_NUMERAL_WORD_RE.test(word)) continue;

    const lowered = word.toLocaleLowerCase("vi-VN");
    if (!isValidVietnameseSyllable(lowered)) continue;

    const tokenStart = (matches[i].index ?? 0) + matches[i][1].length;
    const tokenEnd = tokenStart + word.length;

    let adjacentAllCapsVn = false;
    if (i > 0 && shouldLowercase[i - 1]) {
      const prevEnd =
        (matches[i - 1].index ?? 0) +
        matches[i - 1][1].length +
        matches[i - 1][2].length;
      const gap = text.slice(prevEnd, tokenStart);
      if (/^[\s-]+$/.test(gap)) {
        adjacentAllCapsVn = true;
      }
    }
    if (!adjacentAllCapsVn && i + 1 < matches.length && shouldLowercase[i + 1]) {
      const nextStart =
        (matches[i + 1].index ?? 0) + matches[i + 1][1].length;
      const gap = text.slice(tokenEnd, nextStart);
      if (/^[\s-]+$/.test(gap)) {
        adjacentAllCapsVn = true;
      }
    }

    if (adjacentAllCapsVn) {
      shouldLowercase[i] = true;
    }
  }

  let out = "";
  let cursor = 0;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const idx = m.index ?? 0;
    const prefix = m[1];
    const word = m[2];
    out += text.slice(cursor, idx);
    out += shouldLowercase[i]
      ? `${prefix}${word.toLocaleLowerCase("vi-VN")}`
      : m[0];
    cursor = idx + m[0].length;
  }
  out += text.slice(cursor);
  return out;
}

/**
 * Normalizes sticky-Shift / erratic mixed-case Vietnamese syllables such as
 * "TRong", "TrOng", "tRONG", "KHông", "NGười" into lowercase while leaving
 * standard Title Case, ALL-CAPS acronyms, and known brands untouched.
 */
function normalizeMixedCaseVietnamese(text: string): string {
  return text.replace(
    MIXED_CASE_WORD_RE,
    (full, prefix: string, word: string) => {
      if (PRESERVED_BRAND_WORDS.has(word)) return full;
      if (PRESERVED_ACRONYMS.has(word.toUpperCase())) return full;

      const lowered = word.toLocaleLowerCase("vi-VN");
      if (word === lowered) return full;

      const uppered = word.toLocaleUpperCase("vi-VN");
      if (word === uppered) return full;

      const titleCased =
        lowered[0].toLocaleUpperCase("vi-VN") + lowered.slice(1);
      if (word === titleCased) return full;

      if (isValidVietnameseSyllable(lowered)) {
        return `${prefix}${lowered}`;
      }
      return full;
    }
  );
}

function normalizeParagraph(rawParagraph: string): string {
  // Normalize Unicode (compose Vietnamese diacritics, unify full-width/CJK
  // compatibility characters) and clean homoglyphs before pronunciation rules.
  let text = sanitizeHomoglyphs(rawParagraph.normalize("NFKC"));

  // Strip zero-width / invisible formatting characters (a common cause of TTS
  // splitting a word into separate letters) and normalize Unicode spaces.
  text = text
    .replace(
      /[\u00AD\u034F\u061C\u115F\u1160\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g,
      ""
    )
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ");

  // Normalize CJK / full-width punctuation that appears in translated web novels
  text = text
    .replace(/[、，]/g, ", ")
    .replace(/。/g, ". ")
    .replace(/！/g, "! ")
    .replace(/？/g, "? ")
    .replace(/：/g, ": ")
    .replace(/；/g, "; ")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/～/g, " ");

  // Strip decorative dividers & markdown wrappers (including single-char emphasis)
  text = text
    .replace(/[*_`~]{2,}/g, " ")
    .replace(/^[=\-*~_#•·♦◆★☆]{3,}$/g, " ")
    .replace(
      /(^|[^\p{L}\p{N}])([*_`~])([^\s*_`~][^*_`~\n]*?[^\s*_`~]|[^\s*_`~])\2(?=$|[^\p{L}\p{N}])/gu,
      "$1$3"
    )
    .replace(/[【】《》〈〉]/g, ", ")
    .replace(/[\[\]()]/g, ", ");

  // Normalize dialogue quotation marks into standard double quotes so TTS preserves
  // conversational character inflection vs calm narration (keep English contractions)
  text = text
    .replace(/[“”«»「」『』]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(
      /(^|[^\p{L}\p{N}])'([^'\n]+?)'(?=$|[^\p{L}\p{N}])/gu,
      '$1"$2"'
    )
    .replace(/"\s*([^"\n]+?)\s*"/g, '"$1"');

  // Convert Roman numerals following Vietnamese section/cultivation words (Chương IV -> Chương 4)
  text = text.replace(
    /(^|[^\p{L}\p{N}])(Chương|Hồi|Quyển|Tập|Phần|Đệ|Thiên|Mục|Tầng|Cấp|Bậc|Kỳ|Cảnh)\s+([IVXLC]{1,7})(?=$|[^\p{L}\p{N}])/giu,
    (match, prefix: string, label: string, roman: string) => {
      const num = romanToInt(roman);
      return num !== null ? `${prefix}${label} ${num}` : match;
    }
  );

  // Strip Vietnamese thousands separators (100.000 -> 100000) while preserving
  // decimals (1.5) and multi-part version numbers (2.0.1)
  text = text.replace(/(?<![\d.])(\d{1,3}(?:\.\d{3})+)(?![\d.])/g, (num) =>
    num.replace(/\./g, "")
  );

  // Expand common Vietnamese abbreviations & units using Unicode boundaries
  text = text
    .replace(/(?<!\p{L})TP\.?\s*HCM(?!\p{L})/gu, "Thành phố Hồ Chí Minh")
    .replace(/(?<!\p{L})TPHCM(?!\p{L})/gu, "Thành phố Hồ Chí Minh")
    .replace(/(?<!\p{L})TP\.\s*/gu, "Thành phố ")
    .replace(/(?<!\p{L})PGS\.?\s*TS\.?(?!\p{L})/gu, "Phó giáo sư Tiến sĩ")
    .replace(/(?<!\p{L})GS\.?\s*TS\.?(?!\p{L})/gu, "Giáo sư Tiến sĩ")
    .replace(/(?<!\p{L})Th\.?\s*S\.?(?!\p{L})/gu, "Thạc sĩ")
    .replace(/(?<!\p{L})TS(?:\.\s*|\s+|(?=$|[^\p{L}\p{N}]))/gu, "Tiến sĩ ")
    .replace(/(?<!\p{L})GS(?:\.\s*|\s+|(?=$|[^\p{L}\p{N}]))/gu, "Giáo sư ")
    .replace(/(?<!\p{L})BS(?:\.\s*|\s+|(?=$|[^\p{L}\p{N}]))/gu, "Bác sĩ ")
    .replace(/(?<!\p{L})KS(?:\.\s*|\s+|(?=$|[^\p{L}\p{N}]))/gu, "Kỹ sư ")
    .replace(/(?<!\p{L})NXB(?!\p{L})/gu, "Nhà xuất bản")
    .replace(/(?<!\p{L})UBND(?!\p{L})/gu, "Ủy ban nhân dân")
    .replace(/(?<!\p{L})SĐT(?!\p{L})/gu, "số điện thoại")
    .replace(/(?<!\p{L})STT(?!\p{L})/gu, "số thứ tự")
    .replace(/(?<!\p{L})P\/?S\s*:\s*/giu, "Tái bút: ")
    .replace(/(?<!\p{L})v\.\s*v\.?(?=$|[^\p{L}])/giu, "vân vân")
    .replace(/(?<!\p{L})VD\s*:\s*/gu, "Ví dụ: ")
    .replace(
      /(?<!\p{L})(?:ngày\s+)?(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\p{N})/giu,
      "ngày $1 tháng $2 năm $3"
    )
    .replace(
      /(?<!\p{L})(\d{1,2})[hg](\d{1,2})(?=$|[^\p{L}\p{N}])/giu,
      "$1 giờ $2 "
    )
    .replace(/(?<!\p{L})(\d{1,2})h(?=$|[^\p{L}\p{N}])/giu, "$1 giờ ")
    .replace(/(\d+(?:[.,]\d+)?)\s*%\s*/g, "$1 phần trăm ")
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*°\s*C(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 độ C "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*km\s*\/\s*h(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 ki-lô-mét trên giờ "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*km(?:2|²)(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 ki-lô-mét vuông "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*km(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 ki-lô-mét "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*cm(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 xăng-ti-mét "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*mm(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 mi-li-mét "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*kg(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 ki-lô-gam "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*mg(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 mi-li-gam "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*ml(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 mi-li-lít "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*m(?:2|²)(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 mét vuông "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*m(?:3|³)(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 mét khối "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*m(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 mét "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*(?:VNĐ|VND|₫|đ)(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 đồng "
    )
    .replace(
      /(?<!\p{L})(\d+(?:[.,]\d+)?)\s*USD(?=$|[^\p{L}\p{N}])\s*/giu,
      "$1 đô la Mỹ "
    )
    // Numeric ranges (3-5 ngày -> 3 đến 5 ngày), excluding 3-part hyphenated dates
    .replace(
      /(?<![\p{L}\d-])(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)(?!\s*[-–—]\s*\d|[\p{L}\d])/gu,
      "$1 đến $2"
    )
    // Slashes between two words (trong/ngoài -> trong, ngoài)
    .replace(/(?<=\p{L})\s*\/\s*(?=\p{L})/gu, ", ")
    .replace(/\s*&\s*/g, " và ")
    .replace(/\s*≈\s*/g, " xấp xỉ ")
    .replace(/\s*±\s*/g, " cộng trừ ")
    .replace(/\s*≥\s*/g, " lớn hơn hoặc bằng ")
    .replace(/\s*≤\s*/g, " nhỏ hơn hoặc bằng ")
    .replace(/\s*×\s*/g, " nhân ")
    .replace(/\s*÷\s*/g, " chia ");

  // Strip leading dialogue dashes cleanly before converting mid-sentence dashes
  text = text.replace(/^\s*[-–—]+\s+/, "");

  // Smooth dramatic dashes, multi-dots, and glued punctuation into natural pauses
  // while keeping ASCII hyphens intact in compound words (Hán-Việt) and headings
  text = text
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/(?<=[\p{Ll},."”!?…])\s+-\s+(?=\p{Ll})/gu, ", ")
    .replace(/\.{2,}|…+/g, "… ")
    .replace(/!{2,}/g, "!")
    .replace(/\?{2,}/g, "?")
    .replace(/[!?]{2,}/g, "!")
    // Ensure a space after glued punctuation between letters (protecting domains)
    .replace(/([,;!?])(?=\p{L})/gu, "$1 ")
    .replace(
      /(?<=\p{Ll}{2,})\.(?=\p{L})(?!(?:com|vn|net|org|io|edu|gov|COM|VN)\b)/gu,
      ". "
    )
    // Clean colliding commas around terminal punctuation or colons
    .replace(/([.!?…:])\s*,+/g, "$1")
    .replace(/,+\s*([.!?…])/g, "$1")
    .replace(/,\s*,+/g, ", ")
    .replace(/\s+([,.;:!?…])/g, "$1")
    .replace(/:(?=[^\s\d])/g, ": ")
    .replace(/[ \t]+/g, " ")
    .trim();

  // Strip leading stray punctuation and dangling trailing commas
  text = text
    .replace(/^[,;:\-–—]+\s*/, "")
    .replace(/,+\s*$/, "")
    .trim();

  // Lowercase ALL-CAPS & sticky-Shift mixed-case Vietnamese words so TTS
  // pronounces them as syllables instead of spelling them letter-by-letter
  text = normalizeAllCapsVietnamese(text);
  text = normalizeMixedCaseVietnamese(text);

  return text.normalize("NFC");
}

export function normalizeVietnameseForTTS(raw: string): string {
  if (!raw) return "";

  // Strip non-whitespace ASCII control chars that are invalid in XML 1.0 / SSML
  // and normalize Unicode line/paragraph separators
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/[\r\u2028\u2029]/g, "\n");
  const paragraphs = cleaned
    .split(/\n+/)
    .map((p) => normalizeParagraph(p))
    .filter((p) => p.length > 0);

  if (paragraphs.length === 0) return "";
  if (paragraphs.length === 1) return paragraphs[0];

  // Preserve paragraph boundaries (\n\n) so TTS produces natural ~1.0s breath pauses
  // between scenes or between dialogue and narration
  return paragraphs
    .map((p) => (/[.!?…":]$/.test(p) ? p : `${p}.`))
    .join("\n\n");
}

/**
 * Prepares already-normalized Vietnamese prose specifically for TikTok Neural TTS
 * (`vi_female_huong`, `BV074_streaming`, `BV560_streaming`, `BV075_streaming`).
 * ByteDance's Vietnamese G2P occasionally spells capitalized words letter-by-letter
 * ("Trong" -> "tờ rờ o nờ gi") or breaks around quotes/ellipses; lowercasing
 * non-acronym words and flattening quotes/ellipses eliminates spelling glitches
 * without affecting on-screen text or Gemini AI Studio voices.
 */
export function prepareTextForTikTok(normalizedText: string): string {
  if (!normalizedText) return "";

  let text = normalizedText
    .replace(/"+/g, " ")
    .replace(/…+/g, ", ")
    .replace(/\s+-\s+/g, ", ");

  text = text.replace(
    /(^|[^\p{L}])(\p{L}+)(?=$|[^\p{L}])/gu,
    (full, prefix: string, word: string) => {
      if (PRESERVED_ACRONYMS.has(word)) return full;
      return `${prefix}${word.toLocaleLowerCase("vi-VN")}`;
    }
  );

  return text
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/,\s*,+/g, ", ")
    .replace(/([.!?])\s*,+/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/**
 * Truncates text at a natural sentence or whitespace boundary within `maxChars`
 * so synthesis never cuts a Vietnamese word in half.
 */
export function truncateAtWordBoundary(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (maxChars <= 0) return "";
  if (trimmed.length <= maxChars) return trimmed;

  const window = trimmed.slice(0, maxChars + 1);
  const sentenceMatch = /.*[.!?…][”"»)'’\]]*(?:\s+|$)/.exec(window);
  if (sentenceMatch && sentenceMatch[0].trim().length >= Math.floor(maxChars * 0.5)) {
    return sentenceMatch[0].trim();
  }

  const lastNewline = window.lastIndexOf("\n");
  const lastSpace = window.lastIndexOf(" ");
  const splitAt = Math.max(lastNewline, lastSpace);
  if (splitAt > 0) {
    return trimmed.slice(0, splitAt).trim();
  }

  return trimmed.slice(0, maxChars).trim();
}

/**
 * Escapes ONLY &, <, > for XML 1.0 text nodes inside Edge SSML <prosody>.
 * Raw double quotes (") are valid in XML element text and intentionally preserved
 * so dialogue inflections read cleanly without &quot; pre-quote audio glitches.
 */
export function escapeEdgeSsmlText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Builds clean Microsoft Edge SSML with volume="+0%", proper XML escaping of &, <, >,
 * preserved raw dialogue quotes, and no <lang> tag (which Edge rejects with close 1007).
 */
export function buildEdgeSsml(params: {
  text: string;
  voice: string;
  rateProsody: string;
  pitchProsody: string;
}): string {
  const { text, voice, rateProsody, pitchProsody } = params;
  const localeMatch = /\b[a-z]{2,}-[A-Z]{2}\b/.exec(voice);
  const voiceLocale = localeMatch ? localeMatch[0] : "en-US";
  const escapedBody = escapeEdgeSsmlText(text).replace(
    /\n{2,}/g,
    '<break time="500ms"/>'
  );
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${voiceLocale}"><voice name="${escapeXmlAttribute(
    voice
  )}"><prosody pitch="${escapeXmlAttribute(
    pitchProsody
  )}" rate="${escapeXmlAttribute(rateProsody)}" volume="+0%">${escapedBody}</prosody></voice></speak>`;
}

export interface DialogueTurn {
  role: "narrator" | "dialogue";
  text: string;
}

const HAS_ALNUM_UNICODE_RE = /[\p{L}\p{N}]/u;

/**
 * Splits normalized Vietnamese text into alternating narrator and quoted
 * dialogue turns for 2-voice multi-speaker TTS synthesis.
 * Non-alphanumeric fragments attach to neighboring turns, consecutive turns
 * with the same role merge, and turn count is capped at 12.
 */
export function splitDialogueTurnsForMultiSpeaker(
  normalizedText: string
): DialogueTurn[] {
  if (!normalizedText || !normalizedText.trim()) return [];
  const quoteRegex = /"([^"\n]+)"/g;
  const rawTurns: DialogueTurn[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  const pushTurn = (role: "narrator" | "dialogue", raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (!HAS_ALNUM_UNICODE_RE.test(trimmed)) {
      if (rawTurns.length > 0) {
        rawTurns[rawTurns.length - 1].text = `${rawTurns[rawTurns.length - 1].text}${trimmed}`;
      }
      return;
    }
    const prev = rawTurns[rawTurns.length - 1];
    if (prev && prev.role === role) {
      prev.text = `${prev.text} ${trimmed}`;
    } else {
      rawTurns.push({ role, text: trimmed });
    }
  };

  while ((match = quoteRegex.exec(normalizedText)) !== null) {
    if (match.index > cursor) {
      pushTurn("narrator", normalizedText.slice(cursor, match.index));
    }
    pushTurn("dialogue", match[1]);
    cursor = match.index + match[0].length;
  }

  if (cursor < normalizedText.length) {
    pushTurn("narrator", normalizedText.slice(cursor));
  }

  // Cap total turns at 12 to keep request latency predictable
  const MAX_TURNS = 12;
  while (rawTurns.length > MAX_TURNS) {
    const tail = rawTurns.pop()!;
    rawTurns[rawTurns.length - 1].text = `${rawTurns[rawTurns.length - 1].text} ${tail.text}`;
  }

  return rawTurns;
}

/**
 * Inserts Gemini 3.8 TTS native `<short pause>` tags at paragraph boundaries
 * so multi-paragraph chunks retain calm audiobook breathing room.
 */
export function injectGeminiPauseTags(normalizedText: string): string {
  if (!normalizedText) return "";
  return normalizedText.replace(/\n{2,}/g, " <short pause> ").trim();
}

/**
 * Finds the largest UTF-16 prefix length of `str` whose UTF-8 encoding fits within `maxBytes`,
 * without ever splitting a UTF-16 surrogate pair.
 */
function maxUtf8PrefixLength(str: string, maxBytes: number): number {
  if (Buffer.byteLength(str, "utf8") <= maxBytes) return str.length;
  let low = 0;
  let high = str.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = str.slice(0, mid);
    if (Buffer.byteLength(candidate, "utf8") <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  // Avoid cutting right between a high surrogate and its low surrogate
  if (low > 0 && low < str.length) {
    const code = str.charCodeAt(low - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      low -= 1;
    }
  }
  return Math.max(1, low);
}

/**
 * Splits Vietnamese text strictly by UTF-8 byte length (e.g. <= 270 bytes for TikTok's
 * 300-byte upstream limit) at natural sentence/clause/whitespace boundaries.
 */
export function splitChunksByUtf8Bytes(text: string, maxBytes: number): string[] {
  const collapsed = text.replace(/\n+/g, " ").replace(/[ \t]+/g, " ").trim();
  if (!collapsed) return [];
  if (Buffer.byteLength(collapsed, "utf8") <= maxBytes) return [collapsed];

  const chunks: string[] = [];
  let remaining = collapsed;

  while (remaining.length > 0) {
    if (Buffer.byteLength(remaining, "utf8") <= maxBytes) {
      chunks.push(remaining);
      break;
    }

    const limitLen = maxUtf8PrefixLength(remaining, maxBytes);
    const window = remaining.slice(0, limitLen);
    const minBreak = Math.floor(limitLen * 0.35);
    let splitAt = -1;

    // 1. Prefer sentence boundary (. ! ? …) followed by space
    const sentenceMatch = /.*[.!?…][”"»)'’\]]*\s+/.exec(window);
    if (sentenceMatch && sentenceMatch[0].trim().length >= minBreak) {
      splitAt = sentenceMatch[0].length;
    }

    // 2. Next prefer clause punctuation (; : , — – -) followed by space
    if (splitAt <= 0) {
      const clauseMatch = /.*[;:,—–-]\s+/.exec(window);
      if (clauseMatch && clauseMatch[0].trim().length >= minBreak) {
        splitAt = clauseMatch[0].length;
      }
    }

    // 3. Next prefer whitespace boundary (including right after limitLen if next char is space)
    if (splitAt <= 0) {
      if (remaining[limitLen] === " ") {
        splitAt = limitLen;
      } else {
        const lastSpace = window.lastIndexOf(" ");
        splitAt = lastSpace > 0 ? lastSpace + 1 : limitLen;
      }
    }

    const head = remaining.slice(0, splitAt).trim();
    if (head) chunks.push(head);
    remaining = remaining.slice(splitAt).trim();
  }

  return chunks;
}
