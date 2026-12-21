import Dexie, { type Table } from "dexie";
import { SEED_CHAPTERS, SEED_NOVELS } from "@/data/seedNovels";
import { stripDuplicateChapterTitle } from "@/lib/db/importer";
import { isChapterImageMarker } from "@/lib/reading/chapterImages";
import {
  DEFAULT_READER_SETTINGS,
  DEFAULT_TTS_SETTINGS,
  resolveSupportedThemeId,
  resolveSupportedVoiceId,
  type BackupPayload,
  type Bookmark,
  type Chapter,
  type Novel,
  type ParsedChapterInput,
  type ReaderSettings,
  type ReadingProgress,
} from "@/types/novel";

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
  progress!: Table<ReadingProgress, string>;
  bookmarks!: Table<Bookmark, string>;
  settings!: Table<ReaderSettings, string>;
  aiCache!: Table<AICacheEntry, string>;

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
  }
}

export const db = new TruyenAmDB();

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
        await db.transaction("rw", db.novels, db.chapters, db.settings, async () => {
          const countInsideTx = await db.novels.count();
          if (countInsideTx === 0) {
            await db.novels.bulkPut(SEED_NOVELS);
            await db.chapters.bulkPut(SEED_CHAPTERS);
          }

          const existingSettings = await db.settings.get("default");
          if (!existingSettings) {
            await db.settings.put({
              ...DEFAULT_READER_SETTINGS,
              tts: { ...DEFAULT_TTS_SETTINGS },
              updatedAt: Date.now(),
            });
          }
        });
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
  let restored = 0;
  await db.transaction("rw", db.novels, db.chapters, async () => {
    for (const seedNovel of SEED_NOVELS) {
      const exists = await db.novels.get(seedNovel.id);
      if (!exists) {
        await db.novels.put({ ...seedNovel, updatedAt: Date.now() });
        const seedChapters = SEED_CHAPTERS.filter((ch) => ch.novelId === seedNovel.id);
        if (seedChapters.length > 0) {
          await db.chapters.bulkPut(seedChapters);
        }
        restored += 1;
      }
    }
  });
  markSeededFlag();
  return restored;
}

export async function getAllNovels(): Promise<Novel[]> {
  await ensureSeeded();
  return db.novels.orderBy("updatedAt").reverse().toArray();
}

export async function getNovelById(id: string): Promise<Novel | undefined> {
  await ensureSeeded();
  return db.novels.get(id);
}

export async function getChaptersByNovel(novelId: string): Promise<Chapter[]> {
  await ensureSeeded();
  return db.chapters.where("[novelId+index]").between([novelId, Dexie.minKey], [novelId, Dexie.maxKey]).toArray();
}

export async function getChapter(
  novelId: string,
  chapterIndex: number
): Promise<Chapter | undefined> {
  await ensureSeeded();
  return db.chapters.where("[novelId+index]").equals([novelId, chapterIndex]).first();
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

export async function addBookmark(
  bookmark: Omit<Bookmark, "id" | "createdAt">
): Promise<Bookmark> {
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

export async function saveSettings(
  partial: Partial<ReaderSettings>
): Promise<ReaderSettings> {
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

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("truyenam:settings-updated", { detail: updated })
    );
  }

  return updated;
}

