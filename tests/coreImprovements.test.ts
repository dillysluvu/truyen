import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeTwoPayloads } from "@/lib/db/cloudSync";
import { GET as syncGET, POST as syncPOST } from "@/app/api/sync/route";
import { POST as scrapePOST } from "@/app/api/scrape/route";
import { POST as ttsPOST } from "@/app/api/tts/route";
import type { SyncPayload } from "@/lib/db/syncCode";

const SYNC_FILE_PATH = path.join(process.cwd(), ".mac-thanh-sync.json");

describe("cloudSync mergeTwoPayloads", () => {
  it("keeps distinct notes on the same paragraph, updates matching id by newer createdAt, and picks newer settings", () => {
    const local: SyncPayload = {
      v: 1,
      exportedAt: 1000,
      progress: [],
      bookmarks: [
        {
          id: "bm-1",
          novelId: "kiem-lai",
          chapterIndex: 1,
          chapterTitle: "Chương 1",
          paragraphIndex: 2,
          excerpt: "Trích đoạn A",
          note: "Ghi chú cũ",
          createdAt: 100,
        },
        {
          id: "bm-2",
          novelId: "kiem-lai",
          chapterIndex: 1,
          chapterTitle: "Chương 1",
          paragraphIndex: 2,
          excerpt: "Trích đoạn A",
          note: "Ghi chú khác",
          createdAt: 120,
        },
      ],
      settings: { fontSize: 18 },
    };

    const remote: SyncPayload = {
      v: 1,
      exportedAt: 2000,
      progress: [],
      bookmarks: [
        {
          id: "bm-1",
          novelId: "kiem-lai",
          chapterIndex: 1,
          chapterTitle: "Chương 1",
          paragraphIndex: 2,
          excerpt: "Trích đoạn A",
          note: "Ghi chú mới nhất",
          createdAt: 500,
        },
      ],
      settings: { fontSize: 22 },
    };

    const merged = mergeTwoPayloads(local, remote);
    expect(merged.bookmarks).toHaveLength(2);
    expect(merged.bookmarks.find((b) => b.id === "bm-1")?.note).toBe(
      "Ghi chú mới nhất"
    );
    expect(merged.bookmarks.find((b) => b.id === "bm-2")?.note).toBe(
      "Ghi chú khác"
    );
    expect(merged.settings?.fontSize).toBe(22);
  });
});

describe("/api/sync route", () => {
  const originalToken = process.env.MACTHANH_SYNC_TOKEN;

  beforeEach(() => {
    delete process.env.MACTHANH_SYNC_TOKEN;
  });

  afterEach(async () => {
    if (originalToken === undefined) {
      delete process.env.MACTHANH_SYNC_TOKEN;
    } else {
      process.env.MACTHANH_SYNC_TOKEN = originalToken;
    }
    await fs.rm(SYNC_FILE_PATH, { force: true });
    await fs.rm(`${SYNC_FILE_PATH}.tmp`, { force: true });
  });

  it("enforces MACTHANH_SYNC_TOKEN and merges progress, bookmarks, and settings by timestamp", async () => {
    process.env.MACTHANH_SYNC_TOKEN = "secret-lan-token";

    const unauthReq = new NextRequest("http://localhost:3000/api/sync", {
      method: "GET",
    });
    const unauthRes = await syncGET(unauthReq);
    expect(unauthRes.status).toBe(401);

    const newerPost = new NextRequest("http://localhost:3000/api/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-MacThanh-Token": "secret-lan-token",
      },
      body: JSON.stringify({
        v: 1,
        exportedAt: 5000,
        progress: [
          {
            novelId: "sync-test",
            chapterIndex: 5,
            paragraphIndex: 3,
            scrollPercent: 40,
            lastReadAt: 5000,
          },
        ],
        bookmarks: [
          {
            id: "sync-bm-1",
            novelId: "sync-test",
            chapterIndex: 5,
            chapterTitle: "Chương 5",
            paragraphIndex: 3,
            excerpt: "A",
            note: "bản cũ",
            createdAt: 1000,
          },
        ],
        settings: { fontSize: 21 },
      }),
    });
    const res1 = await syncPOST(newerPost);
    expect(res1.status).toBe(200);

    const olderSettingsNewerBmPost = new NextRequest(
      "http://localhost:3000/api/sync",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer secret-lan-token",
        },
        body: JSON.stringify({
          v: 1,
          exportedAt: 1000,
          progress: [
            {
              novelId: "sync-test",
              chapterIndex: 2,
              paragraphIndex: 1,
              scrollPercent: 10,
              lastReadAt: 1000,
            },
          ],
          bookmarks: [
            {
              id: "sync-bm-1",
              novelId: "sync-test",
              chapterIndex: 5,
              chapterTitle: "Chương 5",
              paragraphIndex: 3,
              excerpt: "A",
              note: "bản mới hơn",
              createdAt: 9000,
            },
          ],
          settings: { fontSize: 15 },
        }),
      }
    );
    const res2 = await syncPOST(olderSettingsNewerBmPost);
    expect(res2.status).toBe(200);
    const data2 = (await res2.json()) as {
      ok: boolean;
      payload: SyncPayload;
    };
    expect(data2.ok).toBe(true);
    expect(
      data2.payload.progress.find((p) => p.novelId === "sync-test")?.chapterIndex
    ).toBe(5);
    expect(
      data2.payload.bookmarks.find((b) => b.id === "sync-bm-1")?.note
    ).toBe("bản mới hơn");
    expect(data2.payload.settings?.fontSize).toBe(21);
  });
});

