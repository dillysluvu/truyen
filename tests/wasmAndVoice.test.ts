import { describe, expect, it } from "vitest";
import { parseVietnameseVoiceCommand } from "@/lib/stt/voiceCommands";
import {
  prependSilencePadding,
  resampleTo16kMono,
  TINYASR_TARGET_SAMPLE_RATE,
} from "@/lib/stt/tinyAsrEngine";
import {
  countWordsFast,
  isWasmLoaded,
  searchChaptersFallback,
  searchChaptersWasm,
  stripDiacriticsFast,
  stripSpamLinesFast,
} from "@/lib/wasm/macthanhWasm";
import {
  isOpfsSupported,
  sanitizeOpfsKey,
} from "@/lib/storage/opfsVault";
import { PcmStreamPlayer } from "@/lib/tts/pcmStreamPlayer";
import { parseImportedFileInWorker } from "@/lib/workers/importWorkerClient";
import { VIETNAMESE_NEURAL_VOICES } from "@/types/novel";

describe("Voice command parser (Vietnamese accented & unaccented)", () => {
  it("parses play and pause commands", () => {
    expect(parseVietnameseVoiceCommand("Đọc tiếp")).toEqual({ type: "play" });
    expect(parseVietnameseVoiceCommand("phat tiep")).toEqual({ type: "play" });
    expect(parseVietnameseVoiceCommand("Tạm dừng")).toEqual({ type: "pause" });
    expect(parseVietnameseVoiceCommand("dung lai")).toEqual({ type: "pause" });
  });

  it("parses chapter and paragraph navigation", () => {
    expect(parseVietnameseVoiceCommand("Chương sau")).toEqual({
      type: "next-chapter",
    });
    expect(parseVietnameseVoiceCommand("qua chuong")).toEqual({
      type: "next-chapter",
    });
    expect(parseVietnameseVoiceCommand("Chương trước")).toEqual({
      type: "prev-chapter",
    });
    expect(parseVietnameseVoiceCommand("đoạn tiếp theo")).toEqual({
      type: "next-paragraph",
    });
    expect(parseVietnameseVoiceCommand("lùi lại")).toEqual({
      type: "prev-paragraph",
    });
  });

  it("parses bookmarks, sleep timers, speed, and AI prompts", () => {
    expect(parseVietnameseVoiceCommand("Đánh dấu cảnh kiếm đạo rất hay")).toEqual({
      type: "bookmark",
      note: "cảnh kiếm đạo rất hay",
    });
    expect(parseVietnameseVoiceCommand("hẹn giờ 30 phút")).toEqual({
      type: "sleep-timer",
      minutes: 30,
    });
    expect(parseVietnameseVoiceCommand("hẹn giờ hết chương")).toEqual({
      type: "sleep-timer",
      minutes: "end-of-chapter",
    });
    expect(parseVietnameseVoiceCommand("hủy hẹn giờ")).toEqual({
      type: "sleep-timer",
      minutes: 0,
    });
    expect(parseVietnameseVoiceCommand("đọc nhanh hơn")).toEqual({
      type: "speed",
      delta: "faster",
    });
    expect(parseVietnameseVoiceCommand("giam toc")).toEqual({
      type: "speed",
      delta: "slower",
    });
    expect(parseVietnameseVoiceCommand("tốc độ bình thường")).toEqual({
      type: "speed",
      delta: "reset",
    });
    expect(parseVietnameseVoiceCommand("tóm tắt chương này")).toMatchObject({
      type: "ask-ai",
    });
    expect(parseVietnameseVoiceCommand("giải thích Nguyên Anh cảnh")).toEqual({
      type: "ask-ai",
      prompt: "Nguyên Anh cảnh",
    });
  });

  it("returns unknown for unrecognized text", () => {
    expect(parseVietnameseVoiceCommand("   ")).toEqual({
      type: "unknown",
      raw: "",
    });
    expect(parseVietnameseVoiceCommand("hôm nay trời đẹp")).toEqual({
      type: "unknown",
      raw: "hôm nay trời đẹp",
    });
  });
});

