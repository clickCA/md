# md-codegen

Rust replacement for the former JavaScript/shell generators.

```bash
make generate        # tokens + UniFFI Kotlin bindings
cargo run -p md-codegen corpus [vault-dir]
```

`tokens` reads `contracts/tokens.json` and writes Android's `Tokens.kt` and
the UI token CSS. `corpus` samples Markdown notes from a real vault into the
gitignored test fixture consumed by the UI corpus sweep.
