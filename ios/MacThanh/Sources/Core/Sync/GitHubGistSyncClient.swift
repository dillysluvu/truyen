import Foundation

public final class GitHubGistSyncClient: CloudSyncing {
    public static let syncFileName = "macthanh-sync.json"

    private let token: String
    private let initialGistId: String
    private let apiBaseURL: URL
    private let urlSession: URLSession
    private let onGistIdResolved: (@Sendable (String) -> Void)?

    public init(
        token: String,
        gistId: String,
        apiBaseURL: URL = URL(string: "https://api.github.com")!,
        urlSession: URLSession = .shared,
        onGistIdResolved: (@Sendable (String) -> Void)? = nil
    ) {
        self.token = token.trimmingCharacters(in: .whitespacesAndNewlines)
        self.initialGistId = gistId.trimmingCharacters(in: .whitespacesAndNewlines)
        self.apiBaseURL = apiBaseURL
        self.urlSession = urlSession
        self.onGistIdResolved = onGistIdResolved
    }

    public func push(payload: SyncPayload) async throws {
        guard !token.isEmpty else {
            throw CloudSyncError.unauthorized("Vui lòng nhập GitHub Personal Access Token (quyền gist).")
        }

        let sanitized = SyncPayload(
            v: 1,
            exportedAt: payload.exportedAt > 0 ? payload.exportedAt : EpochMillis.now(),
            progress: payload.progress,
            bookmarks: payload.bookmarks,
            settings: payload.settings
        )
        let jsonData = try JSONEncoder().encode(sanitized)
        guard let jsonString = String(data: jsonData, encoding: .utf8) else {
            throw CloudSyncError.invalidResponse
        }

        let targetGistId = try await resolveExistingGistId()
        let bodyDict: [String: Any] = [
            "description": "Mặc Thanh Cross-Device Reading Sync",
            "public": false,
            "files": [
                Self.syncFileName: ["content": jsonString],
            ],
        ]
        let bodyData = try JSONSerialization.data(withJSONObject: bodyDict)

        if let targetGistId, !targetGistId.isEmpty {
            let patchURL = apiBaseURL.appendingPathComponent("gists/\(targetGistId)")
            var request = makeRequest(url: patchURL, method: "PATCH")
            request.httpBody = bodyData
            let (_, http) = try await perform(request)
            guard (200...299).contains(http.statusCode) else {
                throw mapStatusError(http.statusCode, context: "GitHub Gist PATCH")
            }
            onGistIdResolved?(targetGistId)
        } else {
            let createURL = apiBaseURL.appendingPathComponent("gists")
            var request = makeRequest(url: createURL, method: "POST")
            request.httpBody = bodyData
            let (data, http) = try await perform(request)
            guard (200...299).contains(http.statusCode) else {
                throw mapStatusError(http.statusCode, context: "GitHub Gist POST")
            }
            if let responseObj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let createdId = responseObj["id"] as? String,
               !createdId.isEmpty {
                onGistIdResolved?(createdId)
            }
        }
    }

    public func pull() async throws -> SyncPayload? {
        guard !token.isEmpty else {
            throw CloudSyncError.unauthorized("Vui lòng nhập GitHub Personal Access Token (quyền gist).")
        }

        guard let gistId = try await resolveExistingGistId(), !gistId.isEmpty else {
            return nil
        }

        let url = apiBaseURL.appendingPathComponent("gists/\(gistId)")
        let request = makeRequest(url: url, method: "GET")
        let (data, http) = try await perform(request)
        if http.statusCode == 404 {
            return nil
        }
        guard (200...299).contains(http.statusCode) else {
            throw mapStatusError(http.statusCode, context: "GitHub Gist GET")
        }

        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let files = root["files"] as? [String: Any],
              let fileInfo = files[Self.syncFileName] as? [String: Any] else {
            return nil
        }

        let contentData: Data
        if let isTruncated = fileInfo["truncated"] as? Bool, isTruncated,
           let rawURLString = fileInfo["raw_url"] as? String,
           let rawURL = URL(string: rawURLString) {
            let rawRequest = makeRequest(url: rawURL, method: "GET")
            let (rawBytes, rawHTTP) = try await perform(rawRequest)
            guard (200...299).contains(rawHTTP.statusCode) else {
                throw mapStatusError(rawHTTP.statusCode, context: "GitHub Gist Raw GET")
            }
            contentData = rawBytes
        } else if let content = fileInfo["content"] as? String {
            contentData = Data(content.utf8)
        } else {
            return nil
        }

        guard !contentData.isEmpty else { return nil }
        do {
            let decoded = try JSONDecoder().decode(SyncPayload.self, from: contentData)
            guard decoded.v == 1 else {
                throw CloudSyncError.invalidResponse
            }
            onGistIdResolved?(gistId)
            return decoded
        } catch {
            throw CloudSyncError.invalidResponse
        }
    }

    public func testConnection() async throws -> String {
        guard !token.isEmpty else {
            throw CloudSyncError.unauthorized("Vui lòng nhập GitHub Personal Access Token (quyền gist).")
        }

        if !initialGistId.isEmpty {
            let url = apiBaseURL.appendingPathComponent("gists/\(initialGistId)")
            let request = makeRequest(url: url, method: "GET")
            let (_, http) = try await perform(request)
            guard (200...299).contains(http.statusCode) else {
                throw mapStatusError(http.statusCode, context: "Kiểm tra Gist")
            }
            return "Kết nối GitHub Gist (\(initialGistId)) thành công."
        }

        let userURL = apiBaseURL.appendingPathComponent("user")
        let request = makeRequest(url: userURL, method: "GET")
        let (data, http) = try await perform(request)
        guard (200...299).contains(http.statusCode) else {
            throw mapStatusError(http.statusCode, context: "Xác thực GitHub")
        }
        if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let login = json["login"] as? String {
            return "Kết nối GitHub thành công (@\(login))."
        }
        return "Kết nối GitHub Gist thành công."
    }

    // MARK: - Private Helpers

    private func resolveExistingGistId() async throws -> String? {
        if !initialGistId.isEmpty {
            return initialGistId
        }

        let listURL = apiBaseURL.appendingPathComponent("gists")
        let request = makeRequest(url: listURL, method: "GET")
        let (data, http) = try await perform(request)
        guard (200...299).contains(http.statusCode) else {
            throw mapStatusError(http.statusCode, context: "Liệt kê GitHub Gist")
        }

        guard let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return nil
        }

        for gist in list {
            if let files = gist["files"] as? [String: Any],
               files[Self.syncFileName] != nil,
               let id = gist["id"] as? String,
               !id.isEmpty {
                return id
            }
        }
        return nil
    }

    private func makeRequest(url: URL, method: String) -> URLRequest {
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("2022-11-28", forHTTPHeaderField: "X-GitHub-Api-Version")
        if method == "POST" || method == "PATCH" {
            request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        }
        return request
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
            return .unauthorized("GitHub Token không hợp lệ hoặc thiếu quyền gist (HTTP \(code)).")
        }
        return .serverError(code, context)
    }
}
