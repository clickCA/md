# core/vault-wasm — planned web engine binding (not yet built)

Per the VetCare architecture table, the web platform binds the Rust core
via `core/vault-wasm` (wasm-bindgen) with IndexedDB storage. For md that
binding is **not built yet**, for a concrete reason: `core/vault-core`
operates on filesystem paths (`std::fs`, git worktrees), which browsers
cannot provide. The web app therefore keeps its TypeScript OPFS backend
(`platforms/web/web/src/backend`) behind the exact same command DTOs
(`docs/api.md`) — behaviorally equivalent, different storage engine.

Building `vault-wasm` properly means abstracting vault-core's storage
behind a trait (files + SQLite) that OPFS/IndexedDB can implement — a
core refactor, tracked as future work in `docs/NATIVE_PLAN.md`, not a
scaffold. Until then web parity is defined by the TS backend's contract
tests (`make test-web`).
