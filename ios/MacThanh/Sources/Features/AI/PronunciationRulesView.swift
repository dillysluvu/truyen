import SwiftUI

public struct PronunciationRulesView: View {
    private enum ScopeFilter: String, CaseIterable, Identifiable {
        case all = "Tất cả"
        case novel = "Truyện này"
        case global = "Toàn cục"

        var id: String { rawValue }
    }

    public let store: LibraryStoring
    public let novelId: String?
    public let novelTitle: String?
    public let palette: ReaderThemePalette
    public let pronunciationApplier: PronunciationApplying?

    @State private var rules: [PronunciationRuleDTO] = []
    @State private var scopeFilter: ScopeFilter = .all
    @State private var sampleText = "Lâm Động thi triển Thanh Nguyên Kiếm Quyết, đột phá Trúc Cơ kỳ."
    @State private var isLoading = false
    @State private var errorMessage: String?

    @State private var editingRule: PronunciationRuleDTO?
    @State private var isPresentingEditor = false

    private let samplePresets: [(label: String, text: String)] = [
        ("Tiên hiệp", "Lâm Động thi triển Thanh Nguyên Kiếm Quyết, đột phá Trúc Cơ kỳ."),
        ("Hán-Việt", "Chưởng môn Thanh Vân Tông truyền thụ Thái Cực Huyền Thanh Đạo."),
        ("Chương số", "Chương IV: Hàn Lập rời Thất Huyền Môn ở TP. HCM."),
    ]

    public init(
        store: LibraryStoring,
        novelId: String? = nil,
        novelTitle: String? = nil,
        palette: ReaderThemePalette = ThemeTokens.softDark,
        pronunciationApplier: PronunciationApplying? = nil
    ) {
        self.store = store
        self.novelId = novelId
        self.novelTitle = novelTitle
        self.palette = palette
        self.pronunciationApplier = pronunciationApplier
    }

    private var visibleRules: [PronunciationRuleDTO] {
        let filtered: [PronunciationRuleDTO]
        switch (novelId, scopeFilter) {
        case (nil, _), (_, .global):
            filtered = rules.filter { $0.novelId == nil }
        case (let activeNovelId?, .novel):
            filtered = rules.filter { $0.novelId == activeNovelId }
        case (let activeNovelId?, .all):
            filtered = rules.filter { $0.novelId == nil || $0.novelId == activeNovelId }
        }

        return filtered.sorted { lhs, rhs in
            if (lhs.novelId != nil) != (rhs.novelId != nil) {
                return lhs.novelId != nil
            }
            return lhs.createdAt < rhs.createdAt
        }
    }

    private var previewRules: [PronunciationRuleDTO] {
        let applicable = rules.filter { rule in
            guard rule.isEnabled else { return false }
            if let novelId {
                return rule.novelId == nil || rule.novelId == novelId
            }
            return rule.novelId == nil
        }
        return applicable.sorted { lhs, rhs in
            if (lhs.novelId != nil) != (rhs.novelId != nil) {
                return lhs.novelId != nil
            }
            return lhs.createdAt < rhs.createdAt
        }
    }

