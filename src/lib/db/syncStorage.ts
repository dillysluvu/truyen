import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

export type SyncStorageMode = "kv" | "file" | "tmp-ephemeral";

const KV_KEY = "macthanh:sync:v1";
const KV_TIMEOUT_MS = 4000;

let ephemeralFallbackPayload: string | null = null;
let fileWriteQueue: Promise<void> = Promise.resolve();

function getKvConfig(): { url: string; token: string } | null {
  const url =
    process.env.UPSTASH_REDIS_REST_URL?.trim() || process.env.KV_REST_API_URL?.trim() || "";
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() || process.env.KV_REST_API_TOKEN?.trim() || "";
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

function getLocalSyncFilePath(): string {
  return process.env.MACTHANH_SYNC_FILE?.trim() || path.join(process.cwd(), ".mac-thanh-sync.json");
}

function getTmpSyncFilePath(): string {
  return path.join(os.tmpdir(), ".mac-thanh-sync.json");
}

function isReadOnlyFsError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as NodeJS.ErrnoException).code;
  return code === "EROFS" || code === "EACCES" || code === "ENOENT";
}

async function kvGet(): Promise<string | null> {
  const kv = getKvConfig();
  if (!kv) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), KV_TIMEOUT_MS);
  try {
    const res = await fetch(`${kv.url}/get/${KV_KEY}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kv.token}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`KV GET HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: unknown };
    return typeof json.result === "string" ? json.result : null;
  } finally {
    clearTimeout(timer);
  }
}

async function kvSet(serialized: string): Promise<void> {
  const kv = getKvConfig();
  if (!kv) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), KV_TIMEOUT_MS);
  try {
    const res = await fetch(`${kv.url}/set/${KV_KEY}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${kv.token}`,
        "Content-Type": "text/plain; charset=utf-8",
      },
      body: serialized,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`KV SET HTTP ${res.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function atomicWriteFile(filePath: string, serialized: string): Promise<void> {
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(/*turbopackIgnore: true*/ tmpPath, serialized, "utf8");
  await fs.rename(/*turbopackIgnore: true*/ tmpPath, /*turbopackIgnore: true*/ filePath);
}

export function getActiveSyncStorageMode(): SyncStorageMode {
  return getKvConfig() ? "kv" : "file";
}

/**
 * Loads raw JSON sync payload from the highest-priority durable tier:
 * 1. Cloud KV (Upstash / Vercel KV REST)
 * 2. Local file (always read from disk so external deletes/edits are reflected)
 * 3. Serverless /tmp fallback (if local workspace is read-only)
 */
export async function loadRawSyncPayload(): Promise<{
  raw: string | null;
  mode: SyncStorageMode;
}> {
  if (getKvConfig()) {
    try {
      const raw = await kvGet();
      return { raw, mode: "kv" };
    } catch {
      // Fall through to ephemeral /tmp fallback on transient KV failure
    }
  }

  const localPath = getLocalSyncFilePath();
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ localPath, "utf8");
    return { raw, mode: "file" };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" && !getKvConfig()) {
      // File genuinely does not exist in local file mode -> return null cleanly
      return { raw: null, mode: "file" };
    }
  }

  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ getTmpSyncFilePath(), "utf8");
    return { raw, mode: "tmp-ephemeral" };
  } catch {
    return { raw: ephemeralFallbackPayload, mode: "tmp-ephemeral" };
  }
}

/**
 * Persists raw JSON sync payload using the 3-tier adapter.
 */
export async function saveRawSyncPayload(serialized: string): Promise<SyncStorageMode> {
  if (getKvConfig()) {
    try {
      await kvSet(serialized);
      return "kv";
    } catch {
      // Fall through to /tmp + memory fallback
    }
  }

  let resolvedMode: SyncStorageMode = "file";
  fileWriteQueue = fileWriteQueue
    .then(async () => {
      const localPath = getLocalSyncFilePath();
      try {
        await atomicWriteFile(localPath, serialized);
        ephemeralFallbackPayload = null;
        resolvedMode = "file";
        return;
      } catch (err) {
        if (!isReadOnlyFsError(err)) {
          throw err;
        }
      }

      try {
        await atomicWriteFile(getTmpSyncFilePath(), serialized);
        ephemeralFallbackPayload = serialized;
        resolvedMode = "tmp-ephemeral";
      } catch {
        ephemeralFallbackPayload = serialized;
        resolvedMode = "tmp-ephemeral";
      }
    })
    .catch(() => {
      ephemeralFallbackPayload = serialized;
      resolvedMode = "tmp-ephemeral";
    });

  await fileWriteQueue;
  return resolvedMode;
}
