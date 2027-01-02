import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownText } from "@/components/common/MarkdownText";

describe("MarkdownText", () => {
  it("renders bullets, bold and italic without leaking raw markdown symbols", () => {
    const html = renderToStaticMarkup(
      <MarkdownText
        text={"*   **Tần Mục** rời làng.\n*   Gặp *Câm điếc* ở lò rèn.\n\n1. Bước một\n2. Bước hai"}
      />
    );
    expect(html).toContain("<ul");
    expect(html).toContain("<strong");
    expect(html).toContain("<em");
    expect(html).toContain("<ol");
    expect(html).not.toContain("**");
  });

  it("renders headings and paragraphs with preserved soft line breaks, escaping HTML", () => {
    const html = renderToStaticMarkup(
      <MarkdownText text={"## Tóm tắt\nDòng <script>x</script> một\ntiếp tục."} />
    );
    expect(html).toContain("<h3");
    expect(html).toContain("<br/>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("supports nested bold+italic, ***bold italic***, nested lists, and preserves snake_case", () => {
    const html = renderToStaticMarkup(
      <MarkdownText
        text={
          "- **Cảnh giới *Trúc Cơ*** và ***Kim Đan***\n  - Chi tiết `linh_khi_1` và var_name_2\n- ~~Cũ~~"
        }
      />
    );
    expect(html).toContain("<strong");
    expect(html).toContain("<em");
    expect(html).toContain("<del");
    expect(html).toContain("linh_khi_1");
    expect(html).toContain("var_name_2");
    expect(html).not.toContain("***");
  });

  it("groups multi-line blockquotes, renders GFM tables and fenced code blocks", () => {
    const html = renderToStaticMarkup(
      <MarkdownText
        text={
          "> Dòng trích 1\n> Dòng trích 2\n\n| Nhân vật | Cảnh giới |\n| --- | --- |\n| Trần Bình An | Kiếm Tu |\n\n```txt\nKiếm Lai\n```"
        }
      />
    );
    expect(html.match(/<blockquote/g)?.length).toBe(1);
    expect(html).toContain("<table");
    expect(html).toContain("<th");
    expect(html).toContain("<td");
    expect(html).toContain("<pre");
    expect(html).toContain("<code");
  });

  it("allows http/https links and strips unsafe javascript: links", () => {
    const html = renderToStaticMarkup(
      <MarkdownText text={"Xem [tài liệu](https://example.com) và [xấu](javascript:alert(1))."} />
    );
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain("javascript:");
  });
});
