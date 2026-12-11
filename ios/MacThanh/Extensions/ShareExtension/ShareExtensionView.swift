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
        case "url":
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
    @ObservedObject var viewModel: ShareExtensionViewModel
    let onComplete: () -> Void
    let onCancel: () -> Void

    // Thư Các Hiện Đại — Mực Đêm inline tokens (extension-safe, no ThemeTokens dependency)
    private let cardBackground = Color(red: 0x1A / 255.0, green: 0x1D / 255.0, blue: 0x24 / 255.0)
    private let elevatedSurface = Color(red: 0x22 / 255.0, green: 0x26 / 255.0, blue: 0x30 / 255.0)
    private let borderColor = Color(red: 0x2A / 255.0, green: 0x2F / 255.0, blue: 0x3A / 255.0)
    private let primaryText = Color(red: 0xD4 / 255.0, green: 0xD7 / 255.0, blue: 0xDF / 255.0)
    private let mutedText = Color(red: 0x8A / 255.0, green: 0x90 / 255.0, blue: 0x9E / 255.0)
    private let goldAccent = Color(red: 0xCF / 255.0, green: 0xA2 / 255.0, blue: 0x5F / 255.0)
    private let successGreen = Color(red: 0x4E / 255.0, green: 0xB8 / 255.0, blue: 0x7A / 255.0)

    var body: some View {
        ZStack {
            Color.black.opacity(0.45)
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
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .fill(cardBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: 22, style: .continuous)
                            .stroke(borderColor, lineWidth: 1)
                    )
            )
            .shadow(color: Color.black.opacity(0.45), radius: 24, x: 0, y: 12)
            .padding(.horizontal, 20)
        }
    }

    private var headerView: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(goldAccent.opacity(0.16))
                    .frame(width: 42, height: 42)
                Image(systemName: "books.vertical.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(goldAccent)
            }

            VStack(alignment: .leading, spacing: 2) {
                Text("Mặc Thanh")
                    .font(.headline)
                    .foregroundStyle(primaryText)
                Text("Hộp thư nhập truyện")
                    .font(.caption)
                    .foregroundStyle(mutedText)
            }

            Spacer()

            Button(action: dismissAction) {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 22))
                    .foregroundStyle(mutedText)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Đóng")
        }
    }

    private var processingView: some View {
        VStack(spacing: 12) {
            ProgressView()
                .tint(goldAccent)
                .scaleEffect(1.1)
            Text("Đang lưu nội dung vào Mặc Thanh…")
                .font(.subheadline)
                .foregroundStyle(primaryText)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(elevatedSurface)
        )
    }

    private func savedItemsView(_ items: [ShareImportSummaryItem]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(successGreen)
                Text("Đã thêm \(items.count) mục vào hàng chờ nhập")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(primaryText)
            }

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
                                        .fill(goldAccent.opacity(0.16))
                                )

                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.suggestedTitle)
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(primaryText)
                                    .lineLimit(1)
                                Text("\(item.fileName) · \(item.formattedSize)")
                                    .font(.caption)
                                    .foregroundStyle(mutedText)
                                    .lineLimit(1)
                            }

                            Spacer()
                        }
                        .padding(10)
                        .background(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(elevatedSurface)
                        )
                    }
                }
            }
            .frame(maxHeight: 180)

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
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(elevatedSurface)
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
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(elevatedSurface)
                        )
                }
                .buttonStyle(.plain)

            case .saved:
                Button(action: onComplete) {
                    Text("Xong")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.black)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(goldAccent)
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
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(elevatedSurface)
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
