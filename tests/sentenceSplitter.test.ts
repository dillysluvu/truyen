import { describe, expect, it } from "vitest";
import { splitVietnameseSentences } from "@/lib/tts/sentenceSplitter";

function extractWords(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

describe("splitVietnameseSentences", () => {
  it("returns an empty array for empty or whitespace-only paragraphs", () => {
    expect(splitVietnameseSentences([])).toEqual([]);
    expect(splitVietnameseSentences(["", "   ", "\n\t  "])).toEqual([]);
  });

  it("preserves Vietnamese diacritics and terminal punctuation (., ?, !, …)", () => {
    const paragraphs = [
      "Màn đêm buông xuống Đại Khư. Ngươi có nghe thấy tiếng gió hú không? Cẩn thận đấy! Bóng tối đang tràn về…",
    ];

    const result = splitVietnameseSentences(paragraphs);
    expect(result).toHaveLength(4);
    expect(result.map((s) => s.text)).toEqual([
      "Màn đêm buông xuống Đại Khư.",
      "Ngươi có nghe thấy tiếng gió hú không?",
      "Cẩn thận đấy!",
      "Bóng tối đang tràn về…",
    ]);
    expect(result.map((s) => s.globalIndex)).toEqual([0, 1, 2, 3]);
    expect(result.map((s) => s.paragraphIndex)).toEqual([0, 0, 0, 0]);
    expect(result.map((s) => s.sentenceIndex)).toEqual([0, 1, 2, 3]);
  });

  it("keeps closing quotes (”, \", ») attached to their sentence instead of splitting them away", () => {
    const paragraphs = [
      "Lão già khẽ cười: “Tần Mục, ngươi đã sẵn sàng chưa?” Cậu bé gật đầu! \"Ta không sợ bóng tối.\" Hắn thì thầm: «Rồi mọi chuyện sẽ sáng tỏ…» Mọi người lặng im.",
    ];

    const result = splitVietnameseSentences(paragraphs);

    expect(result.length).toBeGreaterThanOrEqual(4);
    // No sentence should start with an orphaned closing quote
    for (const sentence of result) {
      expect(sentence.text).not.toMatch(/^[”»]/);
      expect(sentence.text.trim()).not.toBe('"');
      expect(sentence.text.trim().length).toBeGreaterThan(1);
    }

    expect(result.some((s) => s.text.includes("chưa?”"))).toBe(true);
    expect(result.some((s) => s.text.includes('tối."'))).toBe(true);
    expect(result.some((s) => s.text.includes("tỏ…»"))).toBe(true);

    // Ensure every word is preserved in exact order
    const originalWords = extractWords(paragraphs[0]);
    const splitWords = result.flatMap((s) => extractWords(s.text));
    expect(splitWords).toEqual(originalWords);
  });

  it("does not split on decimal numbers (1.5, 3.14) or abbreviations (TP.HCM)", () => {
    const paragraphs = [
      "Tốc độ tu luyện tăng gấp 1.5 lần so với hôm qua tại TP.HCM. Đỉnh núi cao khoảng 3.14 dặm, khí linh nồng đậm gấp 2.5 lần bình thường!",
    ];

    const result = splitVietnameseSentences(paragraphs);
    expect(result).toHaveLength(2);
    expect(result[0].text).toContain("1.5");
    expect(result[0].text).toContain("TP.HCM.");
    expect(result[1].text).toContain("3.14");
    expect(result[1].text).toContain("2.5");
  });

  it("maps paragraphIndex, sentenceIndex, and globalIndex accurately across multiple paragraphs including blank ones", () => {
    const paragraphs = [
      "Đoạn một câu một. Đoạn một câu hai!",
      "   ",
      "Đoạn ba không có dấu chấm cuối",
      "Đoạn bốn câu một? Đoạn bốn câu hai… Đoạn bốn câu ba.",
    ];

    const result = splitVietnameseSentences(paragraphs);

    expect(result).toHaveLength(6);

    // Paragraph 0
    expect(result[0]).toMatchObject({
      globalIndex: 0,
      paragraphIndex: 0,
      sentenceIndex: 0,
      text: "Đoạn một câu một.",
    });
    expect(result[1]).toMatchObject({
      globalIndex: 1,
      paragraphIndex: 0,
      sentenceIndex: 1,
      text: "Đoạn một câu hai!",
    });

    // Paragraph 1 is blank and skipped; Paragraph 2 preserves index 2
    expect(result[2]).toMatchObject({
      globalIndex: 2,
      paragraphIndex: 2,
      sentenceIndex: 0,
      text: "Đoạn ba không có dấu chấm cuối",
    });

    // Paragraph 3 preserves index 3 and resets sentenceIndex to 0
    expect(result[3]).toMatchObject({
      globalIndex: 3,
      paragraphIndex: 3,
      sentenceIndex: 0,
      text: "Đoạn bốn câu một?",
    });
    expect(result[4]).toMatchObject({
      globalIndex: 4,
      paragraphIndex: 3,
      sentenceIndex: 1,
      text: "Đoạn bốn câu hai…",
    });
    expect(result[5]).toMatchObject({
      globalIndex: 5,
      paragraphIndex: 3,
      sentenceIndex: 2,
      text: "Đoạn bốn câu ba.",
    });
  });

  it("splits very long Vietnamese clauses into manageable chunks without dropping a single word", () => {
    const longClause =
      "Trong màn sương mù dày đặc phủ kín thung lũng phía tây, từng đợt gió lạnh thổi qua những rặng cổ thụ ngàn năm tuổi, mang theo mùi hương thảo mộc ngai ngái cùng tiếng suối chảy róc rách bên vách đá rêu phong; Tần Mục bước chậm rãi trên con đường mòn nhỏ hẹp, đôi mắt đen láy chăm chú quan sát từng dấu vết mờ nhạt còn sót lại trên mặt đất ẩm ướt, trong lòng không ngừng suy ngẫm về lời căn dặn kỳ lạ của bà Tư trước lúc hoàng hôn buông xuống, đồng thời siết chặt chuôi đao mổ heo lạnh buốt nơi thắt lưng để sẵn sàng ứng phó với mọi biến cố bất ngờ có thể ập đến trong bóng đêm sâu thẳm.";

    expect(longClause.length).toBeGreaterThan(450);

    const result = splitVietnameseSentences([longClause]);

    expect(result.length).toBeGreaterThan(1);
    for (const chunk of result) {
      expect(chunk.text.trim().length).toBeGreaterThan(0);
      expect(chunk.text.length).toBeLessThanOrEqual(360);
      expect(chunk.paragraphIndex).toBe(0);
    }

    // Indices are sequential
    expect(result.map((s) => s.sentenceIndex)).toEqual(
      result.map((_, idx) => idx),
    );
    expect(result.map((s) => s.globalIndex)).toEqual(
      result.map((_, idx) => idx),
    );

    // Zero words dropped or reordered
    const originalWords = extractWords(longClause);
    const reconstructedWords = result.flatMap((s) => extractWords(s.text));
    expect(reconstructedWords).toEqual(originalWords);
  });

  it("splits an extremely long punctuation-free Vietnamese run-on clause without dropping words", () => {
    const runOn = Array.from(
      { length: 70 },
      (_, i) => `linhkhí${i + 1}`,
    ).join(" ");

    const result = splitVietnameseSentences([runOn]);
    expect(result.length).toBeGreaterThan(1);

    const originalWords = extractWords(runOn);
    const reconstructedWords = result.flatMap((s) => extractWords(s.text));
    expect(reconstructedWords).toEqual(originalWords);
  });
});

import {
  groupSentencesForProTTS,
  groupSentencesForTTS,
  resolveReadingPosition,
  splitSwitchHeadChunk,
} from "@/lib/tts/sentenceSplitter";

describe("groupSentencesForTTS", () => {
  it("merges short neighbouring sentences within a paragraph but never across paragraphs", () => {
    const base = splitVietnameseSentences([
      "Hắn bước vào. Trời đã tối. Gió thổi mạnh.",
      "Một đoạn mới bắt đầu ở đây.",
    ]);
    const grouped = groupSentencesForTTS(base, 170);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].paragraphIndex).toBe(0);
    expect(grouped[0].text).toContain("Hắn bước vào.");
    expect(grouped[0].text).toContain("Gió thổi mạnh.");
    expect(grouped[1].paragraphIndex).toBe(1);
    expect(grouped.map((g) => g.globalIndex)).toEqual([0, 1]);
  });

  it("respects the max chunk length", () => {
    const long = Array.from({ length: 8 }, (_, i) => `Câu số ${i} khá dài để kiểm tra giới hạn.`).join(" ");
    const grouped = groupSentencesForTTS(splitVietnameseSentences([long]), 100);
    expect(grouped.length).toBeGreaterThan(1);
    for (const g of grouped) expect(g.text.length).toBeLessThanOrEqual(100);
  });

  it("caps the opening chunk at firstChunkMaxChars while letting subsequent chunks use maxChars", () => {
    const para = Array.from(
      { length: 10 },
      (_, i) => `Câu thứ ${i + 1} mô tả cảnh núi non trùng điệp trong màn sương mờ ảo.`
    ).join(" ");
    const grouped = groupSentencesForTTS(splitVietnameseSentences([para]), 260, 160);
    expect(grouped.length).toBeGreaterThanOrEqual(3);
    expect(grouped[0].text.length).toBeLessThanOrEqual(160);
    expect(grouped[1].text.length).toBeGreaterThan(160);
    expect(grouped[1].text.length).toBeLessThanOrEqual(260);
  });
});