    private var previewOutput: String {
        if let pronunciationApplier {
            return pronunciationApplier.applyRules(previewRules, to: sampleText)
        }
        return BuiltInPronunciationApplier().applyRules(previewRules, to: sampleText)
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                headerCard

                if novelId != nil {
                    Picker("Phạm vi", selection: $scopeFilter) {
                        ForEach(ScopeFilter.allCases) { scope in
                            Text(scope.rawValue).tag(scope)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                if let errorMessage {
                    AIFeedbackBanner(text: errorMessage, isError: true, palette: palette)
                }

                testPreviewCard

                rulesSection
            }
            .padding(16)
        }
        .background(palette.bg)
        .preferredColorScheme(palette.colorScheme)
        .tint(palette.accent)
        .task(id: novelId) {
            await reloadRules()
        }
        .sheet(isPresented: $isPresentingEditor) {
            PronunciationRuleEditorSheet(
                existingRule: editingRule,
                defaultNovelId: novelId,
                novelTitle: novelTitle,
                palette: palette
            ) { savedRule in
                Task { await saveRule(savedRule) }
            }
        }
    }

    // MARK: - Subviews

    private var headerCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 10) {
                Image(systemName: "text.word.spacing")
                    .font(.headline)
                    .foregroundStyle(palette.accent)
                    .frame(width: 34, height: 34)
                    .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                VStack(alignment: .leading, spacing: 2) {
                    Text("Quy tắc đọc phát âm TTS")
                        .font(.headline)
                        .foregroundStyle(palette.text)
                    Text(
                        novelTitle.map { "Áp dụng cho \($0) và quy tắc toàn cục" }
                            ?? "Chuẩn hóa tên riêng / từ Hán-Việt trước khi đọc giọng AI"
                    )
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                }

                Spacer()

                Button {
                    editingRule = nil
                    isPresentingEditor = true
                } label: {
                    Label("Thêm", systemImage: "plus")
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(palette.accent, in: Capsule())
                        .foregroundStyle(palette.bg)
                }
            }
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    private var testPreviewCard: some View {
        let didTransform = previewOutput != sampleText

        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Kiểm tra phát âm thử", systemImage: "waveform")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.accent)
                Spacer()
                Text("\(previewRules.count) quy tắc bật")
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(palette.accentSoft, in: Capsule())
                    .foregroundStyle(palette.accent)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(samplePresets, id: \.label) { preset in
                        Button {
                            sampleText = preset.text
                        } label: {
                            Text(preset.label)
                                .font(.caption2.weight(.medium))
                                .padding(.horizontal, 9)
                                .padding(.vertical, 5)
                                .background(palette.surfaceElevated, in: Capsule())
                                .overlay(Capsule().stroke(palette.border, lineWidth: 1))
                                .foregroundStyle(palette.muted)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            TextField("Nhập câu mẫu để kiểm tra...", text: $sampleText, axis: .vertical)
                .lineLimit(2 ... 4)
                .font(.footnote)
                .padding(10)
                .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(palette.border, lineWidth: 1)
                )
                .foregroundStyle(palette.text)

            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("KẾT QUẢ ĐỌC TTS")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(palette.muted)
                    Spacer()
                    Text(didTransform ? "Đã áp dụng quy tắc" : "Chưa có thay đổi")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(didTransform ? palette.accent : palette.muted)
                }
                Text(previewOutput.isEmpty ? "—" : previewOutput)
                    .font(.callout)
                    .foregroundStyle(didTransform ? palette.accent : palette.text)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(10)
            .background(
                didTransform ? palette.highlightBg : palette.bg.opacity(0.65),
                in: RoundedRectangle(cornerRadius: 10, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .stroke(didTransform ? palette.highlightBorder : Color.clear, lineWidth: 1)
            )
        }
        .padding(14)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.border, lineWidth: 1)
        )
    }

    @ViewBuilder
    private var rulesSection: some View {
        if isLoading && rules.isEmpty {
            AILoadingCard(
                title: "Đang tải quy tắc phát âm...",
                subtitle: "Đọc từ điển tùy chỉnh từ thư viện.",
                palette: palette
            )
        } else if visibleRules.isEmpty {
            VStack(spacing: 8) {
                Image(systemName: "text.badge.plus")
                    .font(.title2)
                    .foregroundStyle(palette.muted)
                Text("Chưa có quy tắc phát âm nào")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.text)
                Text("Ví dụ: đổi \"Hàn Lập\" thành \"Hàn Lập,\" hoặc sửa từ Hán-Việt khó đọc bằng văn bản thường hoặc Regex.")
                    .font(.caption)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(palette.muted)
            }
            .frame(maxWidth: .infinity)
            .padding(22)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(palette.border, lineWidth: 1)
            )
        } else {
            LazyVStack(spacing: 10) {
                ForEach(visibleRules) { rule in
                    ruleRow(rule)
                }
            }
        }
    }

    private func ruleRow(_ rule: PronunciationRuleDTO) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 10) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(rule.pattern)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.text)
                        Image(systemName: "arrow.right")
                            .font(.caption2)
                            .foregroundStyle(palette.muted)
                        Text(rule.replacement.isEmpty ? "(xóa)" : rule.replacement)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.accent)
                    }

                    HStack(spacing: 6) {
                        badge(rule.novelId == nil ? "Toàn cục" : "Truyện này", highlighted: rule.novelId != nil)
                        badge(rule.isRegex ? "Regex" : "Thường", highlighted: rule.isRegex)
                        if rule.isCaseSensitive {
                            badge("Hoa/thường", highlighted: false)
                        }
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture {
                    editingRule = rule
                    isPresentingEditor = true
                }

                Spacer()

                Toggle(
                    "Bật quy tắc",
                    isOn: Binding(
                        get: { rule.isEnabled },
                        set: { newValue in
                            var updated = rule
                            updated.isEnabled = newValue
                            updated.updatedAt = EpochMillis.now()
                            Task { await saveRule(updated) }
                        }
                    )
                )
                .labelsHidden()
            }

            HStack(spacing: 12) {
                Button {
                    var updated = rule
                    updated.isRegex.toggle()
                    updated.updatedAt = EpochMillis.now()
                    Task { await saveRule(updated) }
                } label: {
                    Label(
                        rule.isRegex ? "Chuyển sang Thường" : "Chuyển sang Regex",
                        systemImage: "chevron.left.forwardslash.chevron.right"
                    )
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                }

                Spacer()

                Button {
                    editingRule = rule
                    isPresentingEditor = true
                } label: {
                    Label("Sửa", systemImage: "pencil")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(palette.accent)
                }

                Button(role: .destructive) {
                    Task { await deleteRule(rule) }
                } label: {
                    Label("Xóa", systemImage: "trash")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Color.red)
                }
            }
        }
        .padding(13)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(rule.isEnabled ? palette.border : palette.border.opacity(0.4), lineWidth: 1)
        )
        .opacity(rule.isEnabled ? 1.0 : 0.68)
    }

    private func badge(_ text: String, highlighted: Bool) -> some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(highlighted ? palette.accentSoft : palette.surfaceElevated, in: Capsule())
            .foregroundStyle(highlighted ? palette.accent : palette.muted)
    }

    // MARK: - Store Operations

    private func reloadRules() async {
        isLoading = true
        defer { isLoading = false }
        errorMessage = nil

        do {
            var mergedById: [String: PronunciationRuleDTO] = [:]
            let globalRules = try await store.fetchPronunciationRules(novelId: nil)
            for rule in globalRules {
                mergedById[rule.id] = rule
            }
            if let novelId {
                let novelRules = try await store.fetchPronunciationRules(novelId: novelId)
                for rule in novelRules {
                    mergedById[rule.id] = rule
                }
            }
            rules = Array(mergedById.values)
        } catch {
            errorMessage = "Không thể tải quy tắc phát âm: \(error.localizedDescription)"
        }
    }

    private func saveRule(_ rule: PronunciationRuleDTO) async {
        errorMessage = nil
        let previousRules = rules
        if let idx = rules.firstIndex(where: { $0.id == rule.id }) {
            rules[idx] = rule
        } else {
            rules.append(rule)
        }

        do {
            try await store.upsertPronunciationRule(rule)
        } catch {
            rules = previousRules
            errorMessage = "Không thể lưu quy tắc: \(error.localizedDescription)"
        }
    }

    private func deleteRule(_ rule: PronunciationRuleDTO) async {
        errorMessage = nil
        let previousRules = rules
        rules.removeAll { $0.id == rule.id }

        do {
            try await store.deletePronunciationRule(id: rule.id)
        } catch {
            rules = previousRules
            errorMessage = "Không thể xóa quy tắc: \(error.localizedDescription)"
        }
    }
}

