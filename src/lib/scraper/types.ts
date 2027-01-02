export type ScrapeGateType = "cloudflare" | "captcha" | "login" | "paywall";

export interface ScrapeAccessGate {
  type: ScrapeGateType;
  message: string;
  url: string;
}

export interface ScrapedChapterLink {
  index: number;
  title: string;
  url: string;
  locked?: boolean;
}

export type ScrapedEbookFormat = "epub" | "txt" | "mobi" | "azw3" | "prc" | "pdf" | "external";

export interface ScrapedEbookLink {
  format: ScrapedEbookFormat;
  url: string;
  label: string;
  direct: boolean;
  requiresLogin?: boolean;
}

export interface ScrapedPreview {
  title: string;
  author: string;
  description: string;
  sourceUrl: string;
  chapters: ScrapedChapterLink[];
  isSingleChapter: boolean;
  coverUrl?: string;
  genres?: string[];
  status?: "ongoing" | "completed";
  adapterId: string;
  adapterLabel: string;
  hasMoreTocPages?: boolean;
  scannedTocPages?: number;
  nextChapterUrl?: string;
  ebookLinks?: ScrapedEbookLink[];
  gate?: ScrapeAccessGate;
}

export interface ScrapedChapterContent {
  index: number;
  title: string;
  paragraphs: string[];
  wordCount: number;
  nextUrl?: string;
  locked?: boolean;
}

export interface ScrapeSearchItem {
  title: string;
  author?: string;
  url: string;
  coverUrl?: string;
  sourceId: string;
  sourceLabel: string;
  badge?: string;
}

export interface ScraperSourceDescriptor {
  id: string;
  label: string;
  kind: "chapters" | "ebook" | "open-library";
  defaultDomain: string;
  supportsSearch: boolean;
  description: string;
}

export interface SourceSearchStatus {
  sourceId: string;
  label: string;
  ok: boolean;
  count: number;
  error?: string;
  gate?: ScrapeAccessGate;
}

export interface HtmlFetchResult {
  html: string;
  finalUrl: string;
  status: number;
  gate: ScrapeAccessGate | null;
}

export interface AdapterPreviewResult {
  title?: string;
  author?: string;
  description?: string;
  coverUrl?: string;
  genres?: string[];
  status?: "ongoing" | "completed";
  chapters?: ScrapedChapterLink[];
  tocPageUrls?: string[];
  ebookLinks?: ScrapedEbookLink[];
  nextChapterUrl?: string;
  gate?: ScrapeAccessGate;
}

export interface AdapterChapterResult {
  title?: string;
  paragraphs?: string[];
  nextUrl?: string;
  locked?: boolean;
}

export interface SiteAdapter {
  id: string;
  label: string;
  matchHost: (hostname: string) => boolean;
  search?: (
    query: string,
    domainOverride?: string
  ) => Promise<{ items: ScrapeSearchItem[]; gate?: ScrapeAccessGate }>;
  extractPreview?: (
    html: string,
    url: string,
    ctx: { maxTocPages: number }
  ) => Promise<AdapterPreviewResult>;
  extractChapter?: (
    html: string,
    url: string,
    index: number,
    fallbackTitle: string
  ) => AdapterChapterResult;
}
