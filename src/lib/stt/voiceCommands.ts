import { stripDiacriticsFast } from "@/lib/wasm/macthanhWasm";

export type ParsedVoiceCommand =
  | { type: "play" }
  | { type: "pause" }
  | { type: "next-chapter" }
  | { type: "prev-chapter" }
  | { type: "next-paragraph" }
  | { type: "prev-paragraph" }
  | { type: "bookmark"; note: string }
  | { type: "sleep-timer"; minutes: number | "end-of-chapter" | 0 }
  | { type: "speed"; delta: "faster" | "slower" | "reset" }
  | { type: "ask-ai"; prompt: string }
  | { type: "unknown"; raw: string };

function normalizeCommandText(raw: string): {
  clean: string;
  folded: string;
} {
  const clean = raw
    .normalize("NFC")
    .trim()
    .replace(/[.,!?;:"'“”‘’]+/g, " ")
    .replace(/\s+/g, " ");
  const folded = stripDiacriticsFast(clean.toLowerCase()).trim();
  return { clean, folded };
}

function extractRestAfterKeyword(clean: string, patterns: RegExp[]): string {
  for (const re of patterns) {
    const match = clean.match(re);
    if (match && typeof match[1] === "string") {
      return match[1].trim();
    }
  }
  return "";
}

/**
 * Parses Vietnamese voice transcripts (with or without diacritics) into
 * structured reader commands. Pure function safe for unit tests and Workers.
 */
export function parseVietnameseVoiceCommand(raw: string): ParsedVoiceCommand {
  const { clean, folded } = normalizeCommandText(raw);
  if (!folded) {
    return { type: "unknown", raw: raw.trim() };
  }

  // Sleep timer cancellation & end-of-chapter
  if (
    /\b(huy|tat|bo|xoa)\s*(hen gio|dem nguoc|dong ho|tat ngu)\b/.test(folded)
  ) {
    return { type: "sleep-timer", minutes: 0 };
  }
  if (
    /\b(hen gio|tat khi|dung khi|ngung khi)\b.*\b(het chuong|cuoi chuong)\b/.test(
      folded
    ) ||
    /\b(het chuong)\s*(thi)?\s*(tat|dung|ngung)\b/.test(folded)
  ) {
    return { type: "sleep-timer", minutes: "end-of-chapter" };
  }
  const timerMatch = folded.match(
    /\b(?:hen gio|tat sau|dung sau|ngu sau)\s+(\d{1,3})\s*(?:phut|p)?\b/
  );
  if (timerMatch) {
    const mins = Number.parseInt(timerMatch[1], 10);
    if (Number.isFinite(mins) && mins >= 1 && mins <= 360) {
      return { type: "sleep-timer", minutes: mins };
    }
  }

  // AI assistance commands
  if (/\btom tat\b/.test(folded)) {
    return { type: "ask-ai", prompt: "Tóm tắt chương hiện tại ngắn gọn, súc tích." };
  }
  if (/^(giai thich|hoi ai|tro ly ai)\b/.test(folded)) {
    const rest = extractRestAfterKeyword(clean, [
      /^(?:giải thích|giai thich|hỏi ai|hoi ai|trợ lý ai|tro ly ai)\s+(.+)$/i,
    ]);
    return {
      type: "ask-ai",
      prompt: rest || clean,
    };
  }

  // Bookmark / note commands
  if (/^(danh dau|luu doan nay|ghi chu|luu dau trang|them dau trang)\b/.test(folded)) {
    const note = extractRestAfterKeyword(clean, [
      /^(?:đánh dấu|danh dau|lưu đoạn này|luu doan nay|ghi chú|ghi chu|lưu dấu trang|luu dau trang|thêm dấu trang|them dau trang)(?:\s+(?:đoạn này|doan nay))?(?:\s+(?:với|voi|là|la|nội dung|noi dung))?\s*(.*)$/i,
    ]);
    return { type: "bookmark", note };
  }

  // Playback speed controls
  if (
    /\b(toc do binh thuong|toc do mac dinh|toc do chuan|ve 1x|binh thuong)\b/.test(
      folded
    )
  ) {
    return { type: "speed", delta: "reset" };
  }
  if (/\b(doc nhanh hon|nhanh hon|tang toc|tang toc do)\b/.test(folded)) {
    return { type: "speed", delta: "faster" };
  }
  if (
    /\b(doc cham lai|doc cham hon|cham lai|cham hon|giam toc|giam toc do)\b/.test(
      folded
    )
  ) {
    return { type: "speed", delta: "slower" };
  }

  // Chapter navigation
  if (
    /\b(chuong sau|chuong tiep|chuong tiep theo|qua chuong|sang chuong|chuyen chuong)\b/.test(
      folded
    )
  ) {
    return { type: "next-chapter" };
  }
  if (
    /\b(chuong truoc|lui chuong|ve chuong truoc|quay lai chuong truoc)\b/.test(
      folded
    )
  ) {
    return { type: "prev-chapter" };
  }

  // Paragraph navigation
  if (
    /\b(doan sau|doan tiep|doan tiep theo|bo qua doan|qua doan)\b/.test(folded)
  ) {
    return { type: "next-paragraph" };
  }
  if (
    /\b(doan truoc|lui lai|doc lai|doc lai doan|quay lai doan)\b/.test(folded)
  ) {
    return { type: "prev-paragraph" };
  }

  // Play / Pause controls
  if (
    /\b(tam dung|dung lai|ngung doc|ngung lai|tat tieng|dung doc|nghi doc)\b/.test(
      folded
    )
  ) {
    return { type: "pause" };
  }
  if (
    /\b(doc tiep|phat tiep|tiep tuc|bat dau doc|nghe tiep|mo doc|doc di|phat nhac|phat)\b/.test(
      folded
    )
  ) {
    return { type: "play" };
  }

  return { type: "unknown", raw: clean };
}
