import AVFoundation
import Foundation
import Observation

/// Manages Apple on-device Vietnamese `AVSpeechSynthesisVoice` inspection and downloadable
/// Piper `.onnx` + `.onnx.json` neural voice packs stored under `Application Support/OfflineVoices/`.
@Observable
@MainActor
public final class OfflineVoicePackManager {
    public private(set) var systemQualityTier: OfflineVoiceQualityTier = .unavailable
    public private(set) var bestSystemVoiceName: String = ""
    public private(set) var installedSystemVoices: [AVSpeechSynthesisVoice] = []
    public private(set) var packs: [OfflineVoicePackInfo] = []
    public private(set) var downloadProgressByPackId: [String: Double] = [:]
    public private(set) var totalInstalledBytes: Int64 = 0
    public var errorMessage: String?

    public let baseDirectoryURL: URL

    private let fileManager = FileManager.default
    private let urlSession: URLSession
    private let taskBox = VoicePackTaskBox()

    public static let curatedCatalog: [OfflineVoicePackInfo] = [
        OfflineVoicePackInfo(
            id: "vi_VN-vais1000-medium",
            name: "Nữ Việt · Vais1000 (Piper Medium)",
            description: "Gói giọng neural tiếng Việt tự nhiên (Piper ONNX Medium), tối ưu nghe truyện dài.",
            sizeMB: 63.2,
            downloadURL: "https://huggingface.co/rhasspy/piper-voices/resolve/main/vi/vi_VN/vais1000/medium/vi_VN-vais1000-medium.onnx",
            configURL: "https://huggingface.co/rhasspy/piper-voices/resolve/main/vi/vi_VN/vais1000/medium/vi_VN-vais1000-medium.onnx.json",
            isInstalled: false
        ),
        OfflineVoicePackInfo(
            id: "vi_VN-25hours_single-low",
            name: "Nữ Việt · 25Hours (Piper Nhẹ)",
            description: "Gói giọng neural tiếng Việt dung lượng nhẹ (Piper ONNX Low), tải nhanh tiết kiệm bộ nhớ.",
            sizeMB: 28.4,
            downloadURL: "https://huggingface.co/rhasspy/piper-voices/resolve/main/vi/vi_VN/25hours_single/low/vi_VN-25hours_single-low.onnx",
            configURL: "https://huggingface.co/rhasspy/piper-voices/resolve/main/vi/vi_VN/25hours_single/low/vi_VN-25hours_single-low.onnx.json",
            isInstalled: false
        )
    ]

    public init(baseDirectoryURL: URL? = nil, urlSession: URLSession = .shared) {
        if let baseDirectoryURL {
            self.baseDirectoryURL = baseDirectoryURL
        } else {
            let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? FileManager.default.temporaryDirectory
            self.baseDirectoryURL = appSupport.appendingPathComponent("OfflineVoices", isDirectory: true)
        }
        self.urlSession = urlSession
        refreshSystemVoices()
        refreshPackStates()
    }

    deinit {
        taskBox.cancelAll()
    }

    // MARK: - Apple System Voice Detection

    public func refreshSystemVoices() {
        let allVoices = AVSpeechSynthesisVoice.speechVoices()
        let viVoices = allVoices
            .filter { $0.language.lowercased().hasPrefix("vi") }
            .sorted { lhs, rhs in
                let lhsScore = Self.qualityRank(lhs.quality)
                let rhsScore = Self.qualityRank(rhs.quality)
                if lhsScore != rhsScore {
                    return lhsScore > rhsScore
                }
                return lhs.name < rhs.name
            }

        installedSystemVoices = viVoices
        systemQualityTier = Self.qualityTier(for: viVoices)
        bestSystemVoiceName = viVoices.first?.name ?? "Chưa cài đặt giọng Tiếng Việt"
    }

    public nonisolated static func qualityTier(for voices: [AVSpeechSynthesisVoice]) -> OfflineVoiceQualityTier {
        let viVoices = voices.filter { $0.language.lowercased().hasPrefix("vi") }
        guard let highest = viVoices.max(by: { qualityRank($0.quality) < qualityRank($1.quality) }) else {
            return .unavailable
        }
        switch highest.quality {
        case .premium:
            return .premium
        case .enhanced:
            return .enhanced
        case .default:
            return .standard
        @unknown default:
            return .standard
        }
    }

    public nonisolated static func qualityRank(_ quality: AVSpeechSynthesisVoiceQuality) -> Int {
        switch quality {
        case .premium: return 3
        case .enhanced: return 2
        case .default: return 1
        @unknown default:
            return 0
        }
    }

    // MARK: - Piper ONNX Pack Downloads

    public func refreshPackStates() {
        var totalBytes: Int64 = 0
        packs = Self.curatedCatalog.map { entry in
            var copy = entry
            let installed = isPackInstalled(entry.id)
            copy.isInstalled = installed
            if installed {
                totalBytes += directoryByteCount(packDirectoryURL(for: entry.id))
            }
            return copy
        }
        totalInstalledBytes = totalBytes
    }

