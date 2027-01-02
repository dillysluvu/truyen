import { fetchHtmlPage, normalizeSameDomainUrl, stripTags } from "./httpClient";
import {
  extractChapterLinksFromHtml,
  extractEbookDownloadLinks,
  extractFirstMatch,
  extractRichMetadata,
  extractTocPageLinks,
  resolveSafeImageUrl,
} from "./readability";
import type {
  AdapterPreviewResult,
  ScrapedChapterLink,
  ScrapedEbookLink,
  ScrapeSearchItem,
  ScraperSourceDescriptor,
  SiteAdapter,
} from "./types";

export const BUILTIN_SOURCES: ScraperSourceDescriptor[] = [
  {
    id: "wikisource",
    label: "Wikisource VN",
    kind: "open-library",
    defaultDomain: "vi.wikisource.org",
    supportsSearch: true,
    description: "Kho văn học mở tiếng Việt, hỗ trợ xuất thẳng EPUB qua WSExport.",
  },
  {
    id: "gutendex",
    label: "Gutenberg",
    kind: "open-library",
    defaultDomain: "gutenberg.org",
    supportsSearch: true,
    description: "Kho sách công cộng quốc tế miễn phí định dạng EPUB.",
  },
  {
    id: "truyenfull",
    label: "TruyenFull",
    kind: "chapters",
    defaultDomain: "truyenfull.vision",
    supportsSearch: true,
    description: "Đọc truyện từng chương, hỗ trợ quét mục lục nhiều trang.",
  },
  {
    id: "truyenhh",
    label: "TruyenHH",
    kind: "chapters",
    defaultDomain: "truyenhh.com",
    supportsSearch: true,
    description: "Đọc truyện chữ từng chương kèm phân trang mục lục.",
  },
  {
    id: "sstruyen",
    label: "SSTruyen",
    kind: "chapters",
    defaultDomain: "sstruyen.vn",
    supportsSearch: true,
    description: "Kho truyện chữ phân trang mục lục và bóc nội dung tự động.",
  },
  {
    id: "tangthuvien",
    label: "Tàng Thư Viện",
    kind: "chapters",
    defaultDomain: "truyen.tangthuvien.vn",
    supportsSearch: true,
    description: "Hỗ trợ gọi mục lục công khai theo story_id cho truyện dài.",
  },
  {
    id: "dtv-ebook",
    label: "DTV-eBook",
    kind: "ebook",
    defaultDomain: "dtv-ebook.com.vn",
    supportsSearch: true,
    description: "Tự động bắt link tải EPUB/TXT trực tiếp hoặc link kho ngoài.",
  },
  {
    id: "webnovel",
    label: "Webnovel",
    kind: "chapters",
    defaultDomain: "webnovel.vn",
    supportsSearch: false,
    description: "Chỉ đọc các chương mở công khai; tự bỏ qua chương VIP khóa.",
  },
  {
    id: "tve-4u",
    label: "TVE-4U",
    kind: "ebook",
    defaultDomain: "tve-4u.org",
    supportsSearch: false,
    description: "Đọc thông tin bài viết công khai; báo rõ tệp cần đăng nhập.",
  },
];

