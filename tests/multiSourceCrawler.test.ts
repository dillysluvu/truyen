import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as scrapeGET, POST as scrapePOST } from "@/app/api/scrape/route";

describe("Multi-source Crawler & Direct Ebook Fetcher v2", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes built-in sources via GET /api/scrape", async () => {
    const res = await scrapeGET();
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      sources: Array<{ id: string }>;
    };
    expect(data.ok).toBe(true);
    const ids = data.sources.map((s) => s.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "wikisource",
        "gutendex",
        "truyenfull",
        "truyenhh",
        "sstruyen",
        "tangthuvien",
        "dtv-ebook",
        "webnovel",
        "tve-4u",
      ])
    );
  });

  it("aggregates multi-page TOC pagination, deduplicates chapters, and extracts cover & genres", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://truyenhh.com/kiem-lai") {
        return new Response(
          `<html><head>
            <meta property="og:image" content="/covers/kiem-lai.jpg" />
          </head><body>
            <h1 class="title">Kiếm Lai</h1>
            <a itemprop="author">Phong Hỏa Hí Chư Hầu</a>
            <a itemprop="genre">Tiên Hiệp</a>
            <ul class="list-chapter">
              <li><a href="/kiem-lai/chuong-1">Chương 1</a></li>
              <li><a href="/kiem-lai/chuong-2">Chương 2</a></li>
            </ul>
            <ul class="pagination">
              <li><a href="https://truyenhh.com/kiem-lai?page=2">2</a></li>
              <li><a href="https://truyenhh.com/kiem-lai?page=3">3</a></li>
            </ul>
          </body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      if (url === "https://truyenhh.com/kiem-lai?page=2") {
        return new Response(
          `<ul class="list-chapter">
            <li><a href="/kiem-lai/chuong-2">Chương 2</a></li>
            <li><a href="/kiem-lai/chuong-3">Chương 3</a></li>
          </ul>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      if (url === "https://truyenhh.com/kiem-lai?page=3") {
        return new Response(
          `<ul class="list-chapter">
            <li><a href="/kiem-lai/chuong-4">Chương 4</a></li>
          </ul>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const req = new NextRequest("http://localhost:3000/api/scrape", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "preview",
        url: "https://truyenhh.com/kiem-lai",
      }),
    });

    const res = await scrapePOST(req);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      preview: {
        adapterId: string;
        coverUrl?: string;
        genres?: string[];
        scannedTocPages?: number;
        chapters: Array<{ index: number; title: string }>;
      };
    };
    expect(data.preview.adapterId).toBe("truyenhh");
    expect(data.preview.coverUrl).toBe("https://truyenhh.com/covers/kiem-lai.jpg");
    expect(data.preview.genres).toEqual(["Tiên Hiệp"]);
    expect(data.preview.scannedTocPages).toBe(3);
    expect(data.preview.chapters.map((c) => c.title)).toEqual([
      "Chương 1",
      "Chương 2",
      "Chương 3",
      "Chương 4",
    ]);
  });

  it("walks sequential chapters via rel=next and stops cleanly without looping", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/c1")) {
        return new Response(
          `<html><body><h1>Chương 1</h1><div id="chapter-content"><p>Nội dung chương một rất dài để vượt ngưỡng kiểm tra.</p><p>Dòng hai.</p></div><a rel="next" href="/c2">Chương tiếp</a></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      if (url.endsWith("/c2")) {
        return new Response(
          `<html><body><h1>Chương 2</h1><div id="chapter-content"><p>Nội dung chương hai.</p><p>Dòng hai.</p></div><a rel="next" href="/c3">Chương tiếp</a></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      if (url.endsWith("/c3")) {
        return new Response(
          `<html><body><h1>Chương 3</h1><div id="chapter-content"><p>Nội dung chương ba cuối cùng.</p></div><a rel="next" href="/c1">Quay lại</a></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const req = new NextRequest("http://localhost:3000/api/scrape", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "walk",
        url: "https://example-novel.vn/c1",
        count: 10,
      }),
    });
    const res = await scrapePOST(req);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      chapters: Array<{ index: number; title: string }>;
      nextUrl?: string;
    };
    expect(data.chapters.map((c) => c.title)).toEqual(["Chương 1", "Chương 2", "Chương 3"]);
    expect(data.nextUrl).toBeUndefined();
  });

  it("supports tangthuvien story_id endpoint, dtv-ebook links, tve-4u login gate, and wikisource search/wsexport", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://truyen.tangthuvien.vn/doc-truyen/test-book") {
        return new Response(
          `<html><body><h1>Truyện TTV</h1><input type="hidden" name="story_id" value="999" /></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      if (url === "https://truyen.tangthuvien.vn/story/chapters?story_id=999") {
        return new Response(
          `<ul class="chapter-list"><li><a href="/doc-truyen/test-book/chuong-1">Chương 1</a></li><li><a href="/doc-truyen/test-book/chuong-2">Chương 2</a></li></ul>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      if (url === "https://dtv-ebook.com.vn/tam-the.html") {
        return new Response(
          `<html><body><h1>Tam Thể</h1><a href="/files/tam-the.epub">Tải EPUB</a><a href="https://drive.google.com/file/d/123">Download Drive</a></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      if (url === "https://tve-4u.org/threads/sach-hay.123/") {
        return new Response(
          `<html><body><h1 class="p-title-value">Sách Hay</h1><p>Bạn phải đăng nhập hoặc đăng ký để tải tệp.</p><a href="/attachments/sach-hay-epub.456/">sach-hay.epub</a></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      if (url.startsWith("https://vi.wikisource.org/w/api.php")) {
        return new Response(
          JSON.stringify([
            "Tam Quốc",
            ["Tam Quốc diễn nghĩa"],
            [""],
            ["https://vi.wikisource.org/wiki/Tam_Qu%E1%BB%91c_di%E1%BB%85n_ngh%C4%A9a"],
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://vi.wikisource.org/wiki/Tam_Qu%E1%BB%91c_di%E1%BB%85n_ngh%C4%A9a") {
        return new Response(
          `<html><body><h1>Tam Quốc diễn nghĩa</h1><div id="mw-content-text"><a href="/wiki/Tam_Qu%E1%BB%91c_di%E1%BB%85n_ngh%C4%A9a/H%E1%BB%93i_1">Hồi 1</a></div><div class="printfooter"></div></body></html>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    // TTV
    const ttvRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "preview",
          url: "https://truyen.tangthuvien.vn/doc-truyen/test-book",
        }),
      })
    );
    const ttvData = (await ttvRes.json()) as {
      preview: { adapterId: string; chapters: Array<{ title: string }> };
    };
    expect(ttvData.preview.adapterId).toBe("tangthuvien");
    expect(ttvData.preview.chapters).toHaveLength(2);

    // DTV-eBook
    const dtvRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "preview",
          url: "https://dtv-ebook.com.vn/tam-the.html",
        }),
      })
    );
    const dtvData = (await dtvRes.json()) as {
      preview: { ebookLinks: Array<{ format: string; direct: boolean }> };
    };
    expect(dtvData.preview.ebookLinks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ format: "epub", direct: true }),
        expect.objectContaining({ format: "external", direct: false }),
      ])
    );

    // TVE-4U login gate
    const tveRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "preview",
          url: "https://tve-4u.org/threads/sach-hay.123/",
        }),
      })
    );
    const tveData = (await tveRes.json()) as {
      preview: {
        gate?: { type: string };
        ebookLinks: Array<{ requiresLogin?: boolean }>;
      };
    };
    expect(tveData.preview.gate?.type).toBe("login");
    expect(tveData.preview.ebookLinks[0].requiresLogin).toBe(true);

    // Wikisource search + WSExport EPUB link
    const wsSearchRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "search",
          query: "Tam Quốc",
          sources: ["wikisource"],
        }),
      })
    );
    const wsSearchData = (await wsSearchRes.json()) as {
      items: Array<{ title: string; sourceId: string }>;
    };
    expect(wsSearchData.items[0].sourceId).toBe("wikisource");

    const wsPrevRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "preview",
          url: "https://vi.wikisource.org/wiki/Tam_Qu%E1%BB%91c_di%E1%BB%85n_ngh%C4%A9a",
        }),
      })
    );
    const wsPrevData = (await wsPrevRes.json()) as {
      preview: { ebookLinks: Array<{ url: string; direct: boolean }> };
    };
    expect(wsPrevData.preview.ebookLinks[0].direct).toBe(true);
    expect(wsPrevData.preview.ebookLinks[0].url).toContain("ws-export.wmcloud.org");
  });

  it("downloads real EPUB zip binaries, blocks SSRF redirects, and detects HTML gates", async () => {
    const fakeZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(fakeZip, {
          status: 200,
          headers: {
            "Content-Type": "application/epub+zip",
            "Content-Disposition": 'attachment; filename="kiem-lai.epub"',
          },
        })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { Location: "http://127.0.0.1/secret.epub" },
        })
      )
      .mockResolvedValueOnce(
        new Response("<html><body><p>Bạn phải đăng nhập để tải</p></body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        })
      );

    // Valid binary EPUB
    const okRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "download-ebook",
          url: "https://dtv-ebook.com.vn/files/kiem-lai.epub",
        }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toBe("application/epub+zip");
    expect(okRes.headers.get("x-ebook-filename")).toBe("kiem-lai.epub");
    expect(new Uint8Array(await okRes.arrayBuffer())).toEqual(fakeZip);

    // Redirect SSRF blocked
    const ssrfRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "download-ebook",
          url: "https://example.com/book.epub",
        }),
      })
    );
    expect(ssrfRes.status).toBe(502);

    // HTML login gate instead of binary
    const gateRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "download-ebook",
          url: "https://example.com/gated.epub",
        }),
      })
    );
    expect(gateRes.status).toBe(422);
    const gateJson = (await gateRes.json()) as { gate?: { type: string } };
    expect(gateJson.gate?.type).toBe("login");
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("stops honestly on Cloudflare Turnstile and preserves unlocked chapters before a VIP paywall", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          "<html><title>Just a moment...</title><div class='cf-turnstile'></div></html>",
          { status: 403, headers: { "Content-Type": "text/html" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          `<div id="chapter-content"><p>Chương một hoàn toàn miễn phí với nội dung dài.</p></div>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          `<div id="chapter-content"><p>Chương hai hoàn toàn miễn phí với nội dung dài.</p></div>`,
          { status: 200, headers: { "Content-Type": "text/html" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(`<div class="vip-chapter">Chương VIP - Mở khóa chương để đọc tiếp</div>`, {
          status: 200,
          headers: { "Content-Type": "text/html" },
        })
      );

    // Cloudflare gate on preview
    const cfRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "preview",
          url: "https://protected.example.com/book",
        }),
      })
    );
    expect(cfRes.status).toBe(422);
    const cfData = (await cfRes.json()) as { gate?: { type: string } };
    expect(cfData.gate?.type).toBe("cloudflare");

    // Partial batch preserves unlocked chapters 1 & 2 when chapter 3 is VIP
    const batchRes = await scrapePOST(
      new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "chapters",
          url: "https://webnovel.vn/book",
          chapters: [
            { index: 1, title: "Chương 1", url: "https://webnovel.vn/book/c1" },
            { index: 2, title: "Chương 2", url: "https://webnovel.vn/book/c2" },
            { index: 3, title: "Chương 3", url: "https://webnovel.vn/book/c3" },
          ],
        }),
      })
    );
    expect(batchRes.status).toBe(200);
    const batchData = (await batchRes.json()) as {
      chapters: Array<{ index: number }>;
      stoppedByGate?: { type: string };
      skippedLockedCount: number;
    };
    expect(batchData.chapters.map((c) => c.index)).toEqual([1, 2]);
    expect(batchData.stoppedByGate?.type).toBe("paywall");
    expect(batchData.skippedLockedCount).toBe(1);
  });
});
