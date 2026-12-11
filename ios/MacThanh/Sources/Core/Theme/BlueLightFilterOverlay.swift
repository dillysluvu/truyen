import SwiftUI

/// Non-interactive warm amber overlay (`0...40%`) protecting eyes during night reading.
public struct BlueLightFilterOverlay: View {
    public let intensityPercent: Double

    public init(intensityPercent: Double) {
        self.intensityPercent = intensityPercent
    }

    private var clampedOpacity: Double {
        let clamped = min(max(intensityPercent, 0), 40)
        return clamped / 100.0
    }

    public var body: some View {
        if clampedOpacity > 0.001 {
            Color(red: 1.0, green: 0.62, blue: 0.18)
                .opacity(clampedOpacity * 0.62)
                .blendMode(.multiply)
                .overlay(
                    Color(red: 1.0, green: 0.69, blue: 0.25)
                        .opacity(clampedOpacity * 0.22)
                )
                .ignoresSafeArea()
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}
