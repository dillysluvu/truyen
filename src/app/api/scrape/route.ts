import { NextRequest, NextResponse } from "next/server";
import { BUILTIN_SOURCES } from "@/lib/scraper/adapters";
import {
  buildPreviewV2,
  fetchChaptersBatchV2,
  searchNovelsMultiSource,
  walkNextChaptersV2,
} from "@/lib/scraper/crawler";
import { fetchEbookBinary, validateUrl } from "@/lib/scraper/httpClient";
import type { ScrapedChapterLink } from "@/lib/scraper/types";

export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 60;

interface ScrapeRequestBody {
  action?: "preview" | "chapters" | "walk" | "search" | "download-ebook";
  url?: string;
  referer?: string;
  maxTocPages?: number;
  start?: number;
  end?: number;
  startIndex?: number;
  count?: number;
  chapters?: ScrapedChapterLink[];
  query?: string;
  sources?: string[];
  customDomains?: string[];
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({
    ok: true,
    sources: BUILTIN_SOURCES,
  });
}

export async function POST(request: NextRequest) {
  let body: ScrapeRequestBody;
  try {
    body = (await request.json()) as ScrapeRequestBody;
  } catch {
    return NextResponse.json({ ok: false, error: "Payload JSON không hợp lệ." }, { status: 400 });
  }

  const action = body.action;
  if (
    action !== "preview" &&
    action !== "chapters" &&
    action !== "walk" &&
    action !== "search" &&
    action !== "download-ebook"
  ) {
    return NextResponse.json(
      {
        ok: false,
        error: "action phải là 'preview', 'chapters', 'walk', 'search' hoặc 'download-ebook'.",
      },
      { status: 400 }
    );
  }

  if (action === "search") {
    const query = typeof body.query === "string" ? body.query.trim() : "";
    if (query.length < 2) {
      return NextResponse.json(
        { ok: false, error: "Vui lòng nhập ít nhất 2 ký tự để tìm kiếm." },
        { status: 400 }
      );
    }
    try {
      const result = await searchNovelsMultiSource({
        query,
        sources: Array.isArray(body.sources) ? body.sources : undefined,
        customDomains: Array.isArray(body.customDomains) ? body.customDomains : undefined,
      });
      return NextResponse.json({ ok: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Lỗi khi tìm kiếm đa nguồn.";
      return NextResponse.json({ ok: false, error: message }, { status: 502 });
    }
  }

  if (!body.url || typeof body.url !== "string") {
    return NextResponse.json({ ok: false, error: "Thiếu URL nguồn truyện." }, { status: 400 });
  }

  let validatedUrl: URL;
  try {
    validatedUrl = validateUrl(body.url);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "URL không hợp lệ.",
      },
      { status: 400 }
    );
  }

  try {
    if (action === "preview") {
      const result = await buildPreviewV2(validatedUrl.toString(), {
        maxTocPages: typeof body.maxTocPages === "number" ? body.maxTocPages : 12,
      });
      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: result.error, gate: result.gate },
          { status: 422 }
        );
      }
      return NextResponse.json({ ok: true, preview: result.preview });
    }

    if (action === "download-ebook") {
      let referer: string | undefined;
      if (typeof body.referer === "string" && body.referer.trim()) {
        try {
          referer = validateUrl(body.referer).toString();
        } catch {
          referer = undefined;
        }
      }
      const downloaded = await fetchEbookBinary(validatedUrl.toString(), {
        referer,
      });
      if (!downloaded.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: downloaded.error,
            ...(downloaded.gate ? { gate: downloaded.gate } : {}),
          },
          { status: downloaded.status }
        );
      }
      return new NextResponse(new Uint8Array(downloaded.buffer), {
        status: 200,
        headers: {
          "Content-Type": downloaded.contentType,
          "Content-Length": String(downloaded.buffer.byteLength),
          "X-Ebook-Filename": encodeURIComponent(downloaded.filename),
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      });
    }

    if (action === "walk") {
      const walked = await walkNextChaptersV2({
        startUrl: validatedUrl.toString(),
        startIndex: body.startIndex,
        count: body.count,
      });
      return NextResponse.json({ ok: true, ...walked });
    }

    // action === "chapters"
    let targets: ScrapedChapterLink[];
    if (Array.isArray(body.chapters) && body.chapters.length > 0) {
      const baseHost = validatedUrl.hostname.toLowerCase().replace(/^www\./, "");
      targets = body.chapters.slice(0, 50).map((item, idx) => {
        if (!item || typeof item.url !== "string") {
          throw new Error("Danh sách chương chứa URL không hợp lệ.");
        }
        const validatedTarget = validateUrl(item.url);
        const targetHost = validatedTarget.hostname.toLowerCase().replace(/^www\./, "");
        if (targetHost !== baseHost && !targetHost.endsWith(`.${baseHost}`)) {
          throw new Error("URL chương phải cùng tên miền với nguồn truyện.");
        }
        const parsedIdx = Number(item.index);
        return {
          index: Number.isFinite(parsedIdx) && parsedIdx >= 1 ? Math.floor(parsedIdx) : idx + 1,
          title:
            typeof item.title === "string" && item.title.trim()
              ? item.title.trim()
              : `Chương ${idx + 1}`,
          url: validatedTarget.toString(),
          ...(item.locked ? { locked: true } : {}),
        };
      });
    } else {
      const previewRes = await buildPreviewV2(validatedUrl.toString());
      if (!previewRes.ok) {
        return NextResponse.json(
          { ok: false, error: previewRes.error, gate: previewRes.gate },
          { status: 422 }
        );
      }
      const startIdx = Math.max(1, Math.floor(body.start ?? 1));
      const requestedEnd = body.end !== undefined ? Math.floor(body.end) : startIdx + 9;
      const endIdx = Math.min(
        previewRes.preview.chapters.length,
        Math.max(startIdx, Math.min(requestedEnd, startIdx + 49))
      );
      targets = previewRes.preview.chapters.slice(startIdx - 1, endIdx);
    }

    const batchResult = await fetchChaptersBatchV2(targets);
    return NextResponse.json({ ok: true, ...batchResult });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Không thể tải nội dung từ URL.";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
