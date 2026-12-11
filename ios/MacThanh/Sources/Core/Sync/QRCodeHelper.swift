import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import SwiftUI
import UIKit

public enum QRCodeHelper {
    private static let context = CIContext()

    public static func generateUIImage(
        from string: String,
        size: CGFloat = 240,
        correctionLevel: String = "M"
    ) -> UIImage? {
        guard !string.isEmpty, let data = string.data(using: .utf8) else {
            return nil
        }

        let filter = CIFilter.qrCodeGenerator()
        filter.message = data
        filter.correctionLevel = correctionLevel

        guard let outputImage = filter.outputImage else {
            return nil
        }

        let extent = outputImage.extent
        guard extent.width > 0, extent.height > 0 else {
            return nil
        }

        let scale = max(1.0, min(size / extent.width, size / extent.height))
        let transformed = outputImage.transformed(by: CGAffineTransform(scaleX: scale, y: scale))

        guard let cgImage = context.createCGImage(transformed, from: transformed.extent) else {
            return nil
        }

        return UIImage(cgImage: cgImage)
    }

    public static func generateImage(
        from string: String,
        size: CGFloat = 240,
        correctionLevel: String = "M"
    ) -> Image? {
        guard let uiImage = generateUIImage(
            from: string,
            size: size,
            correctionLevel: correctionLevel
        ) else {
            return nil
        }
        return Image(uiImage: uiImage)
            .interpolation(.none)
    }
}
