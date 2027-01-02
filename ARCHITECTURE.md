# ARCHITECTURE.md — Mặc Thanh Web (Web-First PWA)

Ứng dụng web đọc và nghe truyện chữ tiếng Việt hiện đại (**Web-First PWA**), tối ưu cho **Desktop 144Hz (1920x1080)** và **Safari / Chrome Mobile PWA**. Toàn bộ app iOS/IPA cũ đã được loại bỏ để tập trung 100% vào hiệu năng, khả năng offline và trải nghiệm trên nền tảng Web.

---

## 1. Kiến trúc & Công nghệ Cốt lõi

| Lớp | Công nghệ / Module | Vai trò |
| :--- | :--- | :--- |
| **Framework & Compiler** | **Next.js 16 (Turbopack)** + **React 19.3** + **Rust React Compiler** (`reactCompiler` + `turbopackRustReactCompiler`) | App Router, Route Handlers tại region Vercel `sin1`, tự động memo giảm re-render 144Hz, React 19 `<ViewTransition>` chuyển cảnh mượt. |
| **Lõi tính toán hiệu năng cao** | **Rust / WebAssembly** (`crates/macthanh-wasm` → `public/wasm/`) | Bỏ dấu tiếng Việt Unicode, đếm từ, lọc spam tiếng Việt (`OnceLock<Regex>`), parse TXT lớn, tìm kiếm toàn văn không dấu. Bundle `.wasm` build sẵn commit trong repo để deploy Vercel không cần Rust. |
| **Đa luồng trình duyệt** | **Web Worker** (`src/lib/workers/importWorker.ts`) | Parse file `.epub` (tới 25+ MB) và `.txt` lớn ở luồng riêng, giữ UI thread mượt 144Hz; tự fallback về main thread nếu thiếu `Worker`. |
| **Lưu trữ Offline (Local-First)** | **IndexedDB (Dexie 4)** + **OPFS Vault** (`src/lib/storage/opfsVault.ts`) | Metadata truyện/chương/tiến độ/dấu trang trong Dexie; audio offline & model AI (`.tzf.gz`) lưu trong Origin Private File System (OPFS) để không làm phình IndexedDB, có fallback ngược tương thích. |
| **TTS Streaming & Audio** | **Gemini 3.8 Flash / Flash-Lite TTS**, **VieNeu-TTS v3 Turbo** (tùy chọn self-hosted `VIENEU_TTS_URL`), Edge/TikTok Neural + **AudioWorklet Ring-Buffer** (`public/worklets/pcm-ring-processor.js`) | Streaming PCM 24kHz qua luồng audio ưu tiên cao (`AudioWorklet`) chống khựng khi cuộn 144Hz, hỗ trợ multi-speaker 2 vai, fallback `AudioBufferSourceNode` an toàn. |
| **STT / Điều khiển giọng nói** | **Web Speech API** + **Telegram TinyASR** (`vi.tzf.gz` ~35 MiB INT4, Apache 2.0) | Parser lệnh tiếng Việt có dấu/không dấu (`src/lib/stt/voiceCommands.ts`): điều khiển phát/dừng/chuyển chương/đoạn, đánh dấu ghi chú, hẹn giờ ngủ, tốc độ đọc và hỏi AI. Hỗ trợ tải/lưu cache offline model `vi.tzf.gz` vào OPFS. |
| **PWA v2** | Custom Service Worker (`public/sw.js`) | Cache-first immutable cho `/wasm/*` và `/worklets/*`, stale-while-revalidate cho static assets, network-first cho navigation, thông báo cập nhật phiên bản mới qua `SKIP_WAITING`. |
| **DX & CI** | **Biome v2** (Rust) + ESLint + TypeScript + **Vitest 5 (native ESM)** + `cargo test` | Kiểm tra format/lint cực nhanh, CI GitHub Actions (`.github/workflows/web-ci.yml`) gồm cả job `web` và `rust-core`. |

---

## 2. Cấu trúc thư mục chính

```text
crates/macthanh-wasm/       # Crate Rust biên dịch ra WebAssembly (wasm32-unknown-unknown)
public/
  wasm/                     # Bundle WASM đã build sẵn (macthanh_wasm.js, .wasm, .d.ts)
  worklets/                 # AudioWorklet ring-buffer cho PCM streaming
  sw.js                     # PWA Service Worker v2
  manifest.json             # Web App Manifest
src/
  app/                      # Next.js App Router (/, /library, /read, /studio, /api/*)
  components/               # UI components (reader, library, audio, common)
  lib/
    wasm/                   # Lazy-loader & TS fallback cho macthanh-wasm
    workers/                # Web Worker parse EPUB/TXT không chặn UI
    storage/                # OPFS Vault (audio & model cache)
    stt/                    # Voice command parser, TinyASR manager, hybrid controller
    tts/                    # TTSContext, AudioWorklet PCM player, Offline Vault, adapters
    db/                     # Dexie DB, tìm kiếm không dấu, importer, sync code
    ai/                     # Gemini client
tests/                      # Vitest unit tests
.github/workflows/web-ci.yml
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

## 4. Triển khai & Biến môi trường

Deploy trực tiếp lên **Vercel** (region `sin1`). Xem `.env.example` cho các biến tùy chọn: `GEMINI_API_KEY`, `VIENEU_TTS_URL`, `VIENEU_API_KEY`, `MACTHANH_SYNC_TOKEN`, `NEXT_PUBLIC_TINYASR_WASM_URL`.
