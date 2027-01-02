import type { HtmlFetchResult, ScrapeAccessGate } from "./types";

const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_EBOOK_BYTES = 32 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export const SCRAPER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#39": "'",
  hellip: "...",
  mdash: "—",
  ndash: "–",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-zA-Z0-9#]+);/g, (match, name: string) => {
      return NAMED_ENTITIES[name] ?? match;
    });
}

export function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!clean) return true;
  if (
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal")
  ) {
    return true;
  }
  // Block decimal / hex single-token IP representations (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/.test(clean)) {
    return true;
  }
  // Block loopback, link-local, unique-local, and IPv4-mapped IPv6 addresses
  if (
    clean === "::" ||
    clean === "::1" ||
    clean === "0:0:0:0:0:0:0:1" ||
    clean.startsWith("::ffff:") ||
    /^f[cd][0-9a-f]{2}:/.test(clean) ||
    /^fe[89ab][0-9a-f]:/.test(clean)
  ) {
    return true;
  }
  // Block IPv4 private / loopback / link-local / CGNAT / unspecified ranges
  if (
    /^0\./.test(clean) ||
    /^10\./.test(clean) ||
    /^127\./.test(clean) ||
    /^169\.254\./.test(clean) ||
    /^192\.168\./.test(clean)
  ) {
    return true;
  }
  const m172 = clean.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  const m100 = clean.match(/^100\.(\d+)\./);
  if (m100) {
    const second = Number(m100[1]);
    if (second >= 64 && second <= 127) return true;
  }
  return false;
}

export function validateUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("URL không hợp lệ.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Chỉ hỗ trợ URL HTTP hoặc HTTPS.");
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error("Không hỗ trợ truy cập địa chỉ nội bộ.");
  }
  return parsed;
}

