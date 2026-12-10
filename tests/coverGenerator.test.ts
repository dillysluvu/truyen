import { describe, expect, it } from "vitest";
import { COVER_PALETTES, buildGeneratedCoverSvg } from "@/lib/db/coverGenerator";

describe("coverGenerator", () => {
  it("generates a valid UTF-8 SVG data URL with title and author", () => {
    const { coverUrl, coverAccent } = buildGeneratedCoverSvg(
      "Phàm Nhân Tu Tiên",
      "Vong Ngữ",
      COVER_PALETTES[1].id
    );
    expect(coverUrl.startsWith("data:image/svg+xml;utf8,")).toBe(true);
    expect(coverAccent).toBe(COVER_PALETTES[1].accent);
    const decoded = decodeURIComponent(coverUrl.replace("data:image/svg+xml;utf8,", ""));
    expect(decoded).toContain("Phàm Nhân");
    expect(decoded).toContain("Vong Ngữ");
  });

  it("escapes XML special characters safely", () => {
    const { coverUrl } = buildGeneratedCoverSvg("A & B <C>", 'Tác giả "X"');
    const decoded = decodeURIComponent(coverUrl.replace("data:image/svg+xml;utf8,", ""));
    expect(decoded).toContain("&amp;");
    expect(decoded).toContain("&lt;C&gt;");
    expect(decoded).not.toContain("<C>");
  });
});
