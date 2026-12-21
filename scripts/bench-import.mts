import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseEpubBuffer } from "@/lib/db/importer";

const epubPath = process.argv[2];
if (!epubPath) throw new Error("usage: bench-import.ts <path-to-epub>");

const bytes = await readFile(epubPath);
const result = await parseEpubBuffer(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  "bench"
);

const hash = createHash("sha256");
let paragraphs = 0;
let markers = 0;
let chars = 0;
let words = 0;
for (const chapter of result.chapters) {
  hash.update(`${chapter.index}\n${chapter.title}\n${chapter.wordCount}\n`);
  paragraphs += chapter.paragraphs.length;
  for (const paragraph of chapter.paragraphs) {
    if (paragraph.startsWith("[[img:")) markers += 1;
    else chars += paragraph.length;
    hash.update(`${paragraph}\n`);
  }
  words += chapter.wordCount;
}
hash.update(
  `${result.suggestedTitle ?? ""}\n${result.suggestedAuthor ?? ""}\n${
    result.suggestedDescription ?? ""
  }\n${result.removedSpamLines}\n${result.sourceType}\n${Object.keys(
    result.images ?? {}
  ).join(",")}\n`
);

console.log(
  JSON.stringify({
    chapters: result.chapters.length,
    images: Object.keys(result.images ?? {}).length,
    paragraphs,
    markers,
    chars,
    words,
    digest: hash.digest("hex"),
  })
);
