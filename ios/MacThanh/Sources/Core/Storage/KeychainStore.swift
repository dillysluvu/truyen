import Foundation
import Security

public enum KeychainStoreError: LocalizedError, Sendable {
    case invalidValueEncoding
    case unexpectedItemData
    case unhandledError(OSStatus)

    public var errorDescription: String? {
        switch self {
        case .invalidValueEncoding:
            return "Không thể mã hóa chuỗi bí mật sang UTF-8."
        case .unexpectedItemData:
            return "Dữ liệu trong Keychain không hợp lệ."
        case .unhandledError(let status):
            return "Lỗi Keychain (mã \(status))."
        }
    }
}

public enum KeychainKeys: Sendable {
    public static let geminiApiKey = "geminiApiKey"
    public static let azureSpeechKey = "azureSpeechKey"
    public static let azureSpeechRegion = "azureSpeechRegion"
    public static let webdavPassword = "webdavPassword"
    public static let githubGistToken = "githubGistToken"
    public static let lanSyncToken = "lanSyncToken"
}

public final class KeychainStore: KeychainStoring, @unchecked Sendable {
    private let service: String
    private let lock = NSLock()

    public init(service: String = "com.macthanh.app") {
        self.service = service
    }

    public func saveSecret(_ value: String, forKey key: String) throws {
        guard let data = value.data(using: .utf8) else {
            throw KeychainStoreError.invalidValueEncoding
        }

        lock.lock()
        defer { lock.unlock() }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]

        let attributesToUpdate: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]

        let updateStatus = SecItemUpdate(query as CFDictionary, attributesToUpdate as CFDictionary)
        if updateStatus == errSecSuccess {
            return
        }

        if updateStatus != errSecItemNotFound {
            throw KeychainStoreError.unhandledError(updateStatus)
        }

        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        guard addStatus == errSecSuccess else {
            throw KeychainStoreError.unhandledError(addStatus)
        }
    }

    public func loadSecret(forKey key: String) throws -> String? {
        lock.lock()
        defer { lock.unlock() }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)

        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw KeychainStoreError.unhandledError(status)
        }
        guard let data = item as? Data,
              let string = String(data: data, encoding: .utf8) else {
            throw KeychainStoreError.unexpectedItemData
        }
        return string
    }

    public func deleteSecret(forKey key: String) throws {
        lock.lock()
        defer { lock.unlock() }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]

        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainStoreError.unhandledError(status)
        }
    }
}
