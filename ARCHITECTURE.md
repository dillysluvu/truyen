# ARCHITECTURE.md — Truyện Âm PWA

Ứng dụng web đọc và nghe truyện chữ hiện đại (PWA), tối ưu cho **Laptop 15.6" Full HD 144Hz (ASUS TUF F15)** và **iPhone 11 Pro Max (OLED 6.5", iOS 27 Safari / PWA)**.

---

## 1. Danh sách Thư viện & Plugin đã kiểm chứng (Verified Versions)

| Nhóm tính năng | Thư viện / API | Phiên bản | Lý do lựa chọn |
| :--- | :--- | :--- | :--- |
| **Framework** | `next` + `react` + `react-dom` | `16.5.1` / `19.3.1` | App Router, Server Route Handlers (Node.js runtime cho TTS & AI), hỗ trợ chuẩn `viewport` + `appleWebApp` metadata và `next/font/google` không gây layout shift. |
| **Styling & Typography** | `tailwindcss` + `@tailwindcss/postcss` + `@tailwindcss/typography` | `4.3.5` / `0.5.20` | Tailwind CSS v4 nhẹ, biên dịch nhanh; plugin typography hỗ trợ chuẩn văn bản dài kết hợp biến CSS tùy chỉnh 5 bảng màu bảo vệ mắt. |
| **Theme & Icons** | `next-themes` + `lucide-react` | `0.4.6` / `1.89.0` | Quản lý đồng bộ theme không nhấp nháy SSR; `lucide-react` tree-shake tốt, nhẹ cho di động. |
| **Font tiếng Việt** | `Literata`, `Lora`, `Merriweather`, `Be Vietnam Pro` (`next/font/google`) | Built-in | Hỗ trợ đầy đủ dấu tiếng Việt (`vietnamese` subset), tự host bởi Next.js không cần tải ngoài mỗi lần mở app, hiển thị sắc nét trên màn OLED và 144Hz. |
| **TTS Tiếng Việt (iOS Safari)** | `msedge-tts` (`serverExternalPackages`) | `2.1.1` | Tạo âm thanh Neural tiếng Việt (`vi-VN-HoaiMyNeural`, `vi-VN-NamMinhNeural`) định dạng **MP3 `audio/mpeg` 24kHz mono** ổn định nhất trên iOS WebKit kể cả khi tắt màn hình. Kèm lớp fallback **Web Speech API** khi offline và kiến trúc Adapter mở rộng cho Google Cloud / FPT.AI / ElevenLabs. |
| **Âm thanh nền & Khóa màn hình** | Single `<audio playsInline>` + **Media Session API** + **Screen Wake Lock API** | Web APIs | Tái sử dụng duy nhất 1 thẻ `<audio>` mở khóa trực tiếp trong gesture chạm Play đầu tiên, đổi `src` bằng Blob URL MP3 đã prefetch (1–2 câu trước) để WebKit iOS không cắt âm khi khóa máy. Feature-detect an toàn cho Wake Lock trên iOS. |
| **Offline Storage & PWA** | `dexie` + `public/manifest.json` + `public/sw.js` | `4.4.7` | IndexedDB nhanh, lưu trọn 3 bộ truyện mẫu + truyện người dùng nhập + tiến độ theo đoạn văn + bookmark; hỗ trợ xuất/nhập JSON chuyển nhanh giữa laptop ASUS TUF và iPhone. |
| **Nhập truyện & AI** | `jszip` + `@google/genai` | `3.10.2` / `3.9.0` | `jszip` giải nén `.epub` trực tiếp phía client không cần tải lên server; `@google/genai` (SDK chính thức mới nhất của Google) gọi Gemini nhanh gọn cho tóm tắt chương, giải thích thuật ngữ, biên tập văn convert và sinh metadata. |
| **Kiểm thử** | `vitest` + `jsdom` + `playwright-core` | `5.1.2` / `31.0.1` / `1.59.0` | Unit test nhanh cho tách câu TTS, Sleep Timer, parser `.txt`/`.epub`; Playwright dùng Chromium hệ thống test responsive `1920x1080`, `1440x900` và `414x896` (iPhone 11 Pro Max). |

> **Lưu ý tương thích:** Sử dụng `typescript@^5.9.3` (thay vì v7) để tương thích hoàn toàn với peer dependency `>=4.8.4 <6.1.0` của `eslint-config-next@16.5.1`.

---

## 2. Kiến trúc Chống Ngắt Nền iOS 27 Safari / PWA

