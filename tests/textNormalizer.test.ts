import { describe, expect, it } from "vitest";
import {
  buildEdgeSsml,
  escapeEdgeSsmlText,
  normalizeVietnameseForTTS,
  splitChunksByUtf8Bytes,
} from "@/lib/tts/textNormalizer";
import {
  DEFAULT_VOICE_ID,
  resolveSupportedVoiceId,
  VIETNAMESE_NEURAL_VOICES,
} from "@/types/novel";

describe("normalizeVietnameseForTTS", () => {
  it("converts Roman numerals in Vietnamese chapter/section headings", () => {
    expect(normalizeVietnameseForTTS("Chương IV: Đêm Đại Khư")).toBe(
      "Chương 4: Đêm Đại Khư"
    );
    expect(normalizeVietnameseForTTS("Quyển XII - Hồi IX")).toBe(
      "Quyển 12 - Hồi 9"
    );
  });

  it("cleans web-novel markdown/decorative noise and expands abbreviations", () => {
    const raw = "***【Thông báo】*** TP.HCM trời mưa lớn!!! Gió thổi...... v.v.";
    const out = normalizeVietnameseForTTS(raw);
    expect(out).not.toContain("***");
    expect(out).not.toContain("【");
    expect(out).toContain("Thành phố Hồ Chí Minh");
    expect(out).toContain("vân vân");
    expect(out).not.toContain("!!!");
  });

  it("preserves dialogue quotes and paragraph boundaries while stripping XML control chars", () => {
    const raw = '“Kiếm khí của ngươi\u0007 chưa đủ sắc.”\n\nHắn mỉm cười đáp: «Ta biết.»';
    const out = normalizeVietnameseForTTS(raw);
    expect(out).toBe('"Kiếm khí của ngươi chưa đủ sắc."\n\nHắn mỉm cười đáp: "Ta biết."');
  });
});

describe("Edge SSML XML escaping & builder", () => {
  it("escapes ONLY &, <, > in text nodes and preserves raw double quotes", () => {
    const escaped = escapeEdgeSsmlText('Hắn nói: "Tình & Nghĩa < 10 > 0"');
    expect(escaped).toBe('Hắn nói: "Tình &amp; Nghĩa &lt; 10 &gt; 0"');
    expect(escaped).not.toContain("&quot;");
  });

  it("builds valid Edge SSML with volume=+0%, inferred locale, and zero <lang> tags", () => {
    const ssml = buildEdgeSsml({
      text: 'Trần Bình An khẽ nói: "Đi thôi & đừng quay đầu!"',
      voice: "en-US-EmmaMultilingualNeural",
      rateProsody: "+10%",
      pitchProsody: "+0Hz",
    });
    expect(ssml).toContain('xml:lang="en-US"');
    expect(ssml).toContain('name="en-US-EmmaMultilingualNeural"');
    expect(ssml).toContain('volume="+0%"');
    expect(ssml).toContain('rate="+10%"');
    expect(ssml).toContain('pitch="+0Hz"');
    expect(ssml).toContain('"Đi thôi &amp; đừng quay đầu!"');
    expect(ssml).not.toContain("<lang");
  });
});

describe("splitChunksByUtf8Bytes (TikTok 300-byte upstream limit)", () => {
  it("keeps every chunk strictly <= 270 UTF-8 bytes even with dense Vietnamese diacritics", () => {
    const passage =
      'Đêm Đại Khư gió lạnh thấu xương, những ngọn đèn lồng trước cổng cổ trấn lung lay như sắp tắt. "Ngươi thực sự muốn bước vào hẻm núi phía trước sao?" lão nhân khẽ hỏi, ánh mắt sâu thẳm tựa giếng cổ nghìn năm. Trần Bình An không ngoái đầu lại, chỉ siết chặt thanh trường kiếm bọc vải thô trên lưng rồi cất bước tiến thẳng vào màn sương mù dày đặc phía trước, tiếng bước chân vang lên trầm ổn giữa màn đêm tĩnh mịch.';
    const chunks = splitChunksByUtf8Bytes(passage, 270);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(Buffer.byteLength(chunk, "utf8")).toBeLessThanOrEqual(270);
      expect(chunk.trim().length).toBeGreaterThan(0);
    }
    expect(chunks.join(" ")).toContain("Trần Bình An");
    expect(chunks.join(" ")).toContain("màn đêm tĩnh mịch.");
  });

  it("handles a single long token without exceeding maxBytes or splitting UTF-8 codepoints", () => {
    const dense = "Nghiệp".repeat(60); // multi-byte Vietnamese chars with no spaces
    const chunks = splitChunksByUtf8Bytes(dense, 120);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(Buffer.byteLength(chunk, "utf8")).toBeLessThanOrEqual(120);
    }
    expect(chunks.join("")).toBe(dense);
  });
});

describe("VIETNAMESE_NEURAL_VOICES roster & legacy mapping", () => {
  it("exposes 6 curated voices (3 female, 3 male) with tiktok-huong as default", () => {
    expect(DEFAULT_VOICE_ID).toBe("tiktok-huong");
    expect(VIETNAMESE_NEURAL_VOICES).toHaveLength(6);
    expect(
      VIETNAMESE_NEURAL_VOICES.filter((v) => v.gender === "female")
    ).toHaveLength(3);
    expect(
      VIETNAMESE_NEURAL_VOICES.filter((v) => v.gender === "male")
    ).toHaveLength(3);
  });

  it("maps legacy voice IDs cleanly to gender-matched curated voices", () => {
    expect(resolveSupportedVoiceId("vi-VN-HoaiMyNeural")).toBe("tiktok-huong");
    expect(resolveSupportedVoiceId("vi-VN-NamMinhNeural")).toBe("tiktok-bv075");
    expect(resolveSupportedVoiceId("pro-nu-bac-am")).toBe("tiktok-huong");
    expect(resolveSupportedVoiceId("pro-nam-bac-diem")).toBe("tiktok-bv560");
    expect(resolveSupportedVoiceId("en-US-EmmaMultilingualNeural")).toBe(
      "edge-emma"
    );
  });
});
