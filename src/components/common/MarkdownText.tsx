import React from "react";

/**
 * Trình hiển thị Markdown an toàn (không dùng dangerouslySetInnerHTML).
 * Hỗ trợ: tiêu đề (#..######), khối mã (```), bảng GFM (|...|),
 * danh sách lồng nhau (-, *, •, +, 1.), trích dẫn gộp (>),
 * ngắt dòng mềm (\n -> <br />), và định dạng nội tuyến đệ quy
 * (***bold italic***, **bold**, __bold__, *italic*, _italic_ theo ranh giới từ,
 * ~~gạch ngang~~, `code`, liên kết http/https an toàn).
 */

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function renderInline(
  text: string,
  keyPrefix: string,
  depth = 0
): React.ReactNode[] {
  if (!text) return [];
  if (depth > 4) return [text];

  const nodes: React.ReactNode[] = [];
  // Order matters: code -> link -> ***bold+italic*** -> **bold** -> __bold__ -> ~~strike~~ -> *italic* -> _italic_ (non-word boundary)
  const pattern =
    /(`[^`]+`|\[[^\]\n]+\]\([^)\s\n]+\)|\*\*\*[^*\n]+?\*\*\*|\*\*[^*\n]+?\*\*|__[^_\n]+?__|~~[^~\n]+?~~|\*[^*\s\n](?:[^*\n]*?[^*\s\n])?\*|(?<![\p{L}\p{N}_])_[^_\s\n](?:[^_\n]*?[^_\s\n])?_(?![\p{L}\p{N}_]))/gu;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${i++}`;

    if (token.startsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded px-1.5 py-0.5 font-mono text-[0.88em]"
          style={{
            backgroundColor: "var(--reader-surface, rgba(127,127,127,0.18))",
          }}
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (linkMatch && isSafeHttpUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-current/40 underline-offset-2 hover:opacity-80"
            style={{ color: "var(--reader-accent, #D99B52)" }}
          >
            {renderInline(linkMatch[1], `${key}-a`, depth + 1)}
          </a>
        );
      } else {
        nodes.push(linkMatch ? linkMatch[1] : token);
      }
    } else if (token.startsWith("***") && token.endsWith("***") && token.length > 6) {
      nodes.push(
        <strong key={key} className="font-semibold italic">
          {renderInline(token.slice(3, -3), `${key}-bi`, depth + 1)}
        </strong>
      );
    } else if (
      (token.startsWith("**") && token.endsWith("**") && token.length > 4) ||
      (token.startsWith("__") && token.endsWith("__") && token.length > 4)
    ) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {renderInline(token.slice(2, -2), `${key}-b`, depth + 1)}
        </strong>
      );
    } else if (token.startsWith("~~") && token.endsWith("~~") && token.length > 4) {
      nodes.push(
        <del key={key} className="opacity-70">
          {renderInline(token.slice(2, -2), `${key}-s`, depth + 1)}
        </del>
      );
    } else if (
      (token.startsWith("*") && token.endsWith("*") && token.length > 2) ||
      (token.startsWith("_") && token.endsWith("_") && token.length > 2)
    ) {
      nodes.push(
        <em key={key} className="italic">
          {renderInline(token.slice(1, -1), `${key}-i`, depth + 1)}
        </em>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function renderTextWithLineBreaks(
  text: string,
  keyPrefix: string
): React.ReactNode {
  const lines = text.split("\n");
  if (lines.length === 1) {
    return renderInline(text, keyPrefix);
  }
  return lines.map((line, idx) => (
    <React.Fragment key={`${keyPrefix}-l-${idx}`}>
      {idx > 0 && <br />}
      {renderInline(line, `${keyPrefix}-l-${idx}`)}
    </React.Fragment>
  ));
}

interface ListItemNode {
  text: string;
  children?: { ordered: boolean; items: ListItemNode[] };
}

type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "list"; ordered: boolean; items: ListItemNode[] }
  | { type: "quote"; lines: string[] }
  | { type: "code"; lang: string; code: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "hr" }
  | { type: "p"; text: string };

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && (trimmed.startsWith("|") || trimmed.split("|").length >= 3);
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = trimmed.split("|").map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let activeListIndent = 0;

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: "p", text: paragraph.join("\n") });
      paragraph = [];
    }
  };

  let idx = 0;
  while (idx < lines.length) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();

    // 1. Fenced code block
    const fenceOpen = /^```([a-zA-Z0-9_-]*)\s*$/.exec(trimmed);
    if (fenceOpen) {
      flushParagraph();
      const lang = fenceOpen[1] || "";
      const codeLines: string[] = [];
      idx++;
      while (idx < lines.length && !/^```\s*$/.test(lines[idx].trim())) {
        codeLines.push(lines[idx]);
        idx++;
      }
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      idx++;
      continue;
    }

    // 2. Blank line
    if (!trimmed) {
      flushParagraph();
      idx++;
      continue;
    }

    // 3. GFM Table (header + separator + rows)
    if (
      idx + 1 < lines.length &&
      isTableRow(trimmed) &&
      isTableSeparator(lines[idx + 1])
    ) {
      flushParagraph();
      const headers = splitTableCells(trimmed);
      const rows: string[][] = [];
      idx += 2;
      while (idx < lines.length && lines[idx].trim() && isTableRow(lines[idx])) {
        rows.push(splitTableCells(lines[idx]));
        idx++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // 4. Headings #..######
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: "heading",
        level: heading[1].length,
        text: heading[2],
      });
      idx++;
      continue;
    }

    // 5. Horizontal rule
    if (/^([-*_])(?:\s*\1){2,}\s*$/.test(trimmed)) {
      flushParagraph();
      blocks.push({ type: "hr" });
      idx++;
      continue;
    }

    // 6. Blockquote (group consecutive > lines)
    const quote = /^>\s?(.*)$/.exec(trimmed);
    if (quote) {
      flushParagraph();
      const last = blocks[blocks.length - 1];
      if (last && last.type === "quote") {
        last.lines.push(quote[1]);
      } else {
        blocks.push({ type: "quote", lines: [quote[1]] });
      }
      idx++;
      continue;
    }

    // 7. Unordered or Ordered list (with 2-level nesting support)
    const listMatch = /^(\s*)(?:([-*•+])|(\d+[.)]))\s+(.+)$/.exec(rawLine);
    if (listMatch) {
      flushParagraph();
      const indent = listMatch[1].replace(/\t/g, "  ").length;
      const ordered = Boolean(listMatch[3]);
      const content = listMatch[4].trim();
      const last = blocks[blocks.length - 1];

      if (last && last.type === "list") {
        if (indent >= activeListIndent + 2 && last.items.length > 0) {
          const parentItem = last.items[last.items.length - 1];
          if (!parentItem.children) {
            parentItem.children = { ordered, items: [{ text: content }] };
          } else {
            parentItem.children.items.push({ text: content });
          }
          idx++;
          continue;
        }
        if (last.ordered === ordered && indent <= activeListIndent + 1) {
          activeListIndent = indent;
          last.items.push({ text: content });
          idx++;
          continue;
        }
      }

      activeListIndent = indent;
      blocks.push({ type: "list", ordered, items: [{ text: content }] });
      idx++;
      continue;
    }

    // 8. Indented continuation line inside an active list
    const lastBlock = blocks[blocks.length - 1];
    if (
      lastBlock &&
      lastBlock.type === "list" &&
      paragraph.length === 0 &&
      /^\s{2,}\S/.test(rawLine) &&
      lastBlock.items.length > 0
    ) {
      const targetItem = lastBlock.items[lastBlock.items.length - 1];
      if (targetItem.children && targetItem.children.items.length > 0) {
        const subLast =
          targetItem.children.items[targetItem.children.items.length - 1];
        subLast.text = `${subLast.text}\n${trimmed}`;
      } else {
        targetItem.text = `${targetItem.text}\n${trimmed}`;
      }
      idx++;
      continue;
    }

    paragraph.push(trimmed);
    idx++;
  }

  flushParagraph();
  return blocks;
}

