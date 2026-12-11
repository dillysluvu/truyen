import Foundation
@preconcurrency import Network
import Observation
#if canImport(UIKit)
import UIKit
#endif

public enum BonjourLanSyncError: LocalizedError, Sendable {
    case peerUnavailable
    case connectionFailed(String)
    case invalidFrame
    case cancelled

    public var errorDescription: String? {
        switch self {
        case .peerUnavailable:
            return "Thiết bị đích không còn trực tuyến trên mạng cục bộ."
        case .connectionFailed(let detail):
            return "Không thể kết nối đồng bộ LAN: \(detail)"
        case .invalidFrame:
            return "Gói dữ liệu đồng bộ LAN không hợp lệ."
        case .cancelled:
            return "Kết nối đồng bộ LAN đã bị hủy."
        }
    }
}

@Observable
@MainActor
public final class BonjourLanSyncService {
    public static let serviceType = "_macthanh-sync._tcp"
    private static let maxFrameBytes = 16 * 1024 * 1024

    public struct DiscoveredPeer: Identifiable, Hashable, Sendable {
        public let id: String
        public let name: String

        public init(id: String, name: String) {
            self.id = id
            self.name = name
        }
    }

    public enum ServiceState: Equatable, Sendable {
        case idle
        case active
        case failed(String)
    }

    public private(set) var state: ServiceState = .idle
    public private(set) var isAdvertising = false
    public private(set) var isBrowsing = false
    public private(set) var peers: [DiscoveredPeer] = []
    public private(set) var lastMergeResult: SyncMergeResult?
    public private(set) var lastErrorMessage: String?
    public private(set) var statusMessage: String?
    public private(set) var lastTransferDate: Date?

    public var discoveredPeers: [DiscoveredPeer] { peers }

    private let syncQueue = DispatchQueue(label: "com.macthanh.app.bonjour-sync")
    private let codec: SyncCodeCoding
    private var listener: NWListener?
    private var browser: NWBrowser?
    private var endpointsByPeerId: [String: NWEndpoint] = [:]
    private var localStore: LibraryStoring?

    public init(codec: SyncCodeCoding = SyncCodeCodec()) {
        self.codec = codec
    }

    public func start(deviceName: String, store: LibraryStoring) {
        self.localStore = store
        startAdvertising(deviceName: deviceName, store: store)
        startBrowsing()
    }

    public func startAdvertising(store: LibraryStoring, settings _: ReaderSettings) {
        #if canImport(UIKit)
        let deviceName = UIDevice.current.name
        #else
        let deviceName = "Mặc Thanh iOS"
        #endif
        startAdvertising(deviceName: deviceName, store: store)
    }

