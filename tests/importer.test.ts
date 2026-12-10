import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  parseEpubBuffer,
  parseTxtToChapters,
  stripSpamLines,
} from "@/lib/db/importer";

async function buildSampleEpubArrayBuffer(): Promise<ArrayBuffer> {
  const zip = new JSZip();

  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });

  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );

  // Deliberately order spine (z-first -> a-second -> m-third) differently from alphabetical filenames
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:truyen-am-test-001</dc:identifier>
    <dc:title>Kiếm Đạo Độc Tôn</dc:title>
    <dc:creator>Kiếm Du Thái Hư</dc:creator>
    <dc:description>Hành trình luyện kiếm giữa biển mây vô tận.</dc:description>
    <dc:language>vi</dc:language>
  </metadata>
  <manifest>
    <item id="ch_first" href="z-first.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch_second" href="a-second.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch_third" href="m-third.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch_first"/>
    <itemref idref="ch_second"/>
    <itemref idref="ch_third"/>
  </spine>
</package>`,
  );

  zip.file(
    "OEBPS/z-first.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi">
  <head><title>Chương 1: Khởi Nguyên Kiếm Tâm</title></head>
  <body>
    <h1>Chương 1: Khởi Nguyên Kiếm Tâm</h1>
    <p>Sương sớm giăng kín đỉnh Thanh Vân, tiếng chuông sớm ngân vang giữa biển mây.</p>
    <p>Diệp Trần nắm chặt thanh thiết kiếm &amp; lặng lẽ nhìn về chân trời đông.</p>
    <p>Đọc truyện miễn phí tại https://truyenfull.vn mỗi ngày!</p>
  </body>
</html>`,
  );

  zip.file(
    "OEBPS/a-second.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi">
  <head><title>Chương 2: Luyện Khí Tầng Ba</title></head>
  <body>
    <h1>Chương 2: Luyện Khí Tầng Ba</h1>
    <p>Một luồng chân khí ấm áp xoay tròn trong đan điền rồi bùng nổ nhẹ nhàng.</p>
    <p>&quot;Cuối cùng cũng đột phá rồi!&quot; Thiếu niên mỉm cười rạng rỡ.</p>
  </body>
</html>`,
  );

  zip.file(
    "OEBPS/m-third.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi">
  <head><title>Chương 3: Xuất Sơn Hành Hiệp</title></head>
  <body>
    <h1>Chương 3: Xuất Sơn Hành Hiệp</h1>
    <p>Con đường phía trước còn dài, nhưng kiếm ý trong tim hắn chưa từng dao động.</p>
  </body>
</html>`,
  );

  return zip.generateAsync({ type: "arraybuffer" });
}

describe("stripSpamLines", () => {
  it("removes common Vietnamese web-novel ads and URLs while preserving story paragraphs", () => {
    const input = [
      "Mặt trời vừa khuất sau dãy núi tím thẫm.",
      "Đọc truyện tại https://truyenfull.vn để cập nhật nhanh nhất!",
      "Nguồn: metruyenchu.com",
      "“Đi thôi, trời sắp tối rồi.” — Hắn khẽ nói.",
      "Truyện được đăng tải tại tangthuvien.vn",
      "Bạn đang đọc truyện tại sstruyen.com",
      "Cả hai lặng lẽ rẽ vào con hẻm nhỏ ven sông.",
    ];

    const { cleaned, removedCount } = stripSpamLines(input);

    expect(removedCount).toBe(4);
    expect(cleaned).toEqual([
      "Mặt trời vừa khuất sau dãy núi tím thẫm.",
      "“Đi thôi, trời sắp tối rồi.” — Hắn khẽ nói.",
      "Cả hai lặng lẽ rẽ vào con hẻm nhỏ ven sông.",
    ]);
  });

  it("leaves clean literary text completely untouched", () => {
    const input = [
      "Ánh trăng rọi qua khung cửa gỗ cũ kỹ.",
      "Tiếng tiêu ai oán vọng lại từ phía bến đò.",
    ];

    const { cleaned, removedCount } = stripSpamLines(input);
    expect(removedCount).toBe(0);
    expect(cleaned).toEqual(input);
  });
});

