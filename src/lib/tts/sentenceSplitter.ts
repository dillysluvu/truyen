import type { TTSSentence } from "@/types/novel";

const MAX_SENTENCE_CHARS = 260;

// Common abbreviations that contain a dot and should not trigger a sentence break
const ABBREVIATION_PATTERN =
  /(?:TP\.HCM|Tp\.HCM|TP\.|Tp\.|Th\.S|TS\.|PGS\.|GS\.|BS\.|KS\.|CN\.|Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|St\.|v\.v\.|etc\.|Q\.\d+|P\.\d+)/gi;

const DOT_PLACEHOLDER = "\uE000";

/**
 * Protects decimal numbers, ellipsis, and common abbreviations from premature
 * sentence splitting, then restores them afterwards.
 */
function protectNonBreakingDots(text: string): string {
  let out = text;
  // Protect decimal/version numbers like 1.5, 2.0.1, 100.000
  out = out.replace(/(\d)\.(\d)/g, `$1${DOT_PLACEHOLDER}$2`);
  // Protect abbreviations like TP.HCM, Th.S, TS., v.v.
  out = out.replace(ABBREVIATION_PATTERN, (match) =>
    match.replace(/\./g, DOT_PLACEHOLDER)
  );
  // Protect single-letter initials followed by dot and uppercase letter (e.g. N.V.A)
  out = out.replace(/\b([A-ZÀ-Ỹ])\.(?=[A-ZÀ-Ỹ])/g, `$1${DOT_PLACEHOLDER}`);
  return out;
}

function restoreDots(text: string): string {
  return text.replace(new RegExp(DOT_PLACEHOLDER, "g"), ".");
}

/**
 * Splits a sentence exceeding MAX_SENTENCE_CHARS at natural clause boundaries
 * (semicolon, comma, colon, dash, or whitespace) while keeping chunks non-empty.
 */
function splitLongSentence(sentence: string, maxChars: number): string[] {
  const trimmed = sentence.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  const chunks: string[] = [];
  let remaining = trimmed;

  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars + 1);
    let splitAt = -1;

    // Prefer splitting after ; : , — – -
    const clauseMatch = /.*[;:,—–-]\s+/.exec(window);
    if (clauseMatch && clauseMatch[0].trim().length >= Math.floor(maxChars * 0.3)) {
      splitAt = clauseMatch[0].length;
    }

    // Otherwise split at the last whitespace within maxChars
    if (splitAt <= 0) {
      const lastSpace = window.lastIndexOf(" ");
      if (lastSpace > 0) {
        splitAt = lastSpace + 1;
      } else {
        // Hard split if a single continuous token exceeds maxChars
        splitAt = maxChars;
      }
    }

    const head = remaining.slice(0, splitAt).trim();
    if (head) {
      chunks.push(head);
    }
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }

  return chunks;
}

/**
 * Splits Vietnamese prose paragraphs into readable TTS sentences while preserving
 * punctuation, closing quotes, abbreviations, and numeric decimals.
 */
