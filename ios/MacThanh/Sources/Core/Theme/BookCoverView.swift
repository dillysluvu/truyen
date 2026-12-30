import SwiftUI
import UIKit

private final class BookCoverImageCache: @unchecked Sendable {
    static let shared = BookCoverImageCache()

    private let cache = NSCache<NSString, UIImage>()

    private init() {
        cache.countLimit = 48
        cache.totalCostLimit = 32 * 1024 * 1024
    }

    func image(for dataURL: String) -> UIImage? {
        let key = NSString(string: dataURL)
        if let cached = cache.object(forKey: key) {
            return cached
        }
        guard let commaIndex = dataURL.firstIndex(of: ",") else {
            return nil
        }
        let base64 = String(dataURL[dataURL.index(after: commaIndex)...])
        guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters),
              let image = UIImage(data: data) else {
            return nil
        }
        let cost: Int
        if let cgImage = image.cgImage {
            cost = cgImage.bytesPerRow * cgImage.height
        } else {
            cost = data.count
        }
        cache.setObject(image, forKey: key, cost: cost)
        return image
    }
}

/// Hardcover book cover component matching Thư Các Hiện Đại `.book-cover-frame`
/// with left spine crease gradient and subtle inner highlight border.
public struct BookCoverView: View {
    public let title: String
    public let author: String
    public let coverUrl: String
    public let coverAccent: String
    public var cornerRadius: CGFloat = 10
    public var showTitleOverlayOnFallback: Bool = true

    public init(
        title: String,
        author: String,
        coverUrl: String = "",
        coverAccent: String = "#CFA25F",
        cornerRadius: CGFloat = 10,
        showTitleOverlayOnFallback: Bool = true
    ) {
        self.title = title
        self.author = author
        self.coverUrl = coverUrl
        self.coverAccent = coverAccent
        self.cornerRadius = cornerRadius
        self.showTitleOverlayOnFallback = showTitleOverlayOnFallback
    }

    private var accentColor: Color {
        let trimmed = coverAccent.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? Color(hex: "#CFA25F") : Color(hex: trimmed)
    }

    public var body: some View {
        ZStack {
            coverArtwork
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipped()

            // Left spine crease gradient matching `src/styles/globals.css` `.book-cover-frame::after`
            GeometryReader { proxy in
                let width = max(proxy.size.width, 1)
                LinearGradient(
                    stops: [
                        .init(color: .black.opacity(0.34), location: 0.0),
                        .init(color: .white.opacity(0.14), location: 0.035),
                        .init(color: .black.opacity(0.16), location: 0.065),
                        .init(color: .clear, location: 0.13),
                    ],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .frame(width: width)
            }
            .allowsHitTesting(false)

            // Subtle inner highlight border (`inset 0 0 0 1px rgba(255, 255, 255, 0.08)`)
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(Color.white.opacity(0.08), lineWidth: 1)
                .allowsHitTesting(false)
        }
        .aspectRatio(2.0 / 3.0, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        .shadow(color: .black.opacity(0.28), radius: 8, x: 0, y: 4)
    }

    @ViewBuilder
    private var coverArtwork: some View {
        if let image = decodedDataURLImage {
            Image(uiImage: image)
                .resizable()
                .scaledToFill()
        } else if let remoteURL = validatedRemoteURL {
            AsyncImage(url: remoteURL) { phase in
                switch phase {
                case .success(let image):
                    image
                        .resizable()
                        .scaledToFill()
                default:
                    artisanalFallbackCover
                }
            }
        } else {
            artisanalFallbackCover
        }
    }

    private var decodedDataURLImage: UIImage? {
        guard coverUrl.hasPrefix("data:image/"),
              !coverUrl.hasPrefix("data:image/svg+xml") else {
            return nil
        }
        return BookCoverImageCache.shared.image(for: coverUrl)
    }

    private var validatedRemoteURL: URL? {
        guard !coverUrl.isEmpty,
              !coverUrl.hasPrefix("data:"),
              let url = URL(string: coverUrl),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" || scheme == "file" else {
            return nil
        }
        return url
    }

    private var artisanalFallbackCover: some View {
        ZStack {
            LinearGradient(
                colors: [
                    accentColor.opacity(0.88),
                    accentColor.opacity(0.45),
                    Color(hex: "#121418"),
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )

            // Soft radial glow behind title
            RadialGradient(
                colors: [
                    Color.white.opacity(0.14),
                    Color.clear,
                ],
                center: .topTrailing,
                startRadius: 4,
                endRadius: 140
            )

            if showTitleOverlayOnFallback {
                VStack(alignment: .leading, spacing: 6) {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(Color.white.opacity(0.45))
                        .frame(width: 24, height: 2)

                    Spacer(minLength: 4)

                    Text(title)
                        .font(FontRegistrar.font(for: .literata, size: 14, weight: .bold))
                        .foregroundStyle(.white)
                        .lineLimit(3)
                        .multilineTextAlignment(.leading)

                    if !author.isEmpty {
                        Text(author)
                            .font(FontRegistrar.font(for: .beVietnamPro, size: 10, weight: .medium))
                            .foregroundStyle(Color.white.opacity(0.78))
                            .lineLimit(1)
                    }
                }
                .padding(.leading, 14)
                .padding(.trailing, 10)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
                .overlay(
                    RoundedRectangle(cornerRadius: max(cornerRadius - 4, 4), style: .continuous)
                        .strokeBorder(Color.white.opacity(0.14), lineWidth: 0.75)
                        .padding(6)
                )
            }
        }
    }
}
