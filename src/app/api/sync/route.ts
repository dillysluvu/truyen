import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import type {
  Bookmark,
  PronunciationRule,
  ReaderSettings,
  ReadingProgress,
} from "@/types/novel";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

interface SyncPayloadWire {
  v: 1;
  exportedAt: number;
  progress: ReadingProgress[];
  bookmarks: Bookmark[];
  settings?: Record<string, unknown>;
  pronunciationRules?: PronunciationRule[];
}

const SYNC_FILE_PATH = path.join(process.cwd(), ".mac-thanh-sync.json");
const REDACTED_KEYS = new Set([
  "geminiApiKey",
  "googleCloudApiKey",
  "azureSpeechKey",
  "azureSpeechRegion",
  "elevenLabsApiKey",
  "fptAiApiKey",
  "id",
  "updatedAt",
]);

let inMemoryPayload: SyncPayloadWire | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function corsHeaders(): HeadersInit {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-MacThanh-Token",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
  };
}

function isAuthorized(req: NextRequest): boolean {
  const configuredToken = process.env.MACTHANH_SYNC_TOKEN?.trim();
  if (!configuredToken) return true;

  const authHeader = req.headers.get("authorization")?.trim() ?? "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const customToken = req.headers.get("x-macthanh-token")?.trim() ?? "";
  return bearer === configuredToken || customToken === configuredToken;
}

function sanitizeSettings(
  raw: unknown
): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(key) || value === undefined) continue;
    if (key === "tts" && value && typeof value === "object" && !Array.isArray(value)) {
      const ttsCopy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (!REDACTED_KEYS.has(k) && v !== undefined) {
          ttsCopy[k] = v;
        }
      }
      clean.tts = ttsCopy;
    } else {
      clean[key] = value;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

function sanitizeProgress(raw: unknown): ReadingProgress[] | null {
  if (!Array.isArray(raw)) return null;
  const list: ReadingProgress[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.novelId !== "string" || !rec.novelId.trim()) continue;
    const chapterIndex = Number(rec.chapterIndex);
    if (!Number.isFinite(chapterIndex) || chapterIndex < 1) continue;
    const paragraphIndex = Number(rec.paragraphIndex);
    const scrollPercent = Number(rec.scrollPercent);
    const lastReadAt = Number(rec.lastReadAt);

    list.push({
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
  return list;
}

function sanitizeBookmarks(raw: unknown): Bookmark[] | null {
  if (!Array.isArray(raw)) return null;
  const list: Bookmark[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.novelId !== "string" || !rec.novelId.trim()) continue;
    const chapterIndex = Number(rec.chapterIndex);
    if (!Number.isFinite(chapterIndex) || chapterIndex < 1) continue;
    const paragraphIndex = Number(rec.paragraphIndex);
    const createdAt = Number(rec.createdAt);

    list.push({
      id: typeof rec.id === "string" ? rec.id.trim() : "",
      novelId: rec.novelId.trim(),
      chapterIndex: Math.floor(chapterIndex),
      chapterTitle:
        typeof rec.chapterTitle === "string" && rec.chapterTitle
          ? rec.chapterTitle
          : `Chương ${Math.floor(chapterIndex)}`,
      paragraphIndex: Number.isFinite(paragraphIndex)
        ? Math.max(0, Math.floor(paragraphIndex))
        : 0,
      excerpt: typeof rec.excerpt === "string" ? rec.excerpt : "",
      note: typeof rec.note === "string" ? rec.note : "",
      createdAt:
        Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now(),
    });
  }
  return list;
}

function bookmarkDedupeKey(bm: Bookmark): string {
  return `${bm.novelId}::${bm.chapterIndex}::${bm.paragraphIndex}::${bm.note
    .trim()
    .toLowerCase()}`;
}

function sanitizePronunciationRules(raw: unknown): PronunciationRule[] {
  if (!Array.isArray(raw)) return [];
  const list: PronunciationRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.pattern !== "string" || !rec.pattern.trim()) continue;
    if (typeof rec.replacement !== "string") continue;
    const createdAt = Number(rec.createdAt);
    const updatedAt = Number(rec.updatedAt);
    list.push({
      id: typeof rec.id === "string" ? rec.id.trim() : "",
      novelId:
        typeof rec.novelId === "string" && rec.novelId.trim()
          ? rec.novelId.trim()
          : undefined,
      pattern: rec.pattern.trim(),
      replacement: rec.replacement,
      isRegex: Boolean(rec.isRegex),
      isCaseSensitive: Boolean(rec.isCaseSensitive),
      isEnabled: rec.isEnabled !== false,
      createdAt:
        Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now(),
      updatedAt:
        Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : Date.now(),
    });
  }
  return list;
}

