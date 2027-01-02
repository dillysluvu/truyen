use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[inline]
fn is_combining_diacritic(ch: char) -> bool {
    (0x0300..=0x036f).contains(&(ch as u32))
}

#[inline]
fn has_combining_bytes(s: &str) -> bool {
    // UTF-8 encoding of U+0300..U+036F always starts with 0xCC or 0xCD.
    s.bytes().any(|b| b == 0xcc || b == 0xcd)
}

#[inline]
fn fold_vi_char_preserve_case(ch: char) -> Option<char> {
    if is_combining_diacritic(ch) {
        return None;
    }
    let mapped = match ch {
        'à' | 'á' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ằ' | 'ắ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ầ' | 'ấ' | 'ẩ'
        | 'ẫ' | 'ậ' => 'a',
        'À' | 'Á' | 'Ả' | 'Ã' | 'Ạ' | 'Ă' | 'Ằ' | 'Ắ' | 'Ẳ' | 'Ẵ' | 'Ặ' | 'Â' | 'Ầ' | 'Ấ' | 'Ẩ'
        | 'Ẫ' | 'Ậ' => 'A',
        'è' | 'é' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ề' | 'ế' | 'ể' | 'ễ' | 'ệ' => 'e',
        'È' | 'É' | 'Ẻ' | 'Ẽ' | 'Ẹ' | 'Ê' | 'Ề' | 'Ế' | 'Ể' | 'Ễ' | 'Ệ' => 'E',
        'ì' | 'í' | 'ỉ' | 'ĩ' | 'ị' => 'i',
        'Ì' | 'Í' | 'Ỉ' | 'Ĩ' | 'Ị' => 'I',
        'ò' | 'ó' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ồ' | 'ố' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ờ' | 'ớ' | 'ở'
        | 'ỡ' | 'ợ' => 'o',
        'Ò' | 'Ó' | 'Ỏ' | 'Õ' | 'Ọ' | 'Ô' | 'Ồ' | 'Ố' | 'Ổ' | 'Ỗ' | 'Ộ' | 'Ơ' | 'Ờ' | 'Ớ' | 'Ở'
        | 'Ỡ' | 'Ợ' => 'O',
        'ù' | 'ú' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ừ' | 'ứ' | 'ử' | 'ữ' | 'ự' => 'u',
        'Ù' | 'Ú' | 'Ủ' | 'Ũ' | 'Ụ' | 'Ư' | 'Ừ' | 'Ứ' | 'Ử' | 'Ữ' | 'Ự' => 'U',
        'ỳ' | 'ý' | 'ỷ' | 'ỹ' | 'ỵ' => 'y',
        'Ỳ' | 'Ý' | 'Ỷ' | 'Ỹ' | 'Ỵ' => 'Y',
        'đ' => 'd',
        'Đ' => 'D',
        other => other,
    };
    Some(mapped)
}

#[inline]
fn fold_vi_char_lower(ch: char) -> Option<char> {
    if is_combining_diacritic(ch) {
        return None;
    }
    if ch.is_ascii() {
        return Some(ch.to_ascii_lowercase());
    }
    let mapped = match ch {
        'à' | 'á' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ằ' | 'ắ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ầ' | 'ấ' | 'ẩ'
        | 'ẫ' | 'ậ' | 'À' | 'Á' | 'Ả' | 'Ã' | 'Ạ' | 'Ă' | 'Ằ' | 'Ắ' | 'Ẳ' | 'Ẵ' | 'Ặ' | 'Â'
        | 'Ầ' | 'Ấ' | 'Ẩ' | 'Ẫ' | 'Ậ' => 'a',
        'è' | 'é' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ề' | 'ế' | 'ể' | 'ễ' | 'ệ' | 'È' | 'É' | 'Ẻ' | 'Ẽ'
        | 'Ẹ' | 'Ê' | 'Ề' | 'Ế' | 'Ể' | 'Ễ' | 'Ệ' => 'e',
        'ì' | 'í' | 'ỉ' | 'ĩ' | 'ị' | 'Ì' | 'Í' | 'Ỉ' | 'Ĩ' | 'Ị' => 'i',
        'ò' | 'ó' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ồ' | 'ố' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ờ' | 'ớ' | 'ở'
        | 'ỡ' | 'ợ' | 'Ò' | 'Ó' | 'Ỏ' | 'Õ' | 'Ọ' | 'Ô' | 'Ồ' | 'Ố' | 'Ổ' | 'Ỗ' | 'Ộ' | 'Ơ'
        | 'Ờ' | 'Ớ' | 'Ở' | 'Ỡ' | 'Ợ' => 'o',
        'ù' | 'ú' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ừ' | 'ứ' | 'ử' | 'ữ' | 'ự' | 'Ù' | 'Ú' | 'Ủ' | 'Ũ'
        | 'Ụ' | 'Ư' | 'Ừ' | 'Ứ' | 'Ử' | 'Ữ' | 'Ự' => 'u',
        'ỳ' | 'ý' | 'ỷ' | 'ỹ' | 'ỵ' | 'Ỳ' | 'Ý' | 'Ỷ' | 'Ỹ' | 'Ỵ' => 'y',
        'đ' | 'Đ' => 'd',
        other => return other.to_lowercase().next(),
    };
    Some(mapped)
}

