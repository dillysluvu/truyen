import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPronunciationRules } from "@/lib/tts/pronunciation";
import {
  buildEdgeSsml,
  injectGeminiPauseTags,
  splitDialogueTurnsForMultiSpeaker,
} from "@/lib/tts/textNormalizer";
import { sanitizeSettingsForSync } from "@/lib/db/syncCode";
import { POST as ttsPOST } from "@/app/api/tts/route";
import type { PronunciationRule } from "@/types/novel";

const mockInteractionsCreate = vi.fn();

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    interactions = {
      create: mockInteractionsCreate,
    };
  },
}));

import {
  clearGeminiModelCooldowns,
  runGeminiAction,
} from "@/lib/ai/geminiClient";

describe("applyPronunciationRules", () => {
  it("prioritizes novel-specific rules over global rules, respects Unicode word boundaries, and ignores invalid regex", () => {
    const rules: PronunciationRule[] = [
      {
        id: "g-1",
        pattern: "Trúc Cơ",
        replacement: "trúc cơ toàn cục",
        isEnabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "n-1",
        novelId: "tien-nghich",
        pattern: "Trúc Cơ",
        replacement: "chút cơ riêng",
        isEnabled: true,
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: "g-2",
        pattern: "Cơ",
        replacement: "kơ",
        isEnabled: true,
        createdAt: 3,
        updatedAt: 3,
      },
      {
        id: "bad-re",
        pattern: "([unclosed",
        replacement: "x",
        isRegex: true,
        isEnabled: true,
        createdAt: 4,
        updatedAt: 4,
      },
    ];

    expect(
      applyPronunciationRules("Đột phá Trúc Cơ cảnh giới. Cơ hội hiếm.", rules, "tien-nghich")
    ).toBe("Đột phá chút cơ riêng cảnh giới. kơ hội hiếm.");
    expect(
      applyPronunciationRules("Đột phá Trúc Cơ cảnh.", rules, "other-novel")
    ).toBe("Đột phá trúc cơ toàn cục cảnh.");
  });
});

describe("dialogue splitting & pause tags", () => {
  it("splits quoted dialogue turns and merges punctuation-only fragments", () => {
    const turns = splitDialogueTurnsForMultiSpeaker(
      'Hắn khẽ nói: "Đi thôi!" Rồi quay lưng bước đi.'
    );
    expect(turns).toEqual([
      { role: "narrator", text: "Hắn khẽ nói:" },
      { role: "dialogue", text: "Đi thôi!" },
      { role: "narrator", text: "Rồi quay lưng bước đi." },
    ]);
  });

  it("injects Gemini <short pause> tags and Edge SSML <break time=\"500ms\"/>", () => {
    expect(injectGeminiPauseTags("Đoạn một.\n\nĐoạn hai.")).toBe(
      "Đoạn một. <short pause> Đoạn hai."
    );
    const ssml = buildEdgeSsml({
      text: "Đoạn một.\n\nĐoạn hai.",
      voice: "en-US-EmmaMultilingualNeural",
      rateProsody: "+0%",
      pitchProsody: "+0Hz",
    });
    expect(ssml).toContain('<break time="500ms"/>');
  });
});

describe("sync secret redaction", () => {
  it("strips googleCloudApiKey alongside geminiApiKey and azureSpeechKey", () => {
    const safe = sanitizeSettingsForSync({
      fontSize: 20,
      geminiApiKey: "g-secret",
      googleCloudApiKey: "gcloud-secret",
      azureSpeechKey: "az-secret",
      azureSpeechRegion: "southeastasia",
    });
    expect(safe).toEqual({ fontSize: 20 });
  });
});