function countWords(paragraphs: string[]): number {
  return paragraphs
    .filter((paragraph) => !isChapterImageMarker(paragraph))
    .join(" ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export async function addNovelWithChapters(
  novel: Omit<Novel, "createdAt" | "updatedAt" | "chapterCount">,
  chapters: ParsedChapterInput[]
): Promise<Novel> {
  const now = Date.now();
  const fullNovel: Novel = {
    ...novel,
    chapterCount: chapters.length,
    createdAt: now,
    updatedAt: now,
  };

  const fullChapters: Chapter[] = chapters.map((ch, idx) => {
    const index = idx + 1;
    return {
      id: `${novel.id}::${index}`,
      novelId: novel.id,
      index,
      title: ch.title,
      paragraphs: ch.paragraphs,
      wordCount: ch.wordCount || countWords(ch.paragraphs),
      createdAt: now,
      updatedAt: now,
    };
  });

  await db.transaction("rw", db.novels, db.chapters, async () => {
    await db.novels.put(fullNovel);
    if (fullChapters.length > 0) {
      await db.chapters.bulkPut(fullChapters);
    }
  });

  return fullNovel;
}

export async function appendChaptersToNovel(
  novelId: string,
  chapters: ParsedChapterInput[],
  images?: Record<string, string>
): Promise<number> {
  if (chapters.length === 0) return 0;

  return db.transaction("rw", db.novels, db.chapters, async () => {
    const novel = await db.novels.get(novelId);
    if (!novel) {
      throw new Error(`Không tìm thấy truyện với mã "${novelId}".`);
    }

    const existing = await db.chapters.where("novelId").equals(novelId).toArray();
    const maxIndex = existing.reduce((max, ch) => Math.max(max, ch.index), 0);
    const now = Date.now();

    const newChapters: Chapter[] = chapters.map((ch, offset) => {
      const index = maxIndex + offset + 1;
      return {
        id: `${novelId}::${index}`,
        novelId,
        index,
        title: ch.title,
        paragraphs: ch.paragraphs,
        wordCount: ch.wordCount || countWords(ch.paragraphs),
        createdAt: now,
        updatedAt: now,
      };
    });

    await db.chapters.bulkPut(newChapters);
    await db.novels.update(novelId, {
      chapterCount: existing.length + newChapters.length,
      updatedAt: now,
      ...(images && Object.keys(images).length > 0
        ? { images: { ...(novel.images ?? {}), ...images } }
        : {}),
    });

    return newChapters.length;
  });
}

export async function deleteNovel(novelId: string): Promise<void> {
  markSeededFlag();
  await db.transaction(
    "rw",
    [db.novels, db.chapters, db.progress, db.bookmarks, db.aiCache],
    async () => {
      await db.novels.delete(novelId);
      await db.chapters.where("novelId").equals(novelId).delete();
      await db.progress.delete(novelId);
      await db.bookmarks.where("novelId").equals(novelId).delete();
      await db.aiCache.where("novelId").equals(novelId).delete();
    }
  );
}

export async function deleteNovels(novelIds: string[]): Promise<number> {
  const uniqueIds = Array.from(new Set(novelIds)).filter(Boolean);
  if (uniqueIds.length === 0) return 0;

  markSeededFlag();
  await db.transaction(
    "rw",
    [db.novels, db.chapters, db.progress, db.bookmarks, db.aiCache],
    async () => {
      for (const novelId of uniqueIds) {
        await db.novels.delete(novelId);
        await db.chapters.where("novelId").equals(novelId).delete();
        await db.progress.delete(novelId);
        await db.bookmarks.where("novelId").equals(novelId).delete();
        await db.aiCache.where("novelId").equals(novelId).delete();
      }
    }
  );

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

export async function deleteChapters(
  novelId: string,
  chapterIndices: number[]
): Promise<number> {
  const toRemove = new Set(chapterIndices);
  if (toRemove.size === 0) return 0;

  return db.transaction(
    "rw",
    [db.novels, db.chapters, db.progress, db.bookmarks, db.aiCache],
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
      if (reindexed.length > 0) {
        await db.chapters.bulkPut(reindexed);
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
          const nextChapterIndex =
            mapped ?? Math.min(prog.chapterIndex, reindexed.length);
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
      await db.aiCache
        .where("[novelId+kind]")
        .equals([novelId, "summary"])
        .delete();

      return removedCount;
    }
  );
}

export async function deleteChapter(
  novelId: string,
  chapterIndex: number
): Promise<number> {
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

  await db.transaction("rw", [db.chapters, db.novels, db.bookmarks], async () => {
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
    await db.novels.update(novelId, { updatedAt: now });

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
    await db.transaction("rw", [db.chapters, db.novels], async () => {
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
        await db.novels.update(novelId, { updatedAt: now });
        cleanedTitles = updatedChapters.length;
      }
    });
  }

  return { deleted, cleanedTitles };
}

export function normalizeAICacheTerm(term: string): string {
  return term
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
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

export async function setAICache(
  entry: Omit<AICacheEntry, "updatedAt">
): Promise<AICacheEntry> {
  const full: AICacheEntry = {
    ...entry,
    updatedAt: Date.now(),
  };
  await db.aiCache.put(full);
  return full;
}

export async function getNovelGlossary(novelId: string): Promise<AICacheEntry[]> {
  const items = await db.aiCache
    .where("[novelId+kind]")
    .equals([novelId, "term"])
    .toArray();
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteAICache(id: string): Promise<void> {
  await db.aiCache.delete(id);
}

export async function exportBackup(): Promise<BackupPayload> {
  await ensureSeeded();
  const [novels, chapters, progress, bookmarks, settings] = await Promise.all([
    db.novels.toArray(),
    db.chapters.toArray(),
    db.progress.toArray(),
    db.bookmarks.toArray(),
    getSettings(),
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
  };
}

export async function importBackup(
  payload: BackupPayload
): Promise<{ novelsImported: number; chaptersImported: number }> {
  if (
    !payload ||
    payload.version !== 1 ||
    !Array.isArray(payload.novels) ||
    (payload.appName &&
      payload.appName !== "Mặc Thanh" &&
      payload.appName !== "Truyện Âm")
  ) {
    throw new Error("File sao lưu không hợp lệ hoặc sai định dạng Mặc Thanh.");
  }

  await db.transaction(
    "rw",
    db.novels,
    db.chapters,
    db.progress,
    db.bookmarks,
    db.settings,
    async () => {
      if (payload.novels.length > 0) {
        await db.novels.bulkPut(payload.novels);
      }
      if (Array.isArray(payload.chapters) && payload.chapters.length > 0) {
        await db.chapters.bulkPut(payload.chapters);
      }
      if (Array.isArray(payload.progress) && payload.progress.length > 0) {
        await db.progress.bulkPut(payload.progress);
      }
      if (Array.isArray(payload.bookmarks) && payload.bookmarks.length > 0) {
        await db.bookmarks.bulkPut(payload.bookmarks);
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

  if (typeof window !== "undefined" && payload.settings) {
    const merged = await getSettings();
    window.dispatchEvent(
      new CustomEvent("truyenam:settings-updated", { detail: merged })
    );
  }

  return {
    novelsImported: payload.novels.length,
    chaptersImported: payload.chapters?.length ?? 0,
  };
}