#[inline]
fn compose_vi_lower_pair(base: char, mark: char) -> Option<char> {
    let composed = match (base, mark) {
        // Circumflex / Breve / Horn shaping
        ('a', '\u{0302}') => 'â',
        ('a', '\u{0306}') => 'ă',
        ('e', '\u{0302}') => 'ê',
        ('o', '\u{0302}') => 'ô',
        ('o', '\u{031b}') => 'ơ',
        ('u', '\u{031b}') => 'ư',
        // Grave (0300)
        ('a', '\u{0300}') => 'à',
        ('ă', '\u{0300}') => 'ằ',
        ('â', '\u{0300}') => 'ầ',
        ('e', '\u{0300}') => 'è',
        ('ê', '\u{0300}') => 'ề',
        ('i', '\u{0300}') => 'ì',
        ('o', '\u{0300}') => 'ò',
        ('ô', '\u{0300}') => 'ồ',
        ('ơ', '\u{0300}') => 'ờ',
        ('u', '\u{0300}') => 'ù',
        ('ư', '\u{0300}') => 'ừ',
        ('y', '\u{0300}') => 'ỳ',
        // Acute (0301)
        ('a', '\u{0301}') => 'á',
        ('ă', '\u{0301}') => 'ắ',
        ('â', '\u{0301}') => 'ấ',
        ('e', '\u{0301}') => 'é',
        ('ê', '\u{0301}') => 'ế',
        ('i', '\u{0301}') => 'í',
        ('o', '\u{0301}') => 'ó',
        ('ô', '\u{0301}') => 'ố',
        ('ơ', '\u{0301}') => 'ớ',
        ('u', '\u{0301}') => 'ú',
        ('ư', '\u{0301}') => 'ứ',
        ('y', '\u{0301}') => 'ý',
        // Hook above (0309)
        ('a', '\u{0309}') => 'ả',
        ('ă', '\u{0309}') => 'ẳ',
        ('â', '\u{0309}') => 'ẩ',
        ('e', '\u{0309}') => 'ẻ',
        ('ê', '\u{0309}') => 'ể',
        ('i', '\u{0309}') => 'ỉ',
        ('o', '\u{0309}') => 'ỏ',
        ('ô', '\u{0309}') => 'ổ',
        ('ơ', '\u{0309}') => 'ở',
        ('u', '\u{0309}') => 'ủ',
        ('ư', '\u{0309}') => 'ử',
        ('y', '\u{0309}') => 'ỷ',
        // Tilde (0303)
        ('a', '\u{0303}') => 'ã',
        ('ă', '\u{0303}') => 'ẵ',
        ('â', '\u{0303}') => 'ẫ',
        ('e', '\u{0303}') => 'ẽ',
        ('ê', '\u{0303}') => 'ễ',
        ('i', '\u{0303}') => 'ĩ',
        ('o', '\u{0303}') => 'õ',
        ('ô', '\u{0303}') => 'ỗ',
        ('ơ', '\u{0303}') => 'ỡ',
        ('u', '\u{0303}') => 'ũ',
        ('ư', '\u{0303}') => 'ữ',
        ('y', '\u{0303}') => 'ỹ',
        // Dot below (0323)
        ('a', '\u{0323}') => 'ạ',
        ('ă', '\u{0323}') => 'ặ',
        ('â', '\u{0323}') => 'ậ',
        ('e', '\u{0323}') => 'ẹ',
        ('ê', '\u{0323}') => 'ệ',
        ('i', '\u{0323}') => 'ị',
        ('o', '\u{0323}') => 'ọ',
        ('ô', '\u{0323}') => 'ộ',
        ('ơ', '\u{0323}') => 'ợ',
        ('u', '\u{0323}') => 'ụ',
        ('ư', '\u{0323}') => 'ự',
        ('y', '\u{0323}') => 'ỵ',
        _ => return None,
    };
    Some(composed)
}

#[inline]
fn is_vi_vowel_shape_mark(ch: char) -> bool {
    matches!(ch, '\u{0302}' | '\u{0306}' | '\u{031b}')
}

/// Normalizes a Vietnamese string to lowercase NFC (fast path when no combining marks).
fn normalize_vi_nfc_lower(input: &str) -> String {
    if !has_combining_bytes(input) {
        return input.to_lowercase();
    }
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if i + 1 < chars.len() && is_combining_diacritic(chars[i + 1]) {
            let mut lch = ch.to_lowercase().next().unwrap_or(ch);
            // Collect up to 2 combining marks (shape + tone, in either order).
            let mut j = i + 1;
            let mut shape: Option<char> = None;
            let mut tone: Option<char> = None;
            let mut others: Vec<char> = Vec::new();
            while j < chars.len() && is_combining_diacritic(chars[j]) {
                let m = chars[j];
                if is_vi_vowel_shape_mark(m) && shape.is_none() {
                    shape = Some(m);
                } else if matches!(
                    m,
                    '\u{0300}' | '\u{0301}' | '\u{0303}' | '\u{0309}' | '\u{0323}'
                ) && tone.is_none()
                {
                    tone = Some(m);
                } else {
                    others.push(m);
                }
                j += 1;
            }
            if let Some(s) = shape {
                if let Some(c) = compose_vi_lower_pair(lch, s) {
                    lch = c;
                } else {
                    others.insert(0, s);
                }
            }
            if let Some(t) = tone {
                if let Some(c) = compose_vi_lower_pair(lch, t) {
                    lch = c;
                } else {
                    others.push(t);
                }
            }
            out.push(lch);
            for m in others {
                out.push(m);
            }
            i = j;
            continue;
        }
        for lch in ch.to_lowercase() {
            out.push(lch);
        }
        i += 1;
    }
    out
}

