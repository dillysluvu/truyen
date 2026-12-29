import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isSupportedVoiceId,
  resolveSupportedVoiceId,
  resolveVoiceSpec,
} from "@/types/novel";
import { sanitizeSettingsForSync } from "@/lib/db/syncCode";
import { pcm16ToWavBlob } from "@/lib/tts/pcmStreamPlayer";
import { POST as ttsPOST } from "@/app/api/tts/route";
import {
  DELETE as voicesDELETE,
  GET as voicesGET,
  POST as voicesPOST,
} from "@/app/api/tts/voices/route";

describe("dynamic custom Gemini voices & sync redaction", () => {
  it("recognizes and preserves custom & extended Gemini voice IDs", () => {
    expect(isSupportedVoiceId("gemini-custom:voice_abc123")).toBe(true);
    expect(isSupportedVoiceId("gemini-ext:vi-vn-advisor-4")).toBe(true);
    expect(resolveSupportedVoiceId("gemini-custom:voice_abc123")).toBe(
      "gemini-custom:voice_abc123"
    );
    const spec = resolveVoiceSpec("gemini-custom:voice_abc123", [
      {
        id: "gemini-custom:voice_abc123",
        upstreamId: "voice_abc123",
        name: "Nam Kiếm Lai",
        gender: "male",
        voiceType: "prompted",
        description: "Giọng tự thiết kế",
        languageCode: "vi-VN",
        createdAt: 1,
      },
    ]);
    expect(spec.engine).toBe("gemini");
    expect(spec.geminiVoice).toBe("voice_abc123");
    expect(spec.name).toBe("Nam Kiếm Lai");
    expect(spec.isCustom).toBe(true);
  });

  it("strips elevenLabsApiKey and fptAiApiKey during sync sanitization", () => {
    const safe = sanitizeSettingsForSync({
      fontSize: 18,
      geminiApiKey: "gem",
      googleCloudApiKey: "gc",
      azureSpeechKey: "az",
      elevenLabsApiKey: "el-secret",
      fptAiApiKey: "fpt-secret",
    });
    expect(safe).toEqual({ fontSize: 18 });
  });
});

