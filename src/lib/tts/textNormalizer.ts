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

  const normalizedNewlines = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const paragraphs = normalizedNewlines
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
