import { describe, expect, it } from "vitest";
import {
  buildEdgeSsml,
  escapeEdgeSsmlText,
  normalizeVietnameseForTTS,
  prepareTextForTikTok,
  splitChunksByUtf8Bytes,
  truncateAtWordBoundary,
} from "@/lib/tts/textNormalizer";
import { foldVietnameseForSearch } from "@/lib/tts/voicePreferences";
import {
  DEFAULT_VOICE_ID,
  READER_THEMES,
  resolveSupportedThemeId,
  resolveSupportedVoiceId,
  THEME_ORDER,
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

  it("lowercases ALL-CAPS Vietnamese words so TTS does not spell them letter-by-letter (LONG -> long)", () => {
    expect(normalizeVietnameseForTTS("LONG")).toBe("long");

    const raw =
      "THANH LONG XUẤT THẾ! Khách VIP và NPC đều kinh ngạc, KHÔNG thể tin! Chương IV: Hán-Việt.";
    const out = normalizeVietnameseForTTS(raw);
    expect(out).toContain("thanh long xuất thế!");
    expect(out).toContain("không thể tin!");
    expect(out).toContain("Chương 4: Hán-Việt");
    expect(out).toContain("VIP");
    expect(out).toContain("NPC");
  });

  it("lowercases Roman-looking Vietnamese syllables inside ALL-CAPS phrases (PHẠM VI, CHIA LI)", () => {
    const out = normalizeVietnameseForTTS("PHẠM VI công kích, CHIA LI sinh tử");
    expect(out).toContain("phạm vi");
    expect(out).toContain("chia li");
  });

  it("fixes sticky-Shift mixed-case Vietnamese words while preserving brand names", () => {
    const out = normalizeVietnameseForTTS(
      "TRong phòng, TrOng mắt, tRONG lòng, KHông thể, NGười ấy dùng iPhone và YouTube xem ChatGPT."
    );
    expect(out).toContain("trong phòng");
    expect(out).toContain("trong mắt");
    expect(out).toContain("trong lòng");
    expect(out).toContain("không thể");
    expect(out).toContain("người ấy");
    expect(out).toContain("iPhone");
    expect(out).toContain("YouTube");
    expect(out).toContain("ChatGPT");
  });

  it("replaces Cyrillic homoglyphs so words are not split or spelled out", () => {
    // Cyrillic 'о' (\u043E), 'р' (\u0440 -> p), and 'с' (\u0441 -> c) inside Vietnamese words
    const out = normalizeVietnameseForTTS("tr\u043Eng \u0440hòng và \u0441á\u0441");
    expect(out).toBe("trong phòng và các");
  });

  it("cleans single markdown wrappers, double dots, glued punctuation, slashes, and single quotes", () => {
    const out = normalizeVietnameseForTTS(
      "*trong* căn phòng _tối_, trong..nhưng có ánh sáng.Hắn nói,mà 'trong/ngoài' đều yên tĩnh."
    );
    expect(out).toContain("trong căn phòng tối");
    expect(out).toContain("trong… nhưng");
    expect(out).toContain("sáng. Hắn");
    expect(out).toContain("nói, mà");
    expect(out).toContain('"trong, ngoài"');
  });

  it("strips zero-width/invisible chars and normalizes compatibility forms before spelling words", () => {
    const raw = "L\u200BONG và ＴＨＡＮＨ\u00AD\uFEFF LONG, Không\u00A0thể tin!";
    const out = normalizeVietnameseForTTS(raw);
    expect(out).toContain("long");
    expect(out).toContain("thanh long");
    expect(out).toContain("Không thể tin!");
    expect(out).not.toContain("\u200B");
    expect(out).not.toContain("\u00AD");
  });

  it("respects Unicode word boundaries so 3mắt or 10hôm are not mangled while 10km/5m expand", () => {
    const out = normalizeVietnameseForTTS(
      "Quái vật 3mắt đợi 10hôm rồi đi 10km, nhảy cao 5m cùng TS. Nam và BS. An."
    );
    expect(out).toContain("3mắt");
    expect(out).toContain("10hôm");
    expect(out).toContain("10 ki-lô-mét");
    expect(out).toContain("5 mét");
    expect(out).toContain("Tiến sĩ Nam");
    expect(out).toContain("Bác sĩ An");
  });

  it("expands numeric ranges and strips Vietnamese thousands dots while preserving decimals", () => {
    const out = normalizeVietnameseForTTS(
      "Khoảng 3-5 ngày cần 100.000 đồng, tỷ lệ 1.5 lần."
    );
    expect(out).toContain("3 đến 5 ngày");
    expect(out).toContain("100000 đồng");
    expect(out).toContain("1.5 lần");
  });

  it("expands dates, times, percentages, units, and cultivation Roman numerals", () => {
    const raw =
      "Tầng IV lúc 14h30 ngày 12/05/2026: nội lực tăng 25%, chạy 10km & nặng 60kg.";
    const out = normalizeVietnameseForTTS(raw);
    expect(out).toContain("Tầng 4");
    expect(out).toContain("14 giờ 30");
    expect(out).toContain("ngày 12 tháng 05 năm 2026");
    expect(out).not.toContain("ngày ngày");
    expect(out).toContain("25 phần trăm");
    expect(out).toContain("10 ki-lô-mét");
    expect(out).toContain("60 ki-lô-gam");
    expect(out).toContain("và");
  });

  it("normalizes CJK/full-width punctuation and strips zero-width characters", () => {
    const raw = "Cảnh\u200B giới（Sơ kỳ），công lực：100%！";
    const out = normalizeVietnameseForTTS(raw);
    expect(out).not.toContain("\u200B");
    expect(out).toContain("Cảnh giới");
    expect(out).toContain("100 phần trăm");
  });
});

