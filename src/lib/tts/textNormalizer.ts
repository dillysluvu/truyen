/**
 * Vietnamese TTS Text Normalizer
 * Cleans web-novel formatting artifacts, normalizes punctuation pauses,
 * expands Roman numerals in chapter headings, and converts common abbreviations
 * so Edge Neural TTS narrates smoothly like an audiobook without altering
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

export function normalizeVietnameseForTTS(raw: string): string {
  if (!raw) return "";

  let text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  // Strip decorative dividers & markdown wrappers that sound robotic when spoken
  text = text
    .replace(/[*_`~]{2,}/g, " ")
    .replace(/^[=\-*~_#•·♦◆★☆]{3,}$/gm, " ")
    .replace(/[【】「」『』《》〈〉]/g, ", ")
    .replace(/[\[\]()]/g, (ch) => (ch === "(" || ch === "[" ? ", " : ", "));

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
    .replace(/\bTh\.?S\.?\b/g, "Thạc sĩ")
    .replace(/\bv\.v\./gi, "vân vân")
    .replace(/\bVD:/gi, "Ví dụ:");

  // Smooth dramatic dashes and ellipses into natural breath pauses
  text = text
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\.{3,}|…+/g, "… ")
    .replace(/!{2,}/g, "!")
    .replace(/\?{2,}/g, "?")
    .replace(/[!?]{2,}/g, "!")
    // Avoid stray quotes breaking prosody mid-word
    .replace(/[“”"«»]/g, " ")
    // Collapse duplicate commas/spaces
    .replace(/,\s*,+/g, ", ")
    .replace(/\s+([,.;:!?…])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  // Strip leading stray punctuation
  text = text.replace(/^[,;:\-–—]+\s*/, "").trim();

  return text;
}
