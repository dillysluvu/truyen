import { stripDuplicateChapterTitle } from "@/lib/db/chapterTitleUtils";
import {
  GENERIC_ADAPTER,
  SITE_ADAPTERS,
  resolveAdapterForUrl,
  searchCustomDomain,
} from "./adapters";
import { fetchHtmlPage } from "./httpClient";
import {
  extractChapterLinksFromHtml,
  extractEbookDownloadLinks,
  extractFirstMatch,
  extractNextChapterUrl,
  extractParagraphsSmart,
  extractRichMetadata,
  extractTocPageLinks,
  isPaywalledChapter,
} from "./readability";
import type {
  ScrapeAccessGate,
  ScrapeSearchItem,
  ScrapedChapterContent,
  ScrapedChapterLink,
  ScrapedPreview,
  SourceSearchStatus,
} from "./types";

function dedupeAndReindexChapters(list: ScrapedChapterLink[]): ScrapedChapterLink[] {
  const seen = new Set<string>();
  const out: ScrapedChapterLink[] = [];
  for (const item of list) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    out.push({
      ...item,
      index: out.length + 1,
    });
  }
  return out;
}

export function extractChapterContentV2(
  html: string,
  url: string,
  index: number,
  fallbackTitle: string
): ScrapedChapterContent {
  const title =
    extractFirstMatch(html, [
      /<a[^>]*class=["'][^"']*chapter-title[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
      /<h2[^>]*class=["'][^"']*chapter-title[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i,
      /<h1[^>]*class=["'][^"']*chapter-title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i,
      /<h1[^>]*>([\s\S]*?)<\/h1>/i,
      /<h2[^>]*>([\s\S]*?)<\/h2>/i,
    ]) || fallbackTitle;

  const paragraphs = extractParagraphsSmart(html);
  const resolvedTitle = title || `Chương ${index}`;
  const cleanedParagraphs = stripDuplicateChapterTitle(resolvedTitle, paragraphs);
  const locked = isPaywalledChapter(html, cleanedParagraphs);
  const wordCount = cleanedParagraphs.join(" ").trim().split(/\s+/).filter(Boolean).length;
  const nextUrl = extractNextChapterUrl(html, url);

  return {
    index,
    title: resolvedTitle,
    paragraphs: cleanedParagraphs,
    wordCount,
    ...(nextUrl ? { nextUrl } : {}),
    ...(locked ? { locked: true } : {}),
  };
}

export async function buildPreviewV2(
  url: string,
  options?: { maxTocPages?: number }
): Promise<
  { ok: true; preview: ScrapedPreview } | { ok: false; error: string; gate: ScrapeAccessGate }
> {
  const maxTocPages = Math.max(1, Math.min(80, options?.maxTocPages ?? 12));
  const pageRes = await fetchHtmlPage(url);
  if (pageRes.gate && pageRes.status >= 400) {
    return {
      ok: false,
      error: pageRes.gate.message,
      gate: pageRes.gate,
    };
  }

  const adapter = resolveAdapterForUrl(pageRes.finalUrl);
  const baseMeta = extractRichMetadata(pageRes.html, pageRes.finalUrl);
  const adapterRes = adapter.extractPreview
    ? await adapter.extractPreview(pageRes.html, pageRes.finalUrl, {
        maxTocPages,
      })
    : await GENERIC_ADAPTER.extractPreview!(pageRes.html, pageRes.finalUrl, {
        maxTocPages,
      });

  let chapters: ScrapedChapterLink[] = [...(adapterRes.chapters ?? [])];
  const tocPageUrls = adapterRes.tocPageUrls ?? extractTocPageLinks(pageRes.html, pageRes.finalUrl);
  const pagesToFetch = tocPageUrls.slice(0, Math.max(0, maxTocPages - 1));
  let scannedTocPages = 1;

  if (pagesToFetch.length > 0) {
    const CONCURRENCY = 4;
    for (let i = 0; i < pagesToFetch.length; i += CONCURRENCY) {
      const batch = pagesToFetch.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.allSettled(
        batch.map((tocUrl) =>
          fetchHtmlPage(tocUrl, { timeoutMs: 12000, referer: pageRes.finalUrl })
        )
      );
      let stoppedByGate = false;
      for (let j = 0; j < batchResults.length; j += 1) {
        const result = batchResults[j];
        if (result.status !== "fulfilled") continue;
        if (result.value.gate && result.value.status >= 400) {
          stoppedByGate = true;
          continue;
        }
        scannedTocPages += 1;
        chapters.push(...extractChapterLinksFromHtml(result.value.html, batch[j]));
      }
      if (stoppedByGate) break;
    }
  }

  chapters = dedupeAndReindexChapters(chapters);
  const ebookLinks =
    adapterRes.ebookLinks ?? extractEbookDownloadLinks(pageRes.html, pageRes.finalUrl);
  const isSingleChapter = chapters.length === 0;
  const nextChapterUrl =
    adapterRes.nextChapterUrl ??
    (isSingleChapter ? extractNextChapterUrl(pageRes.html, pageRes.finalUrl) : undefined);

  const preview: ScrapedPreview = {
    title: adapterRes.title || baseMeta.title,
    author: adapterRes.author || baseMeta.author,
    description: adapterRes.description ?? baseMeta.description,
    sourceUrl: pageRes.finalUrl,
    chapters: isSingleChapter
      ? [
          {
            index: 1,
            title: adapterRes.title || baseMeta.title || "Chương 1",
            url: pageRes.finalUrl,
          },
        ]
      : chapters,
    isSingleChapter,
    ...(adapterRes.coverUrl || baseMeta.coverUrl
      ? { coverUrl: adapterRes.coverUrl || baseMeta.coverUrl }
      : {}),
    ...(adapterRes.genres || baseMeta.genres
      ? { genres: adapterRes.genres || baseMeta.genres }
      : {}),
    ...(adapterRes.status || baseMeta.status
      ? { status: adapterRes.status || baseMeta.status }
      : {}),
    adapterId: adapter.id,
    adapterLabel: adapter.label,
    ...(tocPageUrls.length > pagesToFetch.length ? { hasMoreTocPages: true } : {}),
    ...(scannedTocPages > 1 ? { scannedTocPages } : {}),
    ...(nextChapterUrl ? { nextChapterUrl } : {}),
    ...(ebookLinks.length > 0 ? { ebookLinks } : {}),
    ...(adapterRes.gate || pageRes.gate
      ? { gate: adapterRes.gate ?? pageRes.gate ?? undefined }
      : {}),
  };

  return { ok: true, preview };
}

export async function fetchChaptersBatchV2(targets: ScrapedChapterLink[]): Promise<{
  chapters: ScrapedChapterContent[];
  stoppedByGate?: ScrapeAccessGate;
  skippedLockedCount: number;
}> {
  const results: ScrapedChapterContent[] = [];
  let stoppedByGate: ScrapeAccessGate | undefined;
  let skippedLockedCount = 0;

  const CONCURRENCY = 4;
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    if (stoppedByGate) break;
    const batch = targets.slice(i, i + CONCURRENCY);
    const batchOutcomes = await Promise.all(
      batch.map(async (target) => {
        if (target.locked) {
          return { kind: "locked" as const };
        }
        const pageRes = await fetchHtmlPage(target.url);
        if (pageRes.gate && pageRes.status >= 400) {
          return { kind: "gate" as const, gate: pageRes.gate };
        }
        const content = extractChapterContentV2(
          pageRes.html,
          pageRes.finalUrl,
          target.index,
          target.title
        );
        if (content.locked) {
          return { kind: "locked" as const, url: target.url };
        }
        return { kind: "ok" as const, content };
      })
    );

    for (const outcome of batchOutcomes) {
      if (outcome.kind === "ok") {
        results.push(outcome.content);
      } else if (outcome.kind === "locked") {
        skippedLockedCount += 1;
        if (!stoppedByGate && outcome.url) {
          stoppedByGate = {
            type: "paywall",
            message:
              "Phát hiện chương khóa VIP/trả phí. Đã dừng tự động và giữ nguyên các chương miễn phí đã tải.",
            url: outcome.url,
          };
        }
      } else if (outcome.kind === "gate") {
        stoppedByGate = outcome.gate;
        break;
      }
    }
  }

  return {
    chapters: results,
    ...(stoppedByGate ? { stoppedByGate } : {}),
    skippedLockedCount,
  };
}

export async function walkNextChaptersV2(params: {
  startUrl: string;
  startIndex?: number;
  count?: number;
}): Promise<{
  chapters: ScrapedChapterContent[];
  nextUrl?: string;
  stoppedByGate?: ScrapeAccessGate;
}> {
  const maxChapters = Math.max(1, Math.min(25, Math.floor(params.count ?? 10)));
  let currentUrl: string | undefined = params.startUrl;
  let currentIndex = Math.max(1, Math.floor(params.startIndex ?? 1));
  const visited = new Set<string>();
  const chapters: ScrapedChapterContent[] = [];
  let stoppedByGate: ScrapeAccessGate | undefined;

  while (currentUrl && chapters.length < maxChapters) {
    if (visited.has(currentUrl)) break;
    visited.add(currentUrl);

    const pageRes = await fetchHtmlPage(currentUrl);
    if (pageRes.gate && pageRes.status >= 400) {
      stoppedByGate = pageRes.gate;
      break;
    }
    const content = extractChapterContentV2(
      pageRes.html,
      pageRes.finalUrl,
      currentIndex,
      `Chương ${currentIndex}`
    );
    if (content.locked) {
      stoppedByGate = {
        type: "paywall",
        message:
          "Đã gặp chương khóa VIP/trả phí. Dừng lần theo chương tiếp và giữ các chương miễn phí đã tải.",
        url: pageRes.finalUrl,
      };
      currentUrl = undefined;
      break;
    }

    chapters.push(content);
    currentIndex += 1;
    currentUrl = content.nextUrl && !visited.has(content.nextUrl) ? content.nextUrl : undefined;
  }

  return {
    chapters,
    ...(currentUrl ? { nextUrl: currentUrl } : {}),
    ...(stoppedByGate ? { stoppedByGate } : {}),
  };
}

export async function searchNovelsMultiSource(params: {
  query: string;
  sources?: string[];
  customDomains?: string[];
}): Promise<{
  items: ScrapeSearchItem[];
  sourceStatuses: SourceSearchStatus[];
}> {
  const query = params.query.trim();
  if (query.length < 2) {
    return { items: [], sourceStatuses: [] };
  }

  const requestedSet =
    Array.isArray(params.sources) && params.sources.length > 0 ? new Set(params.sources) : null;

  const adapters = SITE_ADAPTERS.filter(
    (a) => typeof a.search === "function" && (!requestedSet || requestedSet.has(a.id))
  );

  const customDomains = Array.isArray(params.customDomains)
    ? params.customDomains
        .map((d) => d.trim())
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const tasks: Array<
    Promise<{
      status: SourceSearchStatus;
      items: ScrapeSearchItem[];
    }>
  > = [];

  for (const adapter of adapters) {
    tasks.push(
      (async () => {
        try {
          const result = await adapter.search!(query);
          return {
            items: result.items,
            status: {
              sourceId: adapter.id,
              label: adapter.label,
              ok: !result.gate,
              count: result.items.length,
              ...(result.gate ? { gate: result.gate, error: result.gate.message } : {}),
            },
          };
        } catch (err) {
          return {
            items: [],
            status: {
              sourceId: adapter.id,
              label: adapter.label,
              ok: false,
              count: 0,
              error: err instanceof Error ? err.message : "Lỗi kết nối nguồn.",
            },
          };
        }
      })()
    );
  }

  for (const domain of customDomains) {
    tasks.push(
      (async () => {
        try {
          const items = await searchCustomDomain(query, domain);
          return {
            items,
            status: {
              sourceId: `custom:${domain}`,
              label: domain,
              ok: true,
              count: items.length,
            },
          };
        } catch (err) {
          return {
            items: [],
            status: {
              sourceId: `custom:${domain}`,
              label: domain,
              ok: false,
              count: 0,
              error: err instanceof Error ? err.message : "Lỗi kết nối nguồn.",
            },
          };
        }
      })()
    );
  }

  const settled = await Promise.allSettled(tasks);
  const seenUrls = new Set<string>();
  const items: ScrapeSearchItem[] = [];
  const sourceStatuses: SourceSearchStatus[] = [];

  for (const outcome of settled) {
    if (outcome.status !== "fulfilled") continue;
    sourceStatuses.push(outcome.value.status);
    for (const item of outcome.value.items) {
      if (seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      items.push(item);
    }
  }

  return { items, sourceStatuses };
}
