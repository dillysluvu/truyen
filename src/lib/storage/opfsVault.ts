export type OpfsFolder = "audio" | "models";

export interface OpfsFolderStats {
  fileCount: number;
  totalBytes: number;
}

const ROOT_DIR_NAME = "macthanh-vault";

/**
 * Checks whether the browser supports Origin Private File System (OPFS).
 */
export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage !== "undefined" &&
    typeof navigator.storage.getDirectory === "function"
  );
}

/**
 * Converts an arbitrary logical key (e.g. `novel::1::voice`) into a safe
 * deterministic OPFS filename without path traversal or special characters.
 */
export function sanitizeOpfsKey(key: string): string {
  const cleaned = key.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!cleaned) return "item";
  return cleaned.length > 180 ? cleaned.slice(0, 180) : cleaned;
}

async function getFolderHandle(
  folder: OpfsFolder,
  create: boolean
): Promise<FileSystemDirectoryHandle | null> {
  if (!isOpfsSupported()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    const appDir = await root.getDirectoryHandle(ROOT_DIR_NAME, { create });
    return await appDir.getDirectoryHandle(folder, { create });
  } catch {
    return null;
  }
}

export async function opfsWriteBlob(
  folder: OpfsFolder,
  key: string,
  data: Blob | ArrayBuffer | Uint8Array
): Promise<boolean> {
  const dir = await getFolderHandle(folder, true);
  if (!dir) return false;
  try {
    const safeName = sanitizeOpfsKey(key);
    const fileHandle = await dir.getFileHandle(safeName, { create: true });
    if (typeof fileHandle.createWritable !== "function") {
      return false;
    }
    const writable = await fileHandle.createWritable();
    await writable.write(data as FileSystemWriteChunkType);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function opfsReadBlob(
  folder: OpfsFolder,
  key: string,
  mimeType?: string
): Promise<Blob | null> {
  const dir = await getFolderHandle(folder, false);
  if (!dir) return null;
  try {
    const safeName = sanitizeOpfsKey(key);
    const fileHandle = await dir.getFileHandle(safeName, { create: false });
    const file = await fileHandle.getFile();
    if (mimeType && file.type !== mimeType) {
      return new Blob([await file.arrayBuffer()], { type: mimeType });
    }
    return file;
  } catch {
    return null;
  }
}

export async function opfsHasFile(
  folder: OpfsFolder,
  key: string
): Promise<boolean> {
  const dir = await getFolderHandle(folder, false);
  if (!dir) return false;
  try {
    const safeName = sanitizeOpfsKey(key);
    await dir.getFileHandle(safeName, { create: false });
    return true;
  } catch {
    return false;
  }
}

export async function opfsDeleteFile(
  folder: OpfsFolder,
  key: string
): Promise<boolean> {
  const dir = await getFolderHandle(folder, false);
  if (!dir) return false;
  try {
    const safeName = sanitizeOpfsKey(key);
    await dir.removeEntry(safeName);
    return true;
  } catch {
    return false;
  }
}

export async function opfsGetFolderStats(
  folder: OpfsFolder
): Promise<OpfsFolderStats> {
  const dir = await getFolderHandle(folder, false);
  if (!dir) return { fileCount: 0, totalBytes: 0 };

  let fileCount = 0;
  let totalBytes = 0;
  try {
    const iter = (
      dir as unknown as {
        values?: () => AsyncIterable<FileSystemHandle>;
      }
    ).values?.();
    if (!iter) return { fileCount: 0, totalBytes: 0 };
    for await (const entry of iter) {
      if (entry.kind === "file") {
        const file = await (entry as FileSystemFileHandle).getFile();
        fileCount += 1;
        totalBytes += file.size;
      }
    }
  } catch {
    // Ignore unsupported iteration errors
  }
  return { fileCount, totalBytes };
}