export function normalizeSameDomainUrl(rawHref: string, baseUrl: string): string | null {
  const trimmed = rawHref.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("javascript:") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:")
  ) {
    return null;
  }
  try {
    const base = new URL(baseUrl);
    const resolved = new URL(trimmed, base);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    const baseHost = base.hostname.toLowerCase().replace(/^www\./, "");
    const targetHost = resolved.hostname.toLowerCase().replace(/^www\./, "");
    if (targetHost !== baseHost && !targetHost.endsWith(`.${baseHost}`)) {
      return null;
    }
    resolved.hash = "";
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Honest access-gate detection (Cloudflare, CAPTCHA, login wall).
 * NEVER attempts to solve, evade, or bypass any gate.
 */
export function detectAccessGate(
  status: number,
  headers: Headers,
  html: string,
  url: string
): ScrapeAccessGate | null {
  const cfMitigated = (headers.get("cf-mitigated") ?? "").toLowerCase();
  const sample = html.slice(0, 60000);

  if (
    cfMitigated.includes("challenge") ||
    ((status === 403 || status === 503 || status === 429) &&
      (/cf-turnstile/i.test(sample) ||
        /_cf_chl_opt/i.test(sample) ||
        /Just a moment\.\.\./i.test(sample) ||
        /Attention Required!\s*\|\s*Cloudflare/i.test(sample) ||
        /checking your browser before accessing/i.test(sample)))
  ) {
    return {
      type: "cloudflare",
      message:
        "Trang nguồn đang bật lớp bảo vệ Cloudflare / kiểm tra trình duyệt. Mặc Thanh không vượt rào bảo vệ — hãy mở trang gốc bằng trình duyệt của bạn hoặc tải file EPUB/TXT thủ công.",
      url,
    };
  }

  if (
    /class=["'][^"']*(?:g-recaptcha|h-captcha|cf-turnstile)[^"']*["']/i.test(sample) &&
    (status >= 400 || /verify you are human|xác minh bạn là con người/i.test(sample))
  ) {
    return {
      type: "captcha",
      message:
        "Trang nguồn yêu cầu xác minh CAPTCHA. Hãy mở trang gốc trực tiếp trong trình duyệt để tiếp tục.",
      url,
    };
  }

  if (
    status === 401 ||
    ((status === 403 || html.length < 45000) &&
      /(?:bạn phải đăng nhập hoặc đăng ký|vui lòng đăng nhập để (?:xem|tải|đọc)|you must be logged[- ]in to do that|đăng nhập để tải tệp đính kèm)/i.test(
        sample
      ))
  ) {
    return {
      type: "login",
      message:
        "Trang nguồn yêu cầu đăng nhập tài khoản để xem hoặc tải tệp. Hãy mở trang gốc trên trình duyệt đã đăng nhập rồi kéo-thả file vào Mặc Thanh.",
      url,
    };
  }

  return null;
}

export async function fetchHtmlPage(
  initialUrl: string,
  options?: { timeoutMs?: number; referer?: string; accept?: string }
): Promise<HtmlFetchResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? 15000);
  try {
    let currentUrl = validateUrl(initialUrl).toString();
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const headers: Record<string, string> = {
        "User-Agent": SCRAPER_USER_AGENT,
        Accept:
          options?.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
      };
      if (options?.referer) {
        headers.Referer = options.referer;
      }

      const res = await fetch(currentUrl, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          throw new Error(`Redirect thiếu Location từ ${currentUrl}`);
        }
        if (redirects >= MAX_REDIRECTS) {
          throw new Error("Quá số lần chuyển hướng cho phép.");
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = validateUrl(nextUrl).toString();
        continue;
      }

      const contentLengthHeader = res.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredBytes = Number(contentLengthHeader);
        if (Number.isFinite(declaredBytes) && declaredBytes > MAX_HTML_BYTES) {
          throw new Error("Nội dung trang vượt quá giới hạn kích thước 8 MB.");
        }
      }

      const text = await res.text();
      if (text.length > MAX_HTML_BYTES) {
        throw new Error("Nội dung trang vượt quá giới hạn kích thước 8 MB.");
      }

      const gate = detectAccessGate(res.status, res.headers, text, currentUrl);
      if (!res.ok) {
        if (
          gate &&
          (res.status === 401 || res.status === 403 || res.status === 503 || res.status === 429)
        ) {
          return { html: text, finalUrl: currentUrl, status: res.status, gate };
        }
        throw new Error(`HTTP ${res.status} khi tải ${currentUrl}`);
      }

      return { html: text, finalUrl: currentUrl, status: res.status, gate };
    }

    throw new Error("Quá số lần chuyển hướng cho phép.");
  } finally {
    clearTimeout(timeout);
  }
}

function inferFilenameFromResponse(
  url: string,
  contentDisposition: string | null,
  contentType: string
): string {
  if (contentDisposition) {
    const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(contentDisposition);
    if (utf8Match?.[1]) {
      try {
        return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ""));
      } catch {
        // fallback below
      }
    }
    const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(contentDisposition);
    if (plainMatch?.[1]) {
      return plainMatch[1].trim();
    }
  }
  try {
    const parsed = new URL(url);
    const pageParam = parsed.searchParams.get("page");
    if (pageParam && parsed.hostname.includes("ws-export")) {
      return `${pageParam.replace(/[\\/:*?"<>|]/g, "_")}.epub`;
    }
    const base = parsed.pathname.split("/").pop() ?? "";
    if (base && /\.(epub|txt)$/i.test(base)) {
      return decodeURIComponent(base);
    }
  } catch {
    // ignore
  }
  return contentType.includes("text/plain") ? "ebook.txt" : "ebook.epub";
}

export async function fetchEbookBinary(
  initialUrl: string,
  options?: { maxBytes?: number; referer?: string }
): Promise<
  | {
      ok: true;
      buffer: Uint8Array;
      contentType: string;
      filename: string;
      finalUrl: string;
    }
  | {
      ok: false;
      error: string;
      gate?: ScrapeAccessGate;
      status: number;
    }