export function splitVietnameseSentences(paragraphs: string[]): TTSSentence[] {
  const results: TTSSentence[] = [];
  let globalIndex = 0;

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const rawParagraph = paragraphs[pIdx];
    if (!rawParagraph) continue;

    const normalized = rawParagraph.replace(/\s+/g, " ").trim();
    if (!normalized) continue;

    const protectedText = protectNonBreakingDots(normalized);

    // Match sentences ending with . ! ? … ... optionally followed by closing quotes/brackets
    const sentenceRegex =
      /[^.!?…]+(?:(?:\.{3}|[.!?…])+[”"»)'’\]]*)?|(?:\.{3}|[.!?…])+[”"»)'’\]]*/g;

    const rawMatches = protectedText.match(sentenceRegex) ?? [protectedText];
    const paragraphSentences: string[] = [];

    for (const rawPart of rawMatches) {
      const restored = restoreDots(rawPart).trim();
      if (!restored) continue;

      // If a match is only stray closing punctuation, merge it into the previous sentence
      if (/^[”"»)'’\].,!?…]+$/.test(restored) && paragraphSentences.length > 0) {
        paragraphSentences[paragraphSentences.length - 1] = `${
          paragraphSentences[paragraphSentences.length - 1]
        }${restored}`;
        continue;
      }

      const bounded = splitLongSentence(restored, MAX_SENTENCE_CHARS);
      for (const chunk of bounded) {
        if (chunk.trim()) {
          paragraphSentences.push(chunk.trim());
        }
      }
    }

    for (let sIdx = 0; sIdx < paragraphSentences.length; sIdx++) {
      results.push({
        globalIndex,
        paragraphIndex: pIdx,
        sentenceIndex: sIdx,
        text: paragraphSentences[sIdx],
      });
      globalIndex++;
    }
  }

  return results;
}

/**
 * Gộp các câu ngắn liền kề (cùng một đoạn) thành cụm ~maxChars ký tự để đọc
 * liền mạch hơn: ít request hơn, ít khoảng lặng giữa câu, ngữ điệu tự nhiên hơn.
 * Không gộp qua ranh giới đoạn nên highlight/cuộn theo đoạn vẫn chính xác.
 *
 * Hỗ trợ progressive chunking: cụm mở đầu giới hạn ở `firstChunkMaxChars`
 * (mặc định 160 ký tự) để phát âm thanh đầu tiên cực nhanh (<1s).
 */
export function groupSentencesForTTS(
  sentences: TTSSentence[],
  maxChars = 260,
  firstChunkMaxChars = 160
): TTSSentence[] {
  const grouped: TTSSentence[] = [];
  const effectiveFirstLimit =
    firstChunkMaxChars > 0 ? Math.min(maxChars, firstChunkMaxChars) : maxChars;

  for (const s of sentences) {
    const last = grouped[grouped.length - 1];
    const currentLimit =
      grouped.length === 1 ? effectiveFirstLimit : maxChars;
    if (
      last &&
      last.paragraphIndex === s.paragraphIndex &&
      last.text.length + 1 + s.text.length <= currentLimit
    ) {
      last.text = `${last.text} ${s.text}`;
      continue;
    }
    grouped.push({ ...s });
  }

  const sentenceCounters = new Map<number, number>();
  return grouped.map((g, idx) => {
    const sIdx = sentenceCounters.get(g.paragraphIndex) ?? 0;
    sentenceCounters.set(g.paragraphIndex, sIdx + 1);
    return { ...g, globalIndex: idx, sentenceIndex: sIdx };
  });
}

/**
 * Gộp nhiều câu và đoạn ngắn liên tiếp thành cụm ~maxChars (mặc định 780 ký tự)
 * cho Giọng AI (Gemini TTS) để giữ mạch đọc tự nhiên liền lạc và tránh chạm
 * giới hạn tần suất request.
 *
 * Hỗ trợ progressive chunking: cụm mở đầu giới hạn ở `firstChunkMaxChars`
 * (mặc định 220 ký tự) để phát âm thanh đầu tiên nhanh gấp 2–3 lần, trong khi
 * các cụm sau (tối đa `maxChars`) được nạp trước song song khi đang phát.
 */
export function groupSentencesForProTTS(
  sentences: TTSSentence[],
  maxChars = 780,
  firstChunkMaxChars = 220
): TTSSentence[] {
  const grouped: TTSSentence[] = [];
  const effectiveFirstLimit =
    firstChunkMaxChars > 0 ? Math.min(maxChars, firstChunkMaxChars) : maxChars;

  for (const s of sentences) {
    const last = grouped[grouped.length - 1];
    const currentLimit =
      grouped.length === 1 ? effectiveFirstLimit : maxChars;
    if (last && last.text.length + 1 + s.text.length <= currentLimit) {
      const separator = last.paragraphIndex === s.paragraphIndex ? " " : "\n";
      last.text = `${last.text}${separator}${s.text}`;
      continue;
    }
    grouped.push({ ...s });
  }

  return grouped.map((g, idx) => ({
    ...g,
    globalIndex: idx,
    sentenceIndex: 0,
  }));
}

export interface SwitchHeadSplitResult {
  chunks: TTSSentence[];
  headIndex: number;
  didSplit: boolean;
}

/**
 * Splits a long target chunk (> splitThreshold chars) into a fast-start opening
 * head (<= maxHeadChars at first clean sentence/clause boundary) + tail inserted
 * immediately after it, cleanly re-indexing `globalIndex` and `sentenceIndex`.
 * Used on mid-chapter voice switches so the new voice kicks in after 1 tiny request.
 */
export function splitSwitchHeadChunk(
  chunks: TTSSentence[],
  targetIndex: number,
  maxHeadChars = 150,
  splitThreshold = 160
): SwitchHeadSplitResult {
  if (targetIndex < 0 || targetIndex >= chunks.length) {
    return { chunks, headIndex: targetIndex, didSplit: false };
  }
  const target = chunks[targetIndex];
  if (!target || target.text.length <= splitThreshold) {
    return { chunks, headIndex: targetIndex, didSplit: false };
  }

  const text = target.text;
  const protectedText = protectNonBreakingDots(text);
  const protectedWindow = protectedText.slice(0, maxHeadChars + 1);
  let splitAt = -1;

  // 1. Prefer the first natural sentence boundary within [35..maxHeadChars]
  const sentenceEndRe = /[.!?…]+[”"»)'’\]]*(?:\s+|$)/g;
  let match: RegExpExecArray | null;
  while ((match = sentenceEndRe.exec(protectedWindow)) !== null) {
    const endPos = match.index + match[0].length;
    if (endPos >= 35 && endPos <= maxHeadChars) {
      splitAt = endPos;
      break;
    }
  }

  // 2. Next prefer a paragraph newline boundary within [35..maxHeadChars]
  if (splitAt <= 0) {
    const nlIdx = protectedWindow.indexOf("\n");
    if (nlIdx >= 35 && nlIdx <= maxHeadChars) {
      splitAt = nlIdx + 1;
    }
  }

  // 3. Next prefer a natural clause boundary (; : , — – -) within maxHeadChars
  if (splitAt <= 0) {
    const clauseMatch = /.*[;:,—–-]\s+/.exec(protectedWindow);
    if (clauseMatch && clauseMatch[0].trim().length >= 45) {
      splitAt = clauseMatch[0].length;
    }
  }

  // 4. Fallback to last whitespace within maxHeadChars
  if (splitAt <= 0) {
    const lastSpace = protectedWindow.lastIndexOf(" ");
    splitAt = lastSpace >= 35 ? lastSpace + 1 : maxHeadChars;
  }

  const headText = text.slice(0, splitAt).trim();
  const tailText = text.slice(splitAt).trim();
  if (!headText || tailText.length < 12) {
    return { chunks, headIndex: targetIndex, didSplit: false };
  }

  const headChunk: TTSSentence = {
    ...target,
    text: headText,
  };
  const tailChunk: TTSSentence = {
    ...target,
    text: tailText,
  };

  const merged: TTSSentence[] = [
    ...chunks.slice(0, targetIndex),
    headChunk,
    tailChunk,
    ...chunks.slice(targetIndex + 1),
  ];

  const sentenceCounters = new Map<number, number>();
  const reindexed = merged.map((item, idx) => {
    const sIdx = sentenceCounters.get(item.paragraphIndex) ?? 0;
    sentenceCounters.set(item.paragraphIndex, sIdx + 1);
    return {
      ...item,
      globalIndex: idx,
      sentenceIndex: sIdx,
    };
  });

  return {
    chunks: reindexed,
    headIndex: targetIndex,
    didSplit: true,
  };
}