function pronunciationDedupeKey(rule: PronunciationRule): string {
  return `${rule.novelId ?? ""}::${rule.pattern.trim().toLowerCase()}`;
}

function mergePayloads(
  existing: SyncPayloadWire | null,
  incoming: SyncPayloadWire
): SyncPayloadWire {
  const progressByNovel = new Map<string, ReadingProgress>();
  for (const item of existing?.progress ?? []) {
    progressByNovel.set(item.novelId, item);
  }
  for (const item of incoming.progress) {
    const prev = progressByNovel.get(item.novelId);
    if (!prev || item.lastReadAt > prev.lastReadAt) {
      progressByNovel.set(item.novelId, item);
    }
  }

  const mergedBookmarks: Bookmark[] = [];
  const indexById = new Map<string, number>();
  const indexByKey = new Map<string, number>();

  for (const bm of [...(existing?.bookmarks ?? []), ...incoming.bookmarks]) {
    const key = bookmarkDedupeKey(bm);
    const existingIdx =
      (bm.id ? indexById.get(bm.id) : undefined) ?? indexByKey.get(key);
    if (existingIdx !== undefined) {
      const prev = mergedBookmarks[existingIdx];
      if ((bm.createdAt ?? 0) > (prev.createdAt ?? 0)) {
        mergedBookmarks[existingIdx] = bm;
        if (bm.id) indexById.set(bm.id, existingIdx);
        indexByKey.set(key, existingIdx);
      }
      continue;
    }
    const nextIdx = mergedBookmarks.length;
    mergedBookmarks.push(bm);
    if (bm.id) indexById.set(bm.id, nextIdx);
    indexByKey.set(key, nextIdx);
  }

  const preferIncomingSettings =
    (incoming.exportedAt ?? 0) >= (existing?.exportedAt ?? 0);
  const mergedSettings = preferIncomingSettings
    ? (incoming.settings ?? existing?.settings ?? undefined)
    : (existing?.settings ?? incoming.settings ?? undefined);

  const mergedRules: PronunciationRule[] = [];
  const ruleIdxById = new Map<string, number>();
  const ruleIdxByKey = new Map<string, number>();
  for (const rule of [
    ...(existing?.pronunciationRules ?? []),
    ...(incoming.pronunciationRules ?? []),
  ]) {
    const key = pronunciationDedupeKey(rule);
    const existingIdx =
      (rule.id ? ruleIdxById.get(rule.id) : undefined) ?? ruleIdxByKey.get(key);
    if (existingIdx !== undefined) {
      if ((rule.updatedAt ?? 0) > (mergedRules[existingIdx].updatedAt ?? 0)) {
        mergedRules[existingIdx] = rule;
        if (rule.id) ruleIdxById.set(rule.id, existingIdx);
        ruleIdxByKey.set(key, existingIdx);
      }
      continue;
    }
    const nextIdx = mergedRules.length;
    mergedRules.push(rule);
    if (rule.id) ruleIdxById.set(rule.id, nextIdx);
    ruleIdxByKey.set(key, nextIdx);
  }

  return {
    v: 1,
    exportedAt: Math.max(existing?.exportedAt ?? 0, incoming.exportedAt, Date.now()),
    progress: Array.from(progressByNovel.values()),
    bookmarks: mergedBookmarks,
    ...(mergedSettings ? { settings: mergedSettings } : {}),
    ...(mergedRules.length > 0 ? { pronunciationRules: mergedRules } : {}),
  };
}