#[inline]
fn is_separator_line(trimmed: &str) -> bool {
    let mut count = 0usize;
    for ch in trimmed.chars() {
        if !matches!(ch, '=' | '-' | '*' | '~' | '_' | '#') {
            return false;
        }
        count += 1;
    }
    count >= 4
}

fn contains_url(lower: &str) -> bool {
    for scheme in ["https://", "http://"] {
        let mut rest = lower;
        while let Some(pos) = rest.find(scheme) {
            let after = &rest[pos + scheme.len()..];
            if after.chars().next().is_some_and(|c| !c.is_whitespace()) {
                return true;
            }
            rest = after;
        }
    }
    false
}

fn is_ascii_word_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn contains_www_domain(lower: &str) -> bool {
    let bytes = lower.as_bytes();
    let mut search_from = 0usize;
    while let Some(rel) = lower[search_from..].find("www.") {
        let start = search_from + rel;
        let has_boundary = start == 0 || !is_ascii_word_char(bytes[start - 1]);
        search_from = start + 4;
        if !has_boundary {
            continue;
        }
        // Host label: [a-z0-9-]+
        let mut idx = start + 4;
        let host_start = idx;
        while idx < bytes.len() && (bytes[idx].is_ascii_alphanumeric() || bytes[idx] == b'-') {
            idx += 1;
        }
        if idx == host_start {
            continue;
        }
        // One or more (.[a-z]{2,})
        let mut matched_tld = false;
        while idx < bytes.len() && bytes[idx] == b'.' {
            let tld_start = idx + 1;
            let mut tld_end = tld_start;
            while tld_end < bytes.len() && bytes[tld_end].is_ascii_alphabetic() {
                tld_end += 1;
            }
            if tld_end - tld_start >= 2 {
                matched_tld = true;
                idx = tld_end;
            } else {
                break;
            }
        }
        if matched_tld {
            return true;
        }
    }
    false
}

fn starts_with_source_label(lower: &str) -> bool {
    let Some(after) = lower.strip_prefix("nguồn") else {
        return false;
    };
    let trimmed = after.trim_start();
    trimmed.starts_with(':') || trimmed.starts_with('：')
}

#[inline]
fn is_phrase_match(words: &[&str], idx: usize, pattern: &[&str]) -> bool {
    words.len() >= idx + pattern.len() && &words[idx..idx + pattern.len()] == pattern
}

#[inline]
fn is_word_prefix(haystack: &str, prefix: &str) -> bool {
    haystack.starts_with(prefix)
}

fn is_spam_line(trimmed: &str) -> bool {
    if trimmed.is_empty() {
        return false;
    }
    // 1. ^[=\-*~_#]{4,}$
    if is_separator_line(trimmed) {
        return true;
    }

    let lower = normalize_vi_nfc_lower(trimmed);

    // 2. https?://\S+
    if contains_url(&lower) {
        return true;
    }
    // 3. \bwww\.[a-z0-9-]+(\.[a-z]{2,})+
    if contains_www_domain(&lower) {
        return true;
    }
    // 4. ^nguồn\s*[:：]
    if starts_with_source_label(&lower) {
        return true;
    }
    // 9. ^(chúc các bạn đọc truyện vui vẻ|cảm ơn đã đọc)
    // 10. ^(bạn đang đọc truyện tại|mời bạn đọc tiếp tại)
    let normalized_ws = lower.split_whitespace().collect::<Vec<&str>>();
    let joined_starts = |phrase: &[&str]| is_phrase_match(&normalized_ws, 0, phrase);
    if joined_starts(&["chúc", "các", "bạn", "đọc", "truyện", "vui", "vẻ"])
        || joined_starts(&["cảm", "ơn", "đã", "đọc"])
        || joined_starts(&["bạn", "đang", "đọc", "truyện", "tại"])
        || joined_starts(&["mời", "bạn", "đọc", "tiếp", "tại"])
    {
        return true;
    }
    // Special prefix with trailing punctuation directly attached (e.g. "cảm ơn đã đọc!")
    if lower.starts_with("chúc") || lower.starts_with("cảm") || lower.starts_with("bạn") || lower.starts_with("mời") {
        let collapsed = normalized_ws.join(" ");
        if collapsed.starts_with("chúc các bạn đọc truyện vui vẻ")
            || collapsed.starts_with("cảm ơn đã đọc")
            || collapsed.starts_with("bạn đang đọc truyện tại")
            || collapsed.starts_with("mời bạn đọc tiếp tại")
        {
            return true;
        }
    }

    // 5. truyện\s*(được\s*)?(đăng(?:\s*tải)?|cập\s*nhật|tải|chia\s*sẻ)\s*tại
    // 6. đọc\s*(truyện\s*)?(full|nhanh\s*nhất|mới\s*nhất)?\s*tại
    // 7. (hãy\s*)?(vote|bình\s*chọn|đề\s*cử|tặng\s*hoa|nạp\s*đậu|thả\s*tim)
    // 8. (like|theo\s*dõi)\s*(fanpage|page|kênh)
    // Check substring on whitespace-collapsed string so punctuation immediately
    // after keywords (e.g. "vote!", "tại:") still matches just like the regex.
    let mut collapsed = String::with_capacity(lower.len());
    let mut prev_ws = false;
    for ch in lower.chars() {
        if ch.is_whitespace() {
            if !prev_ws && !collapsed.is_empty() {
                collapsed.push(' ');
                prev_ws = true;
            }
        } else {
            collapsed.push(ch);
            prev_ws = false;
        }
    }
    let s = collapsed.as_str();

    // 5.
    const TRUYEN_VERBS: &[&str] = &["đăng tải", "đăng", "cập nhật", "tải", "chia sẻ"];
    let mut pos = 0usize;
    while let Some(rel) = s[pos..].find("truyện") {
        let mut after = s[pos + rel + "truyện".len()..].trim_start();
        if let Some(stripped) = after.strip_prefix("được") {
            after = stripped.trim_start();
        }
        for verb in TRUYEN_VERBS {
            if let Some(after_verb) = after.strip_prefix(verb)
                && after_verb.trim_start().starts_with("tại")
            {
                return true;
            }
        }
        pos += rel + "truyện".len();
    }

    // 6.
    const DOC_MODS: &[&str] = &["full", "nhanh nhất", "mới nhất", ""];
    let mut pos = 0usize;
    while let Some(rel) = s[pos..].find("đọc") {
        let mut after = s[pos + rel + "đọc".len()..].trim_start();
        if let Some(stripped) = after.strip_prefix("truyện") {
            after = stripped.trim_start();
        }
        for m in DOC_MODS {
            let after_mod = if m.is_empty() {
                after
            } else if let Some(st) = after.strip_prefix(m) {
                st.trim_start()
            } else {
                continue;
            };
            if after_mod.starts_with("tại") {
                return true;
            }
        }
        pos += rel + "đọc".len();
    }

    // 7.
    const CTA_PHRASES: &[&str] = &[
        "vote",
        "bình chọn",
        "đề cử",
        "tặng hoa",
        "nạp đậu",
        "thả tim",
    ];
    for phrase in CTA_PHRASES {
        if s.contains(phrase) {
            return true;
        }
    }

    // 8.
    const SOCIAL_VERBS: &[&str] = &["like", "theo dõi"];
    const SOCIAL_TARGETS: &[&str] = &["fanpage", "page", "kênh"];
    for verb in SOCIAL_VERBS {
        let mut p = 0usize;
        while let Some(rel) = s[p..].find(verb) {
            let after = s[p + rel + verb.len()..].trim_start();
            for target in SOCIAL_TARGETS {
                if is_word_prefix(after, target) {
                    return true;
                }
            }
            p += rel + verb.len();
        }
    }

    false
}

