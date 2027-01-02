import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  countWords,
  stripDuplicateChapterTitle,
  stripSpamLines,
  stripVietnameseDiacritics,
} from "@/lib/db/chapterTitleUtils";
import {
  addNovelWithChapters,
  clearDatabaseMemCaches,
  db,
  getChapter,
  getChapterSummariesByNovel,
  getNovelById,
  prefetchChapter,
  type NovelImagesRecord,
} from "@/lib/db/database";
import { clearGeminiModelCooldowns } from "@/lib/ai/geminiClient";
import type { Chapter, ChapterSummary, Novel } from "@/types/novel";

const mockInteractionsCreate = vi.fn();

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    interactions = {
      create: mockInteractionsCreate,
    };
  },
}));

import { POST as aiPOST } from "@/app/api/ai/route";
import { GET as syncGET, POST as syncPOST } from "@/app/api/sync/route";

const SYNC_FILE_PATH = path.join(process.cwd(), ".mac-thanh-sync.json");

describe("Architecture v3 — chapterTitleUtils standalone", () => {
  it("strips duplicate titles, counts Unicode words, filters spam, and folds Vietnamese NFC/NFD", () => {
    expect(stripVietnameseDiacritics("Kiếm Lai — Trần Bình An")).toBe("Kiem Lai — Tran Binh An");
    expect(stripVietnameseDiacritics("Kie\u{0302}\u{0301}m Lai — Tra\u{0302}\u{0300}n")).toBe(
      "Kiem Lai — Tran"
    );

    const cleaned = stripDuplicateChapterTitle("Chương 1: Khai thiên", [
      "[[img:flourish:ornament.png]]",
      "Chương 1",
      "Khai thiên",
      "Thiếu niên đứng dưới mái hiên.",
    ]);
    expect(cleaned).toEqual(["[[img:flourish:ornament.png]]", "Thiếu niên đứng dưới mái hiên."]);

    expect(countWords(["[[img:scene:a.jpg]]", "Một hai\u00a0ba bốn"])).toBe(4);

    const spam = stripSpamLines([
      "Đoạn thật",
      "Truyện được đăng tại https://example.com",
      "======",
      "Hãy vote cho truyện!",
      "Đoạn cuối",
    ]);
    expect(spam.removedCount).toBe(3);
    expect(spam.cleaned).toEqual(["Đoạn thật", "Đoạn cuối"]);
  });
});

