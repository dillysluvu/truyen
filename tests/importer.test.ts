import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { SEED_CHAPTERS } from "@/data/seedNovels";
import {
  parseEpubBuffer,
  parseImportedFile,
  parseTxtToChapters,
  stripDuplicateChapterTitle,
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
    <p>Con đường phía trước còn dài, nhưng kiếm ý trong tim hắn chưa từng dao động dù chỉ một phân.</p>
    <p>Diệp Trần ngoái nhìn đỉnh Thanh Vân chìm trong biển mây trắng xóa rồi sải bước xuống núi.</p>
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

  it("strips duplicate subtitle line immediately following a TXT chapter heading", () => {
    const rawText = [
      "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
      "Trời Tối Đừng Đi Ra Ngoài",
      "Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm.",
    ].join("\n");

    const result = parseTxtToChapters(rawText, "Mục Thần Ký");
    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0].title).toBe("Chương 1: Trời Tối Đừng Đi Ra Ngoài");
    expect(result.chapters[0].paragraphs).toEqual([
      "Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm.",
    ]);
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
    expect(result.chapters[0].paragraphs[0]).not.toContain("Chương 1");
    expect(result.chapters[0].paragraphs.join(" ")).toContain("Thanh Vân");
    expect(result.chapters[0].paragraphs.join(" ")).toContain("&");
    expect(result.chapters[0].paragraphs.join(" ")).not.toContain(
      "truyenfull.vn",
    );

    expect(result.chapters[1].index).toBe(2);
    expect(result.chapters[1].title).toContain("Luyện Khí Tầng Ba");
    expect(result.chapters[1].paragraphs[0]).not.toContain("Chương 2");
    expect(result.chapters[1].paragraphs.join(" ")).toContain("đột phá");

    expect(result.chapters[2].index).toBe(3);
    expect(result.chapters[2].title).toContain("Xuất Sơn Hành Hiệp");
    expect(result.chapters[2].paragraphs[0]).not.toContain("Chương 3");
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
      `<html><body><h1>Chương 1</h1><p>Một đoạn truyện mẫu đủ dài để hệ thống nhận diện thành chương truyện tiếng Việt hoàn chỉnh, mở đầu cho hành trình tu luyện gian nan giữa núi rừng cổ xưa.</p></body></html>`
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
      `<html><body><h1>Chương 1</h1><p>Gió đêm thổi qua những tán trúc xanh rì phía sau đạo quán cũ kỹ trên đỉnh núi cao, mang theo hơi sương lạnh buốt thấm vào lớp áo vải thô.</p></body></html>`
    );

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const result = await parseEpubBuffer(buf, "bia2.epub");

    expect(result.suggestedCoverUrl).toBeDefined();
    expect(result.suggestedCoverUrl?.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0].paragraphs[0]).toMatch(/^Gió đêm/);
  });

  it("excludes cover, NAV/TOC, copyright/info, intro, volume divider, and credits, keeping only real chapters cleanly numbered with zero duplicate titles", async () => {
    const zip = new JSZip();
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file(
      "META-INF/container.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
    );

    zip.file(
      "OEBPS/content.opf",
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:muc-than-ky-fixture</dc:identifier>
    <dc:title>Mục Thần Ký</dc:title>
    <dc:creator>Trạch Trư</dc:creator>
    <dc:language>vi</dc:language>
  </metadata>
  <manifest>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="toc-page" href="toc.xhtml" media-type="application/xhtml+xml"/>
    <item id="p01" href="part0001.xhtml" media-type="application/xhtml+xml"/>
    <item id="p02" href="part0002.xhtml" media-type="application/xhtml+xml"/>
    <item id="p03" href="part0003.xhtml" media-type="application/xhtml+xml"/>
    <item id="p04" href="part0004.xhtml" media-type="application/xhtml+xml"/>
    <item id="p05" href="part0005.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch01" href="part0006.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch02" href="part0007.xhtml" media-type="application/xhtml+xml"/>
    <item id="end-page" href="the-end.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="cover-page"/>
    <itemref idref="nav"/>
    <itemref idref="toc-page"/>
    <itemref idref="p01"/>
    <itemref idref="p02"/>
    <itemref idref="p03"/>
    <itemref idref="p04"/>
    <itemref idref="p05"/>
    <itemref idref="ch01"/>
    <itemref idref="ch02"/>
    <itemref idref="end-page"/>
  </spine>
  <guide>
    <reference type="cover" title="Bìa" href="cover.xhtml"/>
    <reference type="toc" title="Mục lục" href="toc.xhtml"/>
    <reference type="copyright-page" title="Bản quyền" href="part0001.xhtml"/>
  </guide>
</package>`
    );

    zip.file("OEBPS/images/cover.png", tinyPngBase64, { base64: true });

    // 1. Cover XHTML
    zip.file(
      "OEBPS/cover.xhtml",
      `<html><body><img src="images/cover.png" alt="Mục Thần Ký"/><p>Mục Thần Ký - Trạch Trư</p></body></html>`
    );

    // 2. EPUB 3 NAV document
    zip.file(
      "OEBPS/nav.xhtml",
      `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>
  <nav epub:type="toc">
    <h1>Mục lục</h1>
    <ol>
      <li><a href="part0006.xhtml">Chương 1: Trời Tối Đừng Đi Ra Ngoài</a></li>
      <li><a href="part0007.xhtml">Chương 2: Tàn Lão Thôn và chín vị sư phụ</a></li>
    </ol>
  </nav>
</body>
</html>`
    );

    // 3. Legacy HTML TOC page
    zip.file(
      "OEBPS/toc.xhtml",
      `<html><body>
        <h1>Mục lục</h1>
        <p><a href="part0006.xhtml">Chương 1: Trời Tối Đừng Đi Ra Ngoài</a></p>
        <p><a href="part0007.xhtml">Chương 2: Tàn Lão Thôn và chín vị sư phụ</a></p>
      </body></html>`
    );

    // 4. Copyright page referenced in <guide>
    zip.file(
      "OEBPS/part0001.xhtml",
      `<html><body>
        <h1>Bản quyền</h1>
        <p>Tác phẩm Mục Thần Ký thuộc bản quyền của tác giả Trạch Trư. Bản ebook này được biên soạn phi thương mại dành cho mục đích đọc cá nhân, vui lòng ủng hộ tác giả bản gốc.</p>
      </body></html>`
    );

    // 5. Generic filename TOC page (no nav property, no guide ref, high link density)
    zip.file(
      "OEBPS/part0002.xhtml",
      `<html><body>
        <h2>Mục Thần Ký</h2>
        <ul>
          <li><a href="part0006.xhtml">Chương 1: Trời Tối Đừng Đi Ra Ngoài</a></li>
          <li><a href="part0007.xhtml">Chương 2: Tàn Lão Thôn và chín vị sư phụ</a></li>
          <li><a href="part0008.xhtml">Chương 3: Lần Đầu Vượt Sông Dũng Giang</a></li>
          <li><a href="part0009.xhtml">Chương 4: Linh Thai Bích Lũy</a></li>
        </ul>
      </body></html>`
    );

    // 6. Metadata / Info page (generic filename)
    zip.file(
      "OEBPS/part0003.xhtml",
      `<html><body>
        <h1>Mục Thần Ký</h1>
        <p>Tác giả: Trạch Trư</p>
        <p>Thể loại: Huyền Huyễn, Đông Phương, Tiên Hiệp</p>
        <p>Nguồn: metruyenchu.com</p>
        <p>Ebook: Kho Truyện Chữ Online</p>
        <p>Convert: Độc Cô Cầu Bại</p>
        <p>Dịch giả: Nhóm Dịch Đại Khư</p>
        <p>Trạng thái: Hoàn thành 1842 chương</p>
      </body></html>`
    );

    // 7. Giới thiệu / Văn án page (generic filename)
    zip.file(
      "OEBPS/part0004.xhtml",
      `<html><body>
        <h1>Giới thiệu truyện</h1>
        <p>Trời tối ở Đại Khư, tuyệt đối đừng bước chân ra ngoài! Thiếu niên Tần Mục lớn lên giữa Tàn Lão Thôn cùng chín vị trưởng bối kỳ bí, từng bước mở ra con đường nghịch thiên từ thân xác Phàm Thể bình thường nhất trong thiên hạ.</p>
      </body></html>`
    );

    // 8. Standalone Volume divider page
    zip.file(
      "OEBPS/part0005.xhtml",
      `<html><body>
        <h1>Quyển 1: Tàn Lão Thôn</h1>
        <p>Khởi đầu của một truyền thuyết giữa vùng đất bị thần linh ruồng bỏ.</p>
      </body></html>`
    );

    // 9. Real Chapter 1 (heading repeated in <h1> AND in first <p>)
    zip.file(
      "OEBPS/part0006.xhtml",
      `<html><head><title>Mục Thần Ký</title></head><body>
        <h1>Chương 1: Trời Tối Đừng Đi Ra Ngoài</h1>
        <p>Chương 1: Trời Tối Đừng Đi Ra Ngoài</p>
        <p>Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm. Khi vầng thái dương đỏ sẫm như khối đồng nung vừa khuất hẳn sau dãy núi đá lởm chởm phía tây, từng dải sương xám lập tức trườn lên.</p>
        <p>Trong Tàn Lão Thôn nằm lọt thỏm giữa vòng thung lũng, ánh lửa xanh biếc từ bốn pho tượng đá cổ xưa bắt đầu bập bùng tỏa sáng.</p>
      </body></html>`
    );

    // 10. Real Chapter 2 (split 2-line chapter header in body)
    zip.file(
      "OEBPS/part0007.xhtml",
      `<html><head><title>Mục Thần Ký</title></head><body>
        <p>Chương 2</p>
        <p>Tàn Lão Thôn và chín vị sư phụ</p>
        <p>Sáng sớm ở Đại Khư, khi tia nắng đầu tiên vừa xé toạc màn sương đêm dày đặc, cả Tàn Lão Thôn đã rộn ràng tiếng bước chân và tiếng quát tháo luyện công vang vọng khắp triền núi.</p>
        <p>Tần Mục thức dậy từ lúc trời còn mờ đất, vội vã rửa mặt bằng gáo nước giếng mát lạnh rồi chạy thẳng ra bãi đất trống đầu thôn gặp Mã gia.</p>
      </body></html>`
    );

    // 11. Backmatter credits / end page
    zip.file(
      "OEBPS/the-end.xhtml",
      `<html><body>
        <h1>Cảm ơn</h1>
        <p>Cảm ơn các bạn đã theo dõi bộ truyện này từ đầu đến cuối, hẹn gặp lại trong tác phẩm tiếp theo của tác giả.</p>
      </body></html>`
    );

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const result = await parseEpubBuffer(buf, "muc-than-ky.epub");

    expect(result.suggestedTitle).toBe("Mục Thần Ký");
    expect(result.suggestedAuthor).toBe("Trạch Trư");
    expect(result.suggestedCoverUrl).toBe(`data:image/png;base64,${tinyPngBase64}`);

    // Strictly ONLY the 2 real chapters survive, cleanly numbered 1..2
    expect(result.chapters).toHaveLength(2);

    expect(result.chapters[0].index).toBe(1);
    expect(result.chapters[0].title).toBe("Chương 1: Trời Tối Đừng Đi Ra Ngoài");
    expect(result.chapters[0].paragraphs[0]).toMatch(/^Bóng tối ở vùng Đại Khư/);
    expect(result.chapters[0].paragraphs.join(" ")).not.toContain("Chương 1");

    expect(result.chapters[1].index).toBe(2);
    expect(result.chapters[1].title).toBe("Chương 2: Tàn Lão Thôn và chín vị sư phụ");
    expect(result.chapters[1].paragraphs[0]).toMatch(/^Sáng sớm ở Đại Khư/);
    expect(result.chapters[1].paragraphs.join(" ")).not.toContain("Tàn Lão Thôn và chín vị sư phụ");
  });

  it("skips plain-text TOC pages without anchor links and resolves clean titles from EPUB 2 NCX", async () => {
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file(
      "META-INF/container.xml",
      `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
    );
    zip.file(
      "OEBPS/content.opf",
      `<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Đạo Quỷ Dị Tiên</dc:title>
          <dc:creator>Hồ Vĩ Bút</dc:creator>
        </metadata>
        <manifest>
          <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
          <item id="p1" href="Text/section01.xhtml" media-type="application/xhtml+xml"/>
          <item id="p2" href="Text/section02.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine toc="ncx">
          <itemref idref="p1"/>
          <itemref idref="p2"/>
        </spine>
      </package>`
    );
    zip.file(
      "OEBPS/toc.ncx",
      `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np1" playOrder="1">
      <navLabel><text>Chương 1: Tiếng chuông đồng trong sương đỏ</text></navLabel>
      <content src="Text/section02.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`
    );
    // Plain-text TOC with no <a> links and generic filename
    zip.file(
      "OEBPS/Text/section01.xhtml",
      `<html><body>
        <p>Quyển 1: Thanh Phong Quan</p>
        <p>Chương 1: Tiếng chuông đồng trong sương đỏ</p>
        <p>Chương 2: Lò luyện đan của Đan Dương Tử</p>
        <p>Chương 3: Đêm khai lò và ranh giới điên cuồng</p>
        <p>Chương 4: Trốn thoát khỏi đạo quan</p>
      </body></html>`
    );
    // Real chapter whose <head><title> is the book title and body only has bare "Chương 1"
    zip.file(
      "OEBPS/Text/section02.xhtml",
      `<html><head><title>Đạo Quỷ Dị Tiên</title></head><body>
        <h1>Chương 1</h1>
        <p>Lý Hỏa Vượng mở mắt ra trong tiếng leng keng chói tai của những chiếc chuông đồng nhỏ treo dưới mái hiên gỗ mục cũ kỹ.</p>
        <p>Mùi hương khói rẻ tiền pha lẫn với mùi máu tanh nồng nặc xộc thẳng vào khoang mũi khiến dạ dày hắn quặn thắt lại từng cơn.</p>
      </body></html>`
    );

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const result = await parseEpubBuffer(buf, "dao-quy.epub");

    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0].index).toBe(1);
    expect(result.chapters[0].title).toBe("Chương 1: Tiếng chuông đồng trong sương đỏ");
    expect(result.chapters[0].paragraphs[0]).toMatch(/^Lý Hỏa Vượng mở mắt ra/);
  });
});

