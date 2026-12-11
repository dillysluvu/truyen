import SwiftUI

/// Luminous light-toned Mặc Thanh emblem: sunlit warm ivory/celadon-jade medallion
/// with a sculpted open book, burnished gold spine, and flowing acoustic soundwaves.
public struct MacThanhLogoView: View {
    public var size: CGFloat
    public var showWordmark: Bool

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
        ZStack {
            // Sunlit warm ivory & celadon-jade medallion
            RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [
                            Color(hex: "#FFFDF8"),
                            Color(hex: "#F4EFE2"),
                            Color(hex: "#E6EFE7"),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .overlay(
                    RadialGradient(
                        colors: [
                            Color(hex: "#CFA25F").opacity(0.22),
                            Color.clear,
                        ],
                        center: .topTrailing,
                        startRadius: 2,
                        endRadius: size * 0.78
                    )
                    .clipShape(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                        .strokeBorder(
                            LinearGradient(
                                colors: [
                                    Color(hex: "#D6B06B").opacity(0.65),
                                    Color(hex: "#2C6B49").opacity(0.32),
                                ],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ),
                            lineWidth: max(1, size * 0.03)
                        )
                )
                .shadow(color: Color(hex: "#8F5422").opacity(0.14), radius: size * 0.14, x: 0, y: size * 0.06)

            // Acoustic soundwave + open book vector mark
            Canvas { context, canvasSize in
                let w = canvasSize.width
                let h = canvasSize.height
                let cx = w * 0.5
                let baseY = h * 0.67

                // Subtle rising acoustic wave arcs above the book
                let waveColors = [
                    Color(hex: "#CFA25F").opacity(0.55),
                    Color(hex: "#2C6B49").opacity(0.75),
                ]
                for (idx, radiusScale) in [0.24, 0.15].enumerated() {
                    let r = w * radiusScale
                    var arc = Path()
                    arc.addArc(
                        center: CGPoint(x: cx, y: h * 0.42),
                        radius: r,
                        startAngle: .degrees(215),
                        endAngle: .degrees(325),
                        clockwise: false
                    )
                    context.stroke(
                        arc,
                        with: .color(waveColors[idx]),
                        style: StrokeStyle(lineWidth: max(1.5, w * 0.042), lineCap: .round)
                    )
                }

                // Left open book page
                var leftPage = Path()
                leftPage.move(to: CGPoint(x: cx, y: baseY + h * 0.04))
                leftPage.addQuadCurve(
                    to: CGPoint(x: w * 0.20, y: baseY - h * 0.02),
                    control: CGPoint(x: w * 0.34, y: baseY + h * 0.01)
                )
                leftPage.addLine(to: CGPoint(x: w * 0.22, y: h * 0.38))
                leftPage.addQuadCurve(
                    to: CGPoint(x: cx, y: h * 0.45),
                    control: CGPoint(x: w * 0.36, y: h * 0.37)
                )
                leftPage.closeSubpath()

                context.fill(
                    leftPage,
                    with: .linearGradient(
                        Gradient(colors: [Color(hex: "#FFFFFF"), Color(hex: "#F2EDE1")]),
                        startPoint: CGPoint(x: w * 0.2, y: h * 0.4),
                        endPoint: CGPoint(x: cx, y: baseY)
                    )
                )
                context.stroke(
                    leftPage,
                    with: .color(Color(hex: "#2C6B49")),
                    style: StrokeStyle(lineWidth: max(1.2, w * 0.036), lineJoin: .round)
                )

                // Right open book page
                var rightPage = Path()
                rightPage.move(to: CGPoint(x: cx, y: baseY + h * 0.04))
                rightPage.addQuadCurve(
                    to: CGPoint(x: w * 0.80, y: baseY - h * 0.02),
                    control: CGPoint(x: w * 0.66, y: baseY + h * 0.01)
                )
                rightPage.addLine(to: CGPoint(x: w * 0.78, y: h * 0.38))
                rightPage.addQuadCurve(
                    to: CGPoint(x: cx, y: h * 0.45),
                    control: CGPoint(x: w * 0.64, y: h * 0.37)
                )
                rightPage.closeSubpath()

                context.fill(
                    rightPage,
                    with: .linearGradient(
                        Gradient(colors: [Color(hex: "#EFF6F0"), Color(hex: "#DCEBE0")]),
                        startPoint: CGPoint(x: cx, y: h * 0.4),
                        endPoint: CGPoint(x: w * 0.8, y: baseY)
                    )
                )
                context.stroke(
                    rightPage,
                    with: .color(Color(hex: "#2C6B49")),
                    style: StrokeStyle(lineWidth: max(1.2, w * 0.036), lineJoin: .round)
                )

                // Gold center spine highlight & poetic brush dot
                var spine = Path()
                spine.move(to: CGPoint(x: cx, y: h * 0.45))
                spine.addLine(to: CGPoint(x: cx, y: baseY + h * 0.04))
                context.stroke(
                    spine,
                    with: .color(Color(hex: "#C69956")),
                    style: StrokeStyle(lineWidth: max(1.4, w * 0.042), lineCap: .round)
                )

                let dotRadius = w * 0.045
                let dotRect = CGRect(
                    x: cx - dotRadius,
                    y: h * 0.31 - dotRadius,
                    width: dotRadius * 2,
                    height: dotRadius * 2
                )
                context.fill(Path(ellipseIn: dotRect), with: .color(Color(hex: "#C69956")))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Mặc Thanh")
    }
}
