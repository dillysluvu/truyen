import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_READER_SETTINGS,
  DEFAULT_TTS_SETTINGS,
  type Bookmark,
  type ReaderSettings,
  type ReadingProgress,
} from "@/types/novel";

// Mock Dexie database module for mergeSyncPayload unit tests (jsdom has no IndexedDB)
const progressStore = new Map<string, ReadingProgress>();
const bookmarkStore: Bookmark[] = [];
let settingsStore: ReaderSettings = {
  ...DEFAULT_READER_SETTINGS,
  tts: { ...DEFAULT_TTS_SETTINGS },
};

vi.mock("@/lib/db/database", () => ({
  db: {
    progress: {
      get: vi.fn(async (id: string) => progressStore.get(id)),
      toArray: vi.fn(async () => Array.from(progressStore.values())),
    },
    bookmarks: {
      toArray: vi.fn(async () => [...bookmarkStore]),
    },
  },
  getSettings: vi.fn(async () => ({
    ...settingsStore,
    tts: { ...settingsStore.tts },
  })),
  saveProgress: vi.fn(async (p: ReadingProgress) => {
    progressStore.set(p.novelId, { ...p });
  }),
  addBookmark: vi.fn(async (bm: Omit<Bookmark, "id" | "createdAt">) => {
    const full: Bookmark = {
      ...bm,
      id: `bm-${bookmarkStore.length + 1}`,
      createdAt: Date.now(),
    };
    bookmarkStore.push(full);
    return full;
  }),
  saveSettings: vi.fn(async (partial: Partial<ReaderSettings>) => {
    settingsStore = {
      ...settingsStore,
      ...partial,
      id: "default",
      tts: {
        ...settingsStore.tts,
        ...(partial.tts ?? {}),
      },
      updatedAt: Date.now(),
    };
    return settingsStore;
  }),
}));

import {
  SYNC_PREFIX_GZIP,
  SYNC_PREFIX_PLAIN,
  createLocalSyncCode,
  decodeSyncCode,
  encodeSyncCode,
  importSyncCode,
  mergeSyncPayload,
  sanitizeSettingsForSync,
} from "@/lib/db/syncCode";