#[inline]
fn is_heading_sep(ch: char) -> bool {
    matches!(ch, ':' | '：' | '.' | '-' | '–' | '—' | '·')
}

fn consume_prefix_unit<'a>(input: &'a str, keywords: &[&str]) -> Option<&'a str> {
    for kw in keywords {
        if let Some(mut rest) = input.strip_prefix(kw) {
            rest = rest.trim_start();
            if let Some(after_thu) = rest.strip_prefix("thứ") {
                rest = after_thu.trim_start();
            }
            let digit_bytes = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
            if digit_bytes > 0 {
                return Some(&rest[digit_bytes..]);
            }
        }
    }
    None
}

/// Matches the original regex:
/// `^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+(?:\s*[:：.\-–—·]\s*.*)?$`
fn is_chapter_heading(trimmed: &str) -> bool {
    if trimmed.is_empty() {
        return false;
    }
    let lower = normalize_vi_nfc_lower(trimmed);
    let mut rest = lower.as_str();

    const VOL_KWS: &[&str] = &["quyển", "tập", "phần"];
    const CHAP_KWS: &[&str] = &["chương", "hồi", "tiết", "chapter"];

    while let Some(after_vol) = consume_prefix_unit(rest, VOL_KWS) {
        let skipped = after_vol.trim_start_matches(|c: char| c.is_whitespace() || is_heading_sep(c));
        rest = skipped;
    }

    let Some(after_chap) = consume_prefix_unit(rest, CHAP_KWS) else {
        return false;
    };

    if after_chap.is_empty() {
        return true;
    }

    let trimmed_after = after_chap.trim_start();
    trimmed_after
        .chars()
        .next()
        .is_some_and(is_heading_sep)
}

