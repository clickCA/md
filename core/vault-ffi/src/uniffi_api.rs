//! UniFFI-typed md-syntax exports.

#[uniffi::export]
pub fn md_parse_spans(text: String) -> Vec<md_syntax::SyntaxSpan> {
    md_syntax::parse_spans(&text)
}

#[uniffi::export]
pub fn md_extract_outline(text: String) -> Vec<md_syntax::HeadingItem> {
    md_syntax::extract_outline(&text)
}

#[uniffi::export]
pub fn md_extract_links(text: String) -> Vec<md_syntax::ParsedLink> {
    md_syntax::extract_links(&text)
}

#[uniffi::export]
pub fn md_diff_lines(base: String, current: String) -> Vec<md_syntax::DiffLine> {
    md_syntax::diff_lines(&base, &current)
}