describe("syncCode", () => {
  beforeEach(() => {
    progressStore.clear();
    bookmarkStore.length = 0;
    settingsStore = {
      ...DEFAULT_READER_SETTINGS,
      geminiApiKey: "AIza-local-secret-key",
      azureSpeechKey: "azure-local-secret-key",
      azureSpeechRegion: "southeastasia",
      tts: { ...DEFAULT_TTS_SETTINGS },
    };
  });

  it("round-trips progress, bookmarks, and safe settings with plain TRUYENAM1 prefix", async () => {
    const progress: ReadingProgress[] = [
      {
        novelId: "muc-than-ky",
        chapterIndex: 12,
        paragraphIndex: 4,
        scrollPercent: 45,
        lastReadAt: 1700000100000,
      },
    ];
    const bookmarks: Bookmark[] = [
      {
        id: "bm-abc",
        novelId: "muc-than-ky",
        chapterIndex: 12,
        chapterTitle: "Chương 12: Tàn Lão Thôn",
        paragraphIndex: 4,
        excerpt: "Tần Mục bước ra khỏi thôn khi sương sớm còn giăng kín.",
        note: "Đoạn hay",
        createdAt: 1700000100000,
      },
    ];

    const code = await encodeSyncCode(
      {
        progress,
        bookmarks,
        settings: {
          theme: "sepia",
          fontFamily: "lora",
          fontSize: 22,
          tts: { ...DEFAULT_TTS_SETTINGS, rate: 1.2 },
        },
      },
      { preferGzip: false }
    );

    expect(code.startsWith(SYNC_PREFIX_PLAIN)).toBe(true);
    const decoded = await decodeSyncCode(code);
    expect(decoded.v).toBe(1);
    expect(decoded.progress).toEqual(progress);
    expect(decoded.bookmarks).toEqual(bookmarks);
    expect(decoded.settings?.theme).toBe("sepia");
    expect(decoded.settings?.fontSize).toBe(22);
    expect(decoded.settings?.tts?.rate).toBe(1.2);
  });

  it("supports gzip compression (TRUYENAM1Z:) and handles whitespace/line-breaks", async () => {
    const progress: ReadingProgress[] = Array.from({ length: 12 }, (_, idx) => ({
      novelId: `truyen-tu-tien-dai-tap-${idx + 1}`,
      chapterIndex: idx + 10,
      paragraphIndex: idx * 3,
      scrollPercent: 50,
      lastReadAt: 1700000000000 + idx * 1000,
    }));

    const code = await encodeSyncCode(
      {
        progress,
        bookmarks: [],
        settings: { theme: "matcha", fontSize: 20 },
      },
      { preferGzip: true }
    );

    if (typeof CompressionStream === "function") {
      expect(code.startsWith(SYNC_PREFIX_GZIP)).toBe(true);
    } else {
      expect(code.startsWith(SYNC_PREFIX_PLAIN)).toBe(true);
    }

    // Wrap with spaces and newlines as if pasted from Zalo/iMessage
    const messy = `  \n${code.slice(0, 20)}\n  ${code.slice(20)}  \n`;
    const decoded = await decodeSyncCode(messy);
    expect(decoded.progress).toHaveLength(12);
    expect(decoded.progress[0].novelId).toBe("truyen-tu-tien-dai-tap-1");
    expect(decoded.settings?.theme).toBe("matcha");
  });

  it("STRICTLY strips geminiApiKey, azureSpeechKey, and azureSpeechRegion on encode and decode", async () => {
    const secretSettings: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      theme: "oled-black",
      geminiApiKey: "AIzaSy-SUPER-SECRET-GEMINI",
      azureSpeechKey: "AZURE-SPEECH-SUPER-SECRET",
      azureSpeechRegion: "eastus",
      tts: { ...DEFAULT_TTS_SETTINGS },
    };

    const sanitized = sanitizeSettingsForSync(secretSettings);
    expect(sanitized).toBeDefined();
    expect(Object.keys(sanitized ?? {})).not.toContain("geminiApiKey");
    expect(Object.keys(sanitized ?? {})).not.toContain("azureSpeechKey");
    expect(Object.keys(sanitized ?? {})).not.toContain("azureSpeechRegion");

    const code = await encodeSyncCode(
      { progress: [], bookmarks: [], settings: secretSettings },
      { preferGzip: false }
    );

    // Inspect raw base64url JSON to prove secrets are NOT in the encoded string at all
    const rawJson = Buffer.from(
      code.slice(SYNC_PREFIX_PLAIN.length),
      "base64url"
    ).toString("utf-8");
    expect(rawJson).not.toContain("AIzaSy-SUPER-SECRET-GEMINI");
    expect(rawJson).not.toContain("AZURE-SPEECH-SUPER-SECRET");
    expect(rawJson).not.toContain("geminiApiKey");
    expect(rawJson).not.toContain("azureSpeechKey");
    expect(rawJson).not.toContain("azureSpeechRegion");

    // Also verify defense-in-depth: a hand-crafted code containing API keys is stripped on decode
    const tamperedJson = JSON.stringify({
      v: 1,
      exportedAt: Date.now(),
      progress: [],
      bookmarks: [],
      settings: {
        theme: "sepia",
        geminiApiKey: "INJECTED-KEY",
        azureSpeechKey: "INJECTED-AZURE",
        azureSpeechRegion: "westus",
      },
    });
    const tamperedCode = `${SYNC_PREFIX_PLAIN}${Buffer.from(tamperedJson, "utf-8").toString("base64url")}`;
    const decoded = await decodeSyncCode(tamperedCode);
    expect(decoded.settings?.theme).toBe("sepia");
    expect((decoded.settings as Record<string, unknown>)?.geminiApiKey).toBeUndefined();
    expect((decoded.settings as Record<string, unknown>)?.azureSpeechKey).toBeUndefined();
    expect((decoded.settings as Record<string, unknown>)?.azureSpeechRegion).toBeUndefined();
  });

  it("rejects empty, malformed, wrong-prefix, or wrong-version sync codes", async () => {
    await expect(decodeSyncCode("")).rejects.toThrow();
    await expect(decodeSyncCode("   ")).rejects.toThrow();
    await expect(decodeSyncCode("INVALID:abc123")).rejects.toThrow();
    await expect(decodeSyncCode("TRUYENAM1:")).rejects.toThrow();
    await expect(decodeSyncCode("TRUYENAM1:!!!not-base64!!!")).rejects.toThrow();

    const badVersion = `${SYNC_PREFIX_PLAIN}${Buffer.from(
      JSON.stringify({ v: 2, progress: [], bookmarks: [] })
    ).toString("base64url")}`;
    await expect(decodeSyncCode(badVersion)).rejects.toThrow();

    const corruptGzip = `${SYNC_PREFIX_GZIP}${Buffer.from("not-valid-gzip-bytes").toString("base64url")}`;
    await expect(decodeSyncCode(corruptGzip)).rejects.toThrow();

    // Valid gzip header followed by corrupt deflate payload (tests clean stream error handling)
    const truncatedGzip = `${SYNC_PREFIX_GZIP}${Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff]).toString("base64url")}`;
    await expect(decodeSyncCode(truncatedGzip)).rejects.toThrow();
  });

  it("smart-merges progress by newest lastReadAt, deduplicates bookmarks, and preserves local API keys", async () => {
    // Local device has newer progress for novel-a, older progress for novel-b, and local API keys
    progressStore.set("novel-a", {
      novelId: "novel-a",
      chapterIndex: 50,
      paragraphIndex: 10,
      scrollPercent: 80,
      lastReadAt: 2000,
    });
    progressStore.set("novel-b", {
      novelId: "novel-b",
      chapterIndex: 5,
      paragraphIndex: 1,
      scrollPercent: 20,
      lastReadAt: 1000,
    });
    bookmarkStore.push({
      id: "bm-existing",
      novelId: "novel-a",
      chapterIndex: 10,
      chapterTitle: "Chương 10",
      paragraphIndex: 2,
      excerpt: "Trích đoạn cũ",
      note: "Ghi chú trùng",
      createdAt: 1000,
    });

    const result = await mergeSyncPayload({
      v: 1,
      exportedAt: 3000,
      progress: [
        // Older than local -> should be skipped
        {
          novelId: "novel-a",
          chapterIndex: 12,
          paragraphIndex: 0,
          scrollPercent: 10,
          lastReadAt: 1500,
        },
        // Newer than local -> should overwrite
        {
          novelId: "novel-b",
          chapterIndex: 18,
          paragraphIndex: 6,
          scrollPercent: 60,
          lastReadAt: 2500,
        },
        // Brand new novel progress -> should insert
        {
          novelId: "novel-c",
          chapterIndex: 3,
          paragraphIndex: 2,
          scrollPercent: 30,
          lastReadAt: 2200,
        },
      ],
      bookmarks: [
        // Duplicate by content key -> should be skipped
        {
          id: "bm-different-id",
          novelId: "novel-a",
          chapterIndex: 10,
          chapterTitle: "Chương 10",
          paragraphIndex: 2,
          excerpt: "Trích đoạn cũ",
          note: "ghi chú trùng",
          createdAt: 1500,
        },
        // New bookmark -> should be added
        {
          id: "bm-new",
          novelId: "novel-b",
          chapterIndex: 18,
          chapterTitle: "Chương 18",
          paragraphIndex: 6,
          excerpt: "Trích đoạn mới",
          note: "Chiến trận đỉnh cao",
          createdAt: 2500,
        },
      ],
      settings: {
        theme: "sepia",
        fontSize: 21,
      },
    });

    expect(result).toEqual({
      progressMerged: 2,
      progressSkippedOlder: 1,
      bookmarksAdded: 1,
      bookmarksSkippedDuplicate: 1,
      settingsUpdated: true,
    });

    // novel-a kept newer local chapter 50
    expect(progressStore.get("novel-a")?.chapterIndex).toBe(50);
    // novel-b updated to chapter 18
    expect(progressStore.get("novel-b")?.chapterIndex).toBe(18);
    // novel-c inserted
    expect(progressStore.get("novel-c")?.chapterIndex).toBe(3);

    // Local API keys MUST NOT be overwritten
    expect(settingsStore.theme).toBe("sepia");
    expect(settingsStore.fontSize).toBe(21);
    expect(settingsStore.geminiApiKey).toBe("AIza-local-secret-key");
    expect(settingsStore.azureSpeechKey).toBe("azure-local-secret-key");
    expect(settingsStore.azureSpeechRegion).toBe("southeastasia");
  });

  it("createLocalSyncCode & importSyncCode work end-to-end without leaking local secrets", async () => {
    progressStore.set("muc-than-ky", {
      novelId: "muc-than-ky",
      chapterIndex: 7,
      paragraphIndex: 3,
      scrollPercent: 55,
      lastReadAt: 5000,
    });

    const { code } = await createLocalSyncCode({ preferGzip: false });
    expect(code.startsWith(SYNC_PREFIX_PLAIN)).toBe(true);

    // Clear progress on simulated second device, keep different local API key
    progressStore.clear();
    settingsStore = {
      ...DEFAULT_READER_SETTINGS,
      geminiApiKey: "AIza-phone-key",
      azureSpeechKey: "azure-phone-key",
      azureSpeechRegion: "eastasia",
      tts: { ...DEFAULT_TTS_SETTINGS },
    };

    const merged = await importSyncCode(code);
    expect(merged.progressMerged).toBe(1);
    expect(progressStore.get("muc-than-ky")?.chapterIndex).toBe(7);
    expect(settingsStore.geminiApiKey).toBe("AIza-phone-key");
    expect(settingsStore.azureSpeechKey).toBe("azure-phone-key");
    expect(settingsStore.azureSpeechRegion).toBe("eastasia");
  });
});