describe("parseTxtToChapters", () => {
  it("detects Chương X, Hồi X, and Quyển X - Chương Y headings and strips spam ads", () => {
    const rawText = [
      "Chương 1: Tàn Lão Thôn",
      "Trời vừa sẩm tối, Tần Mục ôm bình sữa chạy dọc bờ sông.",
      "Đọc truyện tại https://truyenfull.vn - Chúc bạn đọc truyện vui vẻ!",
      "Bà Tư đứng trước cổng làng vẫy tay gọi lớn.",
      "",
      "Hồi 2: Bóng Đêm Đại Khư",
      "Những pho tượng đá ven làng bắt đầu tỏa ra ánh sáng mờ ảo.",
      "Nguồn: metruyenchu.com",
      "Không ai dám bước ra khỏi ranh giới ánh sáng khi màn đêm buông xuống.",
      "",
      "Quyển 1 - Chương 3: Khai Mạch",
      "Câm điếc đặt búa sắt xuống, nhìn thiếu niên đầy kỳ vọng.",
      "Ngọn lửa trong lò rèn bùng lên rực rỡ.",
    ].join("\n");

    const result = parseTxtToChapters(rawText, "Mục Thần Ký");

    expect(result.sourceType).toBe("txt");
    expect(result.chapters).toHaveLength(3);
    expect(result.removedSpamLines).toBeGreaterThanOrEqual(2);

    expect(result.chapters[0].index).toBe(1);
    expect(result.chapters[0].title).toContain("Chương 1");
    expect(result.chapters[0].paragraphs).toEqual([
      "Trời vừa sẩm tối, Tần Mục ôm bình sữa chạy dọc bờ sông.",
      "Bà Tư đứng trước cổng làng vẫy tay gọi lớn.",
    ]);
    expect(result.chapters[0].wordCount).toBeGreaterThan(10);

    expect(result.chapters[1].index).toBe(2);
    expect(result.chapters[1].title).toContain("Hồi 2");
    expect(result.chapters[1].paragraphs).toHaveLength(2);

    expect(result.chapters[2].index).toBe(3);
    expect(result.chapters[2].title).toContain("Quyển 1");
    expect(result.chapters[2].paragraphs).toHaveLength(2);
  });

  it("falls back to a single chapter when no chapter headings exist", () => {
    const rawText = [
      "Gió thu thổi nhẹ qua hàng liễu bên hồ.",
      "",
      "Nàng lặng lẽ khép cuốn sổ tay lại, ánh mắt nhìn xa xăm.",
      "Đọc thêm tại https://truyenyy.vip",
    ].join("\n");

    const result = parseTxtToChapters(rawText, "Đoản Văn Mùa Thu");

    expect(result.sourceType).toBe("txt");
    expect(result.suggestedTitle).toContain("Đoản Văn Mùa Thu");
    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0].index).toBe(1);
    expect(result.chapters[0].paragraphs).toEqual([
      "Gió thu thổi nhẹ qua hàng liễu bên hồ.",
      "Nàng lặng lẽ khép cuốn sổ tay lại, ánh mắt nhìn xa xăm.",
    ]);
    expect(result.chapters[0].wordCount).toBeGreaterThan(10);
    expect(result.removedSpamLines).toBeGreaterThanOrEqual(1);
  });
});

