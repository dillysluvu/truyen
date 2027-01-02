use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;
use wasm_bindgen::prelude::*;

fn spam_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        let patterns = [
            r"(?i)truyện\s*(được\s*)?(đăng(?:\s*tải)?|cập\s*nhật|tải|chia\s*sẻ)\s*tại",
            r"(?i)đọc\s*(truyện\s*)?(full|nhanh\s*nhất|mới\s*nhất)?\s*tại",
            r"(?i)^nguồn\s*[:：]",
            r"(?i)https?://\S+",
            r"(?i)\bwww\.[a-z0-9-]+(\.[a-z]{2,})+",
            r"(?i)(hãy\s*)?(vote|bình\s*chọn|đề\s*cử|tặng\s*hoa|nạp\s*đậu|thả\s*tim)",
            r"(?i)(like|theo\s*dõi)\s*(fanpage|page|kênh)",
            r"^[=\-*~_#]{4,}$",
            r"(?i)^(chúc\s*các\s*bạn\s*đọc\s*truyện\s*vui\s*vẻ|cảm\s*ơn\s*đã\s*đọc)",
            r"(?i)^(bạn\s*đang\s*đọc\s*truyện\s*tại|mời\s*bạn\s*đọc\s*tiếp\s*tại)",
        ];
        let combined = patterns
            .iter()
            .map(|p| format!("(?:{p})"))
            .collect::<Vec<_>>()
            .join("|");
        Regex::new(&combined).expect("valid spam regex")
    })
}