describe("stripDuplicateChapterTitle", () => {
  it("strips exact duplicate title from paragraphs[0] without mutating input", () => {
    const input = [
      "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
      "Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm.",
    ];
    const result = stripDuplicateChapterTitle(
      "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
      input
    );

    expect(result).toEqual([
      "Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm.",
    ]);
    expect(input).toHaveLength(2);
  });

  it("strips punctuation, case, zero-padding, and Unicode NFC/NFD variants", () => {
    const nfdLine = "CHƯƠNG 001 — TRỜI TỐI ĐỪNG ĐI RA NGOÀI.".normalize("NFD");
    const result = stripDuplicateChapterTitle(
      "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
      [nfdLine, "Tần Mục ngồi trên bậc đá trước cửa nhà Tư bà bà."]
    );

    expect(result).toEqual([
      "Tần Mục ngồi trên bậc đá trước cửa nhà Tư bà bà.",
    ]);

    const dashVariant = stripDuplicateChapterTitle(
      "Chương 12: Đại Chiến Thanh Vân",
      ["Chương 12 – Đại chiến Thanh Vân", "Tiếng kiếm ngân vang giữa bầu trời."]
    );
    expect(dashVariant).toEqual(["Tiếng kiếm ngân vang giữa bầu trời."]);
  });

  it("strips split 2-line chapter headers (chapter number + subtitle)", () => {
    const result = stripDuplicateChapterTitle(
      "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
      [
        "Chương 1",
        "Trời Tối Đừng Đi Ra Ngoài",
        "Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm.",
      ]
    );

    expect(result).toEqual([
      "Bóng tối ở vùng Đại Khư chưa bao giờ buông xuống một cách êm đềm.",
    ]);

    const volumeSplit = stripDuplicateChapterTitle(
      "Quyển 1 - Chương 3: Khai Mạch",
      ["Quyển 1 - Chương 3:", "Khai Mạch", "Ngọn lửa trong lò rèn bùng lên."]
    );
    expect(volumeSplit).toEqual(["Ngọn lửa trong lò rèn bùng lên."]);
  });

  it("strips bare chapter number or bare subtitle header while preserving normal prose and quoted dialogue", () => {
    expect(
      stripDuplicateChapterTitle("Chương 1: Trời Tối Đừng Đi Ra Ngoài", [
        "Chương 1",
        "Bóng tối ở vùng Đại Khư...",
      ])
    ).toEqual(["Bóng tối ở vùng Đại Khư..."]);

    expect(
      stripDuplicateChapterTitle("Chương 1: Trời Tối Đừng Đi Ra Ngoài", [
        "Trời Tối Đừng Đi Ra Ngoài",
        "Bóng tối ở vùng Đại Khư...",
      ])
    ).toEqual(["Bóng tối ở vùng Đại Khư..."]);

    // Normal prose that starts with the title words MUST be preserved
    const proseStartingWithTitle = [
      "Trời tối đừng đi ra ngoài, đó là lời dặn khắc cốt ghi tâm của Tư bà bà.",
      "Ngoài kia sương đêm cuồn cuộn trôi.",
    ];
    expect(
      stripDuplicateChapterTitle(
        "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
        proseStartingWithTitle
      )
    ).toEqual(proseStartingWithTitle);

    // Quoted dialogue matching subtitle MUST be preserved
    const quotedDialogue = [
      "“Trời tối đừng đi ra ngoài!”",
      "Tư bà bà cất giọng khàn khàn nhắc nhở.",
    ];
    expect(
      stripDuplicateChapterTitle(
        "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
        quotedDialogue
      )
    ).toEqual(quotedDialogue);
  });

  it("applies duplicate stripping in JSON novel imports and guarantees clean seeded chapters", async () => {
    const jsonPayload = JSON.stringify({
      title: "Mục Thần Ký",
      author: "Trạch Trư",
      chapters: [
        {
          title: "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
          paragraphs: [
            "Chương 1: Trời Tối Đừng Đi Ra Ngoài",
            "Bóng tối ở vùng Đại Khư buông xuống thật nhanh.",
          ],
        },
      ],
    });
    const fakeFile = {
      name: "muc-than-ky.json",
      text: async () => jsonPayload,
    } as unknown as File;

    const imported = await parseImportedFile(fakeFile);
    expect("sourceType" in imported && imported.sourceType).toBe("json");
    if ("chapters" in imported && "sourceType" in imported) {
      expect(imported.chapters).toHaveLength(1);
      expect(imported.chapters[0].paragraphs).toEqual([
        "Bóng tối ở vùng Đại Khư buông xuống thật nhanh.",
      ]);
    }

    // Seeded chapters must never start with a duplicate of their own title
    for (const ch of SEED_CHAPTERS) {
      expect(stripDuplicateChapterTitle(ch.title, ch.paragraphs)).toEqual(
        ch.paragraphs
      );
    }
  });
});