describe("parseEpubBuffer", () => {
  it("extracts OPF metadata and chapters in exact spine order from a real EPUB ZIP", async () => {
    const epubBuffer = await buildSampleEpubArrayBuffer();
    const result = await parseEpubBuffer(epubBuffer, "fallback-book.epub");

    expect(result.sourceType).toBe("epub");
    expect(result.suggestedTitle).toBe("Kiếm Đạo Độc Tôn");
    expect(result.suggestedAuthor).toBe("Kiếm Du Thái Hư");
    expect(result.chapters).toHaveLength(3);

    // Must follow spine order (z-first -> a-second -> m-third), NOT alphabetical filename order
    expect(result.chapters[0].index).toBe(1);
    expect(result.chapters[0].title).toContain("Khởi Nguyên Kiếm Tâm");
    expect(result.chapters[0].paragraphs.join(" ")).toContain("Thanh Vân");
    expect(result.chapters[0].paragraphs.join(" ")).toContain("&");
    expect(result.chapters[0].paragraphs.join(" ")).not.toContain(
      "truyenfull.vn",
    );

    expect(result.chapters[1].index).toBe(2);
    expect(result.chapters[1].title).toContain("Luyện Khí Tầng Ba");
    expect(result.chapters[1].paragraphs.join(" ")).toContain("đột phá");

    expect(result.chapters[2].index).toBe(3);
    expect(result.chapters[2].title).toContain("Xuất Sơn Hành Hiệp");
    expect(result.chapters[2].paragraphs.join(" ")).toContain("kiếm ý");

    for (const ch of result.chapters) {
      expect(ch.paragraphs.length).toBeGreaterThan(0);
      expect(ch.wordCount).toBeGreaterThan(5);
      // No raw HTML tags leaked into paragraphs
      for (const p of ch.paragraphs) {
        expect(p).not.toMatch(/<\/?(?:p|h1|div|span|html|body)[^>]*>/i);
      }
    }
  });

  it("extracts embedded cover image from EPUB 3 properties=\"cover-image\"", async () => {
    const zip = new JSZip();
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file(
      "META-INF/container.xml",
      `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
    );
    zip.file(
      "OEBPS/content.opf",
      `<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Bìa EPUB 3</dc:title></metadata>
        <manifest>
          <item id="cover-img" href="images/bia.png" media-type="image/png" properties="cover-image"/>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="ch1"/></spine>
      </package>`
    );
    zip.file("OEBPS/images/bia.png", tinyPngBase64, { base64: true });
    zip.file(
      "OEBPS/ch1.xhtml",
      `<html><body><h1>Chương 1</h1><p>Một đoạn truyện mẫu đủ dài để hệ thống nhận diện thành chương truyện tiếng Việt hoàn chỉnh.</p></body></html>`
    );

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const result = await parseEpubBuffer(buf, "bia3.epub");

    expect(result.suggestedCoverUrl).toBe(`data:image/png;base64,${tinyPngBase64}`);
    expect(result.chapters).toHaveLength(1);
  });

  it("extracts embedded cover image from EPUB 2 <meta name=\"cover\" content=\"...\" />", async () => {
    const zip = new JSZip();
    const fakeJpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file(
      "META-INF/container.xml",
      `<container version="1.0"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
    );
    zip.file(
      "content.opf",
      `<package version="2.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Bìa EPUB 2</dc:title>
          <meta name="cover" content="my-cover-id"/>
        </metadata>
        <manifest>
          <item id="my-cover-id" href="Images/cover.jpg" media-type="image/jpeg"/>
          <item id="c1" href="Text/c1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="c1"/></spine>
      </package>`
    );
    zip.file("Images/cover.jpg", fakeJpgBytes);
    zip.file(
      "Text/c1.xhtml",
      `<html><body><h1>Chương 1</h1><p>Gió đêm thổi qua những tán trúc xanh rì phía sau đạo quán cũ kỹ trên đỉnh núi cao.</p></body></html>`
    );

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const result = await parseEpubBuffer(buf, "bia2.epub");

    expect(result.suggestedCoverUrl).toBeDefined();
    expect(result.suggestedCoverUrl?.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(result.chapters).toHaveLength(1);
  });
});