fn chapter_heading_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)^(?:(?:quyển|tập|phần)\s*(?:thứ\s*)?\d+[\s:：.\-–—·]*)*(?:chương|hồi|tiết|chapter)\s*(?:thứ\s*)?\d+(?:\s*[:：.\-–—·]\s*.*)?$",
        )
        .expect("valid chapter heading regex")
    })
}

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
    for ch in input.nfd() {
        let code = ch as u32;
        if (0x0300..=0x036f).contains(&code) {
            continue;
        }
        match ch {
            'đ' => out.push('d'),
            'Đ' => out.push('D'),
            other => out.push(other),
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
    let re = spam_regex();
    let normalized = raw_text.replace("\r\n", "\n").replace('\r', "\n");
    let mut cleaned = Vec::new();
    let mut removed_count = 0usize;

    for raw_line in normalized.split('\n') {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            cleaned.push(String::new());
            continue;
        }
        if re.is_match(trimmed) {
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
    let heading_re = chapter_heading_regex();

    let mut chapters: Vec<ParsedChapter> = Vec::new();
    let mut current_title = String::new();
    let mut current_lines: Vec<String> = Vec::new();
    let mut preamble_lines: Vec<String> = Vec::new();
    let mut has_found_heading = false;

    for line in &stripped.cleaned {
        let trimmed = line.trim();
        if !trimmed.is_empty() && heading_re.is_match(trimmed) {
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

fn find_accent_insensitive_span(haystack: &str, needle_fold: &str) -> Option<(usize, usize)> {
    if needle_fold.is_empty() {
        return None;
    }

    // Build folded string alongside original UTF-8 char index mapping
    let mut folded = String::with_capacity(haystack.len());
    let mut char_bounds: Vec<(usize, usize)> = Vec::new();
    for (byte_idx, ch) in haystack.char_indices() {
        let end_idx = byte_idx + ch.len_utf8();
        for fch in strip_vietnamese_diacritics_impl(&ch.to_string()).chars() {
            for lch in fch.to_lowercase() {
                folded.push(lch);
                char_bounds.push((byte_idx, end_idx));
            }
        }
    }

    let found_byte = folded.find(needle_fold)?;
    let start_char_pos = folded[..found_byte].chars().count();
    let needle_char_len = needle_fold.chars().count();
    let end_char_pos = start_char_pos + needle_char_len;
    if end_char_pos == 0 || start_char_pos >= char_bounds.len() {
        return None;
    }
    let orig_start = char_bounds[start_char_pos].0;
    let orig_end = char_bounds[end_char_pos.min(char_bounds.len()) - 1].1;
    Some((orig_start, orig_end))
}

fn find_exact_case_insensitive_span(haystack: &str, needle_lower: &str) -> Option<(usize, usize)> {
    if needle_lower.is_empty() {
        return None;
    }
    let mut lowered = String::with_capacity(haystack.len());
    let mut char_bounds: Vec<(usize, usize)> = Vec::new();
    for (byte_idx, ch) in haystack.char_indices() {
        let end_idx = byte_idx + ch.len_utf8();
        for lch in ch.to_lowercase() {
            lowered.push(lch);
            char_bounds.push((byte_idx, end_idx));
        }
    }
    let found_byte = lowered.find(needle_lower)?;
    let start_char_pos = lowered[..found_byte].chars().count();
    let needle_char_len = needle_lower.chars().count();
    let end_char_pos = start_char_pos + needle_char_len;
    if end_char_pos == 0 || start_char_pos >= char_bounds.len() {
        return None;
    }
    let orig_start = char_bounds[start_char_pos].0;
    let orig_end = char_bounds[end_char_pos.min(char_bounds.len()) - 1].1;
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
    let query: String = raw_query.nfc().collect::<String>().trim().to_string();
    if query.chars().count() < 2 {
        return Vec::new();
    }
    let max_results = limit.clamp(1, 100);
    let query_lower = query.to_lowercase();
    let query_fold = strip_vietnamese_diacritics_impl(&query_lower);
    let query_has_diacritics = query_lower != query_fold;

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
            let para_nfc: String = para.nfc().collect();
            let span = if query_has_diacritics {
                find_exact_case_insensitive_span(&para_nfc, &query_lower)
            } else {
                find_accent_insensitive_span(&para_nfc, &query_fold)
            };

            let Some((start, end)) = span else {
                continue;
            };
            let (before_raw, trunc_before) = slice_chars_before(&para_nfc, start, 48);
            let (after_raw, trunc_after) = slice_chars_after(&para_nfc, end, 64);

            matches.push(SearchMatchOutput {
                chapter_index: ch.index,
                chapter_title: ch.title.clone(),
                paragraph_index: p_idx,
                before: if trunc_before {
                    format!("…{before_raw}")
                } else {
                    before_raw
                },
                r#match: para_nfc[start..end].to_string(),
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
    fn test_strip_vietnamese_diacritics() {
        assert_eq!(
            strip_vietnamese_diacritics_impl("Kiếm Lai — Trần Bình An Đã Đến"),
            "Kiem Lai — Tran Binh An Da Den"
        );
        assert_eq!(strip_vietnamese_diacritics_impl("đường đời"), "duong doi");
    }

    #[test]
    fn test_count_words_unicode() {
        assert_eq!(count_words_impl("   "), 0);
        assert_eq!(count_words_impl("Trần Bình An\tđứng\ndưới hiên"), 6);
        assert_eq!(count_words_impl("một\u{00a0}hai\u{3000}ba"), 3);
    }

    #[test]
    fn test_strip_spam_lines_filters_common_ads() {
        let raw = "Đoạn một bình thường.\n\
                   Truyện được đăng tại https://example.com\n\
                   =====\n\
                   Hãy vote và đề cử cho truyện nhé!\n\
                   Nguồn: metruyenchu\n\
                   Chúc các bạn đọc truyện vui vẻ\n\
                   Đoạn hai giữ lại.";
        let res = strip_spam_lines_impl(raw);
        assert_eq!(res.removed_count, 5);
        assert_eq!(
            res.cleaned,
            vec!["Đoạn một bình thường.", "Đoạn hai giữ lại."]
        );
    }

    #[test]
    fn test_parse_txt_chapters_with_headings() {
        let raw = "Tên truyện: Kiếm Lai\n\
                   Chương 1: Khai thiên\n\
                   Dòng đầu tiên.\n\
                   Truyện đăng tải tại abc.com\n\
                   Dòng thứ hai.\n\
                   Chương 2: Nhập đạo\n\
                   Nội dung chương hai.";
        let parsed = parse_txt_chapters_impl(raw, "kiem-lai.txt");
        assert_eq!(parsed.suggested_title, "kiem-lai");
        assert_eq!(parsed.source_type, "txt");
        assert_eq!(parsed.removed_spam_lines, 1);
        assert_eq!(parsed.chapters.len(), 2);
        assert_eq!(parsed.chapters[0].title, "Chương 1: Khai thiên");
        assert_eq!(parsed.chapters[0].paragraphs.len(), 2);
        assert_eq!(parsed.chapters[1].index, 2);
        assert_eq!(parsed.chapters[1].word_count, 4);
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
    fn test_search_accent_insensitive_and_diacritics() {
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
        ];

        // Unaccented query matches accented Vietnamese text
        let m1 = search_novel_paragraphs_impl(&chapters, "tran binh an", 10);
        assert_eq!(m1.len(), 1);
        assert_eq!(m1[0].chapter_index, 1);
        assert_eq!(m1[0].paragraph_index, 1);
        assert_eq!(m1[0].r#match, "Trần Bình An");

        // Accented query matches exact diacritics only
        let m2 = search_novel_paragraphs_impl(&chapters, "kiếm khí", 10);
        assert_eq!(m2.len(), 1);
        assert_eq!(m2[0].chapter_index, 2);
        assert_eq!(m2[0].r#match, "Kiếm khí");

        let m3 = search_novel_paragraphs_impl(&chapters, "kiểm khí", 10);
        assert!(m3.is_empty());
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