describe("TinyASR audio preprocessing helpers", () => {
  it("prepends 0.5s silence padding at 16 kHz to prevent VAD clipping", () => {
    const pcm = new Float32Array([0.2, -0.3, 0.5]);
    const padded = prependSilencePadding(pcm, 0.5, TINYASR_TARGET_SAMPLE_RATE);
    expect(padded.length).toBe(8000 + 3);
    expect(padded[0]).toBe(0);
    expect(padded[7999]).toBe(0);
    expect(padded[8000]).toBeCloseTo(0.2);
    expect(padded[8002]).toBeCloseTo(0.5);
  });

  it("resamples 48 kHz mono audio down to 16 kHz", () => {
    const input = new Float32Array(480);
    for (let i = 0; i < input.length; i += 1) {
      input[i] = i / input.length;
    }
    const out = resampleTo16kMono(input, 48000);
    expect(out.length).toBe(160);
    expect(out[0]).toBeCloseTo(0);
    expect(out[out.length - 1]).toBeGreaterThan(0.98);
  });
});

describe("WASM bridge fallbacks & accent-insensitive search", () => {
  it("falls back cleanly when WASM is not loaded in Node/jsdom", () => {
    expect(isWasmLoaded()).toBe(false);
    expect(stripDiacriticsFast("Kiếm Lai — Trần Bình An Đã Đến")).toBe(
      "Kiem Lai — Tran Binh An Da Den"
    );
    expect(countWordsFast("Một hai ba\u00a0bốn")).toBe(4);
    const spam = stripSpamLinesFast(
      "Đoạn thật.\nTruyện được đăng tại https://abc.xyz\n=====\nĐoạn hai."
    );
    expect(spam.removedCount).toBe(2);
    expect(spam.cleaned).toEqual(["Đoạn thật.", "Đoạn hai."]);
  });

  it("matches both unaccented and accented Vietnamese queries", () => {
    const chapters = [
      {
        index: 1,
        title: "Chương 1",
        paragraphs: [
          "[[img:cover:a.jpg]]",
          "Thiếu niên Trần Bình An bước đi trong mưa tại ngõ Nê Bình.",
        ],
      },
      {
        index: 2,
        title: "Chương 2",
        paragraphs: ["Kiếm khí tung hoành khắp thiên hạ."],
      },
    ];

    const unaccented = searchChaptersWasm(chapters, "tran binh an", 10);
    expect(unaccented).toHaveLength(1);
    expect(unaccented[0].match).toBe("Trần Bình An");

    const accented = searchChaptersFallback(chapters, "kiếm khí", 10);
    expect(accented).toHaveLength(1);
    expect(accented[0].chapterIndex).toBe(2);

    expect(searchChaptersFallback(chapters, "kiểm khí", 10)).toHaveLength(0);
  });
});

describe("OPFS Vault, Worker Import fallback, AudioWorklet player & VieNeu voices", () => {
  it("sanitizes OPFS keys safely and reports support cleanly", () => {
    expect(typeof isOpfsSupported()).toBe("boolean");
    expect(sanitizeOpfsKey("novel::12/34?voice=ngoc")).toBe(
      "novel__12_34_voice_ngoc"
    );
    expect(sanitizeOpfsKey("   ")).toBe("item");
  });

  it("falls back to main-thread parser when Worker is unavailable", async () => {
    const sampleTxt = "Chương 1: Khởi đầu\nNội dung đoạn một.\nNội dung đoạn hai.";
    const file = new File([sampleTxt], "mau-truyen.txt", { type: "text/plain" });
    const parsed = await parseImportedFileInWorker(file);
    expect("chapters" in parsed).toBe(true);
    if ("chapters" in parsed) {
      expect(parsed.chapters).toHaveLength(1);
      expect(parsed.chapters[0].paragraphs).toHaveLength(2);
    }
  });

  it("exposes PcmStreamPlayer worklet status and VieNeu-TTS v3 Turbo voices", () => {
    const player = new PcmStreamPlayer();
    expect(player.isUsingWorklet()).toBe(false);
    expect(player.isActive()).toBe(false);
    const vieneuVoices = VIETNAMESE_NEURAL_VOICES.filter(
      (v) => v.engine === "vieneu"
    );
    expect(vieneuVoices.length).toBeGreaterThanOrEqual(2);
    expect(vieneuVoices.map((v) => v.vieneuVoice)).toContain("Ngoc");
    expect(vieneuVoices.map((v) => v.vieneuVoice)).toContain("Binh");
  });
});