async function loadStoredPayload(): Promise<SyncPayloadWire | null> {
  if (inMemoryPayload) return inMemoryPayload;
  try {
    const raw = await fs.readFile(SYNC_FILE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && (parsed.v === 1 || parsed.version === 1)) {
      const progress = sanitizeProgress(parsed.progress) ?? [];
      const bookmarks = sanitizeBookmarks(parsed.bookmarks) ?? [];
      const settings = sanitizeSettings(parsed.settings);
      const pronunciationRules = sanitizePronunciationRules(
        parsed.pronunciationRules
      );
      inMemoryPayload = {
        v: 1,
        exportedAt:
          typeof parsed.exportedAt === "number" ? parsed.exportedAt : Date.now(),
        progress,
        bookmarks,
        ...(settings ? { settings } : {}),
        ...(pronunciationRules.length > 0 ? { pronunciationRules } : {}),
      };
      return inMemoryPayload;
    }
  } catch {
    // Ignore missing or unreadable file on read-only/ephemeral hosts
  }
  return null;
}

async function persistPayload(payload: SyncPayloadWire): Promise<void> {
  inMemoryPayload = payload;
  const serialized = JSON.stringify(payload, null, 2);
  writeQueue = writeQueue
    .then(async () => {
      const tmpPath = `${SYNC_FILE_PATH}.tmp`;
      await fs.writeFile(tmpPath, serialized, "utf8");
      await fs.rename(tmpPath, SYNC_FILE_PATH);
    })
    .catch(() => {
      // Best-effort persistence on disk; in-memory state remains authoritative
    });
  await writeQueue;
}

export async function OPTIONS(): Promise<NextResponse> {
  return new NextResponse(null, { status: 204, headers: corsHeaders() });
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!isAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401, headers: corsHeaders() }
    );
  }

  const payload = await loadStoredPayload();
  if (!payload) {
    return NextResponse.json(
      { ok: true, payload: null },
      { status: 200, headers: corsHeaders() }
    );
  }

  return NextResponse.json(
    { ok: true, payload },
    { status: 200, headers: corsHeaders() }
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401, headers: corsHeaders() }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body" },
      { status: 400, headers: corsHeaders() }
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, error: "Invalid sync payload object" },
      { status: 400, headers: corsHeaders() }
    );
  }

  const rec = body as Record<string, unknown>;
  if (rec.v !== 1 && rec.version !== 1) {
    return NextResponse.json(
      { ok: false, error: "Unsupported sync payload version (expected 1)" },
      { status: 400, headers: corsHeaders() }
    );
  }

  const progress = sanitizeProgress(rec.progress);
  const bookmarks = sanitizeBookmarks(rec.bookmarks);
  if (!progress || !bookmarks) {
    return NextResponse.json(
      { ok: false, error: "progress and bookmarks must be arrays" },
      { status: 400, headers: corsHeaders() }
    );
  }

  const settings = sanitizeSettings(
    rec.settings as Partial<ReaderSettings> | undefined
  );
  const pronunciationRules = sanitizePronunciationRules(rec.pronunciationRules);
  const incoming: SyncPayloadWire = {
    v: 1,
    exportedAt:
      typeof rec.exportedAt === "number" && Number.isFinite(rec.exportedAt)
        ? rec.exportedAt
        : Date.now(),
    progress,
    bookmarks,
    ...(settings ? { settings } : {}),
    ...(pronunciationRules.length > 0 ? { pronunciationRules } : {}),
  };

  const existing = await loadStoredPayload();
  const merged = mergePayloads(existing, incoming);
  await persistPayload(merged);

  return NextResponse.json(
    { ok: true, payload: merged },
    { status: 200, headers: corsHeaders() }
  );
}
