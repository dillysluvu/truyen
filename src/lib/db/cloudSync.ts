import { db, getSettings } from "@/lib/db/database";
import {
  mergeSyncPayload,
  sanitizeSettingsForSync,
  type SyncMergeResult,
  type SyncPayload,
} from "@/lib/db/syncCode";
import type { Bookmark, ReadingProgress } from "@/types/novel";

export type CloudSyncTarget =
  | {
      mode: "lan";
      endpoint?: string;
    }
  | {
      mode: "webdav";
      url: string;
      username?: string;
      password?: string;
    }
  | {
      mode: "github-gist";
      token: string;
      gistId?: string;
      filename?: string;
    };

export interface CloudSyncResult {
  ok: true;
  mode: CloudSyncTarget["mode"];
  merge: SyncMergeResult;
  gistId?: string;
  syncedAt: number;
}

const DEFAULT_GIST_FILENAME = "mac-thanh-sync.json";

function buildBasicAuthHeader(username?: string, password?: string): string | undefined {
  if (!username && !password) return undefined;
  const raw = `${username ?? ""}:${password ?? ""}`;
  if (typeof btoa === "function") {
    const bytes = new TextEncoder().encode(raw);
    let binary = "";
    for (const b of bytes) {
      binary += String.fromCharCode(b);
    }
    return `Basic ${btoa(binary)}`;
  }
  return `Basic ${Buffer.from(raw, "utf-8").toString("base64")}`;
}

export async function buildLocalSyncPayload(includeSettings = true): Promise<SyncPayload> {
  const [progress, bookmarks, settings] = await Promise.all([
    db.progress.toArray(),
    db.bookmarks.toArray(),
    includeSettings ? getSettings() : Promise.resolve(undefined),
  ]);

  return {
    v: 1,
    exportedAt: Date.now(),
    progress,
    bookmarks,
    settings: includeSettings ? sanitizeSettingsForSync(settings) : undefined,
  };
}

export function mergeTwoPayloads(
  local: SyncPayload,
  remote: SyncPayload | null
): SyncPayload {
  if (!remote) {
    return {
      v: 1,
      exportedAt: Date.now(),
      progress: local.progress,
      bookmarks: local.bookmarks,
      settings: sanitizeSettingsForSync(local.settings),
    };
  }

  const progressMap = new Map<string, ReadingProgress>();
  for (const item of [...local.progress, ...remote.progress]) {
    if (!item?.novelId) continue;
    const existing = progressMap.get(item.novelId);
    if (!existing || (item.lastReadAt ?? 0) > (existing.lastReadAt ?? 0)) {
      progressMap.set(item.novelId, item);
    }
  }

  const bookmarkMap = new Map<string, Bookmark>();
  for (const bm of [...local.bookmarks, ...remote.bookmarks]) {
    if (!bm?.novelId) continue;
    const dedupeKey = `${bm.novelId}::${bm.chapterIndex}::${bm.paragraphIndex}`;
    const existing = bookmarkMap.get(dedupeKey);
    if (!existing || (bm.createdAt ?? 0) > (existing.createdAt ?? 0)) {
      bookmarkMap.set(dedupeKey, bm);
    }
  }

  const useRemoteSettings = (remote.exportedAt ?? 0) > (local.exportedAt ?? 0);
  const mergedSettings = sanitizeSettingsForSync(
    useRemoteSettings ? remote.settings ?? local.settings : local.settings ?? remote.settings
  );

  return {
    v: 1,
    exportedAt: Date.now(),
    progress: [...progressMap.values()],
    bookmarks: [...bookmarkMap.values()],
    settings: mergedSettings,
  };
}

function parseRemotePayload(raw: unknown): SyncPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const candidate =
    obj.payload && typeof obj.payload === "object"
      ? (obj.payload as Record<string, unknown>)
      : obj;

  if (!Array.isArray(candidate.progress) && !Array.isArray(candidate.bookmarks)) {
    return null;
  }

  return {
    v: 1,
    exportedAt: typeof candidate.exportedAt === "number" ? candidate.exportedAt : 0,
    progress: Array.isArray(candidate.progress)
      ? (candidate.progress as ReadingProgress[])
      : [],
    bookmarks: Array.isArray(candidate.bookmarks)
      ? (candidate.bookmarks as Bookmark[])
      : [],
    settings: sanitizeSettingsForSync(
      candidate.settings as Record<string, unknown> | undefined
    ),
  };
}

