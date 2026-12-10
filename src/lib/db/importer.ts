import JSZip from "jszip";
import type {
  BackupPayload,
  ParsedChapterInput,
  ParsedImportResult,
} from "@/types/novel";

const SPAM_PATTERNS: RegExp[] = [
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

const CHAPTER_HEADING_REGEX =
  /^(?:(?:quyển|tập|phần)\s*\d+[\s\-–—:·]*)*(?:chương|hồi|tiết|chapter)\s*\d+(?:\s*[:：.\-–—]\s*.*)?$/i;

function countWords(paragraphs: string[]): number {
  return paragraphs
    .join(" ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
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

    const isSpam = SPAM_PATTERNS.some((pattern) => pattern.test(trimmed));
    if (isSpam) {
      removedCount += 1;
      continue;
    }

    cleaned.push(trimmed);
  }

  return { cleaned, removedCount };
}

function splitParagraphs(lines: string[]): string[] {
  const paragraphs: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) {
      paragraphs.push(trimmed);
    }
  }
  return paragraphs;
}

export function parseTxtToChapters(
  rawText: string,
  fallbackTitle = "Truyện mới nhập"
): ParsedImportResult {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const { cleaned, removedCount } = stripSpamLines(rawLines);

  const chapters: ParsedChapterInput[] = [];
  let currentTitle = "";
  let currentLines: string[] = [];
  let preambleLines: string[] = [];
  let hasFoundHeading = false;

  for (const line of cleaned) {
    const trimmed = line.trim();
    if (trimmed && CHAPTER_HEADING_REGEX.test(trimmed)) {
      if (!hasFoundHeading) {
        hasFoundHeading = true;
        // Ignore short preamble metadata if headings exist, or keep if substantial
        if (preambleLines.filter(Boolean).length > 12) {
          const preParagraphs = splitParagraphs(preambleLines);
          if (preParagraphs.length > 0) {
            chapters.push({
              index: chapters.length + 1,
              title: "Mở đầu",
              paragraphs: preParagraphs,
              wordCount: countWords(preParagraphs),
            });
          }
        }
        preambleLines = [];
      } else {
        const paragraphs = splitParagraphs(currentLines);
        if (paragraphs.length > 0) {
          chapters.push({
            index: chapters.length + 1,
            title: currentTitle || `Chương ${chapters.length + 1}`,
            paragraphs,
            wordCount: countWords(paragraphs),
          });
        }
      }
      currentTitle = trimmed;
      currentLines = [];
    } else if (!hasFoundHeading) {
      preambleLines.push(trimmed);
    } else {
      currentLines.push(trimmed);
    }
  }

  if (hasFoundHeading) {
    const paragraphs = splitParagraphs(currentLines);
    if (paragraphs.length > 0) {
      chapters.push({
        index: chapters.length + 1,
        title: currentTitle || `Chương ${chapters.length + 1}`,
        paragraphs,
        wordCount: countWords(paragraphs),
      });
    }
  } else {
    const allParagraphs = splitParagraphs(preambleLines);
    if (allParagraphs.length > 0) {
      chapters.push({
        index: 1,
        title: "Chương 1",
        paragraphs: allParagraphs,
        wordCount: countWords(allParagraphs),
      });
    }
  }

  const cleanBaseName = fallbackTitle.replace(/\.(txt|epub|json)$/i, "").trim();

  return {
    suggestedTitle: cleanBaseName || "Truyện mới nhập",
    chapters,
    removedSpamLines: removedCount,
    sourceType: "txt",
  };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
}

function extractTagText(xml: string, tagName: string): string | undefined {
  const regex = new RegExp(
    `<(?:[a-z0-9_-]+:)?${tagName}[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${tagName}>`,
    "i"
  );
  const match = xml.match(regex);
  if (!match) return undefined;
  return decodeXmlEntities(match[1].replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function htmlToLines(html: string): { title?: string; lines: string[] } {
  const titleMatch =
    html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i) ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeXmlEntities(titleMatch[1].replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim()
    : undefined;

  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch ? bodyMatch[1] : html;

  const withoutScripts = bodyHtml
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");

  const withBreaks = withoutScripts
    .replace(/<(?:br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|li|blockquote|section|article|tr)>/gi, "\n");

  const plainText = decodeXmlEntities(withBreaks.replace(/<[^>]+>/g, ""));
  const lines = plainText
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  return { title, lines };
}

function resolveZipPath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split("#")[0].trim());
  if (!baseDir) return cleanHref.replace(/^\/+/, "");

  const parts = `${baseDir}/${cleanHref}`.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join("/");
}