// MARK: - Editor Sheet

private struct PronunciationRuleEditorSheet: View {
    let existingRule: PronunciationRuleDTO?
    let defaultNovelId: String?
    let novelTitle: String?
    let palette: ReaderThemePalette
    let onSave: (PronunciationRuleDTO) -> Void

    @Environment(\.dismiss) private var dismiss

    @State private var pattern: String
    @State private var replacement: String
    @State private var isRegex: Bool
    @State private var isCaseSensitive: Bool
    @State private var isEnabled: Bool
    @State private var isPerNovel: Bool

    init(
        existingRule: PronunciationRuleDTO?,
        defaultNovelId: String?,
        novelTitle: String?,
        palette: ReaderThemePalette,
        onSave: @escaping (PronunciationRuleDTO) -> Void
    ) {
        self.existingRule = existingRule
        self.defaultNovelId = defaultNovelId
        self.novelTitle = novelTitle
        self.palette = palette
        self.onSave = onSave

        self._pattern = State(initialValue: existingRule?.pattern ?? "")
        self._replacement = State(initialValue: existingRule?.replacement ?? "")
        self._isRegex = State(initialValue: existingRule?.isRegex ?? false)
        self._isCaseSensitive = State(initialValue: existingRule?.isCaseSensitive ?? false)
        self._isEnabled = State(initialValue: existingRule?.isEnabled ?? true)
        self._isPerNovel = State(
            initialValue: existingRule.map { $0.novelId != nil } ?? (defaultNovelId != nil)
        )
    }