describe("groupSentencesForProTTS", () => {
  it("merges consecutive paragraphs up to maxChars while keeping starting paragraphIndex", () => {
    const base = splitVietnameseSentences([
      "Đoạn một ngắn gọn.",
      "Đoạn hai tiếp nối mạch truyện.",
      "Đoạn ba khá dài để kiểm tra ngưỡng tách cụm mới khi vượt quá giới hạn ký tự.",
    ]);
    const grouped = groupSentencesForProTTS(base, 65);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].paragraphIndex).toBe(0);
    expect(grouped[0].text).toContain("\n");
    expect(grouped[1].paragraphIndex).toBe(2);
    expect(grouped.map((g) => g.globalIndex)).toEqual([0, 1]);
  });

  it("uses progressive chunking so the opening chunk stays short for fast first-audio startup", () => {
    const paragraphs = Array.from(
      { length: 12 },
      (_, i) =>
        `Đoạn thứ ${i + 1} kể về hành trình của Tần Mục vượt qua màn đêm dày đặc ở Đại Khư, lắng nghe tiếng gió hú vang vọng giữa núi rừng.`
    );
    const base = splitVietnameseSentences(paragraphs);
    const grouped = groupSentencesForProTTS(base, 780, 220);

    expect(grouped.length).toBeGreaterThanOrEqual(3);
    // First chunk is bounded by firstChunkMaxChars (220) for fast startup
    expect(grouped[0].text.length).toBeLessThanOrEqual(220);
    // Subsequent chunks utilize the larger maxChars budget (780)
    expect(grouped[1].text.length).toBeGreaterThan(220);
    expect(grouped[1].text.length).toBeLessThanOrEqual(780);

    // Every word is preserved in exact order
    const originalWords = paragraphs.flatMap((p) => extractWords(p));
    const groupedWords = grouped.flatMap((g) => extractWords(g.text));
    expect(groupedWords).toEqual(originalWords);
  });
});