function inferImageMimeType(path: string, declaredMediaType?: string): string {
  if (declaredMediaType && declaredMediaType.toLowerCase().startsWith("image/")) {
    return declaredMediaType.toLowerCase();
  }
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "image/jpeg";
}

function isImagePathOrType(href: string, mediaType?: string): boolean {
  if (mediaType && mediaType.toLowerCase().startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|gif|svg)$/i.test(href);
}

function findZipFileCaseInsensitive(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const direct = zip.file(targetPath);
  if (direct && !direct.dir) return direct;
  const lowerTarget = targetPath.toLowerCase();
  const matchedKey = Object.keys(zip.files).find(
    (k) => !zip.files[k].dir && k.toLowerCase() === lowerTarget
  );
  return matchedKey ? zip.files[matchedKey] : null;
}

async function extractImageFromCoverHtml(
  zip: JSZip,
  htmlPath: string
): Promise<{ entry: JSZip.JSZipObject; path: string } | null> {
  const htmlEntry = findZipFileCaseInsensitive(zip, htmlPath);
  if (!htmlEntry) return null;
  const html = await htmlEntry.async("string");
  const imgMatch =
    html.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i) ||
    html.match(/<image\b[^>]*\b(?:xlink:)?href=["']([^"']+)["']/i);
  if (!imgMatch) return null;

  const htmlDir = htmlPath.includes("/")
    ? htmlPath.slice(0, htmlPath.lastIndexOf("/"))
    : "";
  const resolvedImgPath = resolveZipPath(htmlDir, imgMatch[1]);
  const entry = findZipFileCaseInsensitive(zip, resolvedImgPath);
  if (!entry) return null;
  return { entry, path: resolvedImgPath };
}

