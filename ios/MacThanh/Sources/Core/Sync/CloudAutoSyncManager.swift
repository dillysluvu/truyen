import Foundation
import Observation

@Observable
@MainActor
public final class CloudAutoSyncManager {
    private static let configDefaultsKey = "macthanh.cloudSyncConfig.v1"

    public private(set) var config: CloudSyncConfig
    public private(set) var isSyncing: Bool = false
    public private(set) var lastSyncMessage: String?
    public private(set) var lastSyncError: String?

    private let store: LibraryStoring
    private let keychain: KeychainStoring
    private let codec: SyncCodeCoding
    private let urlSession: URLSession
    private let defaultsSuiteName: String?
    @ObservationIgnored
    private let debounceBox = DebounceTaskBox()

    public init(
        store: LibraryStoring,
        keychain: KeychainStoring,
        codec: SyncCodeCoding = SyncCodeCodec(),
        urlSession: URLSession = .shared,
        defaultsSuiteName: String? = nil
    ) {
        self.store = store
        self.keychain = keychain
        self.codec = codec
        self.urlSession = urlSession
        self.defaultsSuiteName = defaultsSuiteName
        self.config = Self.loadConfig(suiteName: defaultsSuiteName)
    }

    deinit {
        debounceBox.cancel()
    }

    // MARK: - Configuration & Keychain Secrets

    public func updateConfig(_ newConfig: CloudSyncConfig) {
        self.config = newConfig
        persistConfig(newConfig)
    }

