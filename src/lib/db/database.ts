import Dexie, { type Table } from "dexie";
import { countWords, stripDuplicateChapterTitle } from "@/lib/db/chapterTitleUtils";
import {
  isOpfsSupported,
  opfsDeleteFile,
  opfsReadBlob,
  opfsWriteBlob,
} from "@/lib/storage/opfsVault";
import { deleteNovelOfflineAudio } from "@/lib/tts/offlineVault";
import {
  isWasmLoaded,
  searchChaptersFallback,
  searchChaptersWasm,
  type SearchableChapterBatchItem,
} from "@/lib/wasm/macthanhWasm";
import {
  DEFAULT_READER_SETTINGS,
  DEFAULT_TTS_SETTINGS,
  READER_THEMES,
  resolveSupportedThemeId,
  resolveSupportedVoiceId,
  type BackupPayload,
  type Bookmark,
  type Chapter,
  type ChapterSummary,
  type CharacterLoreEntry,
  type Novel,
  type NovelSearchMatch,
  type ParsedChapterInput,
  type PronunciationRule,
  type ReaderSettings,
  type ReadingProgress,
} from "@/types/novel";

export interface NovelImagesRecord {
  novelId: string;
  storage: "opfs" | "idb";
  opfsKey?: string;
  images?: Record<string, string>;
  updatedAt: number;
}

export interface AICacheEntry {
  id: string;
  novelId: string;
  kind: "summary" | "term";
  chapterIndex?: number;
  term?: string;
  result: string;
  updatedAt: number;
}

export class TruyenAmDB extends Dexie {
  novels!: Table<Novel, string>;
  chapters!: Table<Chapter, string>;
  chapterMeta!: Table<ChapterSummary, string>;
  novelImages!: Table<NovelImagesRecord, string>;
  progress!: Table<ReadingProgress, string>;
  bookmarks!: Table<Bookmark, string>;
  settings!: Table<ReaderSettings, string>;
  aiCache!: Table<AICacheEntry, string>;
  pronunciationRules!: Table<PronunciationRule, string>;
  characterLore!: Table<CharacterLoreEntry, string>;

  constructor() {
    super("truyen-am-db");
    this.version(1).stores({
      novels: "id, title, updatedAt",
      chapters: "id, novelId, [novelId+index]",
      progress: "novelId, lastReadAt",
      bookmarks: "id, novelId, [novelId+chapterIndex], createdAt",
      settings: "id",
    });
    this.version(2).stores({
      novels: "id, title, updatedAt",
      chapters: "id, novelId, [novelId+index]",
      progress: "novelId, lastReadAt",
      bookmarks: "id, novelId, [novelId+chapterIndex], createdAt",
      settings: "id",
      aiCache: "id, novelId, [novelId+kind], updatedAt",
    });
    this.version(3).stores({
      novels: "id, title, updatedAt",
      chapters: "id, novelId, [novelId+index]",
      progress: "novelId, lastReadAt",
      bookmarks: "id, novelId, [novelId+chapterIndex], createdAt",
      settings: "id",
      aiCache: "id, novelId, [novelId+kind], updatedAt",
      pronunciationRules: "id, novelId, updatedAt",
      characterLore: "id, novelId, [novelId+firstSeenChapterIndex], updatedAt",
    });
    this.version(4).stores({
      novels: "id, title, updatedAt",
      chapters: "id, novelId, [novelId+index]",
      chapterMeta: "id, novelId, [novelId+index]",
      novelImages: "novelId",
      progress: "novelId, lastReadAt",
      bookmarks: "id, novelId, [novelId+chapterIndex], createdAt",
      settings: "id",
      aiCache: "id, novelId, [novelId+kind], updatedAt",
      pronunciationRules: "id, novelId, updatedAt",
      characterLore: "id, novelId, [novelId+firstSeenChapterIndex], updatedAt",
    });
  }
}

export const db = new TruyenAmDB();

// Lightweight bounded RAM caches for instant 0ms chapter navigation
const CHAPTER_MEM_CACHE_MAX = 4;
const chapterMemCache = new Map<string, Chapter>();
const NOVEL_IMAGES_MEM_CACHE_MAX = 2;
const novelImagesMemCache = new Map<string, Record<string, string>>();

function makeChapterCacheKey(novelId: string, chapterIndex: number): string {
  return `${novelId}::${chapterIndex}`;
}

function getCachedChapterMem(novelId: string, chapterIndex: number): Chapter | undefined {
  const key = makeChapterCacheKey(novelId, chapterIndex);
  const hit = chapterMemCache.get(key);
  if (!hit) return undefined;
  chapterMemCache.delete(key);
  chapterMemCache.set(key, hit);
  return hit;
}

function putCachedChapterMem(chapter: Chapter): void {
  const key = makeChapterCacheKey(chapter.novelId, chapter.index);
  chapterMemCache.delete(key);
  chapterMemCache.set(key, chapter);
  while (chapterMemCache.size > CHAPTER_MEM_CACHE_MAX) {
    const oldest = chapterMemCache.keys().next().value;
    if (oldest === undefined) break;
    chapterMemCache.delete(oldest);
  }
}

