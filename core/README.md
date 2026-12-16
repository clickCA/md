# core/ — shared Rust engine (future `md-core` repo)

All domain logic. Zero UI, zero Tauri/React — every crate is buildable
and testable headlessly (`cargo test -p vault-core`).

Dependency direction (never reversed):

```
vault-core   engine: vault lifecycle, git (gix + libgit2 push), merge,
             search index (FTS5), exclusions, history, SQLite journal
   ▲
vault-client application assembly: full docs/api.md ops + DTOs,
             VaultSession (events/watcher/auto-sync/jobs)
   ▲
vault-ffi    UniFFI bindings for mobile shells (JSON dispatcher + typed md-syntax)
md-syntax    pure Markdown primitives — depended on by vault-core + vault-wasm
vault-wasm   md-syntax for the browser (planned web convergence)
```

Consumers: desktop `src-tauri` links `vault-client` directly; Android
loads `vault-ffi` via UniFFI; web uses its TypeScript OPFS backend
behind the same DTOs. Contract: `docs/api.md`. Layering rules:
`docs/ARCHITECTURE.md`.
