import SwiftUI

enum AIAssistKeychainHelper {
    private static let candidateKeys = [
        GeminiAPIClient.defaultKeychainKey,
        "gemini_api_key",
        "com.macthanh.geminiApiKey",
    ]

    static func loadGeminiAPIKey(from keychain: KeychainStoring) -> String? {
        for key in candidateKeys {
            if let raw = try? keychain.loadSecret(forKey: key)?
                .trimmingCharacters(in: .whitespacesAndNewlines),
               !raw.isEmpty {
                return raw
            }
        }
        return nil
    }

    static func hasGeminiAPIKey(in keychain: KeychainStoring) -> Bool {
        loadGeminiAPIKey(from: keychain) != nil
    }

    static func saveGeminiAPIKey(_ rawKey: String, to keychain: KeychainStoring) throws {
        let trimmed = rawKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        try keychain.saveSecret(trimmed, forKey: GeminiAPIClient.defaultKeychainKey)
    }
}

struct MissingGeminiKeyCard: View {
    let palette: ReaderThemePalette
    let keychain: KeychainStoring
    let featureDescription: String
    let onOpenSettings: (() -> Void)?
    let onKeySaved: () -> Void

    @State private var apiKeyInput = ""
    @State private var showKey = false
    @State private var saveError: String?

    private let aiStudioURL = URL(string: "https://aistudio.google.com/apikey")

    init(
        palette: ReaderThemePalette,
        keychain: KeychainStoring,
        featureDescription: String,
        onOpenSettings: (() -> Void)? = nil,
        onKeySaved: @escaping () -> Void
    ) {
        self.palette = palette
        self.keychain = keychain
        self.featureDescription = featureDescription
        self.onOpenSettings = onOpenSettings
        self.onKeySaved = onKeySaved
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "key.fill")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.accent)
                    .frame(width: 34, height: 34)
                    .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                VStack(alignment: .leading, spacing: 3) {
                    Text("Cần Gemini API Key miễn phí")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(palette.text)
                    Text(featureDescription)
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("1. Tạo khóa miễn phí tại Google AI Studio (aistudio.google.com/apikey)")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                Text("2. Dán khóa vào ô dưới — khóa được bảo mật trong iOS Keychain.")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

            HStack(spacing: 8) {
                Group {
                    if showKey {
                        TextField("Dán khóa AIza...", text: $apiKeyInput)
                    } else {
                        SecureField("Dán khóa AIza...", text: $apiKeyInput)
                    }
                }
                .font(.system(.footnote, design: .monospaced))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .foregroundStyle(palette.text)

                Button {
                    showKey.toggle()
                } label: {
                    Image(systemName: showKey ? "eye.slash" : "eye")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                }
                .accessibilityLabel(showKey ? "Ẩn khóa API" : "Hiện khóa API")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(palette.border, lineWidth: 1)
            )

            if let saveError {
                Text(saveError)
                    .font(.caption)
                    .foregroundStyle(Color.red)
            }

            HStack(spacing: 10) {
                Button {
                    saveKey()
                } label: {
                    Label("Lưu khóa & Tiếp tục", systemImage: "checkmark.shield.fill")
                        .font(.footnote.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 11)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .foregroundStyle(palette.bg)
                }
                .disabled(apiKeyInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

                if let aiStudioURL {
                    Link(destination: aiStudioURL) {
                        Label("Lấy khóa", systemImage: "arrow.up.right.square")
                            .font(.footnote.weight(.semibold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 11)
                            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .stroke(palette.border, lineWidth: 1)
                            )
                            .foregroundStyle(palette.accent)
                    }
                }
            }

            if let onOpenSettings {
                Button {
                    onOpenSettings()
                } label: {
                    Label("Hoặc mở Cài đặt API Key", systemImage: "gearshape")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(palette.accent)
                }
            }
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.highlightBorder, lineWidth: 1)
        )
    }

    private func saveKey() {
        saveError = nil
        do {
            try AIAssistKeychainHelper.saveGeminiAPIKey(apiKeyInput, to: keychain)
            apiKeyInput = ""
            onKeySaved()
        } catch {
            saveError = "Không thể lưu vào Keychain: \(error.localizedDescription)"
        }
    }
}

struct AIFeedbackBanner: View {
    let text: String
    let isError: Bool
    let palette: ReaderThemePalette

    var body: some View {
        HStack(alignment: .top, spacing: 9) {
            Image(systemName: isError ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                .font(.subheadline)
                .foregroundStyle(isError ? Color.red : palette.accent)
                .padding(.top, 1)

            Text(text)
                .font(.footnote)
                .foregroundStyle(palette.text)
                .fixedSize(horizontal: false, vertical: true)

            Spacer(minLength: 0)
        }
        .padding(12)
        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(isError ? Color.red.opacity(0.45) : palette.highlightBorder, lineWidth: 1)
        )
    }
}

struct AILoadingCard: View {
    let title: String
    let subtitle: String
    let palette: ReaderThemePalette

    var body: some View {
        HStack(spacing: 12) {
            ProgressView()
                .tint(palette.accent)
                .scaleEffect(1.05)

            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.text)
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            }

            Spacer(minLength: 0)
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }
}

struct AIMarkdownContentView: View {
    let text: String
    let palette: ReaderThemePalette

    var body: some View {
        let lines = text
            .replacingOccurrences(of: "\r\n", with: "\n")
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }

        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                if let bulletContent = extractBulletContent(from: line) {
                    HStack(alignment: .top, spacing: 9) {
                        Circle()
                            .fill(palette.accent)
                            .frame(width: 6, height: 6)
                            .padding(.top, 7)

                        inlineMarkdownText(bulletContent)
                    }
                } else {
                    inlineMarkdownText(line)
                }
            }
        }
    }

    private func extractBulletContent(from line: String) -> String? {
        for prefix in ["- ", "* ", "• "] {
            if line.hasPrefix(prefix) {
                return String(line.dropFirst(prefix.count)).trimmingCharacters(in: .whitespaces)
            }
        }
        return nil
    }

    private func inlineMarkdownText(_ raw: String) -> some View {
        let parsed = (try? AttributedString(
            markdown: raw,
            options: AttributedString.MarkdownParsingOptions(
                interpretedSyntax: .inlineOnlyPreservingWhitespace
            )
        )) ?? AttributedString(raw)

        return Text(parsed)
            .font(.callout)
            .foregroundStyle(palette.text)
            .lineSpacing(5)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
