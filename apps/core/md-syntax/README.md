# apps/core/md-syntax — pure Markdown primitives

Spans, outline, links, and line diffs over plain text. No filesystem,
no I/O, WASM-safe: shared by the Rust engine, the Android preview
(via UniFFI), and planned for the web (`vault-wasm`). UTF-8/UTF-16
offset correctness is tested here because native editors disagree on
indexing — callers must not re-derive spans themselves.
