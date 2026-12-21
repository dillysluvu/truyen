import type { TTSParagraphSpan, TTSSentence } from "@/types/novel";
import { isChapterImageMarker } from "@/lib/reading/chapterImages";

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
  out = out.replace(/(^|[^\p{L}])(\p{Lu})\.(?=\p{Lu})/gu, `$1$2${DOT_PLACEHOLDER}`);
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
    if (!rawParagraph || isChapterImageMarker(rawParagraph)) continue;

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

    const totalParagraphChars = Math.max(
      1,
      paragraphSentences.reduce(
        (sum, text, idx) => sum + text.length + (idx > 0 ? 1 : 0),
        0
      )
    );
    let charCursor = 0;

    for (let sIdx = 0; sIdx < paragraphSentences.length; sIdx++) {
      const sentenceText = paragraphSentences[sIdx];
      const startRatio = Math.min(1, Math.max(0, charCursor / totalParagraphChars));
      const endRatio =
        sIdx === paragraphSentences.length - 1
          ? 1
          : Math.min(
              1,
              Math.max(startRatio, (charCursor + sentenceText.length) / totalParagraphChars)
            );
      charCursor += sentenceText.length + 1;

      results.push({
        globalIndex,
        paragraphIndex: pIdx,
        endParagraphIndex: pIdx,
        paragraphStartRatio: startRatio,
        paragraphEndRatio: endRatio,
        paragraphSpans: [
          {
            paragraphIndex: pIdx,
            charOffset: 0,
            charLength: sentenceText.length,
            paragraphStartRatio: startRatio,
            paragraphEndRatio: endRatio,
          },
        ],
        sentenceIndex: sIdx,
        text: sentenceText,
      });
      globalIndex++;
    }
  }

  return results;
}

function getNormalizedSpans(sentence: TTSSentence): TTSParagraphSpan[] {
  if (sentence.paragraphSpans && sentence.paragraphSpans.length > 0) {
    return sentence.paragraphSpans.map((sp) => ({ ...sp }));
  }
  const startRatio = sentence.paragraphStartRatio ?? 0;
  const endRatio = sentence.paragraphEndRatio ?? 1;
  return [
    {
      paragraphIndex: sentence.paragraphIndex,
      charOffset: 0,
      charLength: sentence.text.length,
      paragraphStartRatio: startRatio,
      paragraphEndRatio: endRatio,
    },
  ];
}

function cloneSentenceWithSpans(sentence: TTSSentence): TTSSentence {
  const spans = getNormalizedSpans(sentence);
  const first = spans[0];
  const last = spans[spans.length - 1];
  return {
    ...sentence,
    paragraphIndex: first.paragraphIndex,
    endParagraphIndex: last.paragraphIndex,
    paragraphStartRatio: first.paragraphStartRatio,
    paragraphEndRatio: last.paragraphEndRatio,
    paragraphSpans: spans,
  };
}

function appendSentenceToChunk(
  target: TTSSentence,
  incoming: TTSSentence,
  separator: string
): void {
  const spans = target.paragraphSpans ?? getNormalizedSpans(target);
  const offsetDelta = target.text.length + separator.length;
  target.text = `${target.text}${separator}${incoming.text}`;

  const incomingSpans = getNormalizedSpans(incoming);
  for (const sp of incomingSpans) {
    const shiftedOffset = offsetDelta + sp.charOffset;
    const prevSpan = spans[spans.length - 1];
    if (prevSpan && prevSpan.paragraphIndex === sp.paragraphIndex) {
      prevSpan.charLength = shiftedOffset + sp.charLength - prevSpan.charOffset;
      prevSpan.paragraphEndRatio = Math.max(
        prevSpan.paragraphEndRatio,
        sp.paragraphEndRatio
      );
    } else {
      spans.push({
        paragraphIndex: sp.paragraphIndex,
        charOffset: shiftedOffset,
        charLength: sp.charLength,
        paragraphStartRatio: sp.paragraphStartRatio,
        paragraphEndRatio: sp.paragraphEndRatio,
      });
    }
  }

  const first = spans[0];
  const last = spans[spans.length - 1];
  target.paragraphIndex = first.paragraphIndex;
  target.endParagraphIndex = last.paragraphIndex;
  target.paragraphStartRatio = first.paragraphStartRatio;
  target.paragraphEndRatio = last.paragraphEndRatio;
  target.paragraphSpans = spans;
}