function extractSearchResultsGeneric(
  html: string,
  baseUrl: string,
  sourceId: string,
  sourceLabel: string
): ScrapeSearchItem[] {
  const seen = new Set<string>();
  const items: ScrapeSearchItem[] = [];

  const cardPatterns = [
    /<div[^>]*class=["'][^"']*row[^"']*["'][^>]*>([\s\S]{0,1600}?)<\/div>\s*<\/div>/gi,
    /<article[^>]*>([\s\S]{0,2000}?)<\/article>/gi,
    /<li[^>]*>([\s\S]{0,1500}?)<\/li>/gi,
  ];

  const pushCandidate = (blockHtml: string) => {
    const titleMatch =
      blockHtml.match(
        /<h[234][^>]*class=["'][^"']*(?:truyen-title|title|book-title|entry-title)[^"']*["'][^>]*>[\s\S]*?<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/i
      ) ??
      blockHtml.match(/<h[234][^>]*>[\s\S]*?<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/i) ??
      blockHtml.match(
        /<a[^>]+href=["']([^"'#]+)["'][^>]*class=["'][^"']*(?:title|truyen)[^"']*["'][^>]*>([\s\S]*?)<\/a>/i
      );

    if (!titleMatch) return;
    const url = normalizeSameDomainUrl(titleMatch[1], baseUrl);
    const title = stripTags(titleMatch[2]);
    if (!url || !title || title.length < 2 || seen.has(url)) return;
    if (/\/(?:tim-kiem|search|the-loai|danh-sach|tag|category)\b/i.test(url)) {
      return;
    }

    const author = extractFirstMatch(blockHtml, [
      /<span[^>]*class=["'][^"']*author[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
      /<a[^>]*class=["'][^"']*author[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
    ]);
    const imgMatch = blockHtml.match(/<img[^>]+(?:data-src|src)=["']([^"']+)["']/i);
    const coverUrl = resolveSafeImageUrl(imgMatch?.[1], baseUrl);

    seen.add(url);
    items.push({
      title,
      ...(author ? { author } : {}),
      url,
      ...(coverUrl ? { coverUrl } : {}),
      sourceId,
      sourceLabel,
    });
  };

  for (const re of cardPatterns) {
    for (const m of html.matchAll(re)) {
      pushCandidate(m[1] ?? m[0]);
      if (items.length >= 12) return items;
    }
    if (items.length >= 3) return items;
  }

  return items;
}

const wikisourceAdapter: SiteAdapter = {
  id: "wikisource",
  label: "Wikisource VN",
  matchHost: (h) => h === "vi.wikisource.org" || h.endsWith(".wikisource.org"),
  async search(query) {
    const apiUrl = `https://vi.wikisource.org/w/api.php?action=opensearch&search=${encodeURIComponent(
      query
    )}&limit=10&namespace=0&format=json`;
    const res = await fetchHtmlPage(apiUrl, {
      timeoutMs: 6000,
      accept: "application/json",
    });
    if (res.gate) return { items: [], gate: res.gate };
    try {
      const parsed = JSON.parse(res.html) as [string, string[], string[], string[]];
      const titles = Array.isArray(parsed[1]) ? parsed[1] : [];
      const urls = Array.isArray(parsed[3]) ? parsed[3] : [];
      const items: ScrapeSearchItem[] = [];
      for (let i = 0; i < Math.min(titles.length, urls.length); i += 1) {
        if (!titles[i] || !urls[i]) continue;
        items.push({
          title: titles[i],
          url: urls[i],
          sourceId: "wikisource",
          sourceLabel: "Wikisource VN",
          badge: "EPUB mở",
        });
      }
      return { items };
    } catch {
      return { items: [] };
    }
  },
  async extractPreview(html, url): Promise<AdapterPreviewResult> {
    const parsed = new URL(url);
    const pageTitle = decodeURIComponent(
      parsed.pathname.replace(/^\/wiki\//i, "").replace(/_/g, " ")
    ).trim();
    const meta = extractRichMetadata(html, url);
    const ebookLinks: ScrapedEbookLink[] = [];
    if (pageTitle) {
      ebookLinks.push({
        format: "epub",
        url: `https://ws-export.wmcloud.org/?lang=vi&format=epub&page=${encodeURIComponent(
          pageTitle
        )}`,
        label: "Xuất EPUB trực tiếp (WSExport)",
        direct: true,
      });
    }

    const contentMatch = html.match(
      /<div[^>]*id=["']mw-content-text["'][^>]*>([\s\S]*?)<div[^>]*class=["'][^"']*printfooter/i
    );
    const area = contentMatch?.[1] ?? html;
    const chapters: ScrapedChapterLink[] = [];
    const seen = new Set<string>();
    for (const m of area.matchAll(
      /<a[^>]+href=["'](\/wiki\/[^"'#:]+)["'][^>]*>([\s\S]*?)<\/a>/gi
    )) {
      const href = m[1];
      const label = stripTags(m[2]);
      if (!label) continue;
      if (
        !/(?:chương|hồi|quyển|phần|tập|tiết|chapter)\s*\d+/i.test(label) &&
        !href.startsWith(`${parsed.pathname}/`)
      ) {
        continue;
      }
      const resolved = normalizeSameDomainUrl(href, url);
      if (!resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      chapters.push({ index: chapters.length + 1, title: label, url: resolved });
    }

    return {
      title: pageTitle || meta.title,
      author: meta.author,
      description: meta.description,
      coverUrl: meta.coverUrl,
      chapters,
      ebookLinks,
    };
  },
};

const gutendexAdapter: SiteAdapter = {
  id: "gutendex",
  label: "Gutenberg",
  matchHost: (h) => h === "gutenberg.org" || h.endsWith(".gutenberg.org") || h === "gutendex.com",
  async search(query) {
    const apiUrl = `https://gutendex.com/books/?search=${encodeURIComponent(query)}`;
    const res = await fetchHtmlPage(apiUrl, {
      timeoutMs: 6000,
      accept: "application/json",
    });
    if (res.gate) return { items: [], gate: res.gate };
    try {
      const data = JSON.parse(res.html) as {
        results?: Array<{
          id: number;
          title: string;
          authors?: Array<{ name?: string }>;
          formats?: Record<string, string>;
        }>;
      };
      const items: ScrapeSearchItem[] = [];
      for (const book of (data.results ?? []).slice(0, 10)) {
        const epubUrl =
          book.formats?.["application/epub+zip"] ??
          `https://www.gutenberg.org/ebooks/${book.id}.epub.images`;
        const coverUrl = book.formats?.["image/jpeg"];
        items.push({
          title: book.title,
          author: book.authors
            ?.map((a) => a.name)
            .filter(Boolean)
            .join(", "),
          url: epubUrl,
          ...(coverUrl ? { coverUrl } : {}),
          sourceId: "gutendex",
          sourceLabel: "Gutenberg",
          badge: "EPUB trực tiếp",
        });
      }
      return { items };
    } catch {
      return { items: [] };
    }
  },
};

const truyenFullAdapter: SiteAdapter = {
  id: "truyenfull",
  label: "TruyenFull",
  matchHost: (h) => h.includes("truyenfull"),
  async search(query, domainOverride) {
    const domain = (domainOverride || "truyenfull.vision")
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "");
    const searchUrl = `https://${domain}/tim-kiem/?tukhoa=${encodeURIComponent(query)}`;
    const res = await fetchHtmlPage(searchUrl, { timeoutMs: 6000 });
    if (res.gate) return { items: [], gate: res.gate };
    return {
      items: extractSearchResultsGeneric(res.html, res.finalUrl, "truyenfull", "TruyenFull"),
    };
  },
  async extractPreview(html, url) {
    const meta = extractRichMetadata(html, url);
    return {
      ...meta,
      chapters: extractChapterLinksFromHtml(html, url),
      tocPageUrls: extractTocPageLinks(html, url),
    };
  },
};

const truyenHHAdapter: SiteAdapter = {
  id: "truyenhh",
  label: "TruyenHH",
  matchHost: (h) =>
    h.includes("truyenhh") ||
    h === "truyenh.com" ||
    h.endsWith(".truyenh.com") ||
    h.includes("truyenchu"),
  async search(query, domainOverride) {
    const domain = (domainOverride || "truyenhh.com")
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "");
    const searchUrl = `https://${domain}/tim-kiem?tukhoa=${encodeURIComponent(query)}`;
    const res = await fetchHtmlPage(searchUrl, { timeoutMs: 6000 });
    if (res.gate) return { items: [], gate: res.gate };
    return {
      items: extractSearchResultsGeneric(res.html, res.finalUrl, "truyenhh", "TruyenHH"),
    };
  },
  async extractPreview(html, url) {
    const meta = extractRichMetadata(html, url);
    return {
      ...meta,
      chapters: extractChapterLinksFromHtml(html, url),
      tocPageUrls: extractTocPageLinks(html, url),
    };
  },
};

const sstruyenAdapter: SiteAdapter = {
  id: "sstruyen",
  label: "SSTruyen",
  matchHost: (h) => h.includes("sstruyen"),
  async search(query, domainOverride) {
    const domain = (domainOverride || "sstruyen.vn")
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "");
    const searchUrl = `https://${domain}/tim-kiem?tukhoa=${encodeURIComponent(query)}`;
    const res = await fetchHtmlPage(searchUrl, { timeoutMs: 6000 });
    if (res.gate) return { items: [], gate: res.gate };
    return {
      items: extractSearchResultsGeneric(res.html, res.finalUrl, "sstruyen", "SSTruyen"),
    };
  },
  async extractPreview(html, url) {
    const meta = extractRichMetadata(html, url);
    return {
      ...meta,
      chapters: extractChapterLinksFromHtml(html, url),
      tocPageUrls: extractTocPageLinks(html, url),
    };
  },
};

const tangThuVienAdapter: SiteAdapter = {
  id: "tangthuvien",
  label: "Tàng Thư Viện",
  matchHost: (h) => h.includes("tangthuvien"),
  async search(query, domainOverride) {
    const domain = (domainOverride || "truyen.tangthuvien.vn")
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "");
    const searchUrl = `https://${domain}/ket-qua-tim-kiem?term=${encodeURIComponent(query)}`;
    const res = await fetchHtmlPage(searchUrl, { timeoutMs: 6000 });
    if (res.gate) return { items: [], gate: res.gate };
    return {
      items: extractSearchResultsGeneric(res.html, res.finalUrl, "tangthuvien", "Tàng Thư Viện"),
    };
  },
  async extractPreview(html, url) {
    const meta = extractRichMetadata(html, url);
    const storyIdMatch =
      html.match(/<input[^>]+name=["']story_id["'][^>]+value=["'](\d+)["']/i) ??
      html.match(/<meta[^>]+name=["']book_detail["'][^>]+content=["'](\d+)["']/i);

    if (storyIdMatch?.[1]) {
      try {
        const origin = new URL(url).origin;
        const tocRes = await fetchHtmlPage(
          `${origin}/story/chapters?story_id=${encodeURIComponent(storyIdMatch[1])}`,
          { timeoutMs: 10000, referer: url }
        );
        if (!tocRes.gate) {
          const fromEndpoint = extractChapterLinksFromHtml(tocRes.html, url);
          if (fromEndpoint.length > 0) {
            return {
              ...meta,
              chapters: fromEndpoint,
              tocPageUrls: [],
            };
          }
        }
      } catch {
        // Fall through to standard HTML chapter extraction
      }
    }

    return {
      ...meta,
      chapters: extractChapterLinksFromHtml(html, url),
      tocPageUrls: extractTocPageLinks(html, url),
    };
  },
};

const dtvEbookAdapter: SiteAdapter = {
  id: "dtv-ebook",
  label: "DTV-eBook",
  matchHost: (h) => h.includes("dtv-ebook"),
  async search(query, domainOverride) {
    const domain = (domainOverride || "dtv-ebook.com.vn")
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "");
    const searchUrl = `https://${domain}/tim-kiem.html?q=${encodeURIComponent(query)}`;
    const res = await fetchHtmlPage(searchUrl, { timeoutMs: 6000 });
    if (res.gate) return { items: [], gate: res.gate };
    return {
      items: extractSearchResultsGeneric(res.html, res.finalUrl, "dtv-ebook", "DTV-eBook").map(
        (item) => ({ ...item, badge: "Ebook" })
      ),
    };
  },
  async extractPreview(html, url) {
    const meta = extractRichMetadata(html, url);
    return {
      ...meta,
      chapters: extractChapterLinksFromHtml(html, url),
      tocPageUrls: extractTocPageLinks(html, url),
      ebookLinks: extractEbookDownloadLinks(html, url),
    };
  },
};

const webnovelAdapter: SiteAdapter = {
  id: "webnovel",
  label: "Webnovel",
  matchHost: (h) => h.includes("webnovel."),
  async extractPreview(html, url) {
    const meta = extractRichMetadata(html, url);
    let chapters = extractChapterLinksFromHtml(html, url);

    // Optional extraction of public chapters from Next.js __NEXT_DATA__
    if (chapters.length === 0) {
      const nextDataMatch = html.match(
        /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
      );
      if (nextDataMatch?.[1]) {
        try {
          const parsed = JSON.parse(nextDataMatch[1]) as Record<string, unknown>;
          const jsonStr = JSON.stringify(parsed);
          const itemRe =
            /"chapterName"\s*:\s*"([^"]+)"[^{}]{0,240}?"(?:chapterUrl|slug)"\s*:\s*"([^"]+)"/g;
          const seen = new Set<string>();
          const extracted: ScrapedChapterLink[] = [];
          for (const m of jsonStr.matchAll(itemRe)) {
            const title = m[1];
            const rawUrl = m[2];
            const resolved = normalizeSameDomainUrl(rawUrl, url);
            if (!resolved || seen.has(resolved)) continue;
            seen.add(resolved);
            extracted.push({
              index: extracted.length + 1,
              title,
              url: resolved,
            });
          }
          if (extracted.length > 0) chapters = extracted;
        } catch {
          // ignore JSON parse issues
        }
      }
    }

    return {
      ...meta,
      chapters,
      tocPageUrls: extractTocPageLinks(html, url),
    };
  },
};

const tve4uAdapter: SiteAdapter = {
  id: "tve-4u",
  label: "TVE-4U",
  matchHost: (h) => h.includes("tve-4u.org"),
  async extractPreview(html, url) {
    const meta = extractRichMetadata(html, url);
    const ebookLinks = extractEbookDownloadLinks(html, url);
    const hasLoginAttachment = ebookLinks.some((l) => l.requiresLogin);
    const gate = hasLoginAttachment
      ? {
          type: "login" as const,
          message:
            "Tệp đính kèm trên diễn đàn TVE-4U yêu cầu tài khoản thành viên. Hãy mở bài viết gốc bằng trình duyệt đã đăng nhập để tải file về rồi kéo-thả vào Mặc Thanh.",
          url,
        }
      : undefined;

    return {
      ...meta,
      chapters: [],
      ebookLinks,
      ...(gate ? { gate } : {}),
    };
  },
};

export const GENERIC_ADAPTER: SiteAdapter = {
  id: "generic",
  label: "Nguồn web chung",
  matchHost: () => true,
  async extractPreview(html, url) {
    const meta = extractRichMetadata(html, url);
    return {
      ...meta,
      chapters: extractChapterLinksFromHtml(html, url),
      tocPageUrls: extractTocPageLinks(html, url),
      ebookLinks: extractEbookDownloadLinks(html, url),
    };
  },
};

export const SITE_ADAPTERS: SiteAdapter[] = [
  wikisourceAdapter,
  gutendexAdapter,
  truyenFullAdapter,
  truyenHHAdapter,
  sstruyenAdapter,
  tangThuVienAdapter,
  dtvEbookAdapter,
  webnovelAdapter,
  tve4uAdapter,
];

export function resolveAdapterForUrl(url: string): SiteAdapter {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return SITE_ADAPTERS.find((a) => a.matchHost(host)) ?? GENERIC_ADAPTER;
  } catch {
    return GENERIC_ADAPTER;
  }
}

export async function searchCustomDomain(
  query: string,
  rawDomain: string
): Promise<ScrapeSearchItem[]> {
  const domain = rawDomain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "");
  if (!domain) return [];

  const candidatePaths = [
    `/tim-kiem/?tukhoa=${encodeURIComponent(query)}`,
    `/tim-kiem?q=${encodeURIComponent(query)}`,
  ];

  for (const path of candidatePaths) {
    try {
      const res = await fetchHtmlPage(`https://${domain}${path}`, {
        timeoutMs: 6000,
      });
      if (res.gate) continue;
      const items = extractSearchResultsGeneric(res.html, res.finalUrl, `custom:${domain}`, domain);
      if (items.length > 0) return items;
    } catch {
      // try next common search pattern
    }
  }
  return [];
}
