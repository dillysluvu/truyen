import Foundation

public final class WebServerSyncClient: CloudSyncing {
    private let syncEndpointURL: URL
    private let token: String?
    private let urlSession: URLSession

    public init(
        baseURL: URL,
        token: String? = nil,
        urlSession: URLSession = .shared
    ) {
        let cleanPath = baseURL.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
        if cleanPath.hasSuffix("api/sync") {
            self.syncEndpointURL = baseURL
        } else {
            self.syncEndpointURL = baseURL.appendingPathComponent("api/sync")
        }
        let trimmedToken = token?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.token = (trimmedToken?.isEmpty == false) ? trimmedToken : nil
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

        var request = makeRequest(method: "POST")
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(sanitized)

        let (_, http) = try await perform(request)
        if http.statusCode == 401 || http.statusCode == 403 {
            throw CloudSyncError.unauthorized("Mã bảo mật LAN Web Server không đúng (HTTP \(http.statusCode)).")
        }
        guard (200...299).contains(http.statusCode) else {
            throw CloudSyncError.serverError(http.statusCode, "LAN Web Server POST")
        }
    }

    public func pull() async throws -> SyncPayload? {
        let request = makeRequest(method: "GET")
        let (data, http) = try await perform(request)
        if http.statusCode == 401 || http.statusCode == 403 {
            throw CloudSyncError.unauthorized("Mã bảo mật LAN Web Server không đúng (HTTP \(http.statusCode)).")
        }
        if http.statusCode == 404 {
            return nil
        }
        guard (200...299).contains(http.statusCode) else {
            throw CloudSyncError.serverError(http.statusCode, "LAN Web Server GET")
        }

        let decoder = JSONDecoder()
        if let wrapped = try? decoder.decode(ServerSyncEnvelope.self, from: data) {
            if let payload = wrapped.payload, payload.v == 1 {
                return payload
            }
            if wrapped.ok == true && wrapped.payload == nil {
                return nil
            }
        }

        if let direct = try? decoder.decode(SyncPayload.self, from: data), direct.v == 1 {
            return direct
        }

        throw CloudSyncError.invalidResponse
    }

    public func testConnection() async throws -> String {
        _ = try await pull()
        return "Kết nối LAN Web Server thành công (\(syncEndpointURL.host ?? syncEndpointURL.absoluteString))."
    }

    private func makeRequest(method: String) -> URLRequest {
        var request = URLRequest(url: syncEndpointURL, timeoutInterval: 15)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue(token, forHTTPHeaderField: "X-MacThanh-Token")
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
}

private struct ServerSyncEnvelope: Decodable {
    let ok: Bool?
    let payload: SyncPayload?
}
