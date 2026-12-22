# Mặc Thanh iOS Native (`ios/MacThanh`)

Ứng dụng đọc truyện chữ & nghe sách nói AI tiếng Việt nguyên bản trên iOS 17+ (SwiftUI, SwiftData, AVAudioEngine, WidgetKit, Live Activity, Share Extension), tương thích dữ liệu 100% với **Mặc Thanh Web**.

---

## 1. Cấu trúc dự án

```text
ios/MacThanh/
├── SPEC.md                               # Đặc tả kiến trúc, App Group, định dạng đồng bộ Web
├── project.yml                           # Cấu hình XcodeGen (4 targets: MacThanh, Widgets, Share, Tests)
├── PrivacyInfo.xcprivacy                 # Privacy Manifest (UserDefaults, FileTimestamp, DiskSpace, BootTime)
├── MacThanh.entitlements                 # Entitlements cho app chính (group.com.macthanh.app)
├── MacThanhWidgets.entitlements          # Entitlements cho Widget & Dynamic Island
├── MacThanhShareExtension.entitlements   # Entitlements cho Share Sheet Extension
├── scripts/
│   └── fetch_fonts.sh                    # Tải 17 file font tĩnh tiếng Việt (Literata, Lora, Merriweather, Be Vietnam Pro)
├── Resources/
│   ├── Assets.xcassets/                  # AppIcon & AccentColor
│   └── Fonts/                            # Thư mục đích khi chạy fetch_fonts.sh (không commit file .ttf nặng)
├── Sources/
│   ├── App/                              # MacThanhApp, RootView, AppEnvironment
│   ├── Core/
│   │   ├── Models/                       # DomainModels, SwiftDataEntities, ThemeTokens, SharedWidgetModels
│   │   ├── Protocols/                    # ServiceProtocols (Sendable / @MainActor contracts)
│   │   ├── Intents/                      # AppIntents cho Widget, Dynamic Island & Siri Shortcuts
│   │   ├── Storage/                      # SwiftDataLibraryStore, KeychainStore, AppGroupSnapshotStore, SeedNovelLoader
│   │   ├── Importer/                     # EPUBNovelImporter (ZIPFoundation), TXTNovelImporter, VietnameseSpamStripper
│   │   ├── Sync/                         # SyncCodeCodec (TRUYENAM1/TRUYENAM1Z), QRCodeHelper, BonjourLanSyncService
│   │   ├── AI/                           # GeminiAPIClient, CharacterLoreExtractor (chống spoil)
│   │   └── Theme/                        # ThemeManager, FontRegistrar, BlueLightFilterOverlay, BookCoverView
│   ├── Audio/                            # Normalizer, SentenceSplitter, Edge/TikTok/Gemini/AVSpeech, DualBusAudioEngine, SleepTimer, DiskCache, Prefetch, NowPlaying
│   └── Features/                         # Library, Reader, AudioPlayer, AI Studio, Settings
├── Extensions/
│   ├── MacThanhWidgets/                  # Home Screen / Lock Screen Widget & Live Activity / Dynamic Island
│   └── ShareExtension/                   # Nhập .epub / .txt / .json / văn bản từ Share Sheet iOS
└── Tests/
    └── MacThanhTests/                    # Bộ test XCTest (DataSyncTests, AudioTTSTests, AIStudioTests)
```

---

## 2. Build `.ipa` tự động qua GitHub Actions

Workflow CI nằm tại [`.github/workflows/ios-ipa.yml`](../../.github/workflows/ios-ipa.yml), chạy trên `macos-latest` và tự động kích hoạt khi:
- Chạy thủ công qua tab **Actions → Build Mặc Thanh iOS (.ipa) → Run workflow** (`workflow_dispatch`).
- Push vào nhánh `main` có thay đổi trong `ios/MacThanh/**` hoặc `.github/workflows/ios-ipa.yml`.
- Push tag phát hành dạng `v*` (ví dụ `v1.0.0`) — tự động đính kèm file `MacThanh-unsigned.ipa` vào **GitHub Release**.

