//! Shared Markdown syntax primitives for native editors (the `formattedText`
//! pattern): pure functions over `&str` returning typed spans with BOTH
//! UTF-8 byte offsets and UTF-16 code-unit offsets, so every platform text
//! system (Pango, NSString/NSAttributedString, Compose AnnotatedString,
//! WinUI TextRange) can consume them without re-parsing Markdown.
//!
//! Deliberately NOT included: link *resolution* against a vault (that
//! stays in vault-core `links.rs`, which needs the file tree), and any
//! filesystem access. This crate is `std::fs`-free and WASM-compatible.

// Per-crate UniFFI scaffolding (defines this crate's UniFfiTag).
uniffi::setup_scaffolding!();

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
pub enum SpanKind {
    Heading { level: u32 },
    Bold,
    Italic,
    InlineCode,
    FencedCode { lang: String },
    Blockquote,
    ListItem { ordered: bool },
    Task { checked: bool },
    Link { dest: String },
    Image { dest: String },
    Wikilink { target: String },
    Frontmatter,
}

/// One styled range. Offsets are start-inclusive/end-exclusive in both
/// UTF-8 bytes and UTF-16 code units (counted from the document start).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
pub struct SyntaxSpan {
    pub kind: SpanKind,
    pub start_utf8: u32,
    pub end_utf8: u32,
    pub start_utf16: u32,
    pub end_utf16: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
pub struct HeadingItem {
    pub level: u32,
    pub text: String,
    /// 1-based line number.
    pub line: u32,
    pub start_utf8: u32,
    pub start_utf16: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
pub enum LinkKind {
    Wiki,
    Markdown,
    Image,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
pub struct ParsedLink {
    pub kind: LinkKind,
    /// Link text as written (alias side for wikilinks).
    pub text: String,
    /// Destination/target as written.
    pub dest: String,
    /// 1-based line number.
    pub line: u32,
    pub start_utf8: u32,
    pub end_utf8: u32,
    pub start_utf16: u32,
    pub end_utf16: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
pub enum DiffLineKind {
    Equal,
    Insert,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub text: String,
}

struct Line<'a> {
    /// Line content without the trailing `\n` (a trailing `\r` is kept
    /// out of `text` for CRLF documents but counted in offsets).
    text: &'a str,
    start_utf8: u32,
    start_utf16: u32,
    number: u32,
}

fn lines_of(text: &str) -> Vec<Line<'_>> {
    let mut lines = Vec::new();
    let mut start8 = 0u32;
    let mut start16 = 0u32;
    let mut rest = text;
    let mut number = 1u32;
    loop {
        if rest.is_empty() {
            break;
        }
        let (line_text, consumed) = match rest.find('\n') {
            Some(idx) => (&rest[..idx], idx + 1),
            None => (rest, rest.len()),
        };
        let content = line_text.strip_suffix('\r').unwrap_or(line_text);
        lines.push(Line {
            text: content,
            start_utf8: start8,
            start_utf16: start16,
            number,
        });
        // Advance over the FULL raw line (including `\r` and `\n`).
        let raw = &rest[..consumed];
        start8 += raw.len() as u32;
        start16 += raw.encode_utf16().count() as u32;
        rest = &rest[consumed..];
        number += 1;
        if consumed == line_text.len() && !rest.is_empty() {
            // unreachable in practice; loop guard against zero progress
            break;
        }
    }
    lines
}

fn utf16_len(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

/// Byte offset (within `line`) → UTF-16 offset (within the same line).
fn utf16_at(line: &str, byte_idx: usize) -> u32 {
    line[..byte_idx].encode_utf16().count() as u32
}

fn make_span(kind: SpanKind, line: &Line, start: usize, end: usize) -> SyntaxSpan {
    SyntaxSpan {
        kind,
        start_utf8: line.start_utf8 + start as u32,
        end_utf8: line.start_utf8 + end as u32,
        start_utf16: line.start_utf16 + utf16_at(line.text, start),
        end_utf16: line.start_utf16 + utf16_at(line.text, end),
    }
}

/// Scan one line for inline constructs. Returns spans with byte ranges
/// relative to the line start. Intentionally simple (no nested emphasis
/// resolution) — editors layer styling, they don't need a full parser.
fn scan_inline(line: &Line) -> Vec<(SpanKind, usize, usize)> {
    let text = line.text;
    let bytes = text.as_bytes();
    let mut out: Vec<(SpanKind, usize, usize)> = Vec::new();
    let mut i = 0usize;
    while i < bytes.len() {
        let rest = &text[i..];
        // Wikilink [[target]] / [[target|alias]]
        if let Some(stripped) = rest.strip_prefix("[[")
            && let Some(close) = stripped.find("]]")
        {
            let inner = &stripped[..close];
            let target = inner.split('|').next().unwrap_or(inner).to_string();
            let end = i + 2 + close + 2;
            out.push((SpanKind::Wikilink { target }, i, end));
            i = end;
            continue;
        }
        // Image ![alt](dest)
        if rest.starts_with("![")
            && let Some(hit) = parse_md_link(text, i + 1)
        {
            out.push((SpanKind::Image { dest: hit.1 }, i, hit.2));
            i = hit.2;
            continue;
        }
        // Link [text](dest)
        if rest.starts_with('[')
            && let Some(hit) = parse_md_link(text, i)
        {
            out.push((SpanKind::Link { dest: hit.1 }, i, hit.2));
            i = hit.2;
            continue;
        }
        // Inline code ``x`` then `x`
        if let Some(inner) = rest.strip_prefix("``")
            && let Some(close) = inner.find("``")
        {
            let end = i + 2 + close + 2;
            out.push((SpanKind::InlineCode, i, end));
            i = end;
            continue;
        }
        if let Some(inner) = rest.strip_prefix('`')
            && let Some(close) = inner.find('`')
        {
            let end = i + 1 + close + 1;
            out.push((SpanKind::InlineCode, i, end));
            i = end;
            continue;
        }
        // Bold **x** / __x__
        let mut consumed_bold = false;
        for marker in ["**", "__"] {
            if let Some(inner) = rest.strip_prefix(marker)
                && let Some(close) = inner.find(marker)
            {
                let end = i + marker.len() + close + marker.len();
                out.push((SpanKind::Bold, i, end));
                i = end;
                consumed_bold = true;
                break;
            }
        }
        if consumed_bold {
            continue;
        }
        // Italic *x* (not **)
        if rest.starts_with('*')
            && !rest.starts_with("**")
            && let Some(close) = rest[1..].find('*')
        {
            let end = i + 1 + close + 1;
            out.push((SpanKind::Italic, i, end));
            i = end;
            continue;
        }
        i += text[i..].chars().next().map(char::len_utf8).unwrap_or(1);
    }
    out
}

/// Parse `[text](dest)` at `start` (which must point at `[`).
/// Returns (text, dest, end_byte_index).
fn parse_md_link(text: &str, start: usize) -> Option<(String, String, usize)> {
    let rest = &text[start..];
    let close_bracket = rest.find(']')?;
    if !rest[close_bracket..].starts_with("](") {
        return None;
    }
    let dest_start = start + close_bracket + 2;
    let close_paren = text[dest_start..].find(')')?;
    let dest = text[dest_start..dest_start + close_paren]
        .trim()
        .trim_matches(|c| c == '<' || c == '>')
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_string();
    let label = text[start + 1..start + close_bracket].to_string();
    Some((label, dest, dest_start + close_paren + 1))
}

fn heading_of(line_text: &str) -> Option<(u32, &str)> {
    let hashes = line_text.bytes().take_while(|b| *b == b'#').count();
    if (1..=6).contains(&hashes) && line_text[hashes..].starts_with(|c: char| c.is_whitespace()) {
        Some((hashes as u32, line_text[hashes..].trim()))
    } else {
        None
    }
}

/// Parse a document into styled spans (block + inline; spans may overlap
/// across block/inline layers). Offsets are UTF-8 bytes AND UTF-16 units.
pub fn parse_spans(text: &str) -> Vec<SyntaxSpan> {
    let lines = lines_of(text);
    let mut spans = Vec::new();

    // Frontmatter: --- … --- at document start.
    let mut idx = 0usize;
    if lines.first().is_some_and(|l| l.text.trim() == "---")
        && let Some(end) = lines.iter().skip(1).position(|l| l.text.trim() == "---")
    {
        let last = &lines[end + 1];
        spans.push(SyntaxSpan {
            kind: SpanKind::Frontmatter,
            start_utf8: 0,
            end_utf8: last.start_utf8 + last.text.len() as u32,
            start_utf16: 0,
            end_utf16: last.start_utf16 + utf16_len(last.text),
        });
        idx = end + 2;
    }

    let mut in_fence: Option<(usize, String)> = None; // (start line idx, lang)
    while idx < lines.len() {
        let line = &lines[idx];
        let trimmed = line.text.trim_start();
        if let Some(lang) = trimmed.strip_prefix("```") {
            match in_fence.take() {
                None => {
                    in_fence = Some((idx, lang.trim().to_string()));
                    idx += 1;
                    continue;
                }
                Some((start_idx, lang)) => {
                    let start_line = &lines[start_idx];
                    spans.push(SyntaxSpan {
                        kind: SpanKind::FencedCode { lang },
                        start_utf8: start_line.start_utf8,
                        end_utf8: line.start_utf8 + line.text.len() as u32,
                        start_utf16: start_line.start_utf16,
                        end_utf16: line.start_utf16 + utf16_len(line.text),
                    });
                    idx += 1;
                    continue;
                }
            }
        }
        if in_fence.is_some() {
            idx += 1;
            continue;
        }

        // Block-level kinds (whole line).
        if let Some((level, _)) = heading_of(line.text) {
            spans.push(make_span(
                SpanKind::Heading { level },
                line,
                0,
                line.text.len(),
            ));
        } else if line.text.starts_with('>') {
            spans.push(make_span(SpanKind::Blockquote, line, 0, line.text.len()));
        } else if let Some(task) = task_of(line.text) {
            spans.push(make_span(
                SpanKind::Task { checked: task },
                line,
                0,
                line.text.len(),
            ));
        } else if list_marker(line.text).is_some() {
            let ordered = list_marker(line.text).unwrap();
            spans.push(make_span(
                SpanKind::ListItem { ordered },
                line,
                0,
                line.text.len(),
            ));
        }

        for (kind, start, end) in scan_inline(line) {
            spans.push(make_span(kind, line, start, end));
        }
        idx += 1;
    }
    // Unterminated fence: span to EOF.
    if let Some((start_idx, lang)) = in_fence
        && let Some(last) = lines.last()
    {
        let start_line = &lines[start_idx];
        spans.push(SyntaxSpan {
            kind: SpanKind::FencedCode { lang },
            start_utf8: start_line.start_utf8,
            end_utf8: last.start_utf8 + last.text.len() as u32,
            start_utf16: start_line.start_utf16,
            end_utf16: last.start_utf16 + utf16_len(last.text),
        });
    }
    spans.sort_by_key(|s| (s.start_utf8, s.end_utf8));
    spans
}

fn list_marker(text: &str) -> Option<bool> {
    let t = text.trim_start();
    if let Some(rest) = t
        .strip_prefix("- ")
        .or_else(|| t.strip_prefix("* ").or_else(|| t.strip_prefix("+ ")))
    {
        let _ = rest;
        return Some(false);
    }
    let digits: usize = t.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digits > 0 && (t[digits..].starts_with(". ") || t[digits..].starts_with(") ")) {
        return Some(true);
    }
    None
}

fn task_of(text: &str) -> Option<bool> {
    let t = text.trim_start();
    for prefix in ["- [ ] ", "- [x] ", "- [X] ", "* [ ] ", "* [x] ", "* [X] "] {
        if t.starts_with(prefix) {
            return Some(prefix.contains('x') || prefix.contains('X'));
        }
    }
    None
}

/// Headings in document order (fenced code excluded).
pub fn extract_outline(text: &str) -> Vec<HeadingItem> {
    let lines = lines_of(text);
    let mut out = Vec::new();
    let mut in_fence = false;
    for line in &lines {
        if line.text.trim_start().starts_with("```") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        if let Some((level, heading_text)) = heading_of(line.text) {
            out.push(HeadingItem {
                level,
                text: heading_text.to_string(),
                line: line.number,
                start_utf8: line.start_utf8,
                start_utf16: line.start_utf16,
            });
        }
    }
    out
}

/// All links (wikilinks, markdown links, images) in document order.
pub fn extract_links(text: &str) -> Vec<ParsedLink> {
    let lines = lines_of(text);
    let mut out = Vec::new();
    let mut in_fence = false;
    for line in &lines {
        if line.text.trim_start().starts_with("```") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        for (kind, start, end) in scan_inline(line) {
            let (link_kind, dest, label) = match &kind {
                SpanKind::Wikilink { target } => (
                    LinkKind::Wiki,
                    target.clone(),
                    link_label_at(line, start, end),
                ),
                SpanKind::Link { dest } => (
                    LinkKind::Markdown,
                    dest.clone(),
                    link_label_at(line, start, end),
                ),
                SpanKind::Image { dest } => (
                    LinkKind::Image,
                    dest.clone(),
                    link_label_at(line, start, end),
                ),
                _ => continue,
            };
            out.push(ParsedLink {
                kind: link_kind,
                text: label,
                dest,
                line: line.number,
                start_utf8: line.start_utf8 + start as u32,
                end_utf8: line.start_utf8 + end as u32,
                start_utf16: line.start_utf16 + utf16_at(line.text, start),
                end_utf16: line.start_utf16 + utf16_at(line.text, end),
            });
        }
    }
    out
}

fn link_label_at(line: &Line, start: usize, end: usize) -> String {
    let raw = &line.text[start..end];
    if let Some(stripped) = raw.strip_prefix("[[") {
        let inner = stripped.strip_suffix("]]").unwrap_or(stripped);
        return inner.split('|').next().unwrap_or(inner).to_string();
    }
    // [label](dest) / ![label](dest)
    let open = raw.find('[').map(|i| i + 1).unwrap_or(0);
    let close = raw.find(']').unwrap_or(raw.len());
    if open < close {
        raw[open..close].to_string()
    } else {
        String::new()
    }
}

/// Line-based diff (Myers via imara-diff, line-postprocessed):
/// equal/delete/insert lines in order, texts without line endings.
pub fn diff_lines(base: &str, current: &str) -> Vec<DiffLine> {
    use imara_diff::{Algorithm, Diff, InternedInput};

    let base_lines: Vec<&str> = base.lines().collect();
    let current_lines: Vec<&str> = current.lines().collect();
    if base_lines == current_lines {
        return base_lines
            .iter()
            .map(|t| DiffLine {
                kind: DiffLineKind::Equal,
                text: (*t).to_string(),
            })
            .collect();
    }
    let input: InternedInput<&[u8]> = InternedInput::new(base.as_bytes(), current.as_bytes());
    let mut diff = Diff::compute(Algorithm::Myers, &input);
    diff.postprocess_lines(&input);

    let mut out = Vec::new();
    let mut b = 0usize;
    for hunk in diff.hunks() {
        let (bs, be) = (hunk.before.start as usize, hunk.before.end as usize);
        let (cs, ce) = (hunk.after.start as usize, hunk.after.end as usize);
        while b < bs {
            out.push(DiffLine {
                kind: DiffLineKind::Equal,
                text: base_lines[b].to_string(),
            });
            b += 1;
        }
        for text in &base_lines[b..be] {
            out.push(DiffLine {
                kind: DiffLineKind::Delete,
                text: (*text).to_string(),
            });
        }
        for text in &current_lines[cs..ce] {
            out.push(DiffLine {
                kind: DiffLineKind::Insert,
                text: (*text).to_string(),
            });
        }
        b = be;
    }
    while b < base_lines.len() {
        out.push(DiffLine {
            kind: DiffLineKind::Equal,
            text: base_lines[b].to_string(),
        });
        b += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outline_skips_fenced_code() {
        let text = "# Title\n\n```\n# not a heading\n```\n## Sub\n";
        let outline = extract_outline(text);
        assert_eq!(outline.len(), 2);
        assert_eq!(outline[0].text, "Title");
        assert_eq!(outline[0].line, 1);
        assert_eq!(outline[1].level, 2);
        assert_eq!(outline[1].line, 6);
    }

    #[test]
    fn utf16_offsets_account_for_astral_chars() {
        // 😀 is 4 UTF-8 bytes but 2 UTF-16 units; following span must
        // report divergent utf8/utf16 ends.
        let text = "😀 **bold** tail";
        let spans = parse_spans(text);
        let bold = spans.iter().find(|s| s.kind == SpanKind::Bold).unwrap();
        assert_eq!(bold.start_utf8, 5); // "😀 ".len() bytes = 4+1
        assert_eq!(bold.start_utf16, 3); // 2 units + space
        assert_eq!(bold.end_utf8, 13);
        assert_eq!(bold.end_utf16, 11);
    }

    #[test]
    fn crlf_lines_parse_and_offset() {
        let text = "# Head\r\n\r\n**b**\r\n";
        let outline = extract_outline(text);
        assert_eq!(outline.len(), 1);
        assert_eq!(outline[0].line, 1);
        let spans = parse_spans(text);
        let bold = spans.iter().find(|s| s.kind == SpanKind::Bold).unwrap();
        // "# Head\r\n" = 8 bytes / 8 units, "\r\n" = 2 more.
        assert_eq!(bold.start_utf8, 10);
        assert_eq!(bold.start_utf16, 10);
    }

    #[test]
    fn links_wiki_markdown_image() {
        let text = "See [[Notes/Index|idx]], [site](https://example.com) and ![alt](img.png).";
        let links = extract_links(text);
        assert_eq!(links.len(), 3);
        assert_eq!(links[0].kind, LinkKind::Wiki);
        assert_eq!(links[0].dest, "Notes/Index");
        assert_eq!(links[1].kind, LinkKind::Markdown);
        assert_eq!(links[1].dest, "https://example.com");
        assert_eq!(links[2].kind, LinkKind::Image);
        assert_eq!(links[2].dest, "img.png");
    }

    #[test]
    fn blocks_and_tasks() {
        let text = "---\ntitle: x\n---\n- [x] done\n- [ ] open\n> quoted\n```rust\ncode\n```\n";
        let spans = parse_spans(text);
        let kinds: Vec<&SpanKind> = spans.iter().map(|s| &s.kind).collect();
        assert!(kinds.contains(&&SpanKind::Frontmatter));
        assert!(
            kinds
                .iter()
                .any(|k| matches!(k, SpanKind::Task { checked: true }))
        );
        assert!(
            kinds
                .iter()
                .any(|k| matches!(k, SpanKind::Task { checked: false }))
        );
        assert!(kinds.contains(&&SpanKind::Blockquote));
        assert!(
            kinds
                .iter()
                .any(|k| matches!(k, SpanKind::FencedCode { lang } if lang == "rust"))
        );
    }

    #[test]
    fn diff_marks_insert_delete_equal() {
        let diff = diff_lines("a\nb\nc\n", "a\nB\nc\nd\n");
        let kinds: Vec<DiffLineKind> = diff.iter().map(|l| l.kind).collect();
        assert!(kinds.contains(&DiffLineKind::Delete));
        assert!(kinds.contains(&DiffLineKind::Insert));
        assert!(kinds.contains(&DiffLineKind::Equal));
        let texts: Vec<&str> = diff.iter().map(|l| l.text.as_str()).collect();
        assert_eq!(texts, vec!["a", "b", "B", "c", "d"]);
    }

    #[test]
    fn cjk_offsets() {
        // 你好 = 6 UTF-8 bytes, 2 UTF-16 units.
        let text = "你好 `code`";
        let spans = parse_spans(text);
        let code = spans
            .iter()
            .find(|s| s.kind == SpanKind::InlineCode)
            .unwrap();
        assert_eq!(code.start_utf8, 7);
        assert_eq!(code.start_utf16, 3);
    }
}