#[inline]
fn is_image_marker(paragraph: &str) -> bool {
    let trimmed = paragraph.trim();
    trimmed.starts_with("[[img:") && trimmed.ends_with("]]")
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StripSpamResult {
    pub cleaned: Vec<String>,
    pub removed_count: usize,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedChapter {
    pub index: usize,
    pub title: String,
    pub paragraphs: Vec<String>,
    pub word_count: u32,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedImportOutput {
    pub suggested_title: String,
    pub chapters: Vec<ParsedChapter>,
    pub removed_spam_lines: usize,
    pub source_type: &'static str,
}

#[derive(Debug, Deserialize)]
pub struct SearchChapterInput {
    pub index: usize,
    pub title: String,
    pub paragraphs: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatchOutput {
    pub chapter_index: usize,
    pub chapter_title: String,
    pub paragraph_index: usize,
    pub before: String,
    pub r#match: String,
    pub after: String,
}

pub fn strip_vietnamese_diacritics_impl(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if let Some(mapped) = fold_vi_char_preserve_case(ch) {
            out.push(mapped);
        }
    }
    out
}

pub fn count_words_impl(text: &str) -> u32 {
    let mut count: u32 = 0;
    let mut in_word = false;
    for ch in text.chars() {
        let is_ws = ch.is_whitespace() || ch == '\u{feff}';
        if is_ws {
            in_word = false;
        } else if !in_word {
            in_word = true;
            count += 1;
        }
    }
    count
}

fn count_chapter_words(paragraphs: &[String]) -> u32 {
    paragraphs
        .iter()
        .filter(|p| !is_image_marker(p))
        .map(|p| count_words_impl(p))
        .sum()
}

pub fn strip_spam_lines_impl(raw_text: &str) -> StripSpamResult {
    let normalized = raw_text.replace("\r\n", "\n").replace('\r', "\n");
    let mut cleaned = Vec::new();
    let mut removed_count = 0usize;

    for raw_line in normalized.split('\n') {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            cleaned.push(String::new());
            continue;
        }
        if is_spam_line(trimmed) {
            removed_count += 1;
            continue;
        }
        cleaned.push(trimmed.to_string());
    }

    StripSpamResult {
        cleaned,
        removed_count,
    }
}

fn split_non_empty_paragraphs(lines: &[String]) -> Vec<String> {
    lines
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect()
}

fn strip_file_extension(name: &str) -> String {
    let lower = name.to_lowercase();
    for ext in [".txt", ".epub", ".json"] {
        if lower.ends_with(ext) && name.len() >= ext.len() {
            return name[..name.len() - ext.len()].trim().to_string();
        }
    }
    name.trim().to_string()
}

pub fn parse_txt_chapters_impl(raw_text: &str, fallback_title: &str) -> ParsedImportOutput {
    let stripped = strip_spam_lines_impl(raw_text);

    let mut chapters: Vec<ParsedChapter> = Vec::new();
    let mut current_title = String::new();
    let mut current_lines: Vec<String> = Vec::new();
    let mut preamble_lines: Vec<String> = Vec::new();
    let mut has_found_heading = false;

    for line in &stripped.cleaned {
        let trimmed = line.trim();
        if !trimmed.is_empty() && is_chapter_heading(trimmed) {
            if !has_found_heading {
                has_found_heading = true;
                let non_empty_pre = preamble_lines.iter().filter(|l| !l.is_empty()).count();
                if non_empty_pre > 12 {
                    let paragraphs = split_non_empty_paragraphs(&preamble_lines);
                    if !paragraphs.is_empty() {
                        let word_count = count_chapter_words(&paragraphs);
                        chapters.push(ParsedChapter {
                            index: chapters.len() + 1,
                            title: "Mở đầu".to_string(),
                            paragraphs,
                            word_count,
                        });
                    }
                }
                preamble_lines.clear();
            } else {
                let title = if current_title.is_empty() {
                    format!("Chương {}", chapters.len() + 1)
                } else {
                    current_title.clone()
                };
                let paragraphs = split_non_empty_paragraphs(&current_lines);
                if !paragraphs.is_empty() {
                    let word_count = count_chapter_words(&paragraphs);
                    chapters.push(ParsedChapter {
                        index: chapters.len() + 1,
                        title,
                        paragraphs,
                        word_count,
                    });
                }
            }
            current_title = trimmed.to_string();
            current_lines.clear();
        } else if !has_found_heading {
            preamble_lines.push(trimmed.to_string());
        } else {
            current_lines.push(trimmed.to_string());
        }
    }

    if has_found_heading {
        let title = if current_title.is_empty() {
            format!("Chương {}", chapters.len() + 1)
        } else {
            current_title
        };
        let paragraphs = split_non_empty_paragraphs(&current_lines);
        if !paragraphs.is_empty() {
            let word_count = count_chapter_words(&paragraphs);
            chapters.push(ParsedChapter {
                index: chapters.len() + 1,
                title,
                paragraphs,
                word_count,
            });
        }
    } else {
        let paragraphs = split_non_empty_paragraphs(&preamble_lines);
        if !paragraphs.is_empty() {
            let word_count = count_chapter_words(&paragraphs);
            chapters.push(ParsedChapter {
                index: 1,
                title: "Chương 1".to_string(),
                paragraphs,
                word_count,
            });
        }
    }

    let cleaned_name = strip_file_extension(fallback_title);
    let suggested_title = if cleaned_name.is_empty() {
        "Truyện mới nhập".to_string()
    } else {
        cleaned_name
    };

    ParsedImportOutput {
        suggested_title,
        chapters,
        removed_spam_lines: stripped.removed_count,
        source_type: "txt",
    }
}

fn find_accent_insensitive_span_reusing(
    haystack: &str,
    needle_fold: &str,
    buf: &mut String,
    byte_spans: &mut Vec<(usize, usize)>,
) -> Option<(usize, usize)> {
    if needle_fold.is_empty() {
        return None;
    }

    buf.clear();
    byte_spans.clear();

    for (byte_idx, ch) in haystack.char_indices() {
        let end_idx = byte_idx + ch.len_utf8();
        if is_combining_diacritic(ch) {
            if let Some(last) = byte_spans.last_mut() {
                last.1 = end_idx;
            }
            continue;
        }
        if let Some(fch) = fold_vi_char_lower(ch) {
            buf.push(fch);
            for _ in 0..fch.len_utf8() {
                byte_spans.push((byte_idx, end_idx));
            }
        }
    }

    let found_byte = buf.find(needle_fold)?;
    let end_byte = found_byte + needle_fold.len();
    if end_byte == 0 || found_byte >= byte_spans.len() {
        return None;
    }
    let orig_start = byte_spans[found_byte].0;
    let orig_end = byte_spans[end_byte.min(byte_spans.len()) - 1].1;
    Some((orig_start, orig_end))
}

fn find_exact_case_insensitive_span_reusing(
    haystack: &str,
    needle_lower: &str,
    buf: &mut String,
    byte_spans: &mut Vec<(usize, usize)>,
) -> Option<(usize, usize)> {
    if needle_lower.is_empty() {
        return None;
    }

    buf.clear();
    byte_spans.clear();

    if !has_combining_bytes(haystack) {
        for (byte_idx, ch) in haystack.char_indices() {
            let end_idx = byte_idx + ch.len_utf8();
            if ch.is_ascii() {
                let lch = ch.to_ascii_lowercase();
                buf.push(lch);
                byte_spans.push((byte_idx, end_idx));
            } else {
                for lch in ch.to_lowercase() {
                    buf.push(lch);
                    for _ in 0..lch.len_utf8() {
                        byte_spans.push((byte_idx, end_idx));
                    }
                }
            }
        }
    } else {
        // Rare NFD haystack path: compose Vietnamese clusters while preserving original byte spans.
        let mut iter = haystack.char_indices().peekable();
        while let Some((byte_idx, ch)) = iter.next() {
            let mut end_idx = byte_idx + ch.len_utf8();
            let mut lch = ch.to_lowercase().next().unwrap_or(ch);
            let mut shape: Option<char> = None;
            let mut tone: Option<char> = None;
            let mut others: Vec<char> = Vec::new();
            let mut saw_mark = false;

            while let Some(&(_, next_ch)) = iter.peek() {
                if !is_combining_diacritic(next_ch) {
                    break;
                }
                saw_mark = true;
                let (m_idx, m) = iter.next().unwrap();
                end_idx = m_idx + m.len_utf8();
                if is_vi_vowel_shape_mark(m) && shape.is_none() {
                    shape = Some(m);
                } else if matches!(
                    m,
                    '\u{0300}' | '\u{0301}' | '\u{0303}' | '\u{0309}' | '\u{0323}'
                ) && tone.is_none()
                {
                    tone = Some(m);
                } else {
                    others.push(m);
                }
            }

            if saw_mark {
                if let Some(s) = shape {
                    if let Some(c) = compose_vi_lower_pair(lch, s) {
                        lch = c;
                    } else {
                        others.insert(0, s);
                    }
                }
                if let Some(t) = tone {
                    if let Some(c) = compose_vi_lower_pair(lch, t) {
                        lch = c;
                    } else {
                        others.push(t);
                    }
                }
                buf.push(lch);
                for _ in 0..lch.len_utf8() {
                    byte_spans.push((byte_idx, end_idx));
                }
                for m in others {
                    buf.push(m);
                    for _ in 0..m.len_utf8() {
                        byte_spans.push((byte_idx, end_idx));
                    }
                }
            } else {
                for lc in ch.to_lowercase() {
                    buf.push(lc);
                    for _ in 0..lc.len_utf8() {
                        byte_spans.push((byte_idx, end_idx));
                    }
                }
            }
        }
    }

    let found_byte = buf.find(needle_lower)?;
    let end_byte = found_byte + needle_lower.len();
    if end_byte == 0 || found_byte >= byte_spans.len() {
        return None;
    }
    let orig_start = byte_spans[found_byte].0;
    let orig_end = byte_spans[end_byte.min(byte_spans.len()) - 1].1;
    Some((orig_start, orig_end))
}

fn slice_chars_before(text: &str, byte_end: usize, max_chars: usize) -> (String, bool) {
    let prefix = &text[..byte_end];
    let total_chars = prefix.chars().count();
    if total_chars <= max_chars {
        return (prefix.to_string(), false);
    }
    let skip = total_chars - max_chars;
    let start = prefix
        .char_indices()
        .nth(skip)
        .map(|(i, _)| i)
        .unwrap_or(0);
    (prefix[start..].to_string(), true)
}

fn slice_chars_after(text: &str, byte_start: usize, max_chars: usize) -> (String, bool) {
    let suffix = &text[byte_start..];
    let mut iter = suffix.char_indices();
    if let Some((end_offset, _)) = iter.nth(max_chars) {
        return (suffix[..end_offset].to_string(), true);
    }
    (suffix.to_string(), false)
}

pub fn search_novel_paragraphs_impl(
    chapters: &[SearchChapterInput],
    raw_query: &str,
    limit: usize,
) -> Vec<SearchMatchOutput> {
    let trimmed = raw_query.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let query_lower = normalize_vi_nfc_lower(trimmed);
    if query_lower.chars().count() < 2 {
        return Vec::new();
    }
    let max_results = limit.clamp(1, 100);
    let query_fold = strip_vietnamese_diacritics_impl(&query_lower);
    let query_has_diacritics = query_lower != query_fold;

    // Reusable buffers across all paragraphs to eliminate per-paragraph heap allocations.
    let mut buf = String::with_capacity(512);
    let mut byte_spans: Vec<(usize, usize)> = Vec::with_capacity(512);

    let mut matches = Vec::new();
    for ch in chapters {
        if matches.len() >= max_results {
            break;
        }
        for (p_idx, para) in ch.paragraphs.iter().enumerate() {
            if matches.len() >= max_results {
                break;
            }
            if para.is_empty() || is_image_marker(para) {
                continue;
            }
            let span = if query_has_diacritics {
                find_exact_case_insensitive_span_reusing(para, &query_lower, &mut buf, &mut byte_spans)
            } else {
                find_accent_insensitive_span_reusing(para, &query_fold, &mut buf, &mut byte_spans)
            };

            let Some((start, end)) = span else {
                continue;
            };
            let (before_raw, trunc_before) = slice_chars_before(para, start, 48);
            let (after_raw, trunc_after) = slice_chars_after(para, end, 64);

            matches.push(SearchMatchOutput {
                chapter_index: ch.index,
                chapter_title: ch.title.clone(),
                paragraph_index: p_idx,
                before: if trunc_before {
                    format!("…{before_raw}")
                } else {
                    before_raw
                },
                r#match: para[start..end].to_string(),
                after: if trunc_after {
                    format!("{after_raw}…")
                } else {
                    after_raw
                },
            });
        }
    }
    matches
}

#[wasm_bindgen]
pub fn strip_vietnamese_diacritics(input: &str) -> String {
    strip_vietnamese_diacritics_impl(input)
}

#[wasm_bindgen]
pub fn count_words(text: &str) -> u32 {
    count_words_impl(text)
}

#[wasm_bindgen]
pub fn strip_spam_lines_json(raw_text: &str) -> String {
    serde_json::to_string(&strip_spam_lines_impl(raw_text)).unwrap_or_else(|_| "{}".to_string())
}

#[wasm_bindgen]
pub fn parse_txt_chapters_json(raw_text: &str, fallback_title: &str) -> String {
    serde_json::to_string(&parse_txt_chapters_impl(raw_text, fallback_title))
        .unwrap_or_else(|_| "{}".to_string())
}

#[wasm_bindgen]
pub fn search_novel_paragraphs_json(chapters_json: &str, query: &str, limit: usize) -> String {
    let chapters: Vec<SearchChapterInput> = match serde_json::from_str(chapters_json) {
        Ok(parsed) => parsed,
        Err(_) => return "[]".to_string(),
    };
    let matches = search_novel_paragraphs_impl(&chapters, query, limit);
    serde_json::to_string(&matches).unwrap_or_else(|_| "[]".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_strip_vietnamese_diacritics_nfc_and_nfd() {
        assert_eq!(
            strip_vietnamese_diacritics_impl("Kiếm Lai — Trần Bình An Đã Đến"),
            "Kiem Lai — Tran Binh An Da Den"
        );
        assert_eq!(strip_vietnamese_diacritics_impl("đường đời"), "duong doi");
        // NFD decomposed input
        let nfd = "Kie\u{0302}\u{0301}m Lai — Tra\u{0302}\u{0300}n Bi\u{0300}nh An";
        assert_eq!(
            strip_vietnamese_diacritics_impl(nfd),
            "Kiem Lai — Tran Binh An"
        );
        assert_eq!(
            strip_vietnamese_diacritics_impl("ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ"),
            "AAAAAAAAAAAAAAAAAEEEEEEEEEEEIIIIIOOOOOOOOOOOOOOOOOUUUUUUUUUUUYYYYYD"
        );
    }

    #[test]
    fn test_count_words_unicode() {
        assert_eq!(count_words_impl("   "), 0);
        assert_eq!(count_words_impl("Trần Bình An\tđứng\ndưới hiên"), 6);
        assert_eq!(count_words_impl("một\u{00a0}hai\u{3000}ba"), 3);
    }

    #[test]
    fn test_strip_spam_lines_all_patterns() {
        let raw = "Đoạn một bình thường.\n\
                   Truyện được đăng tại https://example.com\n\
                   Đọc truyện nhanh nhất tại abc\n\
                   Truyện chia sẻ tại đây\n\
                   Truyện cập nhật tại kênh xyz\n\
                   Đọc full tại web khác\n\
                   Vào www.truyen-hay.com.vn xem nhé\n\
                   =====\n\
                   ----\n\
                   Hãy vote và đề cử cho truyện nhé!\n\
                   Nhớ bình chọn, tặng hoa, nạp đậu, thả tim\n\
                   Like fanpage hoặc theo dõi kênh nhé\n\
                   Nguồn: metruyenchu\n\
                   NGUỒN ： site\n\
                   Chúc các bạn đọc truyện vui vẻ\n\
                   Cảm ơn đã đọc truyện\n\
                   Bạn đang đọc truyện tại web\n\
                   Mời bạn đọc tiếp tại web\n\
                   Đoạn hai giữ lại.";
        let res = strip_spam_lines_impl(raw);
        assert_eq!(
            res.cleaned,
            vec!["Đoạn một bình thường.", "Đoạn hai giữ lại."]
        );
        assert_eq!(res.removed_count, 17);
    }

    #[test]
    fn test_strip_spam_lines_nfd() {
        let nfd_spam = "Truye\u{0323}\u{0302}n \u{0111}u\u{031b}o\u{031b}\u{0323}c \u{0111}a\u{0306}ng ta\u{0323}i abc";
        let res = strip_spam_lines_impl(nfd_spam);
        assert_eq!(res.removed_count, 1);
        assert!(res.cleaned.is_empty());
    }

    #[test]
    fn test_chapter_heading_validation() {
        assert!(is_chapter_heading("Chương 1: Khai thiên"));
        assert!(is_chapter_heading("Quyển 1 - Chương 12: Nhập đạo"));
        assert!(is_chapter_heading("Tập thứ 2 · Hồi 3"));
        assert!(is_chapter_heading("Chapter 100 - Finale"));
        assert!(!is_chapter_heading("Chương 12 người đi đường"));
        assert!(!is_chapter_heading("Một câu bình thường trong truyện."));
    }

    #[test]
    fn test_parse_txt_chapters_with_headings() {
        let raw = "Tên truyện: Kiếm Lai\n\
                   Chương 1: Khai thiên\n\
                   Dòng đầu tiên.\n\
                   Truyện đăng tải tại abc.com\n\
                   Dòng thứ hai.\n\
                   Quyển 1 - Chương 2: Nhập đạo\n\
                   Chương 12 người đi đường không phải tiêu đề.\n\
                   Nội dung chương hai.";
        let parsed = parse_txt_chapters_impl(raw, "kiem-lai.txt");
        assert_eq!(parsed.suggested_title, "kiem-lai");
        assert_eq!(parsed.source_type, "txt");
        assert_eq!(parsed.removed_spam_lines, 1);
        assert_eq!(parsed.chapters.len(), 2);
        assert_eq!(parsed.chapters[0].title, "Chương 1: Khai thiên");
        assert_eq!(parsed.chapters[0].paragraphs.len(), 2);
        assert_eq!(parsed.chapters[1].index, 2);
        assert_eq!(parsed.chapters[1].paragraphs.len(), 2);
    }

    #[test]
    fn test_parse_txt_chapters_without_headings() {
        let raw = "Đoạn mở đầu.\n\nĐoạn tiếp theo.";
        let parsed = parse_txt_chapters_impl(raw, "TruyenNgan.TXT");
        assert_eq!(parsed.suggested_title, "TruyenNgan");
        assert_eq!(parsed.chapters.len(), 1);
        assert_eq!(parsed.chapters[0].title, "Chương 1");
        assert_eq!(parsed.chapters[0].paragraphs.len(), 2);
    }

    #[test]
    fn test_search_accent_insensitive_and_diacritics_nfc_nfd() {
        let nfd_para = "Thie\u{0302}\u{0301}u nie\u{0302}n Tra\u{0302}\u{0300}n Bi\u{0300}nh An \u{0111}i qua.".to_string();
        let chapters = vec![
            SearchChapterInput {
                index: 1,
                title: "Chương 1".to_string(),
                paragraphs: vec![
                    "[[img:scene:cover.jpg]]".to_string(),
                    "Thiếu niên Trần Bình An ngẩng đầu nhìn bầu trời đêm ở ngõ Nê Bình.".to_string(),
                ],
            },
            SearchChapterInput {
                index: 2,
                title: "Chương 2".to_string(),
                paragraphs: vec!["Kiếm khí tung hoành khắp thiên hạ.".to_string()],
            },
            SearchChapterInput {
                index: 3,
                title: "Chương 3".to_string(),
                paragraphs: vec![nfd_para],
            },
        ];

        let m1 = search_novel_paragraphs_impl(&chapters, "tran binh an", 10);
        assert_eq!(m1.len(), 2);
        assert_eq!(m1[0].chapter_index, 1);
        assert_eq!(m1[0].paragraph_index, 1);
        assert_eq!(m1[0].r#match, "Trần Bình An");
        assert_eq!(m1[1].chapter_index, 3);
        assert_eq!(m1[1].r#match, "Tra\u{0302}\u{0300}n Bi\u{0300}nh An");

        let m2 = search_novel_paragraphs_impl(&chapters, "kiếm khí", 10);
        assert_eq!(m2.len(), 1);
        assert_eq!(m2[0].chapter_index, 2);
        assert_eq!(m2[0].r#match, "Kiếm khí");

        let m3 = search_novel_paragraphs_impl(&chapters, "kiểm khí", 10);
        assert!(m3.is_empty());

        // Accented NFC query matching NFD paragraph
        let m4 = search_novel_paragraphs_impl(&chapters, "trần bình an", 10);
        assert_eq!(m4.len(), 2);
        assert_eq!(m4[1].chapter_index, 3);
    }

    #[test]
    fn test_search_skips_short_query_and_respects_limit() {
        let chapters = vec![SearchChapterInput {
            index: 1,
            title: "C1".to_string(),
            paragraphs: vec![
                "kiem lai mot".to_string(),
                "kiem lai hai".to_string(),
                "kiem lai ba".to_string(),
            ],
        }];
        assert!(search_novel_paragraphs_impl(&chapters, "k", 10).is_empty());
        let limited = search_novel_paragraphs_impl(&chapters, "kiem lai", 2);
        assert_eq!(limited.len(), 2);
    }

    #[test]
    fn test_search_truncates_long_excerpt() {
        let long_para = format!(
            "{} Trảm long chi kiếm {}",
            "Đoạn dẫn dài ".repeat(10),
            "hậu văn dài ".repeat(10)
        );
        let chapters = vec![SearchChapterInput {
            index: 3,
            title: "Chương 3".to_string(),
            paragraphs: vec![long_para],
        }];
        let res = search_novel_paragraphs_impl(&chapters, "tram long", 5);
        assert_eq!(res.len(), 1);
        assert!(res[0].before.starts_with('…'));
        assert!(res[0].after.ends_with('…'));
    }
}