1. **Singleton Audio Element (`src/lib/tts/audioEngine.ts`):**
   - Khởi tạo **một** `<audio playsInline preload="auto">` duy nhất suốt vòng đời ứng dụng (gắn trong DOM bởi `TTSProvider` hoặc singleton hidden element).
   - **Tuyệt đối cấm** gọi `new Audio()` bên trong `async` callback hay `onended` (WebKit iOS chặn autoplay khi màn hình tắt).
   - Ngay trong click/tap handler của nút Play đầu tiên, đồng bộ gọi `audio.play()` (có thể prime bằng silent MP3 cực ngắn hoặc blob đã sẵn) để mở khóa audio session của tab.
   - Prefetch trước 1–2 câu kế tiếp dưới dạng `Blob` → `URL.createObjectURL(blob)` và giải phóng `URL.revokeObjectURL` sau khi phát xong để giữ RAM thấp.
2. **HTTP Range & MIME chuẩn (`/api/tts`):**
   - Luôn trả về `Content-Type: audio/mpeg`, `Accept-Ranges: bytes`, `Content-Length`, và hỗ trợ HTTP `Range: bytes=start-end` (`206 Partial Content`) vì Safari/iOS AVPlayer thường gửi range request trước khi phát.
3. **Sleep Timer an toàn cho iOS:**
   - Hỗ trợ `15`, `30`, `45`, `60` phút, `Hết chương hiện tại`, và số phút tùy chỉnh.
   - 10 giây cuối giảm `audio.volume` dần trên trình duyệt Desktop; trên iOS (nơi `audio.volume` chỉ đọc), không ngắt nguồn âm bằng Web Audio Graph gây chết chạy nền — hiển thị trạng thái đang hạ âm và dừng sạch khi đếm về `0`.
4. **Media Session API:**
   - Cập nhật `navigator.mediaSession.metadata` với ảnh bìa dạng **PNG DataURL** (tạo qua canvas từ bìa truyện hoặc fallback `/icons/icon-512.png`, vì iOS không hiển thị `image/svg+xml` trên màn hình khóa).
   - Gắn đầy đủ handler: `play`, `pause`, `previoustrack` (chương trước), `nexttrack` (chương sau), `seekbackward` (lùi 1 đoạn), `seekforward` (tiến 1 đoạn).

---

## 3. Hợp đồng giao diện giữa các Module (Cross-Module Contracts)

Mọi worker dùng chung kiểu dữ liệu tại `src/types/novel.ts`. Dưới đây là các điểm xuất (exports) cố định để 3 worker code song song không xung đột:

### A. `@library-ai` xuất ra (`src/lib/db/`, `src/lib/ai/`, `src/data/`, `/api/ai`)
- **`src/lib/db/database.ts`**:
  - `db`: instance Dexie (`TruyenAmDB`)
  - `ensureSeeded(): Promise<void>`
  - `getAllNovels(): Promise<Novel[]>`
  - `getNovelById(id: string): Promise<Novel | undefined>`
  - `getChaptersByNovel(novelId: string): Promise<Chapter[]>`
  - `getChapter(novelId: string, chapterIndex: number): Promise<Chapter | undefined>`
  - `saveProgress(progress: ReadingProgress): Promise<void>`
  - `getProgress(novelId: string): Promise<ReadingProgress | undefined>`
  - `getRecentProgress(limit?: number): Promise<Array<{ progress: ReadingProgress; novel: Novel }>>`
  - `getBookmarks(novelId: string): Promise<Bookmark[]>`
  - `addBookmark(bookmark: Omit<Bookmark, "id" | "createdAt">): Promise<Bookmark>`
  - `deleteBookmark(id: string): Promise<void>`
  - `getSettings(): Promise<ReaderSettings>`
  - `saveSettings(partial: Partial<ReaderSettings>): Promise<ReaderSettings>`
  - `addNovelWithChapters(novel: Omit<Novel, "createdAt" | "updatedAt" | "chapterCount">, chapters: ParsedChapterInput[]): Promise<Novel>`
  - `appendChaptersToNovel(novelId: string, chapters: ParsedChapterInput[]): Promise<number>`
  - `deleteNovel(novelId: string): Promise<void>`
  - `exportBackup(): Promise<BackupPayload>`
  - `importBackup(payload: BackupPayload): Promise<{ novelsImported: number; chaptersImported: number }>`
- **`src/lib/db/importer.ts`**:
  - `stripSpamLines(lines: string[]): { cleaned: string[]; removedCount: number }`
  - `parseTxtToChapters(rawText: string, fallbackTitle?: string): ParsedImportResult`
  - `parseEpubBuffer(buffer: ArrayBuffer, fallbackTitle?: string): Promise<ParsedImportResult>`
  - `parseImportedFile(file: File): Promise<ParsedImportResult | BackupPayload>`
