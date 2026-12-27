import Foundation
import UIKit

/// Thread-safe, full-resolution image cache shared by reader modes.
/// Decoding base64 EPUB assets happens off the main thread during pagination/preload.
public final class ChapterImageCache: @unchecked Sendable {
    private let cache = NSCache<NSString, UIImage>()
    private let lock = NSLock()
    private var failedKeys: Set<String> = []

    public init() {
        cache.countLimit = 64
        cache.totalCostLimit = 96 * 1024 * 1024
    }

    func image(for key: String, in sources: [String: String]?) -> UIImage? {
        let cacheKey = key as NSString
        if let cached = cache.object(forKey: cacheKey) {
            return cached
        }
        lock.lock()
        let alreadyFailed = failedKeys.contains(key)
        lock.unlock()
        if alreadyFailed { return nil }

        guard let dataUrl = sources?[key] else {
            return nil
        }
        guard let image = Self.decode(dataUrl) else {
            lock.lock()
            failedKeys.insert(key)
            lock.unlock()
            return nil
        }
        cache.setObject(image, forKey: cacheKey, cost: Self.cost(of: image))
        return image
    }

    func preload(_ sources: [String: String]?) {
        guard let sources, !sources.isEmpty else { return }
        for (key, dataUrl) in sources {
            let cacheKey = key as NSString
            if cache.object(forKey: cacheKey) != nil { continue }
            lock.lock()
            let alreadyFailed = failedKeys.contains(key)
            lock.unlock()
            if alreadyFailed { continue }

            if let image = Self.decode(dataUrl) {
                cache.setObject(image, forKey: cacheKey, cost: Self.cost(of: image))
            } else {
                lock.lock()
                failedKeys.insert(key)
                lock.unlock()
            }
        }
    }

    func removeAll() {
        cache.removeAllObjects()
        lock.lock()
        failedKeys.removeAll()
        lock.unlock()
    }

    private static func cost(of image: UIImage) -> Int {
        if let cgImage = image.cgImage {
            return cgImage.bytesPerRow * cgImage.height
        }
        let scale = image.scale
        return Int(image.size.width * image.size.height * scale * scale * 4)
    }

    private static func decode(_ dataUrl: String) -> UIImage? {
        guard let commaIndex = dataUrl.firstIndex(of: ",") else { return nil }
        let base64 = String(dataUrl[dataUrl.index(after: commaIndex)...])
        guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters),
              let image = UIImage(data: data) else {
            return nil
        }
        return image.preparingForDisplay() ?? image
    }
}
