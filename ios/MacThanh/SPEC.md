# Mặc Thanh iOS Native — Architecture Specification

## 1. Overview
**Mặc Thanh iOS** is the native SwiftUI + SwiftData + AVAudioEngine client for the **Mặc Thanh** Vietnamese web-novel reader & neural audiobook platform (`ios/MacThanh/`).
- **Minimum OS**: iOS 17.0+
- **Swift Language Version**: Swift 5.10
- **UI & Persistence**: SwiftUI, SwiftData, WidgetKit, ActivityKit, AppIntents
- **Audio & Background**: AVFoundation (`AVAudioEngine`, `AVAudioPlayerNode`), `BGTaskScheduler`, `MPNowPlayingInfoCenter` / `MPRemoteCommandCenter`
- **Sync & Import**: `ZIPFoundation` (EPUB parsing), `Compression` (`COMPRESSION_ZLIB` / gzip for `TRUYENAM1Z:`), `Network` (`NWListener` / `NWBrowser` Bonjour `_macthanh-sync._tcp`), `Security` (Keychain)

---

## 2. Identifiers & App Group

| Target | Bundle Identifier | Product Type | Entitlements |
| --- | --- | --- | --- |
| `MacThanh` | `com.macthanh.app` | `application` | `MacThanh.entitlements` |
| `MacThanhWidgets` | `com.macthanh.app.widgets` | `app-extension` | `MacThanhWidgets.entitlements` |
| `MacThanhShareExtension` | `com.macthanh.app.share` | `app-extension` | `MacThanhShareExtension.entitlements` |
| `MacThanhTests` | `com.macthanh.app.tests` | `bundle.unit-test` | — |

- **Bundle ID Prefix**: `com.macthanh`
- **App Group ID**: `group.com.macthanh.app` (configured on `MacThanh`, `MacThanhWidgets`, and `MacThanhShareExtension`)
- **Bonjour Service Type**: `_macthanh-sync._tcp`
- **Background Task ID**: `com.macthanh.app.tts-prefetch`

---

## 3. Module Ownership & Directory Layout

```text
ios/MacThanh/
├── SPEC.md
├── project.yml
├── MacThanh.entitlements
├── MacThanhWidgets.entitlements
├── MacThanhShareExtension.entitlements
├── PrivacyInfo.xcprivacy
├── Resources/
│   ├── Assets.xcassets/
│   └── Fonts/                        # Literata, Lora, Merriweather, Be Vietnam Pro (.ttf)
├── Sources/
│   ├── App/                          # MacThanhApp, RootNavigation, AppEnvironment
│   ├── Core/
│   │   ├── Models/
│   │   │   ├── DomainModels.swift    # [Architect] Wire DTOs, Enums, 6-voice Vietnamese roster
│   │   │   ├── SwiftDataEntities.swift # [Architect] @Model persistence & DTO mappers
│   │   │   ├── ThemeTokens.swift     # [Architect] Extension-safe 5 Thư Các Hiện Đại palettes
│   │   │   └── SharedWidgetModels.swift # [Architect] Extension-safe App Group & Live Activity models
│   │   ├── Protocols/
│   │   │   └── ServiceProtocols.swift # [Architect] Core Sendable/@MainActor service contracts
│   │   ├── Intents/
│   │   │   └── MacThanhWidgetIntents.swift # AppIntents shared with MacThanhWidgets
│   │   ├── Storage/                  # SwiftData LibraryStore, KeychainStore
│   │   ├── Importer/                 # EPUB (ZIPFoundation), TXT, JSON Backup importer
│   │   ├── Sync/                     # SyncCode (TRUYENAM1 / TRUYENAM1Z) + Bonjour LAN sync
│   │   └── AI/                       # Gemini client + AI cache
│   ├── Audio/                        # TTS normalizer, sentence splitter, Edge/TikTok/Gemini providers, AVAudioEngine, ambient synth, sleep timer, Now Playing
│   └── Features/                     # Library, Reader, Audio Sheet, Settings, Studio, Sync UI
├── Extensions/
│   ├── MacThanhWidgets/              # Home Screen / Lock Screen Widgets & Dynamic Island Live Activity
│   └── ShareExtension/               # iOS Share Sheet handler for .epub / .txt / .json / raw text
└── Tests/
    └── MacThanhTests/                # Unit & wire-compatibility tests
```