async function fetchRemoteLan(endpoint: string): Promise<SyncPayload | null> {
  const res = await fetch(endpoint, { method: "GET" });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`LAN sync GET thất bại (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as unknown;
  return parseRemotePayload(data);
}

async function pushRemoteLan(endpoint: string, payload: SyncPayload): Promise<void> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`LAN sync POST thất bại (HTTP ${res.status}).`);
  }
}

async function fetchRemoteWebDav(
  url: string,
  authHeader?: string
): Promise<SyncPayload | null> {
  const headers: Record<string, string> = {};
  if (authHeader) headers.Authorization = authHeader;

  const res = await fetch(url, { method: "GET", headers });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`WebDAV GET thất bại (HTTP ${res.status}).`);
  }
  const text = await res.text();
  if (!text.trim()) return null;
  return parseRemotePayload(JSON.parse(text));
}

async function pushRemoteWebDav(
  url: string,
  payload: SyncPayload,
  authHeader?: string
): Promise<void> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (authHeader) headers.Authorization = authHeader;

  const res = await fetch(url, {
    method: "PUT",
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`WebDAV PUT thất bại (HTTP ${res.status}).`);
  }
}

async function fetchRemoteGist(
  token: string,
  gistId: string,
  filename: string
): Promise<SyncPayload | null> {
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`GitHub Gist GET thất bại (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as {
    files?: Record<string, { content?: string }>;
  };
  const content = data.files?.[filename]?.content;
  if (!content || !content.trim()) return null;
  return parseRemotePayload(JSON.parse(content));
}

async function pushRemoteGist(
  token: string,
  filename: string,
  payload: SyncPayload,
  gistId?: string
): Promise<string> {
  const body = {
    description: "Mặc Thanh Reading Sync",
    public: false,
    files: {
      [filename]: {
        content: JSON.stringify(payload, null, 2),
      },
    },
  };

  const url = gistId
    ? `https://api.github.com/gists/${encodeURIComponent(gistId)}`
    : "https://api.github.com/gists";

  const res = await fetch(url, {
    method: gistId ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`GitHub Gist ${gistId ? "PATCH" : "POST"} thất bại (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { id?: string };
  return data.id ?? gistId ?? "";
}

export async function performCloudSync(
  target: CloudSyncTarget
): Promise<CloudSyncResult> {
  const local = await buildLocalSyncPayload(true);
  let remote: SyncPayload | null = null;
  let resultGistId: string | undefined;

  if (target.mode === "lan") {
    const endpoint = target.endpoint || "/api/sync";
    remote = await fetchRemoteLan(endpoint);
    const merged = mergeTwoPayloads(local, remote);
    const merge = await mergeSyncPayload(merged);
    await pushRemoteLan(endpoint, merged);
    return {
      ok: true,
      mode: "lan",
      merge,
      syncedAt: Date.now(),
    };
  }

  if (target.mode === "webdav") {
    const auth = buildBasicAuthHeader(target.username, target.password);
    remote = await fetchRemoteWebDav(target.url, auth);
    const merged = mergeTwoPayloads(local, remote);
    const merge = await mergeSyncPayload(merged);
    await pushRemoteWebDav(target.url, merged, auth);
    return {
      ok: true,
      mode: "webdav",
      merge,
      syncedAt: Date.now(),
    };
  }

  const filename = target.filename || DEFAULT_GIST_FILENAME;
  if (target.gistId) {
    remote = await fetchRemoteGist(target.token, target.gistId, filename);
  }
  const merged = mergeTwoPayloads(local, remote);
  const merge = await mergeSyncPayload(merged);
  resultGistId = await pushRemoteGist(target.token, filename, merged, target.gistId);

  return {
    ok: true,
    mode: "github-gist",
    merge,
    gistId: resultGistId,
    syncedAt: Date.now(),
  };
}