> {
  const maxBytes = options?.maxBytes ?? MAX_EBOOK_BYTES;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35000);

  try {
    let currentUrl = validateUrl(initialUrl).toString();
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const headers: Record<string, string> = {
        "User-Agent": SCRAPER_USER_AGENT,
        Accept: "application/epub+zip,text/plain,application/octet-stream,*/*;q=0.8",
        "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
      };
      if (options?.referer) {
        headers.Referer = options.referer;
      }

      const res = await fetch(currentUrl, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          return { ok: false, error: "Redirect thiếu Location.", status: 502 };
        }
        if (redirects >= MAX_REDIRECTS) {
          return {
            ok: false,
            error: "Quá số lần chuyển hướng cho phép.",
            status: 502,
          };
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = validateUrl(nextUrl).toString();
        continue;
      }

      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      const contentLengthHeader = res.headers.get("content-length");
      if (contentLengthHeader) {
        const declared = Number(contentLengthHeader);
        if (Number.isFinite(declared) && declared > maxBytes) {
          return {
            ok: false,
            error: `Tệp vượt quá giới hạn ${Math.round(maxBytes / (1024 * 1024))} MB.`,
            status: 413,
          };
        }
      }

      if (!res.ok) {
        if (res.status === 401 || res.status === 403 || res.status === 503) {
          const previewText = await res.text().catch(() => "");
          const gate = detectAccessGate(res.status, res.headers, previewText, currentUrl) ?? {
            type: res.status === 401 ? "login" : "cloudflare",
            message:
              res.status === 401
                ? "Liên kết yêu cầu đăng nhập để tải tệp."
                : "Máy chủ nguồn từ chối tải tự động (403/503). Hãy mở liên kết trực tiếp trong trình duyệt.",
            url: currentUrl,
          };
          return { ok: false, error: gate.message, gate, status: 422 };
        }
        return {
          ok: false,
          error: `HTTP ${res.status} khi tải tệp từ ${currentUrl}`,
          status: 502,
        };
      }

      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength === 0) {
        return { ok: false, error: "Tệp tải về rỗng.", status: 502 };
      }
      if (buf.byteLength > maxBytes) {
        return {
          ok: false,
          error: `Tệp vượt quá giới hạn ${Math.round(maxBytes / (1024 * 1024))} MB.`,
          status: 413,
        };
      }

      const isZip =
        buf.byteLength >= 4 &&
        buf[0] === 0x50 &&
        buf[1] === 0x4b &&
        (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);

      // If server returned HTML instead of an EPUB/TXT binary, inspect for login/CF gates
      if (contentType.includes("text/html") && !isZip) {
        const htmlText = new TextDecoder("utf-8", { fatal: false }).decode(buf.subarray(0, 65536));
        const gate = detectAccessGate(200, res.headers, htmlText, currentUrl) ?? {
          type: "login",
          message:
            "Liên kết trả về trang web HTML thay vì tệp EPUB/TXT (có thể yêu cầu xác nhận tải hoặc đăng nhập). Hãy mở trực tiếp bằng trình duyệt.",
          url: currentUrl,
        };
        return { ok: false, error: gate.message, gate, status: 422 };
      }

      const filename = inferFilenameFromResponse(
        currentUrl,
        res.headers.get("content-disposition"),
        contentType
      );
      const resolvedType = isZip
        ? "application/epub+zip"
        : filename.toLowerCase().endsWith(".txt")
          ? "text/plain; charset=utf-8"
          : contentType || "application/octet-stream";

      return {
        ok: true,
        buffer: buf,
        contentType: resolvedType,
        filename,
        finalUrl: currentUrl,
      };
    }

    return { ok: false, error: "Quá số lần chuyển hướng cho phép.", status: 502 };
  } finally {
    clearTimeout(timeout);
  }
}