describe("splitSwitchHeadChunk", () => {
  it("leaves chunks <= 160 chars untouched", () => {
    const chunks = groupSentencesForTTS(
      splitVietnameseSentences(["Gió đêm thổi nhẹ qua mái hiên."]),
      260,
      160
    );
    const res = splitSwitchHeadChunk(chunks, 0, 150, 160);
    expect(res.didSplit).toBe(false);
    expect(res.chunks).toBe(chunks);
    expect(res.headIndex).toBe(0);
  });

  it("splits a long mid-chapter chunk into a <=150-char opening head + tail and cleanly re-indexes globalIndex", () => {
    const paragraphs = [
      "Đoạn mở đầu ngắn gọn.",
      "Tần Mục bước chậm rãi qua cổng thôn Tàn Lão khi màn đêm vừa buông xuống. Ánh trăng bạc trải dài trên con đường đá cũ kỹ dẫn vào Đại Khư mênh mông, gió lạnh từng cơn thổi qua rặng cổ thụ nghe như tiếng thì thầm từ thời viễn cổ.",
      "Đoạn cuối tiếp theo.",
    ];
    const chunks = groupSentencesForTTS(
      splitVietnameseSentences(paragraphs),
      260,
      160
    );
    const longIdx = chunks.findIndex((c) => c.text.length > 160);
    expect(longIdx).toBeGreaterThan(0);

    const res = splitSwitchHeadChunk(chunks, longIdx, 150, 160);
    expect(res.didSplit).toBe(true);
    expect(res.headIndex).toBe(longIdx);
    expect(res.chunks).toHaveLength(chunks.length + 1);
    expect(res.chunks[longIdx].text.length).toBeLessThanOrEqual(150);
    expect(res.chunks[longIdx].text.endsWith(".")).toBe(true);
    expect(res.chunks[longIdx + 1].text.length).toBeGreaterThan(0);
    expect(res.chunks.map((c) => c.globalIndex)).toEqual(
      res.chunks.map((_, i) => i)
    );

    const originalWords = paragraphs.flatMap((p) => extractWords(p));
    const splitWords = res.chunks.flatMap((c) => extractWords(c.text));
    expect(splitWords).toEqual(originalWords);
  });

  it("preserves accurate endParagraphIndex, paragraphSpans, and intra-paragraph ratios across multi-paragraph and split chunks", () => {
    const paragraphs = [
      "Đoạn một mở màn trong màn đêm tĩnh lặng của thôn Tàn Lão.",
      "Đoạn hai dài hơn một chút để kiểm tra phân bổ thời lượng cuộn mượt theo độ dài ký tự thực tế.",
      "Đoạn ba kết thúc cụm đầu tiên.",
    ];
    const base = splitVietnameseSentences(paragraphs);
    const proChunks = groupSentencesForProTTS(base, 400, 400);

    expect(proChunks).toHaveLength(1);
    const merged = proChunks[0];
    expect(merged.paragraphIndex).toBe(0);
    expect(merged.endParagraphIndex).toBe(2);
    expect(merged.paragraphSpans).toHaveLength(3);
    expect(merged.paragraphSpans?.map((s) => s.paragraphIndex)).toEqual([0, 1, 2]);

    // Early playback resolves to paragraph 0, mid-playback to paragraph 1, end to paragraph 2
    const posStart = resolveReadingPosition(merged, 0.05);
    const posMid = resolveReadingPosition(merged, 0.55);
    const posEnd = resolveReadingPosition(merged, 0.95);
    expect(posStart.paragraphIndex).toBe(0);
    expect(posMid.paragraphIndex).toBe(1);
    expect(posMid.localFrac).toBeGreaterThan(0.1);
    expect(posMid.localFrac).toBeLessThan(0.95);
    expect(posEnd.paragraphIndex).toBe(2);
    expect(posEnd.localFrac).toBeGreaterThan(0.5);

    // Splitting a multi-paragraph chunk on voice switch splits paragraphSpans cleanly
    const splitRes = splitSwitchHeadChunk(proChunks, 0, 80, 100);
    expect(splitRes.didSplit).toBe(true);
    expect(splitRes.chunks).toHaveLength(2);
    expect(splitRes.chunks[0].paragraphIndex).toBe(0);
    expect(splitRes.chunks[0].endParagraphIndex).toBe(0);
    expect(splitRes.chunks[1].paragraphIndex).toBe(1);
    expect(splitRes.chunks[1].endParagraphIndex).toBe(2);

    // Single long paragraph split across multiple TTS chunks keeps monotonic start/end ratios 0 -> 1
    const longPara = Array.from(
      { length: 8 },
      (_, i) => `Câu số ${i + 1} mô tả bầu trời đêm đầy sao trên đỉnh núi Đại Khư.`
    ).join(" ");
    const ttsChunks = groupSentencesForTTS(splitVietnameseSentences([longPara]), 180, 140);
    expect(ttsChunks.length).toBeGreaterThanOrEqual(3);
    expect(ttsChunks[0].paragraphStartRatio).toBe(0);
    expect(ttsChunks[ttsChunks.length - 1].paragraphEndRatio).toBe(1);
    for (let i = 1; i < ttsChunks.length; i++) {
      expect(ttsChunks[i].paragraphIndex).toBe(0);
      expect(ttsChunks[i].endParagraphIndex).toBe(0);
      expect(ttsChunks[i].paragraphStartRatio!).toBeGreaterThanOrEqual(
        ttsChunks[i - 1].paragraphEndRatio!
      );
    }
  });
});

describe("splitVietnameseSentences with chapter image markers", () => {
  it("skips illustration markers while preserving paragraph indexes for TTS highlighting", () => {
    const result = splitVietnameseSentences([
      "[[img:art:oebps/images/mountain.png]]",
      "Đoạn một câu một.",
      "[[img:scene:oebps/images/scene-break.png]]",
      "Đoạn ba câu một. Đoạn ba câu hai.",
    ]);
    expect(result.map((s) => s.text)).toEqual([
      "Đoạn một câu một.",
      "Đoạn ba câu một.",
      "Đoạn ba câu hai.",
    ]);
    expect(result.map((s) => s.paragraphIndex)).toEqual([1, 3, 3]);
  });
});
