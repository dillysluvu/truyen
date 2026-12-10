/**
 * Vietnamese TTS Text Normalizer
 * Cleans web-novel formatting artifacts, preserves dialogue quotes and
 * paragraph boundaries for natural audiobook pacing, expands Roman numerals
 * in chapter headings, and converts common abbreviations without altering
 * what is rendered on screen.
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

function normalizeParagraph(rawParagraph: string): string {
  let text = rawParagraph;

  // Strip decorative dividers & markdown wrappers that sound robotic when spoken
  text = text
    .replace(/[*_`~]{2,}/g, " ")
    .replace(/^[=\-*~_#•·♦◆★☆]{3,}$/g, " ")
    .replace(/[【】《》〈〉]/g, ", ")
    .replace(/[\[\]()]/g, ", ");

  // Normalize dialogue quotation marks into standard double quotes so TTS preserves
  // conversational character inflection vs calm narration
  text = text
    .replace(/[“”«»「」『』]/g, '"')
    .replace(/"\s*([^"\n]+?)\s*"/g, '"$1"');

  // Convert Roman numerals following Vietnamese section words (Chương IV -> Chương 4)
  text = text.replace(
    /\b(Chương|Hồi|Quyển|Tập|Phần|Đệ)\s+([IVXLC]{1,7})\b/gi,
    (match, label: string, roman: string) => {
      const num = romanToInt(roman);
      return num !== null ? `${label} ${num}` : match;
    }
  );

  // Expand common Vietnamese abbreviations for natural speech
  text = text
    .replace(/\bTP\.?\s*HCM\b/gi, "Thành phố Hồ Chí Minh")
    .replace(/\bTP\.\s*/g, "Thành phố ")
    .replace(/\bPGS\.?\s*TS\.?\b/gi, "Phó giáo sư Tiến sĩ")
    .replace(/\bTh\.?S\.?\b/gi, "Thạc sĩ")
    .replace(/\bv\.v\./gi, "vân vân")
    .replace(/\bVD:/gi, "Ví dụ:");

  // Strip leading dialogue dashes cleanly before converting mid-sentence dashes
  text = text.replace(/^\s*[-–—]+\s+/, "");

  // Smooth dramatic dashes and ellipses into natural breath pauses (~0.3s comma beat)
  // while keeping ASCII hyphens intact in compound words (e.g. Hán-Việt) and headings
  text = text
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\.{3,}|…+/g, "… ")
    .replace(/!{2,}/g, "!")
    .replace(/\?{2,}/g, "?")
    .replace(/[!?]{2,}/g, "!")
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

  return text;
}

export function normalizeVietnameseForTTS(raw: string): string {
  if (!raw) return "";

  // Strip non-whitespace ASCII control chars that are invalid in XML 1.0 / SSML
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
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
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${voiceLocale}"><voice name="${escapeXmlAttribute(
    voice
  )}"><prosody pitch="${escapeXmlAttribute(
    pitchProsody
  )}" rate="${escapeXmlAttribute(rateProsody)}" volume="+0%">${escapeEdgeSsmlText(
    text
  )}</prosody></voice></speak>`;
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