### Các bước CI thực hiện
1. Cài đặt XcodeGen (`brew install xcodegen`).
2. Chạy `bash ios/MacThanh/scripts/fetch_fonts.sh` để tải đủ 17 file font tĩnh vào `ios/MacThanh/Resources/Fonts/` và kiểm tra khớp 100% `UIAppFonts` trong `project.yml`.
3. Sinh `MacThanh.xcodeproj` từ `project.yml` (`xcodegen generate --spec project.yml`).
4. Tự động tìm iPhone Simulator khả dụng và chạy toàn bộ unit test `MacThanhTests`.
5. Build bản `Release` không ký (`CODE_SIGNING_ALLOWED=NO`) cho `iphoneos` và đóng gói `Payload/MacThanh.app` thành `MacThanh-unsigned.ipa`.
6. Tải lên artifact `MacThanh-unsigned.ipa` (hoặc gắn vào GitHub Release nếu là tag `v*`).

### Build cục bộ trên máy Mac
```bash
bash ios/MacThanh/scripts/fetch_fonts.sh
cd ios/MacThanh
xcodegen generate --spec project.yml
open MacThanh.xcodeproj
```

---

## 2b. Build `.ipa` trên Linux/Windows bằng xtool (không cần Mac)

Ngoài CI macOS, dự án có sẵn cấu hình **xtool** (`Package.swift` + `xtool.yml` + 3 file `Info.xtool.plist`) để build `.ipa` không ký ngay trên Linux/Windows.

### Chuẩn bị một lần
1. **Swift 6.4+** (xtool yêu cầu):
   ```bash
   curl -O https://download.swift.org/swiftly/linux/swiftly-$(uname -m).tar.gz
   tar zxf swiftly-*.tar.gz && ./swiftly init --quiet-shell-followup
   swiftly install 6.4.4
   ```
2. **xtool** (bản 1.26+):
   ```bash
   curl -fL https://github.com/xtool-org/xtool/releases/latest/download/xtool-$(uname -m).AppImage -o ~/.local/bin/xtool
   chmod +x ~/.local/bin/xtool
   ```
3. **Xcode.xip** (bắt buộc — xtool cần iOS SDK nằm trong Xcode):
   - Đăng nhập https://developer.apple.com/download/all/?q=Xcode (Apple ID miễn phí), tải `Xcode.xip` và đồng ý license.
   - Cài SDK: `cd ios/MacThanh && bash scripts/xtool-build.sh --install-sdk ~/Downloads/Xcode_27.1.xip`
   - Lưu ý: Apple's Xcode and Apple SDKs Agreement hạn chế dùng iOS SDK trên phần cứng không phải Apple; chỉ cài nếu bạn chấp nhận điều đó.

### Build
```bash
cd ios/MacThanh
bash scripts/xtool-build.sh              # → xtool/MacThanh.ipa (không ký)
bash scripts/xtool-build.sh --sign       # ký luôn (cần đăng nhập Apple ID: xtool auth)
```