describe("prepareTextForTikTok & truncateAtWordBoundary", () => {
  it("lowercases Vietnamese prose, removes quotes and ellipses, and preserves acronyms", () => {
    const normalized = normalizeVietnameseForTTS(
      '"Trong phòng, khách VIP đang chờ... ngoài hành lang!"'
    );
    const out = prepareTextForTikTok(normalized);
    expect(out).not.toContain('"');
    expect(out).not.toContain("…");
    expect(out).toContain("trong phòng");
    expect(out).toContain("VIP");
    expect(out).toContain("đang chờ, ngoài hành lang!");
  });

  it("truncates strictly at sentence or whitespace boundary without cutting words in half", () => {
    const text = "Trong căn phòng tối tăm, ánh đèn dầu hắt lên bức tường cũ kỹ.";
    const cut = truncateAtWordBoundary(text, 30);
    expect(cut.length).toBeLessThanOrEqual(30);
    expect(cut).toBe("Trong căn phòng tối tăm, ánh");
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
  it("exposes 25 curated voices (13 female, 12 male) with tiktok-huong as default", () => {
    expect(DEFAULT_VOICE_ID).toBe("tiktok-huong");
    expect(VIETNAMESE_NEURAL_VOICES).toHaveLength(25);
    expect(
      VIETNAMESE_NEURAL_VOICES.filter((v) => v.gender === "female")
    ).toHaveLength(13);
    expect(
      VIETNAMESE_NEURAL_VOICES.filter((v) => v.gender === "male")
    ).toHaveLength(12);
    expect(VIETNAMESE_NEURAL_VOICES.map((v) => v.id)).toEqual(
      expect.arrayContaining([
        "tiktok-bv074",
        "edge-ava",
        "edge-brian",
        "gemini-sulafat",
        "gemini-charon",
        "gcloud-chirp3-kore",
        "gcloud-chirp3-charon",
        "fpt-banmai",
        "fpt-leminh",
        "elevenlabs-rachel",
        "elevenlabs-adam",
      ])
    );
  });

  it("maps legacy voice IDs cleanly to gender-matched curated voices", () => {
    expect(resolveSupportedVoiceId("vi-VN-HoaiMyNeural")).toBe("tiktok-huong");
    expect(resolveSupportedVoiceId("vi-VN-NamMinhNeural")).toBe("tiktok-bv075");
    expect(resolveSupportedVoiceId("BV074_streaming")).toBe("tiktok-bv074");
    expect(resolveSupportedVoiceId("pro-nu-bac-am")).toBe("tiktok-huong");
    expect(resolveSupportedVoiceId("pro-nam-bac-diem")).toBe("tiktok-bv560");
    expect(resolveSupportedVoiceId("en-US-EmmaMultilingualNeural")).toBe(
      "edge-emma"
    );
    expect(resolveSupportedVoiceId("en-US-AvaMultilingualNeural")).toBe(
      "edge-ava"
    );
    expect(resolveSupportedVoiceId("en-US-BrianMultilingualNeural")).toBe(
      "edge-brian"
    );
  });
});

describe("READER_THEMES & voicePreferences helpers", () => {
  it("exposes 11 curated themes including Solarized Osaka Dark/Light and extra eye-care palettes", () => {
    expect(THEME_ORDER).toHaveLength(11);
    expect(Object.keys(READER_THEMES)).toHaveLength(11);
    expect(THEME_ORDER).toEqual(
      expect.arrayContaining([
        "solarized-osaka-dark",
        "solarized-osaka-light",
        "everforest-dark",
        "nord",
        "catppuccin-mocha",
        "rose-pine-dawn",
      ])
    );
    expect(READER_THEMES["solarized-osaka-dark"].isDark).toBe(true);
    expect(READER_THEMES["solarized-osaka-light"].isDark).toBe(false);
    expect(resolveSupportedThemeId("solarized-osaka-dark")).toBe(
      "solarized-osaka-dark"
    );
    expect(resolveSupportedThemeId("unknown-theme")).toBe("soft-dark");
  });

  it("folds Vietnamese diacritics accurately for voice search", () => {
    expect(foldVietnameseForSearch("Nữ Bắc · Trầm Ấm")).toBe("nu bac tram am");
    expect(foldVietnameseForSearch("Đô thị · Cổ đại")).toBe("do thi co dai");
  });
});
