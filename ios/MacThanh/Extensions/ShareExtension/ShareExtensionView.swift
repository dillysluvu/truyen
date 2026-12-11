import SwiftUI

struct ShareImportSummaryItem: Identifiable, Sendable, Equatable {
    let id: String
    let fileName: String
    let sourceType: String
    let suggestedTitle: String
    let byteCount: Int64

    var typeBadgeLabel: String {
        switch sourceType.lowercased() {
        case "epub":
            return "EPUB"
        case "json":
            return "JSON"
        case "url", "weburl":
            return "LIÊN KẾT"
        case "text":
            return "VĂN BẢN"
        default:
            return "TXT"
        }
    }

    var formattedSize: String {
        ByteCountFormatter.string(fromByteCount: byteCount, countStyle: .file)
    }
}

enum ShareExtensionState: Equatable {
    case processing
    case saved([ShareImportSummaryItem])
    case failed(String)
}

@MainActor
final class ShareExtensionViewModel: ObservableObject {
    @Published var state: ShareExtensionState = .processing
}

struct ShareExtensionView: View {
    @Environment(\.colorScheme) private var colorScheme
    @ObservedObject var viewModel: ShareExtensionViewModel
    let onComplete: () -> Void
    let onCancel: () -> Void

    // Luminous Thư Các Hiện Đại tokens (extension-safe; adapts cleanly between Warm Ivory Light and Soft Ink Dark)
    private var cardBackground: Color {
        colorScheme == .dark
            ? Color(red: 0x1A / 255.0, green: 0x1D / 255.0, blue: 0x24 / 255.0)
            : Color(red: 0xFA / 255.0, green: 0xF8 / 255.0, blue: 0xF4 / 255.0)
    }

    private var elevatedSurface: Color {
        colorScheme == .dark
            ? Color(red: 0x22 / 255.0, green: 0x26 / 255.0, blue: 0x30 / 255.0)
            : Color(red: 0xFF / 255.0, green: 0xFF / 255.0, blue: 0xFF / 255.0)
    }

    private var subtleFill: Color {
        colorScheme == .dark
            ? Color(red: 0x25 / 255.0, green: 0x2A / 255.0, blue: 0x35 / 255.0)
            : Color(red: 0xEF / 255.0, green: 0xF5 / 255.0, blue: 0xED / 255.0)
    }

    private var borderColor: Color {
        colorScheme == .dark
            ? Color(red: 0x2A / 255.0, green: 0x2F / 255.0, blue: 0x3A / 255.0)
            : Color(red: 0xE2 / 255.0, green: 0xDD / 255.0, blue: 0xD3 / 255.0)
    }

    private var primaryText: Color {
        colorScheme == .dark
            ? Color(red: 0xE4 / 255.0, green: 0xE7 / 255.0, blue: 0xEE / 255.0)
            : Color(red: 0x1F / 255.0, green: 0x1E / 255.0, blue: 0x1C / 255.0)
    }

    private var mutedText: Color {
        colorScheme == .dark
            ? Color(red: 0x94 / 255.0, green: 0x9A / 255.0, blue: 0xA8 / 255.0)
            : Color(red: 0x62 / 255.0, green: 0x60 / 255.0, blue: 0x59 / 255.0)
    }

    private var celadonAccent: Color {
        colorScheme == .dark
            ? Color(red: 0x4E / 255.0, green: 0xB8 / 255.0, blue: 0x85 / 255.0)
            : Color(red: 0x2C / 255.0, green: 0x6B / 255.0, blue: 0x49 / 255.0)
    }

    private var goldAccent: Color {
        colorScheme == .dark
            ? Color(red: 0xCF / 255.0, green: 0xA2 / 255.0, blue: 0x5F / 255.0)
            : Color(red: 0xB8 / 255.0, green: 0x76 / 255.0, blue: 0x22 / 255.0)
    }