---

## 4. Extension-Safe Shared Files Rule

Both `MacThanhWidgets` and `MacThanhShareExtension` compile with `APPLICATION_EXTENSION_API_ONLY = YES`.
1. **ZERO main-app-only APIs** in any file compiled into extension targets:
   - Never use `UIApplication.shared`
   - Never import `SwiftData`, `AVFoundation`, `BackgroundTasks`, or `ZIPFoundation` inside shared extension files.
2. **Explicit source lists in `project.yml`**:
   - `MacThanhWidgets` ONLY compiles `Extensions/MacThanhWidgets/**` plus:
     - `Sources/Core/Models/ThemeTokens.swift` (`import SwiftUI` only)
     - `Sources/Core/Models/SharedWidgetModels.swift` (`import Foundation`, `import ActivityKit`)
     - `Sources/Core/Intents/MacThanhWidgetIntents.swift` (`import AppIntents`, `import Foundation`)
   - `MacThanhShareExtension` ONLY compiles `Extensions/ShareExtension/**` plus:
     - `Sources/Core/Models/SharedWidgetModels.swift`
   - `ThemeTokens.swift` and `SharedWidgetModels.swift` MUST NOT reference types from `DomainModels.swift` or `SwiftDataEntities.swift`.

---

## 5. Wire Compatibility with Mặc Thanh Web

### 5.1 `BackupPayload` (Version 1 JSON)
Must remain 100% compatible with `src/types/novel.ts` and `src/lib/db/importer.ts`:
- `version`: `1`
- `exportedAt`: Epoch milliseconds (`Int64`, matching JS `Date.now()`)
- `appName`: `"Mặc Thanh"` or `"Truyện Âm"`
- `novels`: `[NovelDTO]`
- `chapters`: `[ChapterDTO]` (`id` formatted as `"\(novelId)::\(index)"`, 1-based `index`)
- `progress`: `[ReadingProgressDTO]` (`chapterIndex` 1-based, `paragraphIndex` 0-based, `scrollPercent` `0...100`, `lastReadAt` epoch ms)
- `bookmarks`: `[BookmarkDTO]`
- `settings`: `ReaderSettings`

### 5.2 Secret Handling
- `geminiApiKey`, `azureSpeechKey`, and `azureSpeechRegion` are stored strictly in iOS Keychain (`KeychainStoring`), NEVER in `UserDefaults` or Sync Codes.
- `ReaderSettings` keeps these fields optional for inbound web backup migration only, and omits them when encoding wire payloads (`SyncPayload` / `BackupPayload`).

### 5.3 Sync Code Wire Format (`TRUYENAM1:` & `TRUYENAM1Z:`)
Must remain 100% compatible with `src/lib/db/syncCode.ts`:
- **Plain**: `TRUYENAM1:<base64url(utf8(json))>` (base64url uses `-` and `_`, with trailing `=` padding stripped).
- **Gzip**: `TRUYENAM1Z:<base64url(gzip(utf8(json)))>` (RFC 1952 gzip header `0x1f 0x8b`, deflate payload, CRC32 + ISIZE trailer).
- **JSON Schema (`SyncPayload`)**:
  - `v`: `1`
  - `exportedAt`: Epoch milliseconds (`Int64`)
  - `progress`: `[ReadingProgressDTO]`
  - `bookmarks`: `[BookmarkDTO]`
  - `settings`: Optional `SyncSettingsDTO` (strictly excludes `id`, `updatedAt`, `geminiApiKey`, `azureSpeechKey`, `azureSpeechRegion`).
- **Merge Semantics**:
  - Progress merges by newest `lastReadAt` (never regresses newer reading progress).
  - Bookmarks deduplicate by `id` and `(novelId, chapterIndex, paragraphIndex, lowercased trimmed note)`.
  - Settings merge without overwriting local Keychain credentials.

### 5.4 Curated Vietnamese Neural Voice Roster
Must preserve all 6 curated voice IDs and legacy migration mappings from `src/types/novel.ts`:
- `tiktok-huong` (default)
- `edge-emma`
- `pro-nu-bac-sang`
- `tiktok-bv560`
- `tiktok-bv075`
- `pro-nam-bac-am`
Plus `VietnameseNeuralVoices.legacyVoiceMap` for automatic migration of legacy Edge/TikTok/Gemini voice IDs.
