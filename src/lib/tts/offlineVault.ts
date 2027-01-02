import {
  isOpfsSupported,
  opfsDeleteFile,
  opfsReadBlob,
  opfsWriteBlob,
} from "@/lib/storage/opfsVault";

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
  storage?: "opfs" | "idb";
  opfsKey?: string;
  mimeType?: string;
}

interface StoredOfflineAudioRow {
  id: string;
  novelId: string;
  chapterIndex: number;
  voiceId: string;
  blob?: Blob;
  byteLength: number;
  durationMs?: number;
  savedAt: number;
  storage?: "opfs" | "idb";
  opfsKey?: string;
  mimeType?: string;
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
    request.onerror = () =>
      reject(request.error ?? new Error("Không thể mở Offline Vault."));
  });
}

async function hydrateRecord(
  row: StoredOfflineAudioRow | undefined | null
): Promise<OfflineAudioRecord | null> {
  if (!row) return null;
  if (row.storage === "opfs" && row.opfsKey) {
    const blob = await opfsReadBlob("audio", row.opfsKey, row.mimeType);
    if (blob) {
      return {
        ...row,
        blob,
        byteLength: row.byteLength || blob.size,
      };
    }
    if (row.blob) {
      return { ...row, blob: row.blob };
    }
    return null;
  }
  if (!row.blob) return null;
  return { ...row, blob: row.blob };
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

  const id = makeRecordId(params.novelId, params.chapterIndex, params.voiceId);
  let storedInOpfs = false;
  if (isOpfsSupported()) {
    storedInOpfs = await opfsWriteBlob("audio", id, params.blob);
  }

  const row: StoredOfflineAudioRow = storedInOpfs
    ? {
        id,
        novelId: params.novelId,
        chapterIndex: params.chapterIndex,
        voiceId: params.voiceId,
        byteLength: params.blob.size,
        durationMs: params.durationMs,
        savedAt: Date.now(),
        storage: "opfs",
        opfsKey: id,
        mimeType: params.blob.type || "audio/mpeg",
      }
    : {
        id,
        novelId: params.novelId,
        chapterIndex: params.chapterIndex,
        voiceId: params.voiceId,
        blob: params.blob,
        byteLength: params.blob.size,
        durationMs: params.durationMs,
        savedAt: Date.now(),
        storage: "idb",
      };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(row);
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

  const row = await new Promise<StoredOfflineAudioRow | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);

    if (voiceId) {
      const req = store.get(makeRecordId(novelId, chapterIndex, voiceId));
      req.onsuccess = () =>
        resolve((req.result as StoredOfflineAudioRow | undefined) ?? null);
      req.onerror = () =>
        reject(req.error ?? new Error("Lỗi đọc âm thanh offline."));
      return;
    }

    const index = store.index("novelChapter");
    const req = index.getAll([novelId, chapterIndex]);
    req.onsuccess = () => {
      const results = (req.result as StoredOfflineAudioRow[]) ?? [];
      if (results.length === 0) {
        resolve(null);
        return;
      }
      results.sort((a, b) => b.savedAt - a.savedAt);
      resolve(results[0]);
    };
    req.onerror = () =>
      reject(req.error ?? new Error("Lỗi đọc âm thanh offline."));
  });

  return hydrateRecord(row);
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
      const records = (req.result as StoredOfflineAudioRow[]) ?? [];
      const set = new Set<number>();
      for (const rec of records) {
        if (!voiceId || rec.voiceId === voiceId) {
          set.add(rec.chapterIndex);
        }
      }
      resolve([...set].sort((a, b) => a - b));
    };
    req.onerror = () =>
      reject(req.error ?? new Error("Lỗi liệt kê chương offline."));
  });
}

export async function deleteNovelOfflineAudio(novelId: string): Promise<number> {
  const db = await openVaultDB();
  if (!db) return 0;

  const opfsKeysToDelete: string[] = [];
  const deleted = await new Promise<number>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const index = store.index("novelId");
    const req = index.getAll(novelId);
    let count = 0;

    req.onsuccess = () => {
      const records = (req.result as StoredOfflineAudioRow[]) ?? [];
      count = records.length;
      for (const rec of records) {
        if (rec.storage === "opfs" && rec.opfsKey) {
          opfsKeysToDelete.push(rec.opfsKey);
        }
        store.delete(rec.id);
      }
    };
    tx.oncomplete = () => resolve(count);
    tx.onerror = () => reject(tx.error ?? new Error("Lỗi xóa âm thanh offline."));
  });

  if (opfsKeysToDelete.length > 0 && isOpfsSupported()) {
    await Promise.all(
      opfsKeysToDelete.map((key) => opfsDeleteFile("audio", key))
    );
  }

  return deleted;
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
      const records = (req.result as StoredOfflineAudioRow[]) ?? [];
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
    req.onerror = () =>
      reject(req.error ?? new Error("Lỗi thống kê Offline Vault."));
  });
}