describe("Architecture v3 — Dexie v4 batch writes, chapterMeta, novelImages & RAM LRU", () => {
  afterEach(() => {
    clearDatabaseMemCaches();
    vi.restoreAllMocks();
  });

  it("writes chapters and chapterMeta in 150-chapter batches, separates images, and caches prefetched chapters", async () => {
    const novelsStore = new Map<string, Novel>();
    const chaptersStore = new Map<string, Chapter>();
    const metaStore = new Map<string, ChapterSummary>();
    const imagesStore = new Map<string, NovelImagesRecord>();
    const batchSizes: number[] = [];

    vi.spyOn(db, "transaction").mockImplementation((async (...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    }) as unknown as typeof db.transaction);

    vi.spyOn(db.novels, "count").mockImplementation(
      (async () => novelsStore.size) as unknown as typeof db.novels.count
    );
    vi.spyOn(db.novels, "put").mockImplementation((async (n: Novel) => {
      novelsStore.set(n.id, n);
      return n.id;
    }) as unknown as typeof db.novels.put);
    vi.spyOn(db.novels, "get").mockImplementation((async (id: string) =>
      novelsStore.get(id)) as unknown as typeof db.novels.get);

    vi.spyOn(db.novelImages, "put").mockImplementation((async (rec: NovelImagesRecord) => {
      imagesStore.set(rec.novelId, rec);
      return rec.novelId;
    }) as unknown as typeof db.novelImages.put);
    vi.spyOn(db.novelImages, "get").mockImplementation((async (id: string) =>
      imagesStore.get(id)) as unknown as typeof db.novelImages.get);

    vi.spyOn(db.chapters, "bulkPut").mockImplementation((async (items: Chapter[]) => {
      batchSizes.push(items.length);
      for (const ch of items) chaptersStore.set(ch.id, ch);
      return items[items.length - 1]?.id ?? "";
    }) as unknown as typeof db.chapters.bulkPut);

    vi.spyOn(db.chapterMeta, "bulkPut").mockImplementation((async (items: ChapterSummary[]) => {
      for (const m of items) metaStore.set(m.id, m);
      return items[items.length - 1]?.id ?? "";
    }) as unknown as typeof db.chapterMeta.bulkPut);

    vi.spyOn(db.chapterMeta, "where").mockImplementation((() => ({
      between: (lower: [string, number]) => ({
        toArray: async () =>
          Array.from(metaStore.values())
            .filter((m) => m.novelId === lower[0])
            .sort((a, b) => a.index - b.index),
      }),
    })) as unknown as typeof db.chapterMeta.where);

    const chapterGetSpy = vi.spyOn(db.chapters, "where").mockImplementation((() => ({
      equals: (val: [string, number]) => ({
        first: async () =>
          Array.from(chaptersStore.values()).find(
            (c) => c.novelId === val[0] && c.index === val[1]
          ),
      }),
    })) as unknown as typeof db.chapters.where);

    const progressUpdates: Array<[number, number]> = [];
    const inputChapters = Array.from({ length: 165 }, (_, i) => ({
      index: i + 1,
      title: `Chương ${i + 1}`,
      paragraphs: [`Nội dung chương số ${i + 1}.`],
      wordCount: 5,
    }));

    const created = await addNovelWithChapters(
      {
        id: "v4-test",
        title: "Truyện Kiểm Thử V4",
        author: "Tác Giả",
        genres: ["Tiên Hiệp"],
        description: "Mô tả ngắn",
        coverUrl: "data:image/svg+xml;base64,AAA",
        coverAccent: "#CFA25F",
        images: { "cover.jpg": "data:image/jpeg;base64,/9j/4AAQ" },
        status: "ongoing",
        isSeeded: false,
      },
      inputChapters,
      {
        onProgress: (saved, total) => {
          progressUpdates.push([saved, total]);
        },
      }
    );

    expect(batchSizes).toEqual([150, 15]);
    expect(progressUpdates).toEqual([
      [150, 165],
      [165, 165],
    ]);
    expect(created.images).toEqual({
      "cover.jpg": "data:image/jpeg;base64,/9j/4AAQ",
    });
    // Row inside db.novels must be stripped of heavy images
    expect(novelsStore.get("v4-test")?.images).toBeUndefined();
    expect(imagesStore.get("v4-test")?.images).toEqual({
      "cover.jpg": "data:image/jpeg;base64,/9j/4AAQ",
    });

    // getNovelById transparently hydrates separated images
    const loadedNovel = await getNovelById("v4-test");
    expect(loadedNovel?.images).toEqual({
      "cover.jpg": "data:image/jpeg;base64,/9j/4AAQ",
    });

    // getChapterSummariesByNovel reads directly from chapterMeta
    const summaries = await getChapterSummariesByNovel("v4-test");
    expect(summaries).toHaveLength(165);
    expect(summaries[0].title).toBe("Chương 1");
    expect(summaries[164].title).toBe("Chương 165");

    // prefetchChapter populates RAM LRU so getChapter hits memory with 0 DB calls
    await prefetchChapter("v4-test", 2);
    expect(chapterGetSpy).toHaveBeenCalledTimes(1);
    const ch2 = await getChapter("v4-test", 2);
    expect(ch2?.title).toBe("Chương 2");
    expect(chapterGetSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Architecture v3 — /api/ai SSE streaming & 429 fallback", () => {
  afterEach(() => {
    clearGeminiModelCooldowns();
    mockInteractionsCreate.mockReset();
  });

  it("streams meta -> delta -> done events and falls back on 429 before first chunk", async () => {
    mockInteractionsCreate
      .mockRejectedValueOnce(Object.assign(new Error("Quota 429"), { status: 429 }))
      .mockImplementationOnce(async () => ({
        async *[Symbol.asyncIterator]() {
          yield {
            event_type: "step.delta",
            delta: { type: "text", text: "Tóm tắt " },
          };
          yield {
            event_type: "step.delta",
            delta: { type: "text", text: "ngắn gọn." },
          };
          yield { event_type: "interaction.completed" };
        },
      }));

    const req = new NextRequest("http://localhost:3000/api/ai", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-gemini-api-key": "test-stream-key",
      },
      body: JSON.stringify({
        action: "summarize-chapter",
        novelTitle: "Kiếm Lai",
        chapterTitle: "Chương 1",
        content: "Thiếu niên Trần Bình An đứng dưới hiên.",
        stream: true,
      }),
    });

    const res = await aiPOST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const bodyText = await res.text();
    const events = bodyText
      .split("\n\n")
      .map((block) => block.trim())
      .filter((block) => block.startsWith("data:"))
      .map((block) => JSON.parse(block.slice(5).trim()));

    expect(mockInteractionsCreate).toHaveBeenCalledTimes(2);
    expect(events).toEqual([
      { type: "meta", modelUsed: "gemini-4-argon" },
      { type: "delta", text: "Tóm tắt " },
      { type: "delta", text: "ngắn gọn." },
      { type: "done" },
    ]);
  });
});

describe("Architecture v3 — /api/sync X-Sync-Storage tiers", () => {
  const originalKvUrl = process.env.UPSTASH_REDIS_REST_URL;
  const originalKvToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const originalFetch = globalThis.fetch;

  afterEach(async () => {
    if (originalKvUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = originalKvUrl;
    if (originalKvToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = originalKvToken;
    globalThis.fetch = originalFetch;
    await fs.rm(SYNC_FILE_PATH, { force: true });
    await fs.rm(`${SYNC_FILE_PATH}.tmp`, { force: true });
  });

  it("reports X-Sync-Storage: file by default and X-Sync-Storage: kv when Upstash REST KV is configured", async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    const fileGetRes = await syncGET(
      new NextRequest("http://localhost:3000/api/sync", { method: "GET" })
    );
    expect(fileGetRes.status).toBe(200);
    expect(fileGetRes.headers.get("x-sync-storage")).toBe("file");

    let kvStoredValue: string | null = null;
    process.env.UPSTASH_REDIS_REST_URL = "https://mock-upstash.example.com";
    process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/get/macthanh:sync:v1")) {
        return new Response(JSON.stringify({ result: kvStoredValue }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/set/macthanh:sync:v1")) {
        kvStoredValue = typeof init?.body === "string" ? init.body : null;
        return new Response(JSON.stringify({ result: "OK" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const kvPostRes = await syncPOST(
      new NextRequest("http://localhost:3000/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          v: 1,
          exportedAt: 12345,
          progress: [
            {
              novelId: "kv-novel",
              chapterIndex: 7,
              paragraphIndex: 1,
              scrollPercent: 25,
              lastReadAt: 12345,
            },
          ],
          bookmarks: [],
        }),
      })
    );
    expect(kvPostRes.status).toBe(200);
    expect(kvPostRes.headers.get("x-sync-storage")).toBe("kv");
    expect(kvStoredValue).not.toBeNull();

    const kvGetRes = await syncGET(
      new NextRequest("http://localhost:3000/api/sync", { method: "GET" })
    );
    expect(kvGetRes.status).toBe(200);
    expect(kvGetRes.headers.get("x-sync-storage")).toBe("kv");
    const kvJson = (await kvGetRes.json()) as {
      ok: boolean;
      payload: { progress: Array<{ novelId: string; chapterIndex: number }> };
    };
    expect(kvJson.payload.progress[0].novelId).toBe("kv-novel");
    expect(kvJson.payload.progress[0].chapterIndex).toBe(7);
  });
});

describe("Architecture v3 — real compiled macthanh_wasm_bg.wasm ABI & accuracy", () => {
  it("loads the prebuilt wasm binary and runs all core exports accurately", async () => {
    const wasmJsPath = path.join(process.cwd(), "public/wasm/macthanh_wasm.js");
    const wasmBinPath = path.join(process.cwd(), "public/wasm/macthanh_wasm_bg.wasm");
    const wasmBytes = await fs.readFile(wasmBinPath);
    const wasmMod = (await import(/* @vite-ignore */ pathToFileURL(wasmJsPath).href)) as {
      initSync: (opts: { module: Buffer }) => unknown;
      strip_vietnamese_diacritics: (input: string) => string;
      count_words: (text: string) => number;
      strip_spam_lines_json: (rawText: string) => string;
      search_novel_paragraphs_json: (chaptersJson: string, query: string, limit: number) => string;
    };

    wasmMod.initSync({ module: wasmBytes });

    expect(wasmMod.strip_vietnamese_diacritics("Kiếm Lai — Trần Bình An")).toBe(
      "Kiem Lai — Tran Binh An"
    );
    expect(wasmMod.strip_vietnamese_diacritics("Kie\u{0302}\u{0301}m Lai")).toBe("Kiem Lai");
    expect(wasmMod.count_words("Một hai\u00a0ba bốn")).toBe(4);

    const spam = JSON.parse(
      wasmMod.strip_spam_lines_json(
        "Đoạn thật\nTruyện được đăng tại https://abc.xyz\n=====\nĐoạn hai"
      )
    ) as { cleaned: string[]; removedCount: number };
    expect(spam.removedCount).toBe(2);
    expect(spam.cleaned).toEqual(["Đoạn thật", "Đoạn hai"]);

    const searchHits = JSON.parse(
      wasmMod.search_novel_paragraphs_json(
        JSON.stringify([
          {
            index: 1,
            title: "Chương 1",
            paragraphs: ["Thiếu niên Trần Bình An nhìn trời đêm."],
          },
        ]),
        "tran binh an",
        5
      )
    ) as Array<{ chapterIndex: number; match: string }>;
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].chapterIndex).toBe(1);
    expect(searchHits[0].match).toBe("Trần Bình An");
  });
});
