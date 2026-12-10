import {
  addBookmark,
  db,
  getSettings,
  saveProgress,
  saveSettings,
} from "@/lib/db/database";
import type {
  Bookmark,
  ReaderSettings,
  ReadingProgress,
} from "@/types/novel";

export const SYNC_PREFIX_PLAIN = "TRUYENAM1:";
export const SYNC_PREFIX_GZIP = "TRUYENAM1Z:";

export const REDACTED_SETTING_KEYS = [
  "geminiApiKey",
  "azureSpeechKey",
  "azureSpeechRegion",
] as const;

export type SyncSafeSettings = Omit<
  ReaderSettings,
  "geminiApiKey" | "azureSpeechKey" | "azureSpeechRegion"
>;

export interface SyncPayload {
  v: 1;
  exportedAt: number;
  progress: ReadingProgress[];
  bookmarks: Bookmark[];
  settings?: Partial<SyncSafeSettings>;
}

export interface SyncEncodeInput {
  v?: 1;
  exportedAt?: number;
  progress: ReadingProgress[];
  bookmarks: Bookmark[];
  settings?: Partial<ReaderSettings> | Record<string, unknown>;
}

export interface SyncMergeResult {
  progressMerged: number;
  progressSkippedOlder: number;
  bookmarksAdded: number;
  bookmarksSkippedDuplicate: number;
  settingsUpdated: boolean;
}

/**
 * Strips all secret / credential fields from ReaderSettings so API keys
 * are NEVER encoded into a shareable sync code or overwritten during import.
 */
export function sanitizeSettingsForSync(
  settings: Partial<ReaderSettings> | Record<string, unknown> | undefined
): Partial<SyncSafeSettings> | undefined {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    return undefined;
  }

  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (
      key === "geminiApiKey" ||
      key === "azureSpeechKey" ||
      key === "azureSpeechRegion" ||
      key === "id" ||
      key === "updatedAt"
    ) {
      continue;
    }
    if (value === undefined) continue;
    if (key === "tts" && value && typeof value === "object" && !Array.isArray(value)) {
      copy.tts = { ...(value as Record<string, unknown>) };
    } else {
      copy[key] = value;
    }
  }

  return Object.keys(copy).length > 0
    ? (copy as Partial<SyncSafeSettings>)
    : undefined;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let base64: string;
  if (typeof btoa === "function") {
    const chunkSize = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...slice);
    }
    base64 = btoa(binary);
  } else {
    base64 = Buffer.from(bytes).toString("base64");
  }
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64url: string): Uint8Array {
  if (!b64url || !/^[A-Za-z0-9_-]+$/.test(b64url)) {
    throw new Error("Mã đồng bộ chứa ký tự không hợp lệ.");
  }
  const padded =
    b64url.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (b64url.length % 4)) % 4);

  if (typeof atob === "function") {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(padded, "base64"));
}

async function gzipCompress(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== "function") {
    return null;
  }
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const writePromise = writer
    .write(copy)
    .then(() => writer.close())
    .catch((err) => {
      throw err;
    });
  // Prevent unhandled rejection if reader fails before writePromise is awaited
  writePromise.catch(() => undefined);

  try {
    const chunks: Uint8Array[] = [];
    let totalLength = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLength += value.byteLength;
      }
    }
    await writePromise;

    const merged = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  } catch {
    await writePromise.catch(() => undefined);
    return null;
  }
}

async function gzipDecompress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") {
    throw new Error(
      "Trình duyệt này chưa hỗ trợ giải nén mã đồng bộ (TRUYENAM1Z). Vui lòng cập nhật trình duyệt."
    );
  }
  // Quick gzip magic header check (1f 8b)
  if (bytes.byteLength < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    throw new Error("Mã đồng bộ bị hỏng hoặc không thể giải nén.");
  }

  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const writePromise = writer.write(copy).then(() => writer.close());
  // Prevent unhandled rejection if reader aborts on corrupt payload
  writePromise.catch(() => undefined);

  try {
    const chunks: Uint8Array[] = [];
    let totalLength = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLength += value.byteLength;
      }
    }
    await writePromise;

    const merged = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  } catch {
    await writePromise.catch(() => undefined);
    throw new Error("Mã đồng bộ bị hỏng hoặc không thể giải nén.");
  }
}