function sliceParagraphSpans(
  source: TTSSentence,
  sliceStart: number,
  sliceEnd: number
): TTSParagraphSpan[] {
  const baseSpans = getNormalizedSpans(source);
  const sliced: TTSParagraphSpan[] = [];

  for (const sp of baseSpans) {
    const spStart = sp.charOffset;
    const spEnd = sp.charOffset + sp.charLength;
    const ovStart = Math.max(sliceStart, spStart);
    const ovEnd = Math.min(sliceEnd, spEnd);
    if (ovEnd <= ovStart) continue;

    const spLen = Math.max(1, sp.charLength);
    const ratioRange = sp.paragraphEndRatio - sp.paragraphStartRatio;
    const subStartRatio =
      sp.paragraphStartRatio + ratioRange * ((ovStart - spStart) / spLen);
    const subEndRatio =
      sp.paragraphStartRatio + ratioRange * ((ovEnd - spStart) / spLen);

    sliced.push({
      paragraphIndex: sp.paragraphIndex,
      charOffset: ovStart - sliceStart,
      charLength: ovEnd - ovStart,
      paragraphStartRatio: Math.min(1, Math.max(0, subStartRatio)),
      paragraphEndRatio: Math.min(1, Math.max(0, subEndRatio)),
    });
  }

  if (sliced.length === 0) {
    return [
      {
        paragraphIndex: source.paragraphIndex,
        charOffset: 0,
        charLength: Math.max(0, sliceEnd - sliceStart),
        paragraphStartRatio: source.paragraphStartRatio ?? 0,
        paragraphEndRatio: source.paragraphEndRatio ?? 1,
      },
    ];
  }

  return sliced;
}

export interface ReadingPosition {
  paragraphIndex: number;
  /** Normalized vertical reading progress (0..1) inside paragraphIndex */
  localFrac: number;
}

/**
 * Resolves the exact target paragraph and intra-paragraph fraction (0..1)
 * corresponding to a normalized audio playback fraction (0..1) within a chunk.
 */
export function resolveReadingPosition(
  sentence: TTSSentence,
  rawFrac: number
): ReadingPosition {
  const frac = Math.min(1, Math.max(0, Number.isFinite(rawFrac) ? rawFrac : 0));
  const spans = sentence.paragraphSpans;

  if (spans && spans.length > 0) {
    const totalChars = Math.max(1, sentence.text.length);
    const targetChar = frac * totalChars;

    for (let i = 0; i < spans.length; i++) {
      const sp = spans[i];
      const spEnd = sp.charOffset + sp.charLength;
      if (targetChar <= spEnd || i === spans.length - 1) {
        const withinSpan = Math.min(
          1,
          Math.max(0, (targetChar - sp.charOffset) / Math.max(1, sp.charLength))
        );
        const localFrac =
          sp.paragraphStartRatio +
          (sp.paragraphEndRatio - sp.paragraphStartRatio) * withinSpan;
        return {
          paragraphIndex: sp.paragraphIndex,
          localFrac: Math.min(1, Math.max(0, localFrac)),
        };
      }
    }
  }

  const startP = sentence.paragraphIndex;
  const endP = sentence.endParagraphIndex ?? startP;
  const startR = sentence.paragraphStartRatio ?? 0;
  const endR = sentence.paragraphEndRatio ?? 1;

  if (endP <= startP) {
    return {
      paragraphIndex: startP,
      localFrac: Math.min(1, Math.max(0, startR + (endR - startR) * frac)),
    };
  }

  const spanCount = endP - startP + 1;
  const pos = frac * spanCount;
  const offset = Math.min(spanCount - 1, Math.floor(pos));
  return {
    paragraphIndex: startP + offset,
    localFrac: Math.min(1, Math.max(0, pos - offset)),
  };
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
      appendSentenceToChunk(last, s, " ");
      continue;
    }
    grouped.push(cloneSentenceWithSpans(s));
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
      const lastPara = last.endParagraphIndex ?? last.paragraphIndex;
      const separator = lastPara === s.paragraphIndex ? " " : "\n";
      appendSentenceToChunk(last, s, separator);
      continue;
    }
    grouped.push(cloneSentenceWithSpans(s));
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

  const headRaw = text.slice(0, splitAt);
  const headLeadTrim = headRaw.length - headRaw.trimStart().length;
  const headText = headRaw.trim();
  const tailRaw = text.slice(splitAt);
  const tailLeadTrim = tailRaw.length - tailRaw.trimStart().length;
  const tailText = tailRaw.trim();
  if (!headText || tailText.length < 12) {
    return { chunks, headIndex: targetIndex, didSplit: false };
  }

  const headStart = headLeadTrim;
  const headEnd = headStart + headText.length;
  const tailStart = splitAt + tailLeadTrim;
  const tailEnd = tailStart + tailText.length;

  const headSpans = sliceParagraphSpans(target, headStart, headEnd);
  const tailSpans = sliceParagraphSpans(target, tailStart, tailEnd);

  const headChunk: TTSSentence = {
    ...target,
    paragraphIndex: headSpans[0].paragraphIndex,
    endParagraphIndex: headSpans[headSpans.length - 1].paragraphIndex,
    paragraphStartRatio: headSpans[0].paragraphStartRatio,
    paragraphEndRatio: headSpans[headSpans.length - 1].paragraphEndRatio,
    paragraphSpans: headSpans,
    text: headText,
  };
  const tailChunk: TTSSentence = {
    ...target,
    paragraphIndex: tailSpans[0].paragraphIndex,
    endParagraphIndex: tailSpans[tailSpans.length - 1].paragraphIndex,
    paragraphStartRatio: tailSpans[0].paragraphStartRatio,
    paragraphEndRatio: tailSpans[tailSpans.length - 1].paragraphEndRatio,
    paragraphSpans: tailSpans,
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