function invalidateChapterCacheForNovel(novelId: string): void {
  const prefix = `${novelId}::`;
  for (const key of chapterMemCache.keys()) {
    if (key.startsWith(prefix)) {
      chapterMemCache.delete(key);
    }
  }
}

function getCachedNovelImagesMem(novelId: string): Record<string, string> | undefined {
  const hit = novelImagesMemCache.get(novelId);
  if (!hit) return undefined;
  novelImagesMemCache.delete(novelId);
  novelImagesMemCache.set(novelId, hit);
  return hit;
}

function putCachedNovelImagesMem(novelId: string, images: Record<string, string>): void {
  novelImagesMemCache.delete(novelId);
  novelImagesMemCache.set(novelId, images);
  while (novelImagesMemCache.size > NOVEL_IMAGES_MEM_CACHE_MAX) {
    const oldest = novelImagesMemCache.keys().next().value;
    if (oldest === undefined) break;
    novelImagesMemCache.delete(oldest);
  }
}

function toChapterSummary(ch: Chapter): ChapterSummary {
  return {
    id: ch.id,
    novelId: ch.novelId,
    index: ch.index,
    title: ch.title,
    wordCount: ch.wordCount,
    createdAt: ch.createdAt,
    updatedAt: ch.updatedAt,
  };
}

function makeNovelImagesOpfsKey(novelId: string): string {
  return `novel-images-${novelId}.json`;
}

async function saveNovelImagesMap(novelId: string, images: Record<string, string>): Promise<void> {
  const keys = Object.keys(images);
  if (keys.length === 0) return;

  putCachedNovelImagesMem(novelId, images);
  const now = Date.now();
  const opfsKey = makeNovelImagesOpfsKey(novelId);
  let storedInOpfs = false;

  if (isOpfsSupported()) {
    try {
      const blob = new Blob([JSON.stringify(images)], {
        type: "application/json",
      });
      storedInOpfs = await opfsWriteBlob("images", opfsKey, blob);
    } catch {
      storedInOpfs = false;
    }
  }

  const record: NovelImagesRecord = storedInOpfs
    ? { novelId, storage: "opfs", opfsKey, updatedAt: now }
    : { novelId, storage: "idb", images, updatedAt: now };
  await db.novelImages.put(record);
}

async function loadNovelImagesMap(novelId: string): Promise<Record<string, string> | undefined> {
  const memHit = getCachedNovelImagesMem(novelId);
  if (memHit) return memHit;

  const row = await db.novelImages.get(novelId);
  if (!row) return undefined;

  if (row.storage === "opfs" && row.opfsKey) {
    try {
      const blob = await opfsReadBlob("images", row.opfsKey, "application/json");
      if (blob && blob.size > 0) {
        const parsed = JSON.parse(await blob.text()) as Record<string, string>;
        if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
          putCachedNovelImagesMem(novelId, parsed);
          return parsed;
        }
      }
    } catch {
      // Fallback to inline IDB payload if present
    }
  }

  if (row.images && Object.keys(row.images).length > 0) {
    putCachedNovelImagesMem(novelId, row.images);
    return row.images;
  }
  return undefined;
}

async function deleteNovelImagesMap(novelId: string): Promise<void> {
  novelImagesMemCache.delete(novelId);
  try {
    const existing = await db.novelImages.get(novelId);
    if (existing?.storage === "opfs" && existing.opfsKey) {
      await opfsDeleteFile("images", existing.opfsKey);
    }
    await db.novelImages.delete(novelId);
  } catch {
    // ignore cleanup failures
  }
}

export function clearDatabaseMemCaches(): void {
  chapterMemCache.clear();
  novelImagesMemCache.clear();
}

function syncThemeToLocalStorage(themeId: string): void {
  if (typeof window === "undefined") return;
  try {
    const resolved = resolveSupportedThemeId(themeId);
    window.localStorage.setItem("truyenam:theme", resolved);
    window.localStorage.setItem("truyenam:theme-bg", READER_THEMES[resolved].bg);
  } catch {
    // ignore private browsing quota errors
  }
}

const SEED_FLAG_KEY = "truyenam:seeded-v1";

function hasSeededPreviously(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SEED_FLAG_KEY) === "1";
  } catch {
    return false;
  }
}

function markSeededFlag(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SEED_FLAG_KEY, "1");
  } catch {
    // ignore private browsing quota errors
  }
}

// Singleton promise lock to guarantee idempotency under React Strict Mode
let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) {
    return seedPromise;
  }

  seedPromise = (async () => {
    try {
      const existingCount = await db.novels.count();
      if (existingCount > 0) {
        markSeededFlag();
      } else if (!hasSeededPreviously()) {
        const { SEED_CHAPTERS, SEED_NOVELS } = await import("@/data/seedNovels");
        await db.transaction(
          "rw",
          db.novels,
          db.chapters,
          db.chapterMeta,
          db.settings,
          async () => {
            const countInsideTx = await db.novels.count();
            if (countInsideTx === 0) {
              await db.novels.bulkPut(SEED_NOVELS);
              await db.chapters.bulkPut(SEED_CHAPTERS);
              await db.chapterMeta.bulkPut(SEED_CHAPTERS.map(toChapterSummary));
            }

            const existingSettings = await db.settings.get("default");
            if (!existingSettings) {
              await db.settings.put({
                ...DEFAULT_READER_SETTINGS,
                tts: { ...DEFAULT_TTS_SETTINGS },
                updatedAt: Date.now(),
              });
            }
          }
        );
        markSeededFlag();
      }
    } catch (error) {
      // Reset lock on transient error so future calls can retry
      seedPromise = null;
      throw error;
    }
  })();

  return seedPromise;
}