function renderList(
  ordered: boolean,
  items: ListItemNode[],
  keyPrefix: string,
  isNested = false
): React.ReactNode {
  const ListTag = ordered ? "ol" : "ul";
  const listClass = ordered
    ? "list-decimal space-y-1.5 pl-5 marker:opacity-65"
    : isNested
      ? "list-[circle] space-y-1 pl-5 mt-1 marker:opacity-60"
      : "list-disc space-y-1.5 pl-5 marker:opacity-65";

  return (
    <ListTag className={listClass}>
      {items.map((item, i) => {
        const itemKey = `${keyPrefix}-${i}`;
        return (
          <li key={itemKey} className="leading-relaxed">
            <span>{renderTextWithLineBreaks(item.text, itemKey)}</span>
            {item.children &&
              renderList(
                item.children.ordered,
                item.children.items,
                `${itemKey}-sub`,
                true
              )}
          </li>
        );
      })}
    </ListTag>
  );
}

export function MarkdownText({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  const blocks = parseBlocks(text);

  return (
    <div
      className={`space-y-3 text-[14.5px] leading-[1.7] break-words ${className}`}
    >
      {blocks.map((block, idx) => {
        const key = `b-${idx}`;
        switch (block.type) {
          case "heading": {
            const Tag = block.level <= 2 ? "h3" : "h4";
            const sizeClass =
              block.level === 1
                ? "text-base font-bold pt-1"
                : block.level === 2
                  ? "text-[15px] font-bold pt-1"
                  : "text-sm font-semibold pt-0.5";
            return (
              <Tag key={key} className={sizeClass}>
                {renderInline(block.text, key)}
              </Tag>
            );
          }
          case "list":
            return (
              <React.Fragment key={key}>
                {renderList(block.ordered, block.items, key)}
              </React.Fragment>
            );
          case "quote":
            return (
              <blockquote
                key={key}
                className="space-y-1 rounded-r-lg border-l-2 py-1 pl-3 italic opacity-90"
                style={{
                  borderColor: "var(--reader-accent, #D99B52)",
                  backgroundColor:
                    "color-mix(in srgb, var(--reader-surface, #1F2127) 50%, transparent)",
                }}
              >
                {block.lines.map((line, lIdx) => (
                  <p key={`${key}-q-${lIdx}`}>
                    {renderInline(line, `${key}-q-${lIdx}`)}
                  </p>
                ))}
              </blockquote>
            );
          case "code":
            return (
              <pre
                key={key}
                className="overflow-x-auto rounded-xl border p-3 font-mono text-xs leading-relaxed"
                style={{
                  backgroundColor: "var(--reader-surface, #1F2127)",
                  borderColor: "var(--reader-border, #2E313B)",
                }}
              >
                <code>{block.code}</code>
              </pre>
            );
          case "table":
            return (
              <div
                key={key}
                className="overflow-x-auto rounded-xl border"
                style={{ borderColor: "var(--reader-border, #2E313B)" }}
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr
                      className="border-b"
                      style={{
                        borderColor: "var(--reader-border, #2E313B)",
                        backgroundColor: "var(--reader-surface, #1F2127)",
                      }}
                    >
                      {block.headers.map((h, hIdx) => (
                        <th key={`${key}-th-${hIdx}`} className="px-3 py-2 font-semibold">
                          {renderInline(h, `${key}-th-${hIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr
                        key={`${key}-tr-${rIdx}`}
                        className="border-b last:border-b-0"
                        style={{ borderColor: "var(--reader-border, #2E313B)" }}
                      >
                        {block.headers.map((_, cIdx) => (
                          <td key={`${key}-td-${rIdx}-${cIdx}`} className="px-3 py-2 align-top">
                            {renderInline(row[cIdx] ?? "", `${key}-td-${rIdx}-${cIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "hr":
            return (
              <hr
                key={key}
                className="border-0 border-t"
                style={{ borderColor: "var(--reader-border, #2E313B)" }}
              />
            );
          default:
            return <p key={key}>{renderTextWithLineBreaks(block.text, key)}</p>;
        }
      })}
    </div>
  );
}