    public func startAdvertising(deviceName: String, store: LibraryStoring) {
        stopAdvertising()
        self.localStore = store

        let parameters = NWParameters.tcp
        parameters.includePeerToPeer = true

        do {
            let newListener = try NWListener(using: parameters)
            newListener.service = NWListener.Service(name: deviceName, type: Self.serviceType)

            newListener.stateUpdateHandler = { [weak self] newState in
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    switch newState {
                    case .ready:
                        self.isAdvertising = true
                        self.state = .active
                        self.lastErrorMessage = nil
                        self.statusMessage = "Đang phát thiết bị \"\(deviceName)\" qua Wi-Fi."
                    case .failed(let error):
                        self.isAdvertising = false
                        self.state = .failed(error.localizedDescription)
                        self.lastErrorMessage = error.localizedDescription
                        self.statusMessage = "Lỗi phát LAN: \(error.localizedDescription)"
                    case .cancelled:
                        self.isAdvertising = false
                    default:
                        break
                    }
                }
            }

            newListener.newConnectionHandler = { [weak self] connection in
                Task { @MainActor [weak self] in
                    self?.handleIncomingConnection(connection)
                }
            }

            self.listener = newListener
            newListener.start(queue: syncQueue)
        } catch {
            self.isAdvertising = false
            self.state = .failed(error.localizedDescription)
            self.lastErrorMessage = error.localizedDescription
        }
    }

    public func startBrowsing() {
        stopBrowsing()

        let parameters = NWParameters.tcp
        parameters.includePeerToPeer = true
        let descriptor = NWBrowser.Descriptor.bonjour(type: Self.serviceType, domain: nil)
        let newBrowser = NWBrowser(for: descriptor, using: parameters)

        newBrowser.stateUpdateHandler = { [weak self] newState in
            Task { @MainActor [weak self] in
                guard let self else { return }
                switch newState {
                case .ready:
                    self.isBrowsing = true
                    if self.state == .idle {
                        self.state = .active
                    }
                case .failed(let error):
                    self.isBrowsing = false
                    self.lastErrorMessage = error.localizedDescription
                case .cancelled:
                    self.isBrowsing = false
                default:
                    break
                }
            }
        }

        newBrowser.browseResultsChangedHandler = { [weak self] results, _ in
            var nextPeers: [DiscoveredPeer] = []
            var nextMap: [String: NWEndpoint] = [:]

            for result in results {
                if case let .service(name, type, domain, _) = result.endpoint {
                    let id = "\(name)|\(type)|\(domain)"
                    nextPeers.append(DiscoveredPeer(id: id, name: name))
                    nextMap[id] = result.endpoint
                }
            }

            let snapshotPeers = nextPeers.sorted {
                $0.name.localizedStandardCompare($1.name) == .orderedAscending
            }
            let snapshotMap = nextMap

            Task { @MainActor [weak self] in
                guard let self else { return }
                self.peers = snapshotPeers
                self.endpointsByPeerId = snapshotMap
            }
        }

        self.browser = newBrowser
        newBrowser.start(queue: syncQueue)
    }

    public func stop() {
        stopAdvertising()
        stopBrowsing()
        state = .idle
    }

    public func stopAdvertising() {
        listener?.cancel()
        listener = nil
        isAdvertising = false
    }

    public func stopBrowsing() {
        browser?.cancel()
        browser = nil
        isBrowsing = false
        peers = []
        endpointsByPeerId = [:]
    }

    public func sync(
        with peer: DiscoveredPeer,
        store: LibraryStoring,
        settings: ReaderSettings
    ) async {
        do {
            let progress = try await store.fetchAllProgress()
            let bookmarks = try await store.fetchBookmarks(novelId: nil)
            let payload = SyncPayload(
                v: 1,
                exportedAt: EpochMillis.now(),
                progress: progress,
                bookmarks: bookmarks,
                settings: codec.sanitizeSettings(settings)
            )
            let result = try await sendPayload(payload, to: peer)
            statusMessage = "Đã đồng bộ với \(peer.name): +\(result.progressMerged) tiến độ, +\(result.bookmarksAdded) dấu trang."
        } catch {
            lastErrorMessage = error.localizedDescription
            statusMessage = "Lỗi đồng bộ với \(peer.name): \(error.localizedDescription)"
        }
    }

    public func sendLocalSync(from store: LibraryStoring, to peer: DiscoveredPeer) async throws -> SyncMergeResult {
        let progress = try await store.fetchAllProgress()
        let bookmarks = try await store.fetchBookmarks(novelId: nil)
        let settings = try await store.loadReaderSettings()
        let payload = SyncPayload(
            v: 1,
            exportedAt: EpochMillis.now(),
            progress: progress,
            bookmarks: bookmarks,
            settings: codec.sanitizeSettings(settings)
        )
        return try await sendPayload(payload, to: peer)
    }

    public func sendPayload(_ payload: SyncPayload, to peer: DiscoveredPeer) async throws -> SyncMergeResult {
        guard let endpoint = endpointsByPeerId[peer.id] else {
            throw BonjourLanSyncError.peerUnavailable
        }

        let sanitizedPayload = SyncPayload(
            v: 1,
            exportedAt: payload.exportedAt > 0 ? payload.exportedAt : EpochMillis.now(),
            progress: payload.progress,
            bookmarks: payload.bookmarks,
            settings: payload.settings
        )
        let jsonData = try JSONEncoder().encode(sanitizedPayload)
        let frameData = Self.encodeFrame(jsonData)

        let parameters = NWParameters.tcp
        parameters.includePeerToPeer = true
        let connection = NWConnection(to: endpoint, using: parameters)

        let ackData = try await Self.performClientExchange(
            connection: connection,
            frameData: frameData,
            queue: syncQueue
        )

        let ack = try JSONDecoder().decode(LanSyncAck.self, from: ackData)
        guard ack.ok, let mergeResult = ack.result else {
            throw BonjourLanSyncError.connectionFailed(ack.error ?? "Thiết bị từ chối đồng bộ.")
        }

        self.lastMergeResult = mergeResult
        self.lastTransferDate = Date()
        self.lastErrorMessage = nil
        self.statusMessage = "Đã gửi đồng bộ tới \(peer.name) (+\(mergeResult.progressMerged) tiến độ, +\(mergeResult.bookmarksAdded) dấu trang)."
        return mergeResult
    }

    // MARK: - Connection Handling

    private func handleIncomingConnection(_ connection: NWConnection) {
        let queue = syncQueue
        let store = localStore
        let codec = codec

        connection.start(queue: queue)
        Self.receiveFramedMessage(from: connection) { [weak self] result in
            switch result {
            case .failure(let error):
                Task { @MainActor [weak self] in
                    self?.lastErrorMessage = error.localizedDescription
                }
                connection.cancel()

            case .success(let data):
                Task {
                    let ackPayload: LanSyncAck
                    do {
                        let decoded = try JSONDecoder().decode(SyncPayload.self, from: data)
                        guard decoded.v == 1 else {
                            throw BonjourLanSyncError.invalidFrame
                        }
                        if let store {
                            let mergeResult = try await codec.merge(payload: decoded, into: store)
                            ackPayload = LanSyncAck(ok: true, result: mergeResult, error: nil)
                            await MainActor.run { [weak self] in
                                self?.lastMergeResult = mergeResult
                                self?.lastTransferDate = Date()
                                self?.lastErrorMessage = nil
                                self?.statusMessage = "Đã nhận đồng bộ LAN (+\(mergeResult.progressMerged) tiến độ, +\(mergeResult.bookmarksAdded) dấu trang)."
                            }
                        } else {
                            ackPayload = LanSyncAck(ok: true, result: SyncMergeResult(), error: nil)
                        }
                    } catch {
                        ackPayload = LanSyncAck(
                            ok: false,
                            result: nil,
                            error: error.localizedDescription
                        )
                        await MainActor.run { [weak self] in
                            self?.lastErrorMessage = error.localizedDescription
                        }
                    }

                    if let ackData = try? JSONEncoder().encode(ackPayload) {
                        let frame = Self.encodeFrame(ackData)
                        connection.send(content: frame, completion: .contentProcessed { _ in
                            connection.cancel()
                        })
                    } else {
                        connection.cancel()
                    }
                }
            }
        }
    }

    // MARK: - Length-Prefixed Framing Helpers

    private nonisolated static func encodeFrame(_ payload: Data) -> Data {
        var frame = Data(capacity: 4 + payload.count)
        var length = UInt32(payload.count).bigEndian
        withUnsafeBytes(of: &length) { frame.append(contentsOf: $0) }
        frame.append(payload)
        return frame
    }

    private nonisolated static func performClientExchange(
        connection: NWConnection,
        frameData: Data,
        queue: DispatchQueue
    ) async throws -> Data {
        try await withCheckedThrowingContinuation { continuation in
            let stateBox = ContinuationGate()

            connection.stateUpdateHandler = { connState in
                switch connState {
                case .ready:
                    connection.send(content: frameData, completion: .contentProcessed { sendError in
                        if let sendError {
                            stateBox.resumeOnce(
                                continuation,
                                with: .failure(BonjourLanSyncError.connectionFailed(sendError.localizedDescription))
                            )
                            connection.cancel()
                            return
                        }
                        receiveFramedMessage(from: connection) { recvResult in
                            connection.cancel()
                            stateBox.resumeOnce(continuation, with: recvResult)
                        }
                    })
                case .failed(let error):
                    connection.cancel()
                    stateBox.resumeOnce(
                        continuation,
                        with: .failure(BonjourLanSyncError.connectionFailed(error.localizedDescription))
                    )
                case .cancelled:
                    stateBox.resumeOnce(continuation, with: .failure(BonjourLanSyncError.cancelled))
                default:
                    break
                }
            }

            connection.start(queue: queue)
        }
    }

    private nonisolated static func receiveFramedMessage(
        from connection: NWConnection,
        completion: @escaping @Sendable (Result<Data, Error>) -> Void
    ) {
        connection.receive(minimumIncompleteLength: 4, maximumLength: 4) { headerData, _, _, error in
            if let error {
                completion(.failure(BonjourLanSyncError.connectionFailed(error.localizedDescription)))
                return
            }
            guard let headerData, headerData.count == 4 else {
                completion(.failure(BonjourLanSyncError.invalidFrame))
                return
            }

            let length = headerData.withUnsafeBytes { raw -> Int in
                let value = raw.loadUnaligned(as: UInt32.self)
                return Int(UInt32(bigEndian: value))
            }

            guard length > 0 && length <= maxFrameBytes else {
                completion(.failure(BonjourLanSyncError.invalidFrame))
                return
            }

            receiveExactBytes(from: connection, remaining: length, accumulated: Data(capacity: length), completion: completion)
        }
    }

    private nonisolated static func receiveExactBytes(
        from connection: NWConnection,
        remaining: Int,
        accumulated: Data,
        completion: @escaping @Sendable (Result<Data, Error>) -> Void
    ) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: remaining) { chunk, _, isComplete, error in
            if let error {
                completion(.failure(BonjourLanSyncError.connectionFailed(error.localizedDescription)))
                return
            }

            var next = accumulated
            if let chunk {
                next.append(chunk)
            }

            let left = remaining - (chunk?.count ?? 0)
            if left == 0 {
                completion(.success(next))
            } else if isComplete || (chunk == nil || chunk?.isEmpty == true) {
                completion(.failure(BonjourLanSyncError.invalidFrame))
            } else {
                receiveExactBytes(from: connection, remaining: left, accumulated: next, completion: completion)
            }
        }
    }
}

private struct LanSyncAck: Codable, Sendable {
    let ok: Bool
    let result: SyncMergeResult?
    let error: String?
}

private final class ContinuationGate: @unchecked Sendable {
    private let lock = NSLock()
    private var resumed = false

    func resumeOnce(
        _ continuation: CheckedContinuation<Data, Error>,
        with result: Result<Data, Error>
    ) {
        lock.lock()
        let shouldResume = !resumed
        resumed = true
        lock.unlock()

        if shouldResume {
            continuation.resume(with: result)
        }
    }
}
