import SwiftUI
import UIKit

/// Mặc Thanh emblem: Ý Cảnh Sơn Thủy Mặc 「道」 (MaShanZheng) + vermilion chop seal 「墨」.
/// Loads the bundled high-res artwork exported from the master path-outlined SVG so iOS
/// matches the AppIcon and Web favicon identically.
public struct MacThanhLogoView: View {
    public var size: CGFloat
    public var showWordmark: Bool

    private static let bundledLogoImage: UIImage? = {
        if let url = Bundle.main.url(forResource: "MacThanhLogo", withExtension: "png"),
           let img = UIImage(contentsOfFile: url.path) {
            return img
        }
        if let img = UIImage(named: "MacThanhLogo") {
            return img
        }
        if let url = Bundle.main.url(forResource: "AppIcon60x60@3x", withExtension: "png"),
           let img = UIImage(contentsOfFile: url.path) {
            return img
        }
        return nil
    }()

    public init(size: CGFloat = 44, showWordmark: Bool = false) {
        self.size = size
        self.showWordmark = showWordmark
    }

    public var body: some View {
        HStack(spacing: size * 0.28) {
            emblem
                .frame(width: size, height: size)

            if showWordmark {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Mặc Thanh")
                        .font(FontRegistrar.font(for: .literata, size: max(16, size * 0.44), weight: .bold))
                        .foregroundStyle(Color(hex: "#1F1E1C"))
                    Text("Thư Các Hiện Đại")
                        .font(FontRegistrar.font(for: .beVietnamPro, size: max(10, size * 0.24), weight: .medium))
                        .foregroundStyle(Color(hex: "#2C6B49"))
                }
            }
        }
    }

    private var emblem: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)

        return Group {
            if let image = Self.bundledLogoImage {
                Image(uiImage: image)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fill)
                    .clipShape(shape)
            } else {
                ZStack {
                    LinearGradient(
                        colors: [
                            Color(hex: "#FDF9F0"),
                            Color(hex: "#EFE7D5"),
                            Color(hex: "#1A2027"),
                        ],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                    Text("道")
                        .font(.system(size: max(12, size * 0.56), weight: .semibold, design: .serif))
                        .foregroundStyle(Color(hex: "#14181E"))
                }
                .clipShape(shape)
            }
        }
        .overlay(
            shape.strokeBorder(
                LinearGradient(
                    colors: [
                        Color(hex: "#BA9353").opacity(0.56),
                        Color(hex: "#3E3629").opacity(0.28),
                        Color(hex: "#C9A25F").opacity(0.56),
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                ),
                lineWidth: max(1, size * 0.025)
            )
        )
        .shadow(color: Color.black.opacity(0.16), radius: size * 0.12, x: 0, y: size * 0.05)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Mặc Thanh")
    }
}