    var body: some View {
        ZStack {
            Color.black.opacity(colorScheme == .dark ? 0.52 : 0.32)
                .ignoresSafeArea()
                .onTapGesture {
                    dismissAction()
                }

            VStack(spacing: 18) {
                headerView

                switch viewModel.state {
                case .processing:
                    processingView
                case .saved(let items):
                    savedItemsView(items)
                case .failed(let message):
                    failedView(message)
                }

                footerButtons
            }
            .padding(20)
            .frame(maxWidth: 380)
            .background(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .fill(cardBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: 24, style: .continuous)
                            .stroke(borderColor, lineWidth: 1)
                    )
            )
            .shadow(color: Color.black.opacity(colorScheme == .dark ? 0.45 : 0.18), radius: 26, x: 0, y: 12)
            .padding(.horizontal, 20)
        }
    }

    private var headerView: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 13, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [
                                Color(red: 0xE7 / 255.0, green: 0xEF / 255.0, blue: 0xE5 / 255.0),
                                Color(red: 0xFA / 255.0, green: 0xF3 / 255.0, blue: 0xE3 / 255.0)
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 13, style: .continuous)
                            .stroke(goldAccent.opacity(0.35), lineWidth: 1)
                    )
                    .frame(width: 44, height: 44)

                Image(systemName: "book.pages.fill")
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(Color(red: 0x2C / 255.0, green: 0x6B / 255.0, blue: 0x49 / 255.0))
            }

            VStack(alignment: .leading, spacing: 2) {
                Text("Mặc Thanh")
                    .font(.headline.weight(.bold))
                    .foregroundStyle(primaryText)
                Text("Hộp thư nhập truyện")
                    .font(.caption)
                    .foregroundStyle(mutedText)
            }

            Spacer()

            Button(action: dismissAction) {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 22))
                    .foregroundStyle(mutedText.opacity(0.8))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Đóng")
        }
    }

    private var processingView: some View {
        VStack(spacing: 12) {
            ProgressView()
                .tint(celadonAccent)
                .scaleEffect(1.1)
            Text("Đang lưu nội dung vào Mặc Thanh…")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(primaryText)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 26)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(elevatedSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(borderColor, lineWidth: 1)
                )
        )
    }

    private func savedItemsView(_ items: [ShareImportSummaryItem]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(celadonAccent)
                Text("Đã thêm \(items.count) mục vào hàng chờ nhập")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(primaryText)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(subtleFill)
            )

            ScrollView {
                VStack(spacing: 8) {
                    ForEach(items) { item in
                        HStack(spacing: 10) {
                            Text(item.typeBadgeLabel)
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(goldAccent)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .background(
                                    Capsule()
                                        .fill(goldAccent.opacity(0.14))
                                )

                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.suggestedTitle)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(primaryText)
                                    .lineLimit(1)
                                Text("\(item.fileName) · \(item.formattedSize)")
                                    .font(.caption)
                                    .foregroundStyle(mutedText)
                                    .lineLimit(1)
                            }

                            Spacer(minLength: 0)
                        }
                        .padding(11)
                        .background(
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .fill(elevatedSurface)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .stroke(borderColor, lineWidth: 1)
                                )
                        )
                    }
                }
            }
            .frame(maxHeight: 185)

            Text("Mở ứng dụng Mặc Thanh để hoàn tất phân tích và đưa vào Tủ Sách.")
                .font(.caption)
                .foregroundStyle(mutedText)
        }
    }

    private func failedView(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(goldAccent)
                Text("Không thể lưu nội dung")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(primaryText)
            }
            Text(message)
                .font(.caption)
                .foregroundStyle(mutedText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(elevatedSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(borderColor, lineWidth: 1)
                )
        )
    }

    private var footerButtons: some View {
        HStack(spacing: 12) {
            switch viewModel.state {
            case .processing:
                Button(action: onCancel) {
                    Text("Hủy")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(primaryText)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .fill(elevatedSurface)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .stroke(borderColor, lineWidth: 1)
                                )
                        )
                }
                .buttonStyle(.plain)

            case .saved:
                Button(action: onComplete) {
                    Text("Hoàn tất")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .fill(celadonAccent)
                        )
                }
                .buttonStyle(.plain)

            case .failed:
                Button(action: onCancel) {
                    Text("Đóng")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(primaryText)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .fill(elevatedSurface)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .stroke(borderColor, lineWidth: 1)
                                )
                        )
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func dismissAction() {
        switch viewModel.state {
        case .saved:
            onComplete()
        case .processing, .failed:
            onCancel()
        }
    }
}