function sanitizeProgressList(raw: unknown): ReadingProgress[] {
  if (!Array.isArray(raw)) {
    throw new Error("Dữ liệu tiến độ đọc trong mã đồng bộ không hợp lệ.");
  }
  const clean: ReadingProgress[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.novelId !== "string" || !rec.novelId.trim()) continue;
    const chapterIndex = Number(rec.chapterIndex);
    const paragraphIndex = Number(rec.paragraphIndex);
    const scrollPercent = Number(rec.scrollPercent);
    const lastReadAt = Number(rec.lastReadAt);
    if (!Number.isFinite(chapterIndex) || chapterIndex < 1) continue;

    clean.push({
      novelId: rec.novelId.trim(),
      chapterIndex: Math.floor(chapterIndex),
      paragraphIndex: Number.isFinite(paragraphIndex)
        ? Math.max(0, Math.floor(paragraphIndex))
        : 0,
      scrollPercent: Number.isFinite(scrollPercent)
        ? Math.min(100, Math.max(0, scrollPercent))
        : 0,
      lastReadAt: Number.isFinite(lastReadAt) && lastReadAt > 0 ? lastReadAt : 0,
    });
  }
  return clean;
}

function sanitizeBookmarkList(raw: unknown): Bookmark[] {
  if (!Array.isArray(raw)) {
    throw new Error("Dữ liệu dấu trang trong mã đồng bộ không hợp lệ.");
  }
  const clean: Bookmark[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.novelId !== "string" || !rec.novelId.trim()) continue;
    const chapterIndex = Number(rec.chapterIndex);
    const paragraphIndex = Number(rec.paragraphIndex);
    if (!Number.isFinite(chapterIndex) || chapterIndex < 1) continue;

    clean.push({
      id: typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "",
      novelId: rec.novelId.trim(),
      chapterIndex: Math.floor(chapterIndex),
      chapterTitle:
        typeof rec.chapterTitle === "string"
          ? rec.chapterTitle
          : `Chương ${Math.floor(chapterIndex)}`,
      paragraphIndex: Number.isFinite(paragraphIndex)
        ? Math.max(0, Math.floor(paragraphIndex))
        : 0,
      excerpt: typeof rec.excerpt === "string" ? rec.excerpt : "",
      note: typeof rec.note === "string" ? rec.note : "",
      createdAt:
        Number.isFinite(Number(rec.createdAt)) && Number(rec.createdAt) > 0
          ? Number(rec.createdAt)
          : Date.now(),
    });
  }
  return clean;
}

/**
 * Encodes reading progress, bookmarks, and secret-free reader settings
 * into a compact `TRUYENAM1Z:<base64url>` (gzip) or `TRUYENAM1:<base64url>` string.
 */
export async function encodeSyncCode(
  input: SyncEncodeInput,
  options?: { preferGzip?: boolean }
): Promise<string> {
  const payload: SyncPayload = {
    v: 1,
    exportedAt: input.exportedAt ?? Date.now(),
    progress: sanitizeProgressList(input.progress ?? []),
    bookmarks: sanitizeBookmarkList(input.bookmarks ?? []),
    ...(input.settings
      ? { settings: sanitizeSettingsForSync(input.settings) }
      : {}),
  };

  const json = JSON.stringify(payload);
  const rawBytes = new TextEncoder().encode(json);

  const preferGzip = options?.preferGzip ?? true;
  if (preferGzip) {
    const compressed = await gzipCompress(rawBytes);
    if (compressed && compressed.byteLength < rawBytes.byteLength) {
      return `${SYNC_PREFIX_GZIP}${bytesToBase64Url(compressed)}`;
    }
  }

  return `${SYNC_PREFIX_PLAIN}${bytesToBase64Url(rawBytes)}`;
}

/**
 * Decodes and validates a `TRUYENAM1:` or `TRUYENAM1Z:` sync code.
 * Always strips secret keys even if a tampered code contained them.
 */
export async function decodeSyncCode(rawCode: string): Promise<SyncPayload> {
  const trimmed = rawCode.replace(/\s+/g, "");
  if (!trimmed) {
    throw new Error("Vui lòng dán mã đồng bộ trước khi nhập.");
  }

  let isGzip = false;
  let encodedBody = "";

  if (trimmed.startsWith(SYNC_PREFIX_GZIP)) {
    isGzip = true;
    encodedBody = trimmed.slice(SYNC_PREFIX_GZIP.length);
  } else if (trimmed.startsWith(SYNC_PREFIX_PLAIN)) {
    isGzip = false;
    encodedBody = trimmed.slice(SYNC_PREFIX_PLAIN.length);
  } else {
    throw new Error(
      "Mã đồng bộ không hợp lệ. Mã đúng phải bắt đầu bằng TRUYENAM1: hoặc TRUYENAM1Z:."
    );
  }

  if (!encodedBody) {
    throw new Error("Mã đồng bộ không có nội dung.");
  }

  const rawBytes = base64UrlToBytes(encodedBody);
  const payloadBytes = isGzip ? await gzipDecompress(rawBytes) : rawBytes;

  let parsed: unknown;
  try {
    const jsonText = new TextDecoder("utf-8", { fatal: true }).decode(
      payloadBytes
    );
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("Mã đồng bộ bị hỏng hoặc không đúng định dạng JSON.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Cấu trúc mã đồng bộ không hợp lệ.");
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.v !== 1) {
    throw new Error("Phiên bản mã đồng bộ không được hỗ trợ.");
  }

  const progress = sanitizeProgressList(obj.progress);
  const bookmarks = sanitizeBookmarkList(obj.bookmarks);
  const settings = sanitizeSettingsForSync(
    obj.settings as Record<string, unknown> | undefined
  );

  return {
    v: 1,
    exportedAt:
      Number.isFinite(Number(obj.exportedAt)) && Number(obj.exportedAt) > 0
        ? Number(obj.exportedAt)
        : Date.now(),
    progress,
    bookmarks,
    ...(settings ? { settings } : {}),
  };
}