    public func saveSecret(_ secret: String, for provider: CloudSyncProviderKind) throws {
        guard let key = keychainKey(for: provider) else { return }
        let trimmed = secret.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            try keychain.deleteSecret(forKey: key)
        } else {
            try keychain.saveSecret(trimmed, forKey: key)
        }
    }

    public func loadSecret(for provider: CloudSyncProviderKind) -> String {
        guard let key = keychainKey(for: provider) else { return "" }
        return (try? keychain.loadSecret(forKey: key)) ?? ""
    }

    // MARK: - Sync Actions

    public func testConnection() async throws -> String {
        let client = try buildActiveClient()
        let message = try await client.testConnection()
        lastSyncError = nil
        lastSyncMessage = message
        return message
    }

    public func autoSyncIfEnabled() async {
        guard config.provider != .none, config.autoSyncEnabled else { return }
        await syncNow()
    }

    public func scheduleDebouncedAutoSync(delaySeconds: Double = 2.0) {
        guard config.provider != .none, config.autoSyncEnabled else { return }
        let delayNs = UInt64(max(0.2, delaySeconds) * 1_000_000_000)
        let task = Task { [weak self] in
            try? await Task.sleep(nanoseconds: delayNs)
            guard !Task.isCancelled else { return }
            await self?.syncNow()
        }
        debounceBox.replace(with: task)
    }

    public func syncNow() async {
        guard !isSyncing else { return }
        isSyncing = true
        defer { isSyncing = false }

        do {
            let client = try buildActiveClient()
            let remote = try await client.pull()

            var mergeSummary = SyncMergeResult()
            if let remote {
                mergeSummary = try await codec.merge(payload: remote, into: store)
            }

            let mergedLocal = try await buildLocalSyncPayload()
            let shouldPush = Self.needsPush(local: mergedLocal, remote: remote)
            if shouldPush {
                try await client.push(payload: mergedLocal)
            }

            var updatedConfig = config
            updatedConfig.lastSyncedAt = EpochMillis.now()
            updateConfig(updatedConfig)

            lastSyncError = nil
            lastSyncMessage = formatSuccessMessage(
                merged: mergeSummary,
                didPush: shouldPush
            )
        } catch {
            lastSyncError = error.localizedDescription
        }
    }

    // MARK: - Private Builders

    private func buildActiveClient() throws -> CloudSyncing {
        let trimmedURL = config.endpointURL.trimmingCharacters(in: .whitespacesAndNewlines)

        switch config.provider {
        case .none:
            throw CloudSyncError.invalidConfiguration("Chưa chọn phương thức đồng bộ đám mây.")

        case .webdav:
            guard let url = URL(string: trimmedURL),
                  let scheme = url.scheme?.lowercased(),
                  scheme == "http" || scheme == "https" else {
                throw CloudSyncError.invalidConfiguration("Địa chỉ WebDAV không hợp lệ.")
            }
            let password = loadSecret(for: .webdav)
            return WebDAVSyncClient(
                endpointURL: url,
                username: config.username.trimmingCharacters(in: .whitespacesAndNewlines),
                password: password,
                urlSession: urlSession
            )

        case .githubGist:
            let token = loadSecret(for: .githubGist)
            guard !token.isEmpty else {
                throw CloudSyncError.unauthorized("Vui lòng nhập GitHub Token (quyền gist) trong Cài đặt.")
            }
            return GitHubGistSyncClient(
                token: token,
                gistId: config.gistId,
                urlSession: urlSession,
                onGistIdResolved: { [weak self] resolvedId in
                    Task { @MainActor [weak self] in
                        guard let self, self.config.gistId != resolvedId else { return }
                        var updated = self.config
                        updated.gistId = resolvedId
                        self.updateConfig(updated)
                    }
                }
            )

        case .lanWebServer:
            guard let url = URL(string: trimmedURL),
                  let scheme = url.scheme?.lowercased(),
                  scheme == "http" || scheme == "https" else {
                throw CloudSyncError.invalidConfiguration("Địa chỉ LAN Web Server không hợp lệ (ví dụ: http://192.168.1.10:3000).")
            }
            let token = loadSecret(for: .lanWebServer)
            return WebServerSyncClient(
                baseURL: url,
                token: token,
                urlSession: urlSession
            )
        }
    }

    private func buildLocalSyncPayload() async throws -> SyncPayload {
        let progress = try await store.fetchAllProgress()
        let bookmarks = try await store.fetchBookmarks(novelId: nil)
        let settings = try await store.loadReaderSettings()
        return SyncPayload(
            v: 1,
            exportedAt: EpochMillis.now(),
            progress: progress,
            bookmarks: bookmarks,
            settings: codec.sanitizeSettings(settings)
        )
    }

    private func keychainKey(for provider: CloudSyncProviderKind) -> String? {
        switch provider {
        case .none:
            return nil
        case .webdav:
            return KeychainKeys.webdavPassword
        case .githubGist:
            return KeychainKeys.githubGistToken
        case .lanWebServer:
            return KeychainKeys.lanSyncToken
        }
    }

    private func formatSuccessMessage(merged: SyncMergeResult, didPush: Bool) -> String {
        if merged.progressMerged == 0 && merged.bookmarksAdded == 0 && !merged.settingsUpdated {
            return didPush ? "Đã tải đồng bộ lên máy chủ." : "Dữ liệu đã đồng bộ mới nhất."
        }
        return "Đã đồng bộ (+\(merged.progressMerged) tiến độ, +\(merged.bookmarksAdded) dấu trang)\(didPush ? " & đẩy lên máy chủ" : "")."
    }

    private static func needsPush(local: SyncPayload, remote: SyncPayload?) -> Bool {
        guard let remote else { return true }

        let remoteProgressMap = Dictionary(
            remote.progress.map { ($0.novelId, $0) },
            uniquingKeysWith: { first, second in
                second.lastReadAt > first.lastReadAt ? second : first
            }
        )

        for localItem in local.progress {
            guard let remoteItem = remoteProgressMap[localItem.novelId] else {
                return true
            }
            if localItem.lastReadAt > remoteItem.lastReadAt {
                return true
            }
        }

        let remoteBookmarkIds = Set(remote.bookmarks.map(\.id).filter { !$0.isEmpty })
        for bm in local.bookmarks where !bm.id.isEmpty && !remoteBookmarkIds.contains(bm.id) {
            return true
        }

        if let localSettings = local.settings, remote.settings != localSettings {
            return true
        }

        return false
    }

    private static func activeDefaults(suiteName: String?) -> UserDefaults {
        if let suiteName, let suite = UserDefaults(suiteName: suiteName) {
            return suite
        }
        return SharedAppGroup.sharedDefaults ?? .standard
    }

    private static func loadConfig(suiteName: String?) -> CloudSyncConfig {
        let defaults = activeDefaults(suiteName: suiteName)
        guard let data = defaults.data(forKey: configDefaultsKey),
              let decoded = try? JSONDecoder().decode(CloudSyncConfig.self, from: data) else {
            return .default
        }
        return decoded
    }

    private func persistConfig(_ cfg: CloudSyncConfig) {
        guard let data = try? JSONEncoder().encode(cfg) else { return }
        Self.activeDefaults(suiteName: defaultsSuiteName).set(data, forKey: Self.configDefaultsKey)
    }
}

private final class DebounceTaskBox: @unchecked Sendable {
    private let lock = NSLock()
    private var task: Task<Void, Never>?

    func replace(with newTask: Task<Void, Never>) {
        lock.lock()
        let previous = task
        task = newTask
        lock.unlock()
        previous?.cancel()
    }

    func cancel() {
        lock.lock()
        let current = task
        task = nil
        lock.unlock()
        current?.cancel()
    }
}