    public func downloadPack(_ pack: OfflineVoicePackInfo) {
        guard downloadProgressByPackId[pack.id] == nil else { return }
        errorMessage = nil
        downloadProgressByPackId[pack.id] = 0.02

        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.performDownloadPack(pack)
        }
        taskBox.set(task, for: pack.id)
    }

    public func cancelDownload(packId: String) {
        taskBox.cancel(for: packId)
        downloadProgressByPackId.removeValue(forKey: packId)
        let dir = packDirectoryURL(for: packId)
        if !isPackInstalled(packId), fileManager.fileExists(atPath: dir.path) {
            try? fileManager.removeItem(at: dir)
        }
    }

    public func deletePack(packId: String) {
        cancelDownload(packId: packId)
        let dir = packDirectoryURL(for: packId)
        if fileManager.fileExists(atPath: dir.path) {
            do {
                try fileManager.removeItem(at: dir)
            } catch {
                errorMessage = "Không thể xóa gói giọng \(packId): \(error.localizedDescription)"
            }
        }
        refreshPackStates()
    }

    /// Executes the two-file download (`model.onnx` + `model.onnx.json`) with progress tracking.
    internal func performDownloadPack(_ pack: OfflineVoicePackInfo) async {
        defer {
            taskBox.remove(for: pack.id)
            downloadProgressByPackId.removeValue(forKey: pack.id)
        }

        guard let modelURL = URL(string: pack.downloadURL),
              let configURL = URL(string: pack.configURL) else {
            errorMessage = "Liên kết tải gói giọng \(pack.name) không hợp lệ."
            return
        }

        let packDir = packDirectoryURL(for: pack.id)
        do {
            if !fileManager.fileExists(atPath: packDir.path) {
                try fileManager.createDirectory(at: packDir, withIntermediateDirectories: true)
            }

            // 1. Download config JSON (0.02 -> 0.10)
            let configData = try await downloadBytes(from: configURL) { [weak self] frac in
                self?.downloadProgressByPackId[pack.id] = 0.02 + frac * 0.08
            }
            try Task.checkCancellation()
            let configDest = packDir.appendingPathComponent("\(pack.id).onnx.json", isDirectory: false)
            try configData.write(to: configDest, options: .atomic)

            // 2. Download ONNX weights (0.10 -> 1.00)
            let modelData = try await downloadBytes(from: modelURL) { [weak self] frac in
                self?.downloadProgressByPackId[pack.id] = 0.10 + frac * 0.90
            }
            try Task.checkCancellation()
            let modelDest = packDir.appendingPathComponent("\(pack.id).onnx", isDirectory: false)
            try modelData.write(to: modelDest, options: .atomic)

            refreshPackStates()
        } catch is CancellationError {
            if !isPackInstalled(pack.id), fileManager.fileExists(atPath: packDir.path) {
                try? fileManager.removeItem(at: packDir)
            }
            refreshPackStates()
        } catch {
            if !isPackInstalled(pack.id), fileManager.fileExists(atPath: packDir.path) {
                try? fileManager.removeItem(at: packDir)
            }
            errorMessage = "Tải gói giọng \(pack.name) thất bại: \(error.localizedDescription)"
            refreshPackStates()
        }
    }

    // MARK: - Private Helpers

    private func packDirectoryURL(for packId: String) -> URL {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let safeId = String(packId.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" })
        return baseDirectoryURL.appendingPathComponent(safeId, isDirectory: true)
    }

    private func isPackInstalled(_ packId: String) -> Bool {
        let dir = packDirectoryURL(for: packId)
        let model = dir.appendingPathComponent("\(packId).onnx", isDirectory: false)
        let config = dir.appendingPathComponent("\(packId).onnx.json", isDirectory: false)
        return fileManager.fileExists(atPath: model.path) && fileManager.fileExists(atPath: config.path)
    }

    private func directoryByteCount(_ url: URL) -> Int64 {
        guard fileManager.fileExists(atPath: url.path),
              let items = try? fileManager.contentsOfDirectory(
                  at: url,
                  includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey],
                  options: [.skipsHiddenFiles]
              ) else {
            return 0
        }
        return items.reduce(0) { sum, item in
            let vals = try? item.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard vals?.isRegularFile == true else { return sum }
            return sum + Int64(vals?.fileSize ?? 0)
        }
    }

    private func downloadBytes(
        from url: URL,
        onProgress: @escaping @MainActor (Double) -> Void
    ) async throws -> Data {
        var request = URLRequest(url: url, timeoutInterval: 120)
        request.httpMethod = "GET"

        let (asyncBytes, response) = try await urlSession.bytes(for: request)
        guard let http = response as? HTTPURLResponse,
              (200...299).contains(http.statusCode) else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? -1
            throw NSError(
                domain: "OfflineVoicePackManager",
                code: code,
                userInfo: [NSLocalizedDescriptionKey: "Máy chủ trả về HTTP \(code)."]
            )
        }

        let expectedLength = response.expectedContentLength
        var buffer = Data()
        if expectedLength > 0 && expectedLength < 256 * 1024 * 1024 {
            buffer.reserveCapacity(Int(expectedLength))
        }

        var lastReportedBytes = 0
        for try await byte in asyncBytes {
            try Task.checkCancellation()
            buffer.append(byte)
            if expectedLength > 0, buffer.count - lastReportedBytes >= 65_536 {
                lastReportedBytes = buffer.count
                let fraction = min(1.0, max(0.0, Double(buffer.count) / Double(expectedLength)))
                onProgress(fraction)
            }
        }
        onProgress(1.0)
        return buffer
    }
}

private final class VoicePackTaskBox: @unchecked Sendable {
    private let lock = NSLock()
    private var tasks: [String: Task<Void, Never>] = [:]

    func set(_ task: Task<Void, Never>, for id: String) {
        lock.lock()
        tasks[id]?.cancel()
        tasks[id] = task
        lock.unlock()
    }

    func remove(for id: String) {
        lock.lock()
        tasks.removeValue(forKey: id)
        lock.unlock()
    }

    func cancel(for id: String) {
        lock.lock()
        let task = tasks.removeValue(forKey: id)
        lock.unlock()
        task?.cancel()
    }

    func cancelAll() {
        lock.lock()
        let all = Array(tasks.values)
        tasks.removeAll()
        lock.unlock()
        for task in all {
            task.cancel()
        }
    }
}
