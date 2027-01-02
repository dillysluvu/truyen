# ARCHITECTURE.md — Mặc Thanh Web (Kiến trúc v3 — Web-First PWA)

Ứng dụng web đọc và nghe truyện chữ tiếng Việt hiện đại (**Web-First PWA**), tối ưu cho **Desktop 144Hz (1920x1080)** và **Safari / Chrome Mobile PWA**. Toàn bộ app iOS/IPA cũ đã được loại bỏ để tập trung 100% vào hiệu năng, khả năng offline và trải nghiệm trên nền tảng Web.

---

## 1. Kiến trúc & Công nghệ Cốt lõi (v3)

| Lớp | Công nghệ / Module | Vai trò |
| :--- | :--- | :--- |
| **Framework & Compiler** | **Next.js 16 (Turbopack)** + **React 19.3** + **Rust React Compiler** (`reactCompiler` + `turbopackRustReactCompiler`) | App Router, Route Handlers tại region Vercel `sin1`, inline anti-FOUC theme script, `next/dynamic` lazy-loading toàn bộ modal/drawer/paged view, `preload: false` cho font phụ. |
| **Lõi tính toán hiệu năng cao** | **Rust / WebAssembly v2** (`crates/macthanh-wasm` → `public/wasm/`, **~125 KB**) | Loại bỏ hoàn toàn `regex` & `unicode-normalization`, gập dấu tiếng Việt O(1) hỗ trợ cả NFC/NFD, lọc spam/tiêu đề chương thuần Rust, tìm kiếm toàn văn tái sử dụng bộ đệm zero per-paragraph heap allocation, versioned `?v=2` chống lệch ABI. |
| **Đa luồng trình duyệt** | **Import Worker** (`importWorker.ts`) + **Search Worker** (`searchWorker.ts` / `searchWorkerClient.ts`) | Parse `.epub`/`.txt`/`.json` (WASM nạp cho mọi định dạng) và tìm kiếm toàn văn FTS không dấu có `AbortController` hủy tức thì ở luồng riêng, giữ UI thread 144Hz mượt tuyệt đối. |
| **Lưu trữ Offline (Dexie v4 + OPFS)** | **IndexedDB (Dexie 4)** (`chapterMeta` + `novelImages`) + **OPFS Vault** (`audio`, `models`, `images`) | Tách bảng `chapterMeta` khỏi `chapters` (mở mục lục < 5 ms thay vì quét 51,7 MB); tách ảnh minh họa EPUB sang OPFS `images` kèm RAM LRU (2 truyện) & `chapterMemCache` (4 chương + prefetch chương kế); ghi lô `150` chương/transaction; lazy backfill tự động từ v3 → v4. |
| **TTS Streaming & Audio** | **Gemini 3.8 Flash / Flash-Lite TTS (PCM Stream)**, **Edge Neural (Progressive MP3 Stream)**, **VieNeu-TTS v3 Turbo**, TikTok Neural + **AudioWorklet Ring-Buffer** (`pcm-ring-processor.js`) | Kiến trúc server module `src/lib/tts/server/{ttsCache,premiumEngines,neuralEngines,geminiEngine}.ts`; progressive MP3 streaming 2-way hedged cho Edge TTS (TTFA thấp); jitter pre-buffer 90ms/45ms + fade-out 32 sample chống tiếng tách trong AudioWorklet; `useTTSCore()` tách biệt khỏi `sleepTimer`. |
| **AI Streaming SSE** | **Gemini Interactions API** (`openGeminiActionStream` → `/api/ai` SSE) | Streaming token thời gian thực cho *Tóm tắt chương*, *Giải thích thuật ngữ*, *Biên tập mượt*; chờ chunk text đầu tiên trước khi commit model để tự fallback 429/503. |
| **Đồng bộ 3 tầng bền vững** | `src/lib/db/syncStorage.ts` + `/api/sync` | Tự động chọn Upstash/Vercel KV REST (`kv`) → ghi file nguyên tử (`file`) → `/tmp` ephemeral (`tmp-ephemeral`), trả header `X-Sync-Storage`. |
| **STT / Điều khiển giọng nói** | **Web Speech API** + **Telegram TinyASR** + **Mic AudioWorklet** (`mic-capture-processor.js`) | Thu âm mono qua `AudioWorkletNode` (fallback `ScriptProcessorNode`), parser lệnh tiếng Việt có dấu/không dấu, cache offline `vi.tzf.gz` trong OPFS. |
| **UI 144Hz** | **Virtualized `TocDrawer`**, chuyển chương giữ `ReaderShell` | Tự ảo hóa mục lục (`ROW_HEIGHT = 60`, `OVERSCAN = 10`) khi > 80 chương; giữ nguyên ngữ cảnh truyện khi qua chương không nháy loading; tách `ChapterParagraphList` & `ReaderTTSAutoScroller`. |
| **PWA v3** | Custom Service Worker (`public/sw.js`) | `mac-thanh-shell-v3` + `mac-thanh-wasm-v2`, precache cả `mic-capture-processor.js`, FIFO cache trimming (`120` mục) chống phình bộ nhớ. |

---

## 2. Cấu trúc thư mục chính

```text
crates/macthanh-wasm/           # Crate Rust zero-regex (~125 KB .wasm)
public/
  wasm/                         # Bundle WASM đã build sẵn (macthanh_wasm.js, .wasm, .d.ts)
  worklets/                     # AudioWorklet ring-buffer & mic-capture processor
  sw.js                         # PWA Service Worker v3 (FIFO trimming)
src/
  app/                          # App Router (/, /library, /read, /studio, /api/*)
  components/
    reader/                     # ReaderShell, ChapterParagraphList, ReaderTTSAutoScroller, Virtualized TocDrawer, AIAssistDrawer (SSE)...
    library/                    # LibraryClient (lazy modals), AddNovelModal, ManageNovelModal, CloudSyncModal
    audio/                      # AudioSettingsPanel (lazy Voice Studio), GlobalMiniPlayer, ReaderPlayerRow
  lib/
    wasm/                       # Versioned lazy-loader & TS fallback
    workers/                    # Import Worker & singleton Search Worker
    storage/                    # OPFS Vault (audio, models, images)
    db/                         # Dexie v4, chapterTitleUtils, syncStorage, importer (dynamic JSZip)
    tts/server/                 # ttsCache, premiumEngines, neuralEngines (Edge MP3 stream), geminiEngine
    ai/                         # Gemini client (JSON + SSE stream)
    stt/                        # Voice command parser, TinyASR manager, AudioWorklet controller
tests/                          # Vitest unit tests (15 suites)
```

---

## 3. Lệnh phát triển thường dùng

```bash
npm run dev           # Chạy dev server Next.js (Turbopack)
npm run dev:lan       # Chạy trên mạng LAN để mở bằng điện thoại
npm run build:wasm    # Biên dịch lại crates/macthanh-wasm -> public/wasm
npm run test:rust     # Chạy unit tests lõi Rust
npm run lint:fast     # Kiểm tra format & lint siêu tốc bằng Biome
npm run lint          # Chạy ESLint (Next/React rules)
npm run typecheck     # Kiểm tra kiểu TypeScript
npm test              # Chạy Vitest unit tests
npm run build         # Production build Next.js 16 + Rust React Compiler
```