- **`src/app/api/ai/route.ts`**:
  - `POST /api/ai` nhận `AIRequestPayload` + header tùy chọn `x-gemini-api-key`, trả về `AIResponsePayload`.

### B. `@audio-tts` xuất ra (`src/lib/tts/`, `src/components/audio/`, `/api/tts`)
- **`src/lib/tts/sentenceSplitter.ts`**:
  - `splitVietnameseSentences(paragraphs: string[]): TTSSentence[]`
- **`src/lib/tts/sleepTimer.ts`**:
  - `createInitialSleepTimer(): SleepTimerState`
  - `startDurationTimer(minutes: number, nowMs?: number): SleepTimerState`
  - `startEndOfChapterTimer(): SleepTimerState`
  - `tickSleepTimer(state: SleepTimerState, nowMs?: number): { state: SleepTimerState; shouldStop: boolean }`
  - `shouldStopOnChapterEnd(state: SleepTimerState): boolean`
- **`src/lib/tts/TTSContext.tsx`**:
  - `TTSProvider` (bọc toàn app trong `src/app/layout.tsx`)
  - `useTTS()` trả về:
    - State: `isPlaying`, `isLoading`, `isActive` (true khi phiên nghe đang mở), `isFallbackMode`, `fallbackNotice`, `error`, `activeNovel`, `activeChapter`, `sentences`, `currentSentenceIndex`, `currentParagraphIndex`, `settings`, `sleepTimer`, `isExpanded`
    - Actions: `loadChapterForTTS(novel: Novel, chapter: Chapter, onRequestChapterChange?: (nextIndex: number) => Promise<Chapter | null>)`, `playFromParagraph(paragraphIndex?: number)`, `togglePlay()`, `pause()`, `stop()`, `nextSentence()`, `prevSentence()`, `jumpToParagraph(paragraphIndex: number)`, `nextChapter()`, `prevChapter()`, `updateSettings(partial: Partial<TTSSettings>)`, `setSleepTimerDuration(minutes: number)`, `setSleepTimerEndOfChapter()`, `cancelSleepTimer()`, `setExpanded(expanded: boolean)`, `previewVoice(voiceId: string, rate?: number, pitch?: number)`
- **`src/components/audio/AudioPlayerOverlay.tsx`**:
  - Component gắn trong `ReaderShell` (hoặc global layout), tự render `MiniPlayer` phía trên `safe-area-inset-bottom` và `FullPlayerSheet` (bottom-sheet). Xuất kèm `MINI_PLAYER_HEIGHT_PX = 84` để trang đọc cộng padding dưới không bị che nội dung cuối chương.
- **`src/app/api/tts/route.ts`**:
  - `GET /api/tts?text=...&voice=...&rate=...&pitch=...` và `POST /api/tts` trả về MP3 chuẩn (`Content-Type: audio/mpeg`, `Accept-Ranges: bytes`).

### C. `@ui-reader` xuất ra (`src/components/reader/`, `src/styles/`, `src/app/read/`, `src/app/layout.tsx`)
- **`src/app/layout.tsx`**: Root layout tải 4 font Google (`Literata`, `Lora`, `Merriweather`, `Be Vietnam Pro`), thiết lập `viewportFit: 'cover'`, Apple Web App metadata, bọc `TTSProvider`, đăng ký Service Worker `/sw.js`, và nhúng `BlueLightOverlay` toàn cục (lắng nghe custom event `truyenam:settings-updated` hoặc đọc setting).
- **`src/styles/globals.css`**: 5 theme bảo vệ mắt (`[data-reader-theme="sepia"|"matcha"|"warm-light"|"soft-dark"|"oled-black"]`), class tiện ích safe-area, chống zoom input iOS (`>= 16px`), `100dvh`, GPU transform transitions cho 144Hz.
- **`src/app/read/[novelId]/page.tsx`** & **`src/app/read/[novelId]/[chapterIndex]/page.tsx`**: Trang đọc hoàn chỉnh tích hợp `useTTS()`, `<AudioPlayerOverlay />`, mục lục sidebar/drawer, bookmark ghi chú, bảng cài đặt đọc, bộ lọc ánh sáng xanh, và ngăn kéo Trợ lý AI (gọi `POST /api/ai`).

---

## 4. Chạy trên mạng LAN (ASUS TUF F15 → iPhone 11 Pro Max)

```bash
npm run dev:lan
```
Sau đó mở Safari trên iPhone và truy cập `http://<IP-LAN-của-laptop>:3000`, chọn **Chia sẻ → Thêm vào Màn hình chính (Add to Home Screen)** để dùng ở chế độ PWA toàn màn hình.
