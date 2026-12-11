import Foundation

public struct PronunciationProcessor: PronunciationApplying {
    public init() {}

    public func applyRules(_ rules: [PronunciationRuleDTO], to text: String) -> String {
        applyRules(rules, novelId: nil, to: text, filterByNovelId: false)
    }

    public func applyRules(
        _ rules: [PronunciationRuleDTO],
        novelId: String?,
        to text: String
    ) -> String {
        applyRules(rules, novelId: novelId, to: text, filterByNovelId: true)
    }

    private func applyRules(
        _ rules: [PronunciationRuleDTO],
        novelId: String?,
        to text: String,
        filterByNovelId: Bool
    ) -> String {
        guard !text.isEmpty, !rules.isEmpty else { return text }

        let activeRules = rules.filter { rule in
            guard rule.isEnabled, !rule.pattern.isEmpty else { return false }
            if !filterByNovelId {
                return true
            }
            if let ruleNovelId = rule.novelId {
                return ruleNovelId == novelId
            }
            return true
        }

        guard !activeRules.isEmpty else { return text }

        // Apply novel-specific rules before global rules while preserving original relative order.
        let orderedRules = activeRules.enumerated().sorted { lhs, rhs in
            let lhsSpecific = lhs.element.novelId != nil
            let rhsSpecific = rhs.element.novelId != nil
            if lhsSpecific != rhsSpecific {
                return lhsSpecific && !rhsSpecific
            }
            return lhs.offset < rhs.offset
        }.map(\.element)

        var output = text

        for rule in orderedRules {
            if rule.isRegex {
                let options: NSRegularExpression.Options = rule.isCaseSensitive ? [] : [.caseInsensitive]
                do {
                    let regex = try NSRegularExpression(pattern: rule.pattern, options: options)
                    let fullRange = NSRange(output.startIndex..<output.endIndex, in: output)
                    output = regex.stringByReplacingMatches(
                        in: output,
                        options: [],
                        range: fullRange,
                        withTemplate: rule.replacement
                    )
                } catch {
                    // Safely ignore invalid user-supplied regex patterns without crashing playback.
                    continue
                }
            } else {
                let options: String.CompareOptions = rule.isCaseSensitive ? [] : [.caseInsensitive]
                output = output.replacingOccurrences(
                    of: rule.pattern,
                    with: rule.replacement,
                    options: options
                )
            }
        }

        return output
    }
}
