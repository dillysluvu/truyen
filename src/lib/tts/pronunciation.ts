import type { PronunciationRule } from "@/types/novel";

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

/**
 * Applies user-defined pronunciation replacement rules to TTS text without
 * altering on-screen novel text. Novel-specific rules take priority over
 * global rules while preserving original relative order. Invalid user regex
 * patterns are safely skipped so playback never crashes.
 */
export function applyPronunciationRules(
  text: string,
  rules: PronunciationRule[],
  novelId?: string
): string {
  if (!text || !rules || rules.length === 0) return text;

  const active = rules.filter(
    (rule) =>
      rule.isEnabled &&
      typeof rule.pattern === "string" &&
      rule.pattern.trim().length > 0 &&
      (!rule.novelId || rule.novelId === novelId)
  );
  if (active.length === 0) return text;

  // Novel-specific rules run before global rules
  const ordered = active
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => {
      const aSpecific = Boolean(a.rule.novelId);
      const bSpecific = Boolean(b.rule.novelId);
      if (aSpecific !== bSpecific) return aSpecific ? -1 : 1;
      return a.index - b.index;
    })
    .map((item) => item.rule);

  const tokens: string[] = [];
  let output = text;
  const stashReplacement = (replacement: string): string => {
    const token = `\uE100${tokens.length}\uE101`;
    tokens.push(replacement);
    return token;
  };

  for (const rule of ordered) {
    const flags = rule.isCaseSensitive ? "gu" : "giu";
    if (rule.isRegex) {
      try {
        const re = new RegExp(rule.pattern, flags);
        const singleRe = new RegExp(rule.pattern, rule.isCaseSensitive ? "u" : "iu");
        output = output.replace(re, (match) =>
          stashReplacement(match.replace(singleRe, rule.replacement))
        );
      } catch {
        // Ignore malformed regex patterns safely
      }
      continue;
    }

    const pattern = rule.pattern;
    const escaped = escapeRegExp(pattern);
    const firstChar = pattern.charAt(0);
    const lastChar = pattern.charAt(pattern.length - 1);
    const prefix = WORD_CHAR_RE.test(firstChar) ? "(?<![\\p{L}\\p{N}])" : "";
    const suffix = WORD_CHAR_RE.test(lastChar) ? "(?![\\p{L}\\p{N}])" : "";
    try {
      const re = new RegExp(`${prefix}${escaped}${suffix}`, flags);
      output = output.replace(re, () => stashReplacement(rule.replacement));
    } catch {
      const fallbackFlags = rule.isCaseSensitive ? "g" : "gi";
      output = output.replace(new RegExp(escaped, fallbackFlags), () =>
        stashReplacement(rule.replacement)
      );
    }
  }

  if (tokens.length === 0) return output;
  return output.replace(/\uE100(\d+)\uE101/g, (_, idx) => tokens[Number(idx)] ?? "");
}