> Đăng nhập Apple ID: `xtool auth login` → chọn `1` (Password) → nhập Apple ID + mật khẩu → mã 2FA.
> Nếu Apple từ chối gửi SMS (lỗi HTTP 500 / mã -28248), bản xtool đã vá trên máy này
> (`~/.local/bin/xtool`, build từ 1.26.0 + PR #508) sẽ tự chuyển sang xác thực qua thiết bị
> tin cậy. Khi đó mở https://account.apple.com, đăng nhập cùng Apple ID để nhận mã trên
> iPhone/iPad, rồi nhập mã đó vào prompt `Code:` của xtool (xem discussion #368 của xtool).
> Bản gốc được giữ tại `~/.local/bin/xtool.bak-1.26.0`.
Script tự kiểm tra Swift/xtool/SDK/font, báo thiếu gì và dừng đúng chỗ.

**Đã build thành công trên máy này** (Xcode_27.3.xip, Swift 6.4.4, xtool 1.26.0):
`xtool/MacThanh.ipa` — 18 MB, arm64, đủ 2 extension (Widgets + Share), 17 font, PrivacyInfo.

> Ghi chú kỹ thuật: xtool 1.26.0 ghim OpenAppleMacros v1.4.1 (thiếu macro SwiftData
> `@Model`/`@Attribute`). Script tự tải v1.5.0 và thay `OpenAppleMacrosServer` trong
> SDK (các file `.so` chỉ là stub 0 byte). Nếu bạn cài SDK mới, script tự vá lại.
> `xtool-src/` chứa symlink để SwiftPM biên dịch extension cùng các file model dùng chung
> (XcodeGen gộp chung module, SwiftPM thì không).

> Ghi chú: `Package.swift`/`xtool.yml` phản chiếu `project.yml` (app + Widgets + Share Extension). Khi thêm file Swift mới, SwiftPM tự nhận theo thư mục nên không cần sửa `Package.swift`; khi thêm target mới thì cập nhật cả hai.

---

## 3. Đổi `PRODUCT_BUNDLE_IDENTIFIER` khi tự ký bằng tài khoản Apple cá nhân

Mặc định dự án dùng Bundle ID gốc `com.macthanh.app` và App Group `group.com.macthanh.app`. Nếu bạn build trực tiếp từ Xcode bằng tài khoản Apple ID cá nhân (Personal Team) hoặc muốn tránh trùng Bundle ID:

1. Mở `ios/MacThanh/project.yml` và đổi thống nhất:
   - `options.bundleIdPrefix`: ví dụ `com.<ten-cua-ban>.macthanh`
   - `MacThanh`: `PRODUCT_BUNDLE_IDENTIFIER: com.<ten-cua-ban>.macthanh.app`
   - `MacThanhWidgets`: `PRODUCT_BUNDLE_IDENTIFIER: com.<ten-cua-ban>.macthanh.app.widgets`
   - `MacThanhShareExtension`: `PRODUCT_BUNDLE_IDENTIFIER: com.<ten-cua-ban>.macthanh.app.share`
   - `MacThanhTests`: `PRODUCT_BUNDLE_IDENTIFIER: com.<ten-cua-ban>.macthanh.app.tests`
2. Nếu tự ký bằng Xcode với tài khoản cá nhân có giới hạn App Group, cập nhật cùng một tên App Group (ví dụ `group.com.<ten-cua-ban>.macthanh.app`) ở cả:
   - `ios/MacThanh/project.yml` (3 mục `entitlements.properties.com.apple.security.application-groups`)
   - 3 file `.entitlements` (`MacThanh.entitlements`, `MacThanhWidgets.entitlements`, `MacThanhShareExtension.entitlements`)
   - `SharedAppGroup.id` trong `ios/MacThanh/Sources/Core/Models/SharedWidgetModels.swift`
   - `BGTaskSchedulerPermittedIdentifiers` nếu đổi prefix app chính.
3. Chạy lại `cd ios/MacThanh && xcodegen generate --spec project.yml` trước khi build trong Xcode.

---

## 4. Cài đặt `MacThanh-unsigned.ipa` lên iPhone / iPad

Tải file `MacThanh-unsigned.ipa` từ GitHub Actions Artifact hoặc mục Releases rồi cài bằng một trong các công cụ sau:

### Cách 1: SideStore (Khuyên dùng cho máy không Jailbreak, tự làm mới trên iPhone)
1. Tải `MacThanh-unsigned.ipa` vào ứng dụng **Tệp (Files)** trên iPhone.
2. Mở **SideStore** (đã kết nối WireGuard VPN nội bộ) → nhấn `+` → chọn `MacThanh-unsigned.ipa`.
3. Khi SideStore hỏi giữ hay xóa App Extensions:
   - Chọn **Keep App Extensions** nếu tài khoản Apple ID miễn phí của bạn còn trống slot App ID (tổng tối đa 10 App ID / 7 ngày; app chính + Widget + Share Extension chiếm 3 App ID).
   - Chọn **Remove App Extensions** nếu muốn tiết kiệm slot App ID (app chính vẫn đọc, nghe TTS, AI và đồng bộ bình thường).

### Cách 2: AltStore
1. Mở **AltServer** trên Mac/Windows và cắm cáp hoặc bật Wi-Fi sync với iPhone.
2. Trên iPhone mở **AltStore** → tab **My Apps** → nhấn `+` → chọn `MacThanh-unsigned.ipa`.
3. Đăng nhập Apple ID để AltStore tự ký lại Bundle ID và App Group tương ứng cho thiết bị.

### Cách 3: TrollStore (iOS hỗ trợ CoreTrust bug)
1. Chia sẻ `MacThanh-unsigned.ipa` sang **TrollStore** → nhấn **Install**.
2. TrollStore giữ nguyên toàn bộ quyền hệ thống, App Group, Widget, Dynamic Island và Share Extension vĩnh viễn không cần làm mới sau 7 ngày.

---

## 5. Đồng bộ dữ liệu với Mặc Thanh Web & thiết bị khác

Mặc Thanh iOS hỗ trợ 3 cơ chế đồng bộ không cần tài khoản máy chủ:

### 5.1. Mã đồng bộ `TRUYENAM1:` / `TRUYENAM1Z:` & QR Code
- **Mặc Thanh Web → iOS**:
  1. Trên web, mở **Đồng bộ / Sao lưu** để tạo mã `TRUYENAM1Z:...` (nén RFC 1952 gzip) hoặc mã QR.
  2. Trên iOS, vào **Tủ Sách → `+` → Mã đồng bộ & QR** (hoặc biểu tượng QR trên banner), chuyển sang **Nhập mã** → dán chuỗi hoặc nhấn **Quét QR**.
- **iOS → Mặc Thanh Web**:
  1. Trong **Mã đồng bộ & QR → Xuất mã**, sao chép chuỗi `TRUYENAM1Z:` hoặc đưa mã QR cho thiết bị kia quét.
- **Bảo mật**: Mã đồng bộ chỉ chứa tiến độ đọc, dấu trang và giao diện đọc; **không bao giờ** xuất `geminiApiKey` hay `azureSpeechKey` lưu trong iOS Keychain. Khi gộp dữ liệu, tiến độ mới hơn (`lastReadAt` lớn hơn) luôn được giữ lại và dấu trang tự động chống trùng.

### 5.2. Sao lưu & Khôi phục toàn bộ JSON (`BackupPayload` v1)
- Bao gồm toàn bộ truyện, nội dung chương, tiến độ đọc, dấu trang và cấu hình đọc (không gồm API key).
- Truy cập qua **Tủ Sách → `+` → Sao lưu & Khôi phục** hoặc **Cài đặt → Sao lưu & Khôi phục JSON (v1)**.
- File `.json` xuất từ Mặc Thanh Web (hoặc Truyện Âm) có thể mở trực tiếp từ ứng dụng **Tệp (Files)**, **Share Sheet**, hoặc nút **Chọn tệp sao lưu (.json)** trong app.
- Nếu tệp backup cũ từ Web có kèm `geminiApiKey`, Mặc Thanh iOS sẽ tự động di trú khóa đó vào **iOS Keychain** an toàn và xóa khỏi cấu hình thuần.

### 5.3. Đồng bộ Wi-Fi nội bộ qua Bonjour LAN (`_macthanh-sync._tcp`)
1. Đảm bảo hai thiết bị iOS cùng kết nối chung một mạng Wi-Fi (cấp quyền **Mạng cục bộ / Local Network** khi iOS hỏi).
2. Trên cả hai máy, vào **Cài đặt → Đồng bộ Wi-Fi nội bộ (Bonjour)**.
3. Bật **Phát thiết bị này** trên máy nhận và **Tìm thiết bị gần** trên máy gửi → chọn thiết bị đích và nhấn **Đồng bộ**.
