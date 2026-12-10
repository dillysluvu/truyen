import Dexie, { type Table } from "dexie";
import { SEED_CHAPTERS, SEED_NOVELS } from "@/data/seedNovels";
import {
  DEFAULT_READER_SETTINGS,
  DEFAULT_TTS_SETTINGS,
  type BackupPayload,
  type Bookmark,
  type Chapter,
  type Novel,
  type ParsedChapterInput,
  type ReaderSettings,
  type ReadingProgress,
} from "@/types/novel";

export class TruyenAmDB extends Dexie {
  novels!: Table<Novel, string>;
  chapters!: Table<Chapter, string>;
  progress!: Table<ReadingProgress, string>;
  bookmarks!: Table<Bookmark, string>;
  settings!: Table<ReaderSettings, string>;

  constructor() {
    super("truyen-am-db");
    this.version(1).stores({
      novels: "id, title, updatedAt",
      chapters: "id, novelId, [novelId+index]",
      progress: "novelId, lastReadAt",
      bookmarks: "id, novelId, [novelId+chapterIndex], createdAt",
      settings: "id",
    });
  }
}

export const db = new TruyenAmDB();

// Singleton promise lock to guarantee idempotency under React Strict Mode
let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) {
    return seedPromise;
  }

  seedPromise = (async () => {
    try {
      const existingCount = await db.novels.count();
      if (existingCount === 0) {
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
      }
    } catch (error) {
      // Reset lock on transient error so future calls can retry
      seedPromise = null;
      throw error;
    }
  })();

  return seedPromise;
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

  return {
    ...DEFAULT_READER_SETTINGS,
    ...saved,
    tts: {
      ...DEFAULT_TTS_SETTINGS,
      ...(saved.tts ?? {}),
    },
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
  chapters: ParsedChapterInput[]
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
    });

    return newChapters.length;
  });
}

export async function deleteNovel(novelId: string): Promise<void> {
  await db.transaction(
    "rw",
    db.novels,
    db.chapters,
    db.progress,
    db.bookmarks,
    async () => {
      await db.novels.delete(novelId);
      await db.chapters.where("novelId").equals(novelId).delete();
      await db.progress.delete(novelId);
      await db.bookmarks.where("novelId").equals(novelId).delete();
    }
  );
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
    appName: "Truyện Âm",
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
  if (!payload || payload.version !== 1 || !Array.isArray(payload.novels)) {
    throw new Error("File sao lưu không hợp lệ hoặc sai định dạng Truyện Âm.");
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
