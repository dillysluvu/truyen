import { describe, expect, it } from "vitest";
import { normalizeVietnameseForTTS } from "@/lib/tts/textNormalizer";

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
});