/**
 * Reads local progress, bookmarks, and sanitized settings from IndexedDB
 * and encodes them into a compact cross-device sync code.
 */
export async function createLocalSyncCode(options?: {
  preferGzip?: boolean;
}): Promise<{ code: string; payload: SyncPayload }> {
  const [progress, bookmarks, settings] = await Promise.all([
    db.progress.toArray(),
    db.bookmarks.toArray(),
    getSettings(),
  ]);

  const sanitizedSettings = sanitizeSettingsForSync(settings);
  const payload: SyncPayload = {
    v: 1,
    exportedAt: Date.now(),
    progress,
    bookmarks,
    ...(sanitizedSettings ? { settings: sanitizedSettings } : {}),
  };

  const code = await encodeSyncCode(payload, options);
  return { code, payload };
}

function buildBookmarkDedupeKey(bm: Pick<Bookmark, "novelId" | "chapterIndex" | "paragraphIndex" | "note">): string {
  return `${bm.novelId}::${bm.chapterIndex}::${bm.paragraphIndex}::${bm.note.trim().toLowerCase()}`;
}

/**
 * Smartly merges a decoded sync payload into local IndexedDB:
 * - Reading progress: merges by newest `lastReadAt` (never regresses newer progress)
 * - Bookmarks: deduplicates by id and (novelId, chapterIndex, paragraphIndex, note)
 * - Settings: updates display/TTS preferences WITHOUT touching local API keys
 * - Novels & chapters: NEVER deleted or modified
 */
export async function mergeSyncPayload(
  payload: SyncPayload
): Promise<SyncMergeResult> {
  let progressMerged = 0;
  let progressSkippedOlder = 0;
  let bookmarksAdded = 0;
  let bookmarksSkippedDuplicate = 0;
  let settingsUpdated = false;

  for (const incoming of payload.progress) {
    const existing = await db.progress.get(incoming.novelId);
    if (!existing || incoming.lastReadAt > existing.lastReadAt) {
      await saveProgress(incoming);
      progressMerged += 1;
    } else {
      progressSkippedOlder += 1;
    }
  }

  const existingBookmarks = await db.bookmarks.toArray();
  const seenIds = new Set(existingBookmarks.map((b) => b.id).filter(Boolean));
  const seenKeys = new Set(existingBookmarks.map(buildBookmarkDedupeKey));

  for (const bm of payload.bookmarks) {
    const dedupeKey = buildBookmarkDedupeKey(bm);
    if ((bm.id && seenIds.has(bm.id)) || seenKeys.has(dedupeKey)) {
      bookmarksSkippedDuplicate += 1;
      continue;
    }

    const saved = await addBookmark({
      novelId: bm.novelId,
      chapterIndex: bm.chapterIndex,
      chapterTitle: bm.chapterTitle,
      paragraphIndex: bm.paragraphIndex,
      excerpt: bm.excerpt,
      note: bm.note,
    });
    if (bm.id) seenIds.add(bm.id);
    seenIds.add(saved.id);
    seenKeys.add(dedupeKey);
    bookmarksAdded += 1;
  }

  const safeSettings = sanitizeSettingsForSync(payload.settings);
  if (safeSettings && Object.keys(safeSettings).length > 0) {
    await saveSettings(safeSettings as Partial<ReaderSettings>);
    settingsUpdated = true;
  }

  return {
    progressMerged,
    progressSkippedOlder,
    bookmarksAdded,
    bookmarksSkippedDuplicate,
    settingsUpdated,
  };
}

/**
 * Convenience helper: decode a sync code string and smart-merge it into local DB.
 */
export async function importSyncCode(code: string): Promise<SyncMergeResult> {
  const payload = await decodeSyncCode(code);
  return mergeSyncPayload(payload);
}
