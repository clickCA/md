//! Web binding for the shared core (Phase E4 of the TDLib plan): the
//! pure `md-syntax` primitives over wasm-bindgen, JSON in/out. This is
//! the first web convergence step — outline/link/diff parsing identical
//! to every native editor. The full `Vault` (git sync over OPFS) still
//! needs a storage-trait abstraction in vault-core; the web app keeps
//! its TypeScript OPFS backend behind the same DTOs until then.

use wasm_bindgen::prelude::*;

/// Protocol version of this JSON surface (mirrors the FFI envelope v1).
#[wasm_bindgen]
pub fn md_protocol_version() -> u32 {
    1
}

#[wasm_bindgen]
pub fn md_parse_spans_json(text: &str) -> String {
    serde_json::to_string(&md_syntax::parse_spans(text)).unwrap_or_else(|_| "[]".to_string())
}

#[wasm_bindgen]
pub fn md_extract_outline_json(text: &str) -> String {
    serde_json::to_string(&md_syntax::extract_outline(text)).unwrap_or_else(|_| "[]".to_string())
}

#[wasm_bindgen]
pub fn md_extract_links_json(text: &str) -> String {
    serde_json::to_string(&md_syntax::extract_links(text)).unwrap_or_else(|_| "[]".to_string())
}

#[wasm_bindgen]
pub fn md_diff_lines_json(base: &str, current: &str) -> String {
    serde_json::to_string(&md_syntax::diff_lines(base, current))
        .unwrap_or_else(|_| "[]".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_surfaces_are_parseable() {
        let outline: serde_json::Value =
            serde_json::from_str(&md_extract_outline_json("# Hi\n")).unwrap();
        assert_eq!(outline[0]["text"], "Hi");
        assert_eq!(md_protocol_version(), 1);
    }
}
