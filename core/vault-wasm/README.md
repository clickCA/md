# core/vault-wasm — web binding for the shared core

wasm-bindgen surface over the pure `core/md-syntax` primitives (JSON
in/out: `md_parse_spans_json`, `md_extract_outline_json`,
`md_extract_links_json`, `md_diff_lines_json`, `md_protocol_version`).
Build: `cargo build -p vault-wasm --target wasm32-unknown-unknown`
(CI `wasm` job in native-ci.yml builds exactly this).

Scope honesty: this is the first web convergence step (shared Markdown
parsing). The full `Vault` over OPFS still needs a storage-trait
abstraction in vault-core — until then `platforms/web` keeps its
TypeScript OPFS backend behind the same `docs/api.md` DTOs, and its
link logic remains the TS counterpart of `md_syntax::extract_links`
(resolution semantics are contract-tested on both sides).
