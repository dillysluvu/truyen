export type ChapterImageRole =
  | "art"
  | "flourish"
  | "scene"
  | "ending"
  | "crest"
  | "figure";

export type ChapterHeadLayout = "high" | "left" | "middle" | "right" | "low";

export interface ParsedChapterImageMarker {
  role: ChapterImageRole;
  key: string;
  alt?: string;
  layout?: ChapterHeadLayout;
}

const HEAD_LAYOUTS = new Set<string>([
  "high",
  "left",
  "middle",
  "right",
  "low",
]);

const IMAGE_MARKER_REGEX =
  /^\[\[img:(art|flourish|scene|ending|crest|figure)(?:~([a-z]+))?:([^\]|]+?)(?:\|([^\]]*))?\]\]$/;

export function makeChapterImageMarker(
  role: ChapterImageRole,
  key: string,
  alt?: string,
  layout?: ChapterHeadLayout
): string {
  const cleanKey = key.replace(/[\]|]/g, "");
  const cleanAlt = (alt ?? "").replace(/[\]\r\n]+/g, " ").trim();
  const layoutSuffix =
    layout && layout !== "high" && (role === "art" || role === "flourish")
      ? `~${layout}`
      : "";
  return cleanAlt
    ? `[[img:${role}${layoutSuffix}:${cleanKey}|${cleanAlt}]]`
    : `[[img:${role}${layoutSuffix}:${cleanKey}]]`;
}

export function parseChapterImageMarker(
  text: string
): ParsedChapterImageMarker | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[[img:")) return null;
  const match = IMAGE_MARKER_REGEX.exec(trimmed);
  if (!match) return null;
  const rawLayout = match[2];
  return {
    role: match[1] as ChapterImageRole,
    layout:
      rawLayout && HEAD_LAYOUTS.has(rawLayout)
        ? (rawLayout as ChapterHeadLayout)
        : undefined,
    key: match[3],
    alt: match[4] ? match[4].trim() || undefined : undefined,
  };
}

export function isChapterImageMarker(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.startsWith("[[img:") && IMAGE_MARKER_REGEX.test(trimmed);
}

export function stripChapterImageMarkers(paragraphs: string[]): string[] {
  return paragraphs.filter((p) => !isChapterImageMarker(p));
}

export function resolveChapterImageRole(
  className: string,
  src: string
): ChapterImageRole {
  const hint = `${className} ${src}`;
  if (/(?:^|[-_\s/])(?:cover|bia)(?:[-_.\s]|$)/i.test(hint)) return "figure";
  if (/(?:scene|break|divider|separator|ornament-scene)/i.test(hint)) {
    if (/flourish/i.test(hint)) return "flourish";
    return "scene";
  }
  if (/(?:ending|tail-piece|end-piece|the-end)/i.test(hint)) return "ending";
  if (/(?:flourish|inline-ornament)/i.test(hint)) return "flourish";
  if (/(?:crest|emblem|badge|coat)/i.test(hint)) return "crest";
  if (/(?:^|[-_\s/])(?:art|head|header|illustration)(?:[-_.\s]|$)/i.test(hint)) {
    return "art";
  }
  return "figure";
}

export interface ChapterOpening {
  markers: ParsedChapterImageMarker[];
  /** Number of leading paragraph slots consumed by the opening header */
  count: number;
  layout: ChapterHeadLayout;
  art?: ParsedChapterImageMarker;
  flourish?: ParsedChapterImageMarker;
}

/** Groups leading art/ornament markers so the reader can rebuild the EPUB chapter head. */
export function resolveChapterOpening(paragraphs: string[]): ChapterOpening {
  const markers: ParsedChapterImageMarker[] = [];
  let i = 0;
  while (i < paragraphs.length) {
    const marker = parseChapterImageMarker(paragraphs[i]);
    if (!marker || marker.role === "scene" || marker.role === "ending" || marker.role === "figure") {
      break;
    }
    markers.push(marker);
    i += 1;
  }
  const art = markers.find((m) => m.role === "art" || m.role === "crest");
  const flourish = markers.find((m) => m.role === "flourish");
  const layout =
    markers.find((m) => m.layout)?.layout ??
    (flourish && art && markers.indexOf(flourish) < markers.indexOf(art)
      ? "low"
      : "high");
  return { markers, count: i, layout, art, flourish };
}
