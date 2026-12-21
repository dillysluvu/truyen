import { describe, expect, it } from "vitest";
import {
  makeChapterImageMarker,
  parseChapterImageMarker,
  resolveChapterOpening,
} from "@/lib/reading/chapterImages";

describe("chapterImages opening markers", () => {
  it("round-trips head layout metadata without changing plain markers", () => {
    expect(makeChapterImageMarker("art", "oebps/mountain.png")).toBe(
      "[[img:art:oebps/mountain.png]]"
    );
    const marker = parseChapterImageMarker(
      makeChapterImageMarker("art", "oebps/bamboo.png", "", "left")
    );
    expect(marker).toMatchObject({
      role: "art",
      key: "oebps/bamboo.png",
      layout: "left",
    });
  });

  it("groups leading art/flourish and keeps scene/ending markers in the body", () => {
    const opening = resolveChapterOpening([
      "[[img:art~right:oebps/sword.png]]",
      "[[img:flourish~right:oebps/title-flourish.png]]",
      "Nếu chưa từng tới phố Phúc Lộc...",
      "[[img:scene:oebps/scene-break.png]]",
      "[[img:ending:oebps/ending.png]]",
    ]);
    expect(opening.count).toBe(2);
    expect(opening.layout).toBe("right");
    expect(opening.art?.key).toBe("oebps/sword.png");
    expect(opening.flourish?.key).toBe("oebps/title-flourish.png");
  });

  it("infers low layout when a plain flourish precedes art", () => {
    const opening = resolveChapterOpening([
      "[[img:flourish:oebps/title-flourish.png]]",
      "[[img:art:oebps/pilgrim.png]]",
      "Tống Tập Tân...",
    ]);
    expect(opening.layout).toBe("low");
    expect(opening.count).toBe(2);
  });
});