describe("/api/scrape route", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks private, metadata, and IPv6 loopback SSRF targets", async () => {
    const blockedUrls = [
      "http://127.0.0.2/admin",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]:3000/api/sync",
      "http://100.64.0.1/",
      "http://2130706433/",
    ];
    for (const url of blockedUrls) {
      const req = new NextRequest("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", url }),
      });
      const res = await scrapePOST(req);
      expect(res.status).toBe(400);
    }
  });

  it("blocks HTTP redirect SSRF to private IP addresses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "http://127.0.0.1/secret" },
      })
    );
    const req = new NextRequest("http://localhost:3000/api/scrape", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "preview",
        url: "https://example.com/novel",
      }),
    });
    const res = await scrapePOST(req);
    expect(res.status).toBe(502);
    const data = (await res.json()) as { ok: boolean; error: string };
    expect(data.ok).toBe(false);
    expect(data.error).toContain("nội bộ");
  });

  it("fetches chapter batch directly when chapters[] are supplied and strips duplicate titles", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        `<html><body>
          <h1 class="chapter-title">Chương 1: Khởi Đầu</h1>
          <div id="chapter-content">
            <p>Chương 1: Khởi Đầu</p>
            <p>Đoạn mở đầu câu chuyện giữa sương mù núi cao.</p>
            <p>Thiếu niên bước ra khỏi cổng thôn.</p>
          </div>
        </body></html>`,
        { status: 200, headers: { "Content-Type": "text/html" } }
      )
    );

    const req = new NextRequest("http://localhost:3000/api/scrape", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "chapters",
        url: "https://example.com/truyen",
        chapters: [
          {
            index: 1,
            title: "Chương 1: Khởi Đầu",
            url: "https://example.com/truyen/chuong-1",
          },
        ],
      }),
    });
    const res = await scrapePOST(req);
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const data = (await res.json()) as {
      ok: boolean;
      chapters: Array<{ title: string; paragraphs: string[] }>;
    };
    expect(data.chapters[0].paragraphs).toEqual([
      "Đoạn mở đầu câu chuyện giữa sương mù núi cao.",
      "Thiếu niên bước ra khỏi cổng thôn.",
    ]);
  });
});

describe("/api/tts route singleflight and Range support", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("deduplicates concurrent identical requests and serves 206 Partial Content for Range headers", async () => {
    const fakeMp3 = Buffer.from("ID3-SINGLEFLIGHT-AUDIO-BYTES-0123456789");
    let resolveUpstream!: (res: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveUpstream = resolve;
        })
    );

    const uniqueText = "Kiểm tra gộp yêu cầu âm thanh song song duy nhất 987654.";
    const req1 = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: uniqueText, voice: "tiktok-huong" }),
    });
    const req2 = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Range: "bytes=0-9",
      },
      body: JSON.stringify({ text: uniqueText, voice: "tiktok-huong" }),
    });

    const p1 = ttsPOST(req1);
    const p2 = ttsPOST(req2);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    resolveUpstream(
      new Response(
        JSON.stringify({ success: true, data: fakeMp3.toString("base64") }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const [res1, res2] = await Promise.all([p1, p2]);
    expect(res1.status).toBe(200);
    expect(Buffer.from(await res1.arrayBuffer()).equals(fakeMp3)).toBe(true);
    expect(res2.status).toBe(206);
    expect(res2.headers.get("Content-Range")).toBe(
      `bytes 0-9/${fakeMp3.length}`
    );
    expect(
      Buffer.from(await res2.arrayBuffer()).equals(fakeMp3.subarray(0, 10))
    ).toBe(true);
  });
});
