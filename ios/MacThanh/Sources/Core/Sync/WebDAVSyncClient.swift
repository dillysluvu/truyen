import Foundation

public enum CloudSyncError: LocalizedError, Sendable {
    case invalidConfiguration(String)
    case unauthorized(String)
    case serverError(Int, String)
    case networkFailure(String)
    case invalidResponse

    public var errorDescription: String? {
        switch self {
        case .invalidConfiguration(let message):
            return message
        case .unauthorized(let message):
            return message
        case .serverError(let code, let detail):
            return "Máy chủ đồng bộ lỗi HTTP \(code): \(detail)"
        case .networkFailure(let detail):
            return "Lỗi mạng đồng bộ: \(detail)"
        case .invalidResponse:
            return "Dữ liệu đồng bộ từ máy chủ không hợp lệ."
        }
    }
}

public final class WebDAVSyncClient: CloudSyncing {
    private let fileURL: URL
    private let parentDirectoryURL: URL
    private let authHeader: String
    private let urlSession: URLSession

    public init(
        endpointURL: URL,
        username: String,
        password: String,
        urlSession: URLSession = .shared
    ) {
        if endpointURL.path.lowercased().hasSuffix(".json") {
            self.fileURL = endpointURL
            self.parentDirectoryURL = endpointURL.deletingLastPathComponent()
        } else {
            self.parentDirectoryURL = endpointURL
            self.fileURL = endpointURL.appendingPathComponent("macthanh-sync.json")
        }

        let credentials = "\(username):\(password)"
        let encoded = Data(credentials.utf8).base64EncodedString()
        self.authHeader = "Basic \(encoded)"
        self.urlSession = urlSession
    }

    public func push(payload: SyncPayload) async throws {
        let sanitized = SyncPayload(
            v: 1,
            exportedAt: payload.exportedAt > 0 ? payload.exportedAt : EpochMillis.now(),
            progress: payload.progress,
            bookmarks: payload.bookmarks,
            settings: payload.settings
        )
        let body = try JSONEncoder().encode(sanitized)

        let status = try await sendPUT(body: body)
        if status == 404 || status == 409 {
            try await ensureParentDirectoryExists()
            let retryStatus = try await sendPUT(body: body)
            guard (200...299).contains(retryStatus) else {
                throw mapStatusError(retryStatus, context: "WebDAV PUT")
            }
            return
        }

        guard (200...299).contains(status) else {
            throw mapStatusError(status, context: "WebDAV PUT")
        }
    }

    public func pull() async throws -> SyncPayload? {
        var request = URLRequest(url: fileURL, timeoutInterval: 20)
        request.httpMethod = "GET"
        request.setValue(authHeader, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        let (data, http) = try await perform(request)
        if http.statusCode == 404 {
            return nil
        }
        guard (200...299).contains(http.statusCode) else {
            throw mapStatusError(http.statusCode, context: "WebDAV GET")
        }

        guard !data.isEmpty else { return nil }
        do {
            let decoded = try JSONDecoder().decode(SyncPayload.self, from: data)
            guard decoded.v == 1 else {
                throw CloudSyncError.invalidResponse
            }
            return decoded
        } catch {
            throw CloudSyncError.invalidResponse
        }
    }

    public func testConnection() async throws -> String {
        var request = URLRequest(url: parentDirectoryURL, timeoutInterval: 15)
        request.httpMethod = "PROPFIND"
        request.setValue(authHeader, forHTTPHeaderField: "Authorization")
        request.setValue("0", forHTTPHeaderField: "Depth")

        let (_, http) = try await perform(request)
        if http.statusCode == 401 || http.statusCode == 403 {
            throw CloudSyncError.unauthorized("Sai tài khoản hoặc mật khẩu WebDAV (HTTP \(http.statusCode)).")
        }
        if (200...299).contains(http.statusCode) || http.statusCode == 405 {
            return "Kết nối WebDAV thành công (HTTP \(http.statusCode))."
        }
        throw mapStatusError(http.statusCode, context: "WebDAV PROPFIND")
    }

    // MARK: - Private Helpers

    private func sendPUT(body: Data) async throws -> Int {
        var request = URLRequest(url: fileURL, timeoutInterval: 25)
        request.httpMethod = "PUT"
        request.setValue(authHeader, forHTTPHeaderField: "Authorization")
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let (_, http) = try await perform(request)
        return http.statusCode
    }

    private func ensureParentDirectoryExists() async throws {
        var request = URLRequest(url: parentDirectoryURL, timeoutInterval: 15)
        request.httpMethod = "MKCOL"
        request.setValue(authHeader, forHTTPHeaderField: "Authorization")
        let (_, http) = try await perform(request)
        if http.statusCode == 401 || http.statusCode == 403 {
            throw CloudSyncError.unauthorized("Không có quyền tạo thư mục WebDAV.")
        }
    }

    private func perform(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await urlSession.data(for: request)
        } catch {
            throw CloudSyncError.networkFailure(error.localizedDescription)
        }
        guard let http = response as? HTTPURLResponse else {
            throw CloudSyncError.invalidResponse
        }
        return (data, http)
    }

    private func mapStatusError(_ code: Int, context: String) -> CloudSyncError {
        if code == 401 || code == 403 {
            return .unauthorized("Xác thực WebDAV thất bại (HTTP \(code)).")
        }
        return .serverError(code, context)
    }
}