export async function restoreSeedNovels(): Promise<number> {
  const { SEED_CHAPTERS, SEED_NOVELS } = await import("@/data/seedNovels");
  let restored = 0;
  await db.transaction("rw", db.novels, db.chapters, db.chapterMeta, async () => {
    for (const seedNovel of SEED_NOVELS) {
      const exists = await db.novels.get(seedNovel.id);
      if (!exists) {
        await db.novels.put({ ...seedNovel, updatedAt: Date.now() });
        const seedChapters = SEED_CHAPTERS.filter((ch) => ch.novelId === seedNovel.id);
        if (seedChapters.length > 0) {
          await db.chapters.bulkPut(seedChapters);
          await db.chapterMeta.bulkPut(seedChapters.map(toChapterSummary));
        }
        restored += 1;
      }
    }
  });
  markSeededFlag();
  return restored;
}

export async function getAllNovels(options?: { includeImages?: boolean }): Promise<Novel[]> {
  await ensureSeeded();
  const rows = await db.novels.orderBy("updatedAt").reverse().toArray();
  if (options?.includeImages) {
    return Promise.all(
      rows.map(async (novel) => {
        if (novel.images && Object.keys(novel.images).length > 0) {
          return novel;
        }
        const separated = await loadNovelImagesMap(novel.id);
        return separated ? { ...novel, images: separated } : novel;
      })
    );
  }
  return rows.map((novel) => {
    if (novel.images !== undefined) {
      const rest = { ...novel };
      delete rest.images;
      return rest;
    }
    return novel;
  });
}

export async function getNovelById(
  id: string,
  options?: { includeImages?: boolean }
): Promise<Novel | undefined> {
  await ensureSeeded();
  const novel = await db.novels.get(id);
  if (!novel) return undefined;
  if (options?.includeImages === false) {
    if (novel.images !== undefined) {
      const rest = { ...novel };
      delete rest.images;
      return rest;
    }
    return novel;
  }
  if (novel.images && Object.keys(novel.images).length > 0) {
    return novel;
  }
  const separated = await loadNovelImagesMap(id);
  return separated ? { ...novel, images: separated } : novel;
}

export async function getChaptersByNovel(novelId: string): Promise<Chapter[]> {
  await ensureSeeded();
  return db.chapters
    .where("[novelId+index]")
    .between([novelId, Dexie.minKey], [novelId, Dexie.maxKey])
    .toArray();
}

export async function getChapterSummariesByNovel(novelId: string): Promise<ChapterSummary[]> {
  await ensureSeeded();
  const [novel, metaRows] = await Promise.all([
    db.novels.get(novelId),
    db.chapterMeta
      .where("[novelId+index]")
      .between([novelId, Dexie.minKey], [novelId, Dexie.maxKey])
      .toArray(),
  ]);

  if (
    metaRows.length > 0 &&
    (!novel || novel.chapterCount === 0 || metaRows.length === novel.chapterCount)
  ) {
    return metaRows;
  }

  // Lazy backfill from v3 db.chapters once when chapterMeta is absent or stale
  const summaries: ChapterSummary[] = [];
  await db.chapters
    .where("[novelId+index]")
    .between([novelId, Dexie.minKey], [novelId, Dexie.maxKey])
    .each((ch) => {
      summaries.push(toChapterSummary(ch));
    });

  if (summaries.length > 0) {
    void db.chapterMeta.bulkPut(summaries).catch(() => {});
  }
  return summaries;
}

export async function getChapter(
  novelId: string,
  chapterIndex: number
): Promise<Chapter | undefined> {
  await ensureSeeded();
  const cached = getCachedChapterMem(novelId, chapterIndex);
  if (cached) return cached;
  const ch = await db.chapters.where("[novelId+index]").equals([novelId, chapterIndex]).first();
  if (ch) {
    putCachedChapterMem(ch);
  }
  return ch;
}

export async function prefetchChapter(novelId: string, chapterIndex: number): Promise<void> {
  if (chapterIndex < 1) return;
  if (getCachedChapterMem(novelId, chapterIndex)) return;
  try {
    await ensureSeeded();
    const ch = await db.chapters.where("[novelId+index]").equals([novelId, chapterIndex]).first();
    if (ch) {
      putCachedChapterMem(ch);
    }
  } catch {
    // Non-fatal speculative prefetch
  }
}

export async function saveProgress(progress: ReadingProgress): Promise<void> {
  await db.progress.put({
    ...progress,
    lastReadAt: progress.lastReadAt || Date.now(),
  });
}

export async function getProgress(novelId: string): Promise<ReadingProgress | undefined> {
  return db.progress.get(novelId);
}

export async function getRecentProgress(
  limit = 6
): Promise<Array<{ progress: ReadingProgress; novel: Novel }>> {
  await ensureSeeded();
  const recent = await db.progress.orderBy("lastReadAt").reverse().limit(limit).toArray();
  const results: Array<{ progress: ReadingProgress; novel: Novel }> = [];

  for (const prog of recent) {
    const novel = await db.novels.get(prog.novelId);
    if (novel) {
      results.push({ progress: prog, novel });
    }
  }
  return results;
}