describe("pcm16ToWavBlob", () => {
  it("wraps raw 16-bit LE mono PCM in a valid 24kHz RIFF/WAVE header", async () => {
    const pcm = new Uint8Array([0x01, 0x00, 0x02, 0x00, 0x03]); // odd byte truncated to 4
    const blob = pcm16ToWavBlob(pcm, 24000);
    expect(blob.type).toBe("audio/wav");
    const ab = await blob.arrayBuffer();
    const view = new DataView(ab);
    expect(ab.byteLength).toBe(48);
    expect(new TextDecoder().decode(ab.slice(0, 4))).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(40);
    expect(new TextDecoder().decode(ab.slice(8, 12))).toBe("WAVE");
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(24000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(4);
  });
});

describe("/api/tts streaming & premium engines", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("streams Gemini 3.8 PCM chunks as audio/l16 when stream=true", async () => {
    const chunk1 = Buffer.from([1, 0, 2, 0]);
    const chunk2 = Buffer.from([3, 0, 4, 0]);
    const sse =
      `data: ${JSON.stringify({ event_type: "step.delta", delta: { type: "audio", data: chunk1.toString("base64") } })}\n\n` +
      `data: ${JSON.stringify({ event_type: "step.delta", delta: { type: "audio", data: chunk2.toString("base64") } })}\n\n`;

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      })
    );

    const req = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-gemini-api-key": "stream-key-ok",
      },
      body: JSON.stringify({
        text: "Bắt đầu hành trình Kiếm Lai mới.",
        voice: "gemini-sulafat",
        stream: true,
        geminiModel: "flash-lite",
      }),
    });

    const res = await ttsPOST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-TTS-Stream")).toBe("1");
    expect(res.headers.get("X-TTS-Engine")).toBe("gemini");
    expect(res.headers.get("Content-Type")).toContain("audio/l16");
    const out = Buffer.from(await res.arrayBuffer());
    expect(out.equals(Buffer.concat([chunk1, chunk2]))).toBe(true);
  });

  it("falls back cleanly from streaming Gemini 429 to non-stream neural audio", async () => {
    const fakeMp3 = Buffer.from("ID3-FALLBACK-MP3");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("generativelanguage.googleapis.com")) {
        return new Response("RESOURCE_EXHAUSTED", { status: 429 });
      }
      if (u.includes("tiktok-tts.weilnet.workers.dev")) {
        return new Response(
          JSON.stringify({ success: true, data: fakeMp3.toString("base64") }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL ${u}`);
    });

    const req = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-gemini-api-key": "stream-key-429",
      },
      body: JSON.stringify({
        text: "Đoạn văn kiểm tra lỗi 429 streaming.",
        voice: "gemini-charon",
        stream: true,
      }),
    });

    const res = await ttsPOST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-TTS-Stream")).toBeNull();
    expect(res.headers.get("X-TTS-Engine")).toBe("tiktok");
    expect(res.headers.get("X-TTS-Fallback")).toBeTruthy();
  });

  it("omits pitch on Google Cloud Chirp 3: HD and falls back to Neural2 when Chirp 3 errors", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fakeMp3 = Buffer.from("ID3-NEURAL2-FB");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      sentBodies.push(body);
      const voiceName = (body.voice as { name: string }).name;
      if (voiceName.includes("Chirp3-HD")) {
        return new Response("not enabled", { status: 400 });
      }
      return new Response(
        JSON.stringify({ audioContent: fakeMp3.toString("base64") }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const req = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-google-tts-key": "gc-chirp-test",
      },
      body: JSON.stringify({
        text: "Kiểm tra Chirp 3 HD không gửi pitch.",
        voice: "gcloud-chirp3-kore",
        pitch: 4,
      }),
    });

    const res = await ttsPOST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-TTS-Engine")).toBe("gcloud");
    expect(sentBodies).toHaveLength(2);
    expect((sentBodies[0].audioConfig as Record<string, unknown>).pitch).toBeUndefined();
    expect((sentBodies[1].voice as { name: string }).name).toBe("vi-VN-Neural2-A");
    expect((sentBodies[1].audioConfig as Record<string, unknown>).pitch).toBe(2);
  });

  it("synthesizes via ElevenLabs Multilingual v2 when key header is supplied", async () => {
    const fakeMp3 = Buffer.from("ID3-ELEVENLABS");
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(fakeMp3, { status: 200 })
    );

    const req = new NextRequest("http://localhost:3000/api/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-elevenlabs-api-key": "el-key-123",
      },
      body: JSON.stringify({
        text: "Kiểm tra ElevenLabs tiếng Việt.",
        voice: "elevenlabs-rachel",
      }),
    });

    const res = await ttsPOST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-TTS-Engine")).toBe("elevenlabs");
    expect(String(spy.mock.calls[0]?.[0])).toContain(
      "api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM"
    );
  });

  it("polls FPT.AI CDN on 404 then succeeds, and blocks non-fpt.ai SSRF URLs", async () => {
    vi.useFakeTimers();
    try {
      const fakeMp3 = Buffer.from("ID3-FPT-OK");
      let pollCount = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
        const u = String(url);
        if (u.includes("api.fpt.ai/hmi/tts/v5")) {
          return new Response(
            JSON.stringify({ async: "https://file01.fpt.ai/text2speech-v5/test.mp3" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (u.includes("file01.fpt.ai")) {
          pollCount += 1;
          if (pollCount === 1) return new Response("not ready", { status: 404 });
          return new Response(fakeMp3, { status: 200 });
        }
        throw new Error(`Unexpected ${u}`);
      });

      const req = new NextRequest("http://localhost:3000/api/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-fpt-ai-key": "fpt-key-ok",
        },
        body: JSON.stringify({
          text: "Kiểm tra FPT.AI polling.",
          voice: "fpt-banmai",
        }),
      });
      const resPromise = ttsPOST(req);
      await vi.runAllTimersAsync();
      const res = await resPromise;
      expect(res.status).toBe(200);
      expect(res.headers.get("X-TTS-Engine")).toBe("fpt");
      expect(pollCount).toBe(2);

      // SSRF rejection falls back cleanly (never fetches attacker host)
      const fetchedUrls: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
        const u = String(url);
        fetchedUrls.push(u);
        if (u.includes("api.fpt.ai/hmi/tts/v5")) {
          return new Response(
            JSON.stringify({ async: "https://evil.example/ssrf.mp3" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (u.includes("tiktok-tts.weilnet.workers.dev")) {
          return new Response(
            JSON.stringify({ success: true, data: Buffer.from("ID3-FB").toString("base64") }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`Should not fetch ${u}`);
      });

      const ssrfReq = new NextRequest("http://localhost:3000/api/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-fpt-ai-key": "fpt-key-ssrf",
        },
        body: JSON.stringify({
          text: "Kiểm tra chặn SSRF FPT.",
          voice: "fpt-linhsan",
        }),
      });
      const ssrfResPromise = ttsPOST(ssrfReq);
      await vi.runAllTimersAsync();
      const ssrfRes = await ssrfResPromise;
      expect(ssrfRes.status).toBe(200);
      expect(ssrfRes.headers.get("X-TTS-Fallback")).toBeTruthy();
      expect(fetchedUrls.some((u) => u.includes("evil.example"))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("/api/tts/voices route", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists custom and prebuilt voices on GET", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("type=prompted")) {
        return new Response(
          JSON.stringify({
            voices: [
              {
                id: "voice_custom1",
                display_name: "Nam Kiếm Lai",
                type: "prompted",
                gender: "male",
                language_code: "vi-VN",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          voices: [
            {
              id: "Sulafat",
              display_name: "Sulafat",
              type: "prebuilt",
              gender: "female",
              language_code: "vi-VN",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const req = new NextRequest(
      "http://localhost:3000/api/tts/voices?includeCustom=1&language_code=vi-VN",
      { headers: { "x-gemini-api-key": "test-gem" } }
    );
    const res = await voicesGET(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; voices: Array<{ id: string }> };
    expect(json.ok).toBe(true);
    expect(json.voices.map((v) => v.id)).toEqual(["voice_custom1", "Sulafat"]);
  });

  it("supports design, remix, and replicate POST payloads", async () => {
    const sent: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          id: "voice_new_99",
          display_name: "Test Voice",
          type: "prompted",
          gender: "male",
          language_code: "vi-VN",
          sample_audio: { mime_type: "audio/wav", data: "UklGRg==" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    // design
    const r1 = await voicesPOST(
      new NextRequest("http://localhost:3000/api/tts/voices", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gemini-api-key": "k" },
        body: JSON.stringify({
          mode: "design",
          displayName: "Nam Trầm",
          gender: "male",
          prompt: "A calm warm northern Vietnamese male audiobook narrator.",
        }),
      })
    );
    expect(r1.status).toBe(200);
    expect((sent[0].voice as { type: string }).type).toBe("prompted");

    // remix
    const r2 = await voicesPOST(
      new NextRequest("http://localhost:3000/api/tts/voices", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gemini-api-key": "k" },
        body: JSON.stringify({
          mode: "remix",
          displayName: "Charon Sâu",
          gender: "male",
          baseVoice: "Charon",
          prompt: "Slightly slower and warmer.",
        }),
      })
    );
    expect(r2.status).toBe(200);
    expect(
      (sent[1].voice as { prompted: { base_voice: string } }).prompted.base_voice
    ).toBe("Charon");

    // replicate
    const r3 = await voicesPOST(
      new NextRequest("http://localhost:3000/api/tts/voices", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gemini-api-key": "k" },
        body: JSON.stringify({
          mode: "replicate",
          displayName: "Giọng mẫu",
          sourceAudio: { data: "AAAA", mimeType: "audio/wav" },
          consentAudio: { data: "BBBB", mimeType: "audio/wav" },
        }),
      })
    );
    expect(r3.status).toBe(200);
    expect((sent[2].voice as { type: string }).type).toBe("replicated");
  });

  it("rejects invalid DELETE voice IDs and deletes valid ones", async () => {
    const badRes = await voicesDELETE(
      new NextRequest("http://localhost:3000/api/tts/voices?id=../evil", {
        method: "DELETE",
        headers: { "x-gemini-api-key": "k" },
      })
    );
    expect(badRes.status).toBe(400);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, { status: 200 })
    );
    const okRes = await voicesDELETE(
      new NextRequest("http://localhost:3000/api/tts/voices?id=voice_valid_1", {
        method: "DELETE",
        headers: { "x-gemini-api-key": "k" },
      })
    );
    expect(okRes.status).toBe(200);
  });
});