export async function parseEpubBuffer(
  buffer: ArrayBuffer,
  fallbackTitle = "Truyện EPUB"
): Promise<ParsedImportResult> {
  const zip = await JSZip.loadAsync(buffer);
  let opfPath: string | null = null;

  const containerFile = zip.file("META-INF/container.xml");
  if (containerFile) {
    const containerXml = await containerFile.async("string");
    const rootfileMatch = containerXml.match(/full-path=["']([^"']+)["']/i);
    if (rootfileMatch) {
      opfPath = rootfileMatch[1];
    }
  }

  if (!opfPath) {
    const opfEntry = Object.keys(zip.files).find((name) =>
      name.toLowerCase().endsWith(".opf")
    );
    opfPath = opfEntry ?? null;
  }

  let suggestedTitle = fallbackTitle.replace(/\.epub$/i, "").trim() || "Truyện EPUB";
  let suggestedAuthor: string | undefined;
  let suggestedDescription: string | undefined;
  let suggestedCoverUrl: string | undefined;
  const orderedHtmlPaths: string[] = [];

  interface ManifestItem {
    id: string;
    href: string;
    mediaType: string;
    properties: string;
  }

  let coverCandidate: { entry: JSZip.JSZipObject; path: string; mediaType?: string } | null = null;

  if (opfPath && zip.file(opfPath)) {
    const opfXml = await zip.file(opfPath)!.async("string");
    const opfDir = opfPath.includes("/")
      ? opfPath.slice(0, opfPath.lastIndexOf("/"))
      : "";

    const titleFromOpf = extractTagText(opfXml, "title");
    const authorFromOpf = extractTagText(opfXml, "creator");
    const descFromOpf = extractTagText(opfXml, "description");

    if (titleFromOpf) suggestedTitle = titleFromOpf;
    if (authorFromOpf) suggestedAuthor = authorFromOpf;
    if (descFromOpf) suggestedDescription = descFromOpf;

    const manifest = new Map<string, ManifestItem>();
    const itemRegex = /<item\b([^>]+)\/?>/gi;
    let itemMatch: RegExpExecArray | null;
    while ((itemMatch = itemRegex.exec(opfXml)) !== null) {
      const attrs = itemMatch[1];
      const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
      const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
      const typeMatch = attrs.match(/\bmedia-type=["']([^"']+)["']/i);
      const propMatch = attrs.match(/\bproperties=["']([^"']+)["']/i);
      if (idMatch && hrefMatch) {
        manifest.set(idMatch[1], {
          id: idMatch[1],
          href: hrefMatch[1],
          mediaType: typeMatch?.[1] ?? "",
          properties: propMatch?.[1] ?? "",
        });
      }
    }

    // 1) EPUB 3: properties="cover-image"
    for (const item of manifest.values()) {
      if (/\bcover-image\b/i.test(item.properties)) {
        const resolved = resolveZipPath(opfDir, item.href);
        const entry = findZipFileCaseInsensitive(zip, resolved);
        if (entry) {
          coverCandidate = { entry, path: resolved, mediaType: item.mediaType };
          break;
        }
      }
    }

    // 2) EPUB 2: <meta name="cover" content="cover-id" />
    if (!coverCandidate) {
      const metaTagRegex = /<meta\b([^>]+)\/?>/gi;
      let metaMatch: RegExpExecArray | null;
      while ((metaMatch = metaTagRegex.exec(opfXml)) !== null) {
        const attrs = metaMatch[1];
        const nameMatch = attrs.match(/\bname=["']cover["']/i);
        const contentMatch = attrs.match(/\bcontent=["']([^"']+)["']/i);
        if (nameMatch && contentMatch) {
          const coverIdOrHref = contentMatch[1].trim();
          const item = manifest.get(coverIdOrHref);
          if (item) {
            const resolved = resolveZipPath(opfDir, item.href);
            if (isImagePathOrType(item.href, item.mediaType)) {
              const entry = findZipFileCaseInsensitive(zip, resolved);
              if (entry) {
                coverCandidate = { entry, path: resolved, mediaType: item.mediaType };
                break;
              }
            } else {
              const fromHtml = await extractImageFromCoverHtml(zip, resolved);
              if (fromHtml) {
                coverCandidate = fromHtml;
                break;
              }
            }
          } else {
            const resolved = resolveZipPath(opfDir, coverIdOrHref);
            const entry = findZipFileCaseInsensitive(zip, resolved);
            if (entry && isImagePathOrType(resolved)) {
              coverCandidate = { entry, path: resolved };
              break;
            }
          }
        }
      }
    }

    // 3) Manifest image item whose id or href mentions cover/bia
    if (!coverCandidate) {
      for (const item of manifest.values()) {
        if (
          isImagePathOrType(item.href, item.mediaType) &&
          /(?:^|[/_-])(cover|bia)(?:[._-]|$)/i.test(`${item.id} ${item.href}`)
        ) {
          const resolved = resolveZipPath(opfDir, item.href);
          const entry = findZipFileCaseInsensitive(zip, resolved);
          if (entry) {
            coverCandidate = { entry, path: resolved, mediaType: item.mediaType };
            break;
          }
        }
      }
    }

    // 4) Guide <reference type="cover" href="...xhtml" />
    if (!coverCandidate) {
      const guideMatch = opfXml.match(
        /<reference\b[^>]*\btype=["']cover["'][^>]*\bhref=["']([^"']+)["']|<reference\b[^>]*\bhref=["']([^"']+)["'][^>]*\btype=["']cover["']/i
      );
      const guideHref = guideMatch?.[1] ?? guideMatch?.[2];
      if (guideHref) {
        const resolved = resolveZipPath(opfDir, guideHref);
        const fromHtml = await extractImageFromCoverHtml(zip, resolved);
        if (fromHtml) {
          coverCandidate = fromHtml;
        }
      }
    }

    const itemrefRegex = /<itemref\b([^>]+)\/?>/gi;
    let refMatch: RegExpExecArray | null;
    while ((refMatch = itemrefRegex.exec(opfXml)) !== null) {
      const idrefMatch = refMatch[1].match(/\bidref=["']([^"']+)["']/i);
      if (!idrefMatch) continue;
      const item = manifest.get(idrefMatch[1]);
      if (!item) continue;
      if (
        item.mediaType.includes("html") ||
        /\.(x?html?|htm)$/i.test(item.href)
      ) {
        orderedHtmlPaths.push(resolveZipPath(opfDir, item.href));
      }
    }

    // 5) Check first spine page (often cover.xhtml / titlepage.xhtml) if still no cover
    if (!coverCandidate && orderedHtmlPaths.length > 0) {
      const firstPath = orderedHtmlPaths[0];
      if (/cover|title|bia/i.test(firstPath)) {
        const fromHtml = await extractImageFromCoverHtml(zip, firstPath);
        if (fromHtml) {
          coverCandidate = fromHtml;
        }
      }
    }
  }

  // 6) Fallback scan of ZIP image entries
  if (!coverCandidate) {
    const allImageKeys = Object.keys(zip.files)
      .filter((name) => !zip.files[name].dir && /\.(jpe?g|png|webp|gif)$/i.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const preferredKey =
      allImageKeys.find((name) => /cover|bia/i.test(name)) ??
      (allImageKeys.length === 1 ? allImageKeys[0] : undefined);

    if (preferredKey) {
      coverCandidate = { entry: zip.files[preferredKey], path: preferredKey };
    }
  }

  if (coverCandidate) {
    try {
      const mime = inferImageMimeType(coverCandidate.path, coverCandidate.mediaType);
      const base64 = await coverCandidate.entry.async("base64");
      if (base64) {
        suggestedCoverUrl = `data:${mime};base64,${base64}`;
      }
    } catch {
      // Non-fatal: fall back to generated cover if image entry is corrupt
    }
  }

  if (orderedHtmlPaths.length === 0) {
    const fallbackEntries = Object.keys(zip.files)
      .filter(
        (name) =>
          !zip.files[name].dir &&
          /\.(x?html?|htm)$/i.test(name) &&
          !/nav|toc|cover/i.test(name)
      )
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    orderedHtmlPaths.push(...fallbackEntries);
  }

  const chapters: ParsedChapterInput[] = [];
  let totalRemovedSpam = 0;

  for (const path of orderedHtmlPaths) {
    const entry = zip.file(path);
    if (!entry) continue;

    const html = await entry.async("string");
    const { title, lines } = htmlToLines(html);
    const { cleaned, removedCount } = stripSpamLines(lines);
    totalRemovedSpam += removedCount;

    const paragraphs = splitParagraphs(cleaned);
    // Skip empty/cover/tiny TOC fragments
    if (paragraphs.length === 0 || countWords(paragraphs) < 15) {
      continue;
    }

    const chapterIndex = chapters.length + 1;
    const resolvedTitle =
      title && title.length <= 120 && title.toLowerCase() !== suggestedTitle.toLowerCase()
        ? title
        : paragraphs[0] && CHAPTER_HEADING_REGEX.test(paragraphs[0])
          ? paragraphs[0]
          : `Chương ${chapterIndex}`;

    chapters.push({
      index: chapterIndex,
      title: resolvedTitle,
      paragraphs,
      wordCount: countWords(paragraphs),
    });
  }

  return {
    suggestedTitle,
    suggestedAuthor,
    suggestedDescription,
    suggestedCoverUrl,
    chapters,
    removedSpamLines: totalRemovedSpam,
    sourceType: "epub",
  };
}

export async function parseImportedFile(
  file: File
): Promise<ParsedImportResult | BackupPayload> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith(".json")) {
    const raw = await file.text();
    const parsed = JSON.parse(raw) as unknown;

    if (
      parsed &&
      typeof parsed === "object" &&
      "version" in parsed &&
      (parsed as BackupPayload).version === 1 &&
      "novels" in parsed
    ) {
      return parsed as BackupPayload;
    }

    if (
      parsed &&
      typeof parsed === "object" &&
      "chapters" in parsed &&
      Array.isArray((parsed as { chapters: unknown[] }).chapters)
    ) {
      const obj = parsed as {
        title?: string;
        author?: string;
        description?: string;
        chapters: Array<{
          title?: string;
          paragraphs?: string[];
          content?: string;
        }>;
      };

      let removedSpamLines = 0;
      const chapters: ParsedChapterInput[] = obj.chapters
        .map((ch, idx) => {
          const rawLines = Array.isArray(ch.paragraphs)
            ? ch.paragraphs
            : typeof ch.content === "string"
              ? ch.content.split(/\r?\n/)
              : [];
          const { cleaned, removedCount } = stripSpamLines(rawLines);
          removedSpamLines += removedCount;
          const paragraphs = splitParagraphs(cleaned);
          return {
            index: idx + 1,
            title: ch.title?.trim() || `Chương ${idx + 1}`,
            paragraphs,
            wordCount: countWords(paragraphs),
          };
        })
        .filter((ch) => ch.paragraphs.length > 0);

      return {
        suggestedTitle:
          obj.title?.trim() || file.name.replace(/\.json$/i, "") || "Truyện JSON",
        suggestedAuthor: obj.author?.trim(),
        suggestedDescription: obj.description?.trim(),
        chapters,
        removedSpamLines,
        sourceType: "json",
      };
    }

    throw new Error("File JSON không phải định dạng sao lưu hoặc truyện hợp lệ.");
  }

  if (lowerName.endsWith(".epub")) {
    const buffer = await file.arrayBuffer();
    return parseEpubBuffer(buffer, file.name);
  }

  const text = await file.text();
  return parseTxtToChapters(text, file.name);
}