export async function getBookmarks(novelId: string): Promise<Bookmark[]> {
  const items = await db.bookmarks.where("novelId").equals(novelId).toArray();
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function addBookmark(bookmark: Omit<Bookmark, "id" | "createdAt">): Promise<Bookmark> {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `bm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const full: Bookmark = {
    ...bookmark,
    id,
    createdAt: Date.now(),
  };
  await db.bookmarks.put(full);
  return full;
}

export async function deleteBookmark(id: string): Promise<void> {
  await db.bookmarks.delete(id);
}

export async function getSettings(): Promise<ReaderSettings> {
  const saved = await db.settings.get("default");
  if (!saved) {
    const initial: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      tts: { ...DEFAULT_TTS_SETTINGS },
      updatedAt: Date.now(),
    };
    await db.settings.put(initial);
    return initial;
  }

  const mergedTts = {
    ...DEFAULT_TTS_SETTINGS,
    ...(saved.tts ?? {}),
  };
  // Migrate removed or legacy voices (e.g. gemini-Kore -> gemini-vi-vn-advisor-4)
  mergedTts.voiceId = resolveSupportedVoiceId(mergedTts.voiceId);
  if (mergedTts.provider !== "edge-tts" && mergedTts.provider !== "web-speech") {
    mergedTts.provider = "edge-tts";
  }

  return {
    ...DEFAULT_READER_SETTINGS,
    ...saved,
    theme: resolveSupportedThemeId(saved.theme),
    tts: mergedTts,
  };
}

export async function saveSettings(partial: Partial<ReaderSettings>): Promise<ReaderSettings> {
  const current = await getSettings();
  const updated: ReaderSettings = {
    ...current,
    ...partial,
    id: "default",
    tts: {
      ...current.tts,
      ...(partial.tts ?? {}),
    },
    updatedAt: Date.now(),
  };

  await db.settings.put(updated);
  syncThemeToLocalStorage(updated.theme);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("truyenam:settings-updated", { detail: updated }));
  }

  return updated;
}

const CHAPTER_WRITE_BATCH_SIZE = 150;

export async function addNovelWithChapters(
  novel: Omit<Novel, "createdAt" | "updatedAt" | "chapterCount">,
  chapters: ParsedChapterInput[],
  options?: { onProgress?: (saved: number, total: number) => void }
): Promise<Novel> {
  const now = Date.now();
  const imagesToStore =
    novel.images && Object.keys(novel.images).length > 0 ? novel.images : undefined;
  const fullNovel: Novel = {
    ...novel,
    chapterCount: chapters.length,
    createdAt: now,
    updatedAt: now,
  };
  if (fullNovel.images !== undefined) {
    delete fullNovel.images;
  }

  invalidateChapterCacheForNovel(novel.id);
  await db.novels.put(fullNovel);

  if (imagesToStore) {
    await saveNovelImagesMap(novel.id, imagesToStore);
  }

  const total = chapters.length;
  for (let start = 0; start < total; start += CHAPTER_WRITE_BATCH_SIZE) {
    const end = Math.min(start + CHAPTER_WRITE_BATCH_SIZE, total);
    const batchChapters: Chapter[] = [];
    const batchMeta: ChapterSummary[] = [];
    for (let idx = start; idx < end; idx += 1) {
      const ch = chapters[idx];
      const index = idx + 1;
      const wordCount = ch.wordCount || countWords(ch.paragraphs);
      const id = `${novel.id}::${index}`;
      batchChapters.push({
        id,
        novelId: novel.id,
        index,
        title: ch.title,
        paragraphs: ch.paragraphs,
        wordCount,
        createdAt: now,
        updatedAt: now,
      });
      batchMeta.push({
        id,
        novelId: novel.id,
        index,
        title: ch.title,
        wordCount,
        createdAt: now,
        updatedAt: now,
      });
    }
    await db.transaction("rw", db.chapters, db.chapterMeta, async () => {
      await db.chapters.bulkPut(batchChapters);
      await db.chapterMeta.bulkPut(batchMeta);
    });
    options?.onProgress?.(end, total);
  }

  return imagesToStore ? { ...fullNovel, images: imagesToStore } : fullNovel;
}

export async function appendChaptersToNovel(
  novelId: string,
  chapters: ParsedChapterInput[],
  images?: Record<string, string>
): Promise<number> {
  if (chapters.length === 0) return 0;

  let mergedImages: Record<string, string> | undefined;
  if (images && Object.keys(images).length > 0) {
    const existingNovel = await db.novels.get(novelId);
    const existingImages =
      (existingNovel?.images && Object.keys(existingNovel.images).length > 0
        ? existingNovel.images
        : await loadNovelImagesMap(novelId)) ?? {};
    mergedImages = { ...existingImages, ...images };
    await saveNovelImagesMap(novelId, mergedImages);
  }

  return db.transaction("rw", db.novels, db.chapters, db.chapterMeta, async () => {
    const novel = await db.novels.get(novelId);
    if (!novel) {
      throw new Error(`Không tìm thấy truyện với mã "${novelId}".`);
    }

    const chapterRange = db.chapters
      .where("[novelId+index]")
      .between([novelId, Dexie.minKey], [novelId, Dexie.maxKey]);
    const [existingCount, lastChapter] = await Promise.all([
      chapterRange.count(),
      chapterRange.last(),
    ]);
    const maxIndex = lastChapter?.index ?? 0;
    const now = Date.now();

    const newChapters: Chapter[] = [];
    const newMeta: ChapterSummary[] = [];
    for (let offset = 0; offset < chapters.length; offset += 1) {
      const ch = chapters[offset];
      const index = maxIndex + offset + 1;
      const wordCount = ch.wordCount || countWords(ch.paragraphs);
      const id = `${novelId}::${index}`;
      newChapters.push({
        id,
        novelId,
        index,
        title: ch.title,
        paragraphs: ch.paragraphs,
        wordCount,
        createdAt: now,
        updatedAt: now,
      });
      newMeta.push({
        id,
        novelId,
        index,
        title: ch.title,
        wordCount,
        createdAt: now,
        updatedAt: now,
      });
    }

    await db.chapters.bulkPut(newChapters);
    await db.chapterMeta.bulkPut(newMeta);
    await db.novels.update(novelId, {
      chapterCount: existingCount + newChapters.length,
      updatedAt: now,
      ...(mergedImages ? { images: undefined } : {}),
    });

    return newChapters.length;
  });
}

export async function deleteNovel(novelId: string): Promise<void> {
  markSeededFlag();
  invalidateChapterCacheForNovel(novelId);
  await db.transaction(
    "rw",
    [
      db.novels,
      db.chapters,
      db.chapterMeta,
      db.progress,
      db.bookmarks,
      db.aiCache,
      db.pronunciationRules,
      db.characterLore,
    ],
    async () => {
      await db.novels.delete(novelId);
      await db.chapters.where("novelId").equals(novelId).delete();
      await db.chapterMeta.where("novelId").equals(novelId).delete();
      await db.progress.delete(novelId);
      await db.bookmarks.where("novelId").equals(novelId).delete();
      await db.aiCache.where("novelId").equals(novelId).delete();
      await db.pronunciationRules.where("novelId").equals(novelId).delete();
      await db.characterLore.where("novelId").equals(novelId).delete();
    }
  );
  await Promise.all([
    deleteNovelImagesMap(novelId),
    deleteNovelOfflineAudio(novelId).catch(() => 0),
  ]);
}

export async function deleteNovels(novelIds: string[]): Promise<number> {
  const uniqueIds = Array.from(new Set(novelIds)).filter(Boolean);
  if (uniqueIds.length === 0) return 0;

  markSeededFlag();
  for (const novelId of uniqueIds) {
    invalidateChapterCacheForNovel(novelId);
  }
  await db.transaction(
    "rw",
    [
      db.novels,
      db.chapters,
      db.chapterMeta,
      db.progress,
      db.bookmarks,
      db.aiCache,
      db.pronunciationRules,
      db.characterLore,
    ],
    async () => {
      for (const novelId of uniqueIds) {
        await db.novels.delete(novelId);
        await db.chapters.where("novelId").equals(novelId).delete();
        await db.chapterMeta.where("novelId").equals(novelId).delete();
        await db.progress.delete(novelId);
        await db.bookmarks.where("novelId").equals(novelId).delete();
        await db.aiCache.where("novelId").equals(novelId).delete();
        await db.pronunciationRules.where("novelId").equals(novelId).delete();
        await db.characterLore.where("novelId").equals(novelId).delete();
      }
    }
  );
  await Promise.all([
    ...uniqueIds.map((novelId) => deleteNovelImagesMap(novelId)),
    ...uniqueIds.map((novelId) => deleteNovelOfflineAudio(novelId).catch(() => 0)),
  ]);

  return uniqueIds.length;
}

export async function updateNovelMetadata(
  novelId: string,
  updates: Partial<
    Pick<
      Novel,
      "title" | "author" | "genres" | "description" | "coverUrl" | "coverAccent" | "status"
    >
  >
): Promise<Novel> {
  const existing = await db.novels.get(novelId);
  if (!existing) {
    throw new Error(`Không tìm thấy truyện với mã "${novelId}".`);
  }

  const updated: Novel = {
    ...existing,
    ...updates,
    updatedAt: Date.now(),
  };

  await db.novels.put(updated);
  return updated;
}

export async function deleteChapters(novelId: string, chapterIndices: number[]): Promise<number> {
  const toRemove = new Set(chapterIndices);
  if (toRemove.size === 0) return 0;

  invalidateChapterCacheForNovel(novelId);
  return db.transaction(
    "rw",
    [db.novels, db.chapters, db.chapterMeta, db.progress, db.bookmarks, db.aiCache],
    async () => {
      const novel = await db.novels.get(novelId);
      if (!novel) {
        throw new Error(`Không tìm thấy truyện với mã "${novelId}".`);
      }

      const existing = await db.chapters
        .where("[novelId+index]")
        .between([novelId, Dexie.minKey], [novelId, Dexie.maxKey])
        .toArray();

      const remaining = existing.filter((ch) => !toRemove.has(ch.index));
      const removedCount = existing.length - remaining.length;
      if (removedCount === 0) return 0;

      const now = Date.now();
      const indexMap = new Map<number, number>();
      const reindexed: Chapter[] = remaining.map((ch, idx) => {
        const newIndex = idx + 1;
        indexMap.set(ch.index, newIndex);
        return {
          ...ch,
          id: `${novelId}::${newIndex}`,
          index: newIndex,
          updatedAt: now,
        };
      });

      await db.chapters.where("novelId").equals(novelId).delete();
      await db.chapterMeta.where("novelId").equals(novelId).delete();
      if (reindexed.length > 0) {
        await db.chapters.bulkPut(reindexed);
        await db.chapterMeta.bulkPut(reindexed.map(toChapterSummary));
      }

      await db.novels.update(novelId, {
        chapterCount: reindexed.length,
        updatedAt: now,
      });

      // Keep progress pointing to a valid chapter
      const prog = await db.progress.get(novelId);
      if (prog) {
        if (reindexed.length === 0) {
          await db.progress.delete(novelId);
        } else {
          const mapped = indexMap.get(prog.chapterIndex);
          const nextChapterIndex = mapped ?? Math.min(prog.chapterIndex, reindexed.length);
          if (nextChapterIndex !== prog.chapterIndex) {
            await db.progress.update(novelId, {
              chapterIndex: Math.max(1, nextChapterIndex),
              paragraphIndex: 0,
              scrollPercent: 0,
            });
          }
        }
      }

      // Clean up bookmarks belonging to deleted chapters and remap surviving ones
      const bms = await db.bookmarks.where("novelId").equals(novelId).toArray();
      for (const bm of bms) {
        const mapped = indexMap.get(bm.chapterIndex);
        if (!mapped) {
          await db.bookmarks.delete(bm.id);
        } else if (mapped !== bm.chapterIndex) {
          await db.bookmarks.update(bm.id, { chapterIndex: mapped });
        }
      }

      // Invalidate chapter summary cache entries since chapter indices shifted
      await db.aiCache.where("[novelId+kind]").equals([novelId, "summary"]).delete();

      return removedCount;
    }
  );
}

export async function deleteChapter(novelId: string, chapterIndex: number): Promise<number> {
  return deleteChapters(novelId, [chapterIndex]);
}

export async function renameChapter(
  novelId: string,
  chapterIndex: number,
  newTitle: string
): Promise<void> {
  const trimmed = newTitle.trim();
  if (!trimmed) {
    throw new Error("Tiêu đề chương không được để trống.");
  }

  await db.transaction("rw", [db.chapters, db.chapterMeta, db.novels, db.bookmarks], async () => {
    const chapter = await db.chapters
      .where("[novelId+index]")
      .equals([novelId, chapterIndex])
      .first();
    if (!chapter) {
      throw new Error(`Không tìm thấy chương ${chapterIndex} của truyện "${novelId}".`);
    }

    const now = Date.now();
    await db.chapters.update(chapter.id, {
      title: trimmed,
      updatedAt: now,
    });
    await db.chapterMeta.update(chapter.id, {
      title: trimmed,
      updatedAt: now,
    });
    await db.novels.update(novelId, { updatedAt: now });
    chapterMemCache.delete(makeChapterCacheKey(novelId, chapterIndex));

    const bms = await db.bookmarks
      .where("[novelId+chapterIndex]")
      .equals([novelId, chapterIndex])
      .toArray();
    for (const bm of bms) {
      await db.bookmarks.update(bm.id, { chapterTitle: trimmed });
    }
  });
}

export async function cleanNovelChapters(
  novelId: string,
  indicesToDelete: number[],
  stripDuplicateTitles = true
): Promise<{ deleted: number; cleanedTitles: number }> {
  let deleted = 0;
  if (indicesToDelete.length > 0) {
    deleted = await deleteChapters(novelId, indicesToDelete);
  }

  let cleanedTitles = 0;
  if (stripDuplicateTitles) {
    invalidateChapterCacheForNovel(novelId);
    await db.transaction("rw", [db.chapters, db.chapterMeta, db.novels], async () => {
      const chapters = await db.chapters
        .where("[novelId+index]")
        .between([novelId, Dexie.minKey], [novelId, Dexie.maxKey])
        .toArray();

      const now = Date.now();
      const updatedChapters: Chapter[] = [];
      for (const ch of chapters) {
        const cleaned = stripDuplicateChapterTitle(ch.title, ch.paragraphs);
        if (cleaned.length > 0 && cleaned.length < ch.paragraphs.length) {
          updatedChapters.push({
            ...ch,
            paragraphs: cleaned,
            wordCount: countWords(cleaned),
            updatedAt: now,
          });
        }
      }

      if (updatedChapters.length > 0) {
        await db.chapters.bulkPut(updatedChapters);
        await db.chapterMeta.bulkPut(updatedChapters.map(toChapterSummary));
        await db.novels.update(novelId, { updatedAt: now });
        cleanedTitles = updatedChapters.length;
      }
    });
  }

  return { deleted, cleanedTitles };
}

export function normalizeAICacheTerm(term: string): string {
  return term.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function makeSummaryCacheKey(novelId: string, chapterIndex: number): string {
  return `summary::${novelId}::${chapterIndex}`;
}

export function makeTermCacheKey(novelId: string, term: string): string {
  return `term::${novelId}::${normalizeAICacheTerm(term)}`;
}

export async function getAICache(id: string): Promise<AICacheEntry | undefined> {
  return db.aiCache.get(id);
}

export async function setAICache(entry: Omit<AICacheEntry, "updatedAt">): Promise<AICacheEntry> {
  const full: AICacheEntry = {
    ...entry,
    updatedAt: Date.now(),
  };
  await db.aiCache.put(full);
  return full;
}

export async function getNovelGlossary(novelId: string): Promise<AICacheEntry[]> {
  const items = await db.aiCache.where("[novelId+kind]").equals([novelId, "term"]).toArray();
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteAICache(id: string): Promise<void> {
  await db.aiCache.delete(id);
}

// ---------------------------------------------------------------------------
// Pronunciation Rules CRUD
// ---------------------------------------------------------------------------

function emitPronunciationUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("truyenam:pronunciation-updated"));
  }
}

export async function getPronunciationRules(novelId?: string): Promise<PronunciationRule[]> {
  await ensureSeeded();
  const all = await db.pronunciationRules.orderBy("updatedAt").reverse().toArray();
  if (!novelId) return all;
  return all.filter((r) => !r.novelId || r.novelId === novelId);
}

export async function savePronunciationRule(input: {
  id?: string;
  novelId?: string;
  pattern: string;
  replacement: string;
  isRegex?: boolean;
  isCaseSensitive?: boolean;
  isEnabled?: boolean;
}): Promise<PronunciationRule> {
  const pattern = input.pattern.trim();
  if (!pattern) {
    throw new Error("Từ gốc cần thay thế không được để trống.");
  }
  const now = Date.now();
  const id =
    input.id?.trim() ||
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `pr-${now}-${Math.random().toString(36).slice(2, 8)}`);
  const existing = await db.pronunciationRules.get(id);
  const full: PronunciationRule = {
    id,
    novelId: input.novelId?.trim() || undefined,
    pattern,
    replacement: input.replacement,
    isRegex: Boolean(input.isRegex),
    isCaseSensitive: Boolean(input.isCaseSensitive),
    isEnabled: input.isEnabled ?? true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await db.pronunciationRules.put(full);
  emitPronunciationUpdated();
  return full;
}

export async function deletePronunciationRule(id: string): Promise<void> {
  await db.pronunciationRules.delete(id);
  emitPronunciationUpdated();
}

// ---------------------------------------------------------------------------
// Character / Realm / Faction Anti-Spoiler Lore Wiki
// ---------------------------------------------------------------------------

export async function getVisibleCharacterLore(
  novelId: string,
  upToChapterIndex: number
): Promise<CharacterLoreEntry[]> {
  if (upToChapterIndex < 1) return [];
  const all = await db.characterLore
    .where("[novelId+firstSeenChapterIndex]")
    .between([novelId, 1], [novelId, upToChapterIndex])
    .toArray();
  return all.sort((a, b) => {
    if (a.firstSeenChapterIndex !== b.firstSeenChapterIndex) {
      return a.firstSeenChapterIndex - b.firstSeenChapterIndex;
    }
    return a.name.localeCompare(b.name, "vi");
  });
}

export async function upsertCharacterLoreEntries(
  novelId: string,
  incoming: Array<Omit<CharacterLoreEntry, "id" | "novelId" | "updatedAt">>,
  maxChapterIndex: number
): Promise<CharacterLoreEntry[]> {
  const safeMax = Math.max(1, Math.floor(maxChapterIndex));
  const now = Date.now();

  await db.transaction("rw", db.characterLore, async () => {
    const toPut: CharacterLoreEntry[] = [];
    for (const item of incoming) {
      const cleanName = item.name.trim();
      if (!cleanName) continue;
      const id = `${novelId}::${normalizeAICacheTerm(cleanName)}`;
      const existing = await db.characterLore.get(id);
      const clampedFirstSeen = Math.min(
        safeMax,
        Math.max(1, Math.floor(item.firstSeenChapterIndex || safeMax))
      );
      const mergedAliases = Array.from(
        new Set(
          [...(existing?.aliases ?? []), ...(item.aliases ?? [])]
            .map((a) => a.trim())
            .filter((a) => a && a.toLowerCase() !== cleanName.toLowerCase())
        )
      );
      toPut.push({
        id,
        novelId,
        name: cleanName,
        aliases: mergedAliases,
        category: item.category,
        role: item.role.trim() || "Nhân vật",
        realmOrTitle: item.realmOrTitle?.trim() || existing?.realmOrTitle,
        summary: item.summary.trim() || existing?.summary || "",
        firstSeenChapterIndex: existing
          ? Math.min(existing.firstSeenChapterIndex, clampedFirstSeen)
          : clampedFirstSeen,
        updatedAt: now,
      });
    }
    if (toPut.length > 0) {
      await db.characterLore.bulkPut(toPut);
    }
  });

  return getVisibleCharacterLore(novelId, safeMax);
}

// ---------------------------------------------------------------------------
// Streaming Full-Text In-Novel Search (O(1) RAM via Dexie cursor)
// ---------------------------------------------------------------------------

export async function searchNovelContent(
  novelId: string,
  rawQuery: string,
  options?: { limit?: number; shouldCancel?: () => boolean }
): Promise<NovelSearchMatch[]> {
  const query = rawQuery.normalize("NFC").trim();
  if (query.length < 2) return [];
  const limit = Math.max(1, Math.min(100, options?.limit ?? 40));
  const matches: NovelSearchMatch[] = [];
  const useWasm = isWasmLoaded();
  const batch: SearchableChapterBatchItem[] = [];
  const BATCH_SIZE = 16;

  const flushBatch = () => {
    if (batch.length === 0 || matches.length >= limit || options?.shouldCancel?.()) return;
    const remaining = limit - matches.length;
    const hits = useWasm
      ? searchChaptersWasm(batch, query, remaining)
      : searchChaptersFallback(batch, query, remaining);
    for (const hit of hits) {
      if (matches.length >= limit) break;
      matches.push(hit);
    }
    batch.length = 0;
  };

  await ensureSeeded();
  await db.chapters
    .where("[novelId+index]")
    .between([novelId, Dexie.minKey], [novelId, Dexie.maxKey])
    .until(() => matches.length >= limit || Boolean(options?.shouldCancel?.()))
    .each((ch) => {
      batch.push({
        index: ch.index,
        title: ch.title,
        paragraphs: ch.paragraphs ?? [],
      });
      if (batch.length >= BATCH_SIZE) {
        flushBatch();
      }
    });

  flushBatch();
  return matches;
}

export async function exportBackup(): Promise<BackupPayload> {
  await ensureSeeded();
  const [novels, chapters, progress, bookmarks, settings, pronunciationRules, characterLore] =
    await Promise.all([
      getAllNovels({ includeImages: true }),
      db.chapters.toArray(),
      db.progress.toArray(),
      db.bookmarks.toArray(),
      getSettings(),
      db.pronunciationRules.toArray(),
      db.characterLore.toArray(),
    ]);

  return {
    version: 1,
    exportedAt: Date.now(),
    appName: "Mặc Thanh",
    novels,
    chapters,
    progress,
    bookmarks,
    settings,
    ...(pronunciationRules.length > 0 ? { pronunciationRules } : {}),
    ...(characterLore.length > 0 ? { characterLore } : {}),
  };
}

export async function importBackup(
  payload: BackupPayload
): Promise<{ novelsImported: number; chaptersImported: number }> {
  if (
    !payload ||
    payload.version !== 1 ||
    !Array.isArray(payload.novels) ||
    (payload.appName && payload.appName !== "Mặc Thanh" && payload.appName !== "Truyện Âm")
  ) {
    throw new Error("File sao lưu không hợp lệ hoặc sai định dạng Mặc Thanh.");
  }

  const separatedImages: Array<{ id: string; images: Record<string, string> }> = [];
  const lightNovels: Novel[] = payload.novels.map((novel) => {
    if (novel.images && Object.keys(novel.images).length > 0) {
      separatedImages.push({ id: novel.id, images: novel.images });
      const copy = { ...novel };
      delete copy.images;
      return copy;
    }
    return novel;
  });

  clearDatabaseMemCaches();

  await db.transaction(
    "rw",
    [
      db.novels,
      db.chapters,
      db.chapterMeta,
      db.progress,
      db.bookmarks,
      db.settings,
      db.pronunciationRules,
      db.characterLore,
    ],
    async () => {
      if (lightNovels.length > 0) {
        await db.novels.bulkPut(lightNovels);
      }
      if (Array.isArray(payload.chapters) && payload.chapters.length > 0) {
        await db.chapters.bulkPut(payload.chapters);
        await db.chapterMeta.bulkPut(payload.chapters.map(toChapterSummary));
      }
      if (Array.isArray(payload.progress) && payload.progress.length > 0) {
        await db.progress.bulkPut(payload.progress);
      }
      if (Array.isArray(payload.bookmarks) && payload.bookmarks.length > 0) {
        await db.bookmarks.bulkPut(payload.bookmarks);
      }
      if (Array.isArray(payload.pronunciationRules) && payload.pronunciationRules.length > 0) {
        await db.pronunciationRules.bulkPut(payload.pronunciationRules);
      }
      if (Array.isArray(payload.characterLore) && payload.characterLore.length > 0) {
        await db.characterLore.bulkPut(payload.characterLore);
      }
      if (payload.settings) {
        await db.settings.put({
          ...DEFAULT_READER_SETTINGS,
          ...payload.settings,
          id: "default",
          tts: {
            ...DEFAULT_TTS_SETTINGS,
            ...(payload.settings.tts ?? {}),
          },
          updatedAt: Date.now(),
        });
      }
    }
  );

  for (const item of separatedImages) {
    await saveNovelImagesMap(item.id, item.images);
  }

  emitPronunciationUpdated();

  if (payload.settings) {
    syncThemeToLocalStorage(payload.settings.theme);
  }

  if (typeof window !== "undefined" && payload.settings) {
    const merged = await getSettings();
    window.dispatchEvent(new CustomEvent("truyenam:settings-updated", { detail: merged }));
  }

  return {
    novelsImported: payload.novels.length,
    chaptersImported: payload.chapters?.length ?? 0,
  };
}