describe("/api/tts Gemini 3.8 multi-speaker, fast-start, and Google Cloud Neural2", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses flash-lite first in auto mode for short text, sets store=false, and sends multi-speaker speakers[]", async () => {
    const fakeWav = Buffer.from("RIFF0000WAVEfmt ");
    const seenBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      if (typeof init?.body === "string") {
        seenBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      }
      return new Response(
        JSON.stringify({
          output_audio: {
            data: fakeWav.toString("base64"),
            mime_type: "audio/wav",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const shortReq = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-gemini-api-key": "test-gem-key",
      },
      body: JSON.stringify({
        text: 'Hắn cười: "Ta đến rồi."',
        voice: "pro-nu-bac-sang",
        dialogue: true,
        geminiModel: "auto",
      }),
    });
    const shortRes = await ttsPOST(shortReq);
    expect(shortRes.status).toBe(200);
    expect(shortRes.headers.get("X-TTS-Engine")).toBe("gemini");
    expect(shortRes.headers.get("X-TTS-Model")).toBe("gemini-3.8-flash-lite-tts");
    expect(shortRes.headers.get("X-TTS-Dialogue")).toBe("1");
    expect(seenBodies[0].store).toBe(false);
    const speechCfg = (seenBodies[0].generation_config as { speech_config: { speakers: unknown[] } }).speech_config;
    expect(Array.isArray(speechCfg.speakers)).toBe(true);
    expect(speechCfg.speakers).toHaveLength(2);

    const longText = "Gió đêm thổi qua mái ngói rêu phong. ".repeat(10).trim();
    const longReq = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-gemini-api-key": "test-gem-key",
      },
      body: JSON.stringify({
        text: longText,
        voice: "pro-nu-bac-sang",
        geminiModel: "auto",
      }),
    });
    const longRes = await ttsPOST(longReq);
    expect(longRes.status).toBe(200);
    expect(longRes.headers.get("X-TTS-Model")).toBe("gemini-3.8-flash-tts");
  });

  it("uses Google Cloud Neural2 fast-path when x-google-tts-key header is provided", async () => {
    const fakeMp3 = Buffer.from("ID3-GCLOUD-NEURAL2");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ audioContent: fakeMp3.toString("base64") }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const req = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-google-tts-key": "test-gcloud-key",
      },
      body: JSON.stringify({
        text: "Kiểm tra giọng đọc Google Cloud Neural2 tiếng Việt.",
        voice: "tiktok-huong",
      }),
    });
    const res = await ttsPOST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-TTS-Engine")).toBe("gcloud");
    expect(fetchSpy.mock.calls[0]?.[0]).toContain("texttospeech.googleapis.com");
  });
});

describe("runGeminiAction Gemini 4 Interactions API cascade", () => {
  afterEach(() => {
    mockInteractionsCreate.mockReset();
    clearGeminiModelCooldowns();
  });

  it("falls back neon -> argon -> hydrogen -> flash-lite with store=false and clamps lore firstSeenChapterIndex", async () => {
    const triedModels: string[] = [];
    mockInteractionsCreate.mockImplementation(
      async (params: { model: string; store: boolean }) => {
        triedModels.push(params.model);
        expect(params.store).toBe(false);
        if (params.model !== "gemini-3.5-flash-lite") {
          const err = new Error("quota exceeded") as Error & { status: number };
          err.status = 429;
          throw err;
        }
        return {
          output_text: JSON.stringify([
            {
              name: "Trần Bình An",
              aliases: ["Bình An"],
              category: "character",
              role: "Nhân vật chính",
              summary: "Thiếu niên trấn nhỏ.",
              firstSeenChapterIndex: 999,
            },
          ]),
        };
      }
    );

    const res = await runGeminiAction("test-key-cascade", {
      action: "extract-lore",
      novelTitle: "Kiếm Lai",
      content: "Trần Bình An sống tại ngõ Nê Bình.",
      maxChapterIndex: 5,
    });

    expect(res.ok).toBe(true);
    expect(res.modelUsed).toBe("gemini-3.5-flash-lite");
    expect(triedModels).toEqual([
      "gemini-4-neon",
      "gemini-4-argon",
      "gemini-4-hydrogen",
      "gemini-3.5-flash-lite",
    ]);
    expect(res.lore?.[0].firstSeenChapterIndex).toBe(5);
  });
});
