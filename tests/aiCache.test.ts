import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  db,
  deleteAICache,
  getAICache,
  getNovelGlossary,
  makeSummaryCacheKey,
  makeTermCacheKey,
  normalizeAICacheTerm,
  setAICache,
  type AICacheEntry,
} from "@/lib/db/database";

describe("AI cache key normalization", () => {
  it("normalizes whitespace, case, and Unicode NFC/NFD Vietnamese terms identically", () => {
    const nfc = "  Tần   Mục  ".normalize("NFC");
    const nfd = "Tần Mục".normalize("NFD");

    expect(normalizeAICacheTerm(nfc)).toBe("tần mục");
    expect(normalizeAICacheTerm(nfd)).toBe("tần mục");
    expect(makeTermCacheKey("muc-than-ky", nfc)).toBe(
      makeTermCacheKey("muc-than-ky", nfd)
    );
    expect(makeTermCacheKey("muc-than-ky", "  TRÚC   CƠ ")).toBe(
      "term::muc-than-ky::trúc cơ"
    );
    expect(makeTermCacheKey("muc-than-ky", "ĐẠI\n\tHƯ")).toBe(
      "term::muc-than-ky::đại hư"
    );
  });

  it("builds deterministic summary cache keys per novel and chapter index", () => {
    expect(makeSummaryCacheKey("muc-than-ky", 1)).toBe("summary::muc-than-ky::1");
    expect(makeSummaryCacheKey("muc-than-ky", 42)).toBe("summary::muc-than-ky::42");
    expect(makeSummaryCacheKey("novel-a", 1)).not.toBe(
      makeSummaryCacheKey("novel-b", 1)
    );
  });
});

describe("AI cache DB helpers", () => {
  const store = new Map<string, AICacheEntry>();

  beforeEach(() => {
    store.clear();
    vi.spyOn(db.aiCache, "get").mockImplementation((async (key: string) =>
      store.get(key)) as unknown as typeof db.aiCache.get);
    vi.spyOn(db.aiCache, "put").mockImplementation((async (entry: AICacheEntry) => {
      store.set(entry.id, entry);
      return entry.id;
    }) as unknown as typeof db.aiCache.put);
    vi.spyOn(db.aiCache, "delete").mockImplementation((async (key: string) => {
      store.delete(key);
    }) as unknown as typeof db.aiCache.delete);
    vi.spyOn(db.aiCache, "where").mockImplementation(((index: string) => ({
      equals: (val: unknown) => ({
        toArray: async () => {
          if (index === "[novelId+kind]" && Array.isArray(val)) {
            const [novelId, kind] = val;
            return Array.from(store.values()).filter(
              (item) => item.novelId === novelId && item.kind === kind
            );
          }
          return [];
        },
      }),
    })) as unknown as typeof db.aiCache.where);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stores and retrieves summary & term entries with updatedAt timestamp", async () => {
    const id = makeSummaryCacheKey("muc-than-ky", 3);
    const saved = await setAICache({
      id,
      novelId: "muc-than-ky",
      kind: "summary",
      chapterIndex: 3,
      result: "Tần Mục gặp trưởng thôn.",
    });

    expect(saved.id).toBe(id);
    expect(typeof saved.updatedAt).toBe("number");
    expect(saved.updatedAt).toBeGreaterThan(0);

    const loaded = await getAICache(id);
    expect(loaded).toEqual(saved);
  });

  it("returns novel glossary sorted newest-first and isolated from summaries & other novels", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValueOnce(1000);
    await setAICache({
      id: makeTermCacheKey("novel-1", "Trúc Cơ"),
      novelId: "novel-1",
      kind: "term",
      chapterIndex: 1,
      term: "Trúc Cơ",
      result: "Cảnh giới thứ hai.",
    });

    nowSpy.mockReturnValueOnce(2000);
    await setAICache({
      id: makeSummaryCacheKey("novel-1", 1),
      novelId: "novel-1",
      kind: "summary",
      chapterIndex: 1,
      result: "Tóm tắt chương 1.",
    });

    nowSpy.mockReturnValueOnce(3000);
    await setAICache({
      id: makeTermCacheKey("novel-1", "Kim Đan"),
      novelId: "novel-1",
      kind: "term",
      chapterIndex: 2,
      term: "Kim Đan",
      result: "Cảnh giới thứ ba.",
    });

    nowSpy.mockReturnValueOnce(4000);
    await setAICache({
      id: makeTermCacheKey("novel-2", "Kiếm Ý"),
      novelId: "novel-2",
      kind: "term",
      chapterIndex: 1,
      term: "Kiếm Ý",
      result: "Ý cảnh kiếm đạo.",
    });

    const glossary = await getNovelGlossary("novel-1");
    expect(glossary.map((entry) => entry.term)).toEqual(["Kim Đan", "Trúc Cơ"]);
    expect(glossary.every((entry) => entry.kind === "term")).toBe(true);
  });

  it("deletes cached entries cleanly by id", async () => {
    const id = makeTermCacheKey("novel-1", "Tàn Lão Thôn");
    await setAICache({
      id,
      novelId: "novel-1",
      kind: "term",
      chapterIndex: 1,
      term: "Tàn Lão Thôn",
      result: "Ngôi làng nơi Tần Mục lớn lên.",
    });

    expect(await getAICache(id)).toBeDefined();
    await deleteAICache(id);
    expect(await getAICache(id)).toBeUndefined();
    expect(await getNovelGlossary("novel-1")).toEqual([]);
  });
});
