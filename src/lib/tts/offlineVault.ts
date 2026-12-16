const DB_NAME = "truyen-am-offline-vault";
const DB_VERSION = 1;
const STORE_NAME = "audio_chapters";

export interface OfflineAudioRecord {
  id: string; // `${novelId}::${chapterIndex}::${voiceId}`
  novelId: string;
  chapterIndex: number;
  voiceId: string;
  blob: Blob;
  byteLength: number;
  durationMs?: number;
  savedAt: number;
}

export interface OfflineVaultStats {
  totalChapters: number;
  totalBytes: number;
  novelCounts: Record<string, number>;
}

function makeRecordId(novelId: string, chapterIndex: number, voiceId: string): string {
  return `${novelId}::${chapterIndex}::${voiceId}`;
}

function openVaultDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("novelId", "novelId", { unique: false });
        store.createIndex("novelChapter", ["novelId", "chapterIndex"], {
          unique: false,
        });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Không thể mở Offline Vault."));
  });
}

export async function saveOfflineAudio(params: {
  novelId: string;
  chapterIndex: number;
  voiceId: string;
  blob: Blob;
  durationMs?: number;
}): Promise<void> {
  const db = await openVaultDB();
  if (!db) return;

  const record: OfflineAudioRecord = {
    id: makeRecordId(params.novelId, params.chapterIndex, params.voiceId),
    novelId: params.novelId,
    chapterIndex: params.chapterIndex,
    voiceId: params.voiceId,
    blob: params.blob,
    byteLength: params.blob.size,
    durationMs: params.durationMs,
    savedAt: Date.now(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Lỗi lưu âm thanh offline."));
  });
}

export async function getOfflineAudio(
  novelId: string,
  chapterIndex: number,
  voiceId?: string
): Promise<OfflineAudioRecord | null> {
  const db = await openVaultDB();
  if (!db) return null;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);

    if (voiceId) {
      const req = store.get(makeRecordId(novelId, chapterIndex, voiceId));
      req.onsuccess = () => resolve((req.result as OfflineAudioRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Lỗi đọc âm thanh offline."));
      return;
    }

    const index = store.index("novelChapter");
    const req = index.getAll([novelId, chapterIndex]);
    req.onsuccess = () => {
      const results = (req.result as OfflineAudioRecord[]) ?? [];
      if (results.length === 0) {
        resolve(null);
        return;
      }
      results.sort((a, b) => b.savedAt - a.savedAt);
      resolve(results[0]);
    };
    req.onerror = () => reject(req.error ?? new Error("Lỗi đọc âm thanh offline."));
  });
}

export async function getDownloadedChapterIndices(
  novelId: string,
  voiceId?: string
): Promise<number[]> {
  const db = await openVaultDB();
  if (!db) return [];

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const index = tx.objectStore(STORE_NAME).index("novelId");
    const req = index.getAll(novelId);
    req.onsuccess = () => {
      const records = (req.result as OfflineAudioRecord[]) ?? [];
      const set = new Set<number>();
      for (const rec of records) {
        if (!voiceId || rec.voiceId === voiceId) {
          set.add(rec.chapterIndex);
        }
      }
      resolve([...set].sort((a, b) => a - b));
    };
    req.onerror = () => reject(req.error ?? new Error("Lỗi liệt kê chương offline."));
  });
}

export async function deleteNovelOfflineAudio(novelId: string): Promise<number> {
  const db = await openVaultDB();
  if (!db) return 0;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const index = store.index("novelId");
    const req = index.getAllKeys(novelId);
    let deleted = 0;

    req.onsuccess = () => {
      const keys = req.result ?? [];
      deleted = keys.length;
      for (const key of keys) {
        store.delete(key);
      }
    };
    tx.oncomplete = () => resolve(deleted);
    tx.onerror = () => reject(tx.error ?? new Error("Lỗi xóa âm thanh offline."));
  });
}

export async function getOfflineVaultStats(): Promise<OfflineVaultStats> {
  const db = await openVaultDB();
  if (!db) {
    return { totalChapters: 0, totalBytes: 0, novelCounts: {} };
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const records = (req.result as OfflineAudioRecord[]) ?? [];
      let totalBytes = 0;
      const novelCounts: Record<string, number> = {};
      for (const rec of records) {
        totalBytes += rec.byteLength || rec.blob?.size || 0;
        novelCounts[rec.novelId] = (novelCounts[rec.novelId] ?? 0) + 1;
      }
      resolve({
        totalChapters: records.length,
        totalBytes,
        novelCounts,
      });
    };
    req.onerror = () => reject(req.error ?? new Error("Lỗi thống kê Offline Vault."));
  });
}