    private var sanitizedPattern: String {
        pattern.trimmingCharacters(in: .newlines)
    }

    private var regexValidationError: String? {
        guard isRegex else { return nil }
        guard !sanitizedPattern.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        do {
            _ = try NSRegularExpression(
                pattern: sanitizedPattern,
                options: isCaseSensitive ? [] : [.caseInsensitive]
            )
            return nil
        } catch {
            return "Biểu thức Regex chưa hợp lệ: \(error.localizedDescription)"
        }
    }

    private var canSave: Bool {
        !sanitizedPattern.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && regexValidationError == nil
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Nội dung thay thế") {
                    TextField("Từ gốc hoặc mẫu Regex", text: $pattern)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("Đọc thành (để trống để bỏ qua)", text: $replacement)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }

                if isRegex && !sanitizedPattern.trimmingCharacters(in: .whitespaces).isEmpty {
                    Section {
                        if let regexValidationError {
                            Label(regexValidationError, systemImage: "xmark.octagon.fill")
                                .font(.caption)
                                .foregroundStyle(Color.red)
                        } else {
                            Label("Biểu thức Regex hợp lệ", systemImage: "checkmark.seal.fill")
                                .font(.caption)
                                .foregroundStyle(palette.accent)
                        }
                    }
                }

                Section("Tùy chọn khớp") {
                    Toggle("Biểu thức chính quy (Regex)", isOn: $isRegex)
                    Toggle("Phân biệt chữ hoa / thường", isOn: $isCaseSensitive)
                    Toggle("Bật quy tắc", isOn: $isEnabled)

                    if let defaultNovelId {
                        Picker("Phạm vi áp dụng", selection: $isPerNovel) {
                            Text(novelTitle.map { "Chỉ truyện \($0)" } ?? "Chỉ truyện này (\(defaultNovelId))").tag(true)
                            Text("Toàn cục (mọi truyện)").tag(false)
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(palette.bg)
            .navigationTitle(existingRule == nil ? "Thêm quy tắc" : "Sửa quy tắc")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Hủy") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Lưu") {
                        let now = EpochMillis.now()
                        let resolvedNovelId = (isPerNovel ? defaultNovelId : nil)
                        let dto = PronunciationRuleDTO(
                            id: existingRule?.id ?? UUID().uuidString,
                            novelId: resolvedNovelId,
                            pattern: sanitizedPattern,
                            replacement: replacement.trimmingCharacters(in: .newlines),
                            isRegex: isRegex,
                            isCaseSensitive: isCaseSensitive,
                            isEnabled: isEnabled,
                            createdAt: existingRule?.createdAt ?? now,
                            updatedAt: now
                        )
                        onSave(dto)
                        dismiss()
                    }
                    .disabled(!canSave)
                }
            }
        }
        .preferredColorScheme(palette.colorScheme)
        .tint(palette.accent)
    }
}

// MARK: - Built-in Fallback Pronunciation Applier

private struct BuiltInPronunciationApplier: PronunciationApplying {
    func applyRules(_ rules: [PronunciationRuleDTO], to text: String) -> String {
        guard !text.isEmpty, !rules.isEmpty else { return text }

        var output = text
        for rule in rules where rule.isEnabled {
            let pattern = rule.pattern
            guard !pattern.isEmpty else { continue }

            if rule.isRegex {
                let options: NSRegularExpression.Options = rule.isCaseSensitive ? [] : [.caseInsensitive]
                guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else {
                    continue
                }
                let range = NSRange(output.startIndex ..< output.endIndex, in: output)
                output = regex.stringByReplacingMatches(
                    in: output,
                    options: [],
                    range: range,
                    withTemplate: rule.replacement
                )
            } else {
                let options: String.CompareOptions = rule.isCaseSensitive ? [] : [.caseInsensitive]
                output = output.replacingOccurrences(
                    of: pattern,
                    with: rule.replacement,
                    options: options
                )
            }
        }
        return output
    }
}