describe("EPUB chapter illustrations", () => {
  it("extracts shared images once per novel and replaces <img> with role markers while keeping heading stripping intact", async () => {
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
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Truyện Có Hình</dc:title></metadata>
        <manifest>
          <item id="art" href="images/mountain.png" media-type="image/png"/>
          <item id="scene" href="images/scene-break.png" media-type="image/png"/>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="ch1"/><itemref idref="ch2"/></spine>
      </package>`
    );
    zip.file("OEBPS/images/mountain.png", tinyPngBase64, { base64: true });
    zip.file("OEBPS/images/scene-break.png", tinyPngBase64, { base64: true });
    zip.file(
      "OEBPS/ch1.xhtml",
      `<html><head><title>Chương 1: Kinh Trập</title></head><body>
        <div class="head high"><img class="art" src="images/mountain.png" alt=""/><div class="label">Chương 1</div><h1>Kinh Trập</h1></div>
        <p>Mùng hai tháng hai, rồng ngẩng đầu, thiếu niên trong ngõ Nê Bình soi nến khắp xà nhà vách tường để xua đuổi rắn rết bọ cạp trong đêm dài.</p>
        <div class="scene-break"><img class="scene-ornament" src="images/scene-break.png" alt=""/></div>
        <p>Trần Bình An bước ra sân, ngẩng đầu nhìn bầu trời sao rực rỡ trên cao và lặng lẽ nghĩ về tương lai của mình.</p>
      </body></html>`
    );
    zip.file(
      "OEBPS/ch2.xhtml",
      `<html><head><title>Chương 2: Nói Toạc</title></head><body>
        <div class="head right"><img class="art" src="images/mountain.png" alt=""/><h1>Chương 2: Nói Toạc</h1></div>
        <p>Tống Tập Tân dẫn tỳ nữ tới dưới gốc cây hòe già, nơi người dân trong thị trấn tụ tập nghe kể chuyện cổ tích về chân long.</p>
      </body></html>`
    );

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const result = await parseEpubBuffer(buf, "co-hinh.epub");

    expect(result.chapters).toHaveLength(2);
    expect(result.images).toBeDefined();
    expect(Object.keys(result.images ?? {}).sort()).toEqual([
      "oebps/images/mountain.png",
      "oebps/images/scene-break.png",
    ]);
    expect(result.images?.["oebps/images/mountain.png"]).toBe(
      `data:image/png;base64,${tinyPngBase64}`
    );

    const ch1Paragraphs = result.chapters[0].paragraphs;
    expect(ch1Paragraphs[0]).toBe("[[img:art:oebps/images/mountain.png]]");
    expect(ch1Paragraphs).not.toContain("Chương 1");
    expect(ch1Paragraphs).not.toContain("Kinh Trập");
    expect(ch1Paragraphs).toContain(
      "[[img:scene:oebps/images/scene-break.png]]"
    );
    expect(ch1Paragraphs.join(" ")).toContain("Trần Bình An");

    const ch2Paragraphs = result.chapters[1].paragraphs;
    expect(ch2Paragraphs[0]).toBe("[[img:art~right:oebps/images/mountain.png]]");
    expect(ch2Paragraphs.join(" ")).not.toContain("Chương 2: Nói Toạc");
    // Markers are not prose words
    expect(result.chapters[0].wordCount).toBeGreaterThan(20);
    expect(result.chapters[0].wordCount).toBeLessThan(80);
  });

  it("stripDuplicateChapterTitle ignores leading image markers when stripping duplicate headings", () => {
    const stripped = stripDuplicateChapterTitle("Chương 1: Kinh Trập", [
      "[[img:art:oebps/images/mountain.png]]",
      "Chương 1",
      "Kinh Trập",
      "[[img:flourish:oebps/images/title-flourish.png]]",
      "Mùng hai tháng hai, rồng ngẩng đầu.",
    ]);
    expect(stripped).toEqual([
      "[[img:art:oebps/images/mountain.png]]",
      "[[img:flourish:oebps/images/title-flourish.png]]",
      "Mùng hai tháng hai, rồng ngẩng đầu.",
    ]);
  });

  it("decodes supplementary-plane numeric XML entities safely and ignores out-of-range code points", async () => {
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file(
      "META-INF/container.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
    );
    zip.file(
      "OEBPS/content.opf",
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:unicode-test</dc:identifier>
    <dc:title>Unicode Test</dc:title>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`
    );
    zip.file(
      "OEBPS/ch1.xhtml",
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body>
    <h1>Chương 1: Ký tự hiếm</h1>
    <p>Mở trang sách cổ &#128214; gặp chữ Hán hiếm &#x20000; và mã lỗi &#99999999; trong bia đá phủ rêu phong giữa núi sâu nghìn năm không ai đặt chân tới.</p>
  </body>
</html>`
    );

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const result = await parseEpubBuffer(buf, "unicode.epub");
    expect(result.chapters).toHaveLength(1);
    const body = result.chapters[0].paragraphs.join(" ");
    expect(body).toContain("📖");
    expect(body).toContain("\u{20000}");
    expect(body).toContain("&#99999999;");
  });

  it("prunes unreferenced images from excluded frontmatter pages", async () => {
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file(
      "META-INF/container.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
    );
    zip.file(
      "OEBPS/content.opf",
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:prune-img-test</dc:identifier>
    <dc:title>Prune Images</dc:title>
  </metadata>
  <manifest>
    <item id="intro" href="intro.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="junk_img" href="images/junk.png" media-type="image/png"/>
    <item id="valid_img" href="images/valid.png" media-type="image/png"/>
  </manifest>
  <spine>
    <itemref idref="intro"/>
    <itemref idref="ch1"/>
  </spine>
</package>`
    );
    zip.file("OEBPS/images/junk.png", tinyPngBase64, { base64: true });
    zip.file("OEBPS/images/valid.png", tinyPngBase64, { base64: true });
    zip.file(
      "OEBPS/intro.xhtml",
      `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Giới thiệu</h1><img src="images/junk.png" alt="junk"/><p>Tác giả: Khuyết danh</p></body></html>`
    );
    zip.file(
      "OEBPS/ch1.xhtml",
      `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chương 1: Bắt Đầu</h1><img src="images/valid.png" alt="valid"/><p>Gió thu thổi qua hiên nhà gỗ, mang theo mùi hương quế thoang thoảng từ khu vườn phía sau khiến lòng người bình yên đến lạ thường.</p></body></html>`
    );

    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const result = await parseEpubBuffer(buf, "prune.epub");
    expect(result.chapters).toHaveLength(1);
    expect(Object.keys(result.images ?? {})).toEqual(["oebps/images/valid.png"]);
  });
});
