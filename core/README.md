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

## Crates

### `vault-core` — the engine

Vault lifecycle, note ops, git sync state machine (journaled,
crash-convergent — see `tests/kill_tests.rs`), three-way merge,
FTS5 search, `.quireignore` exclusions, history, and the rebuildable
SQLite index/journal (`db.rs` — never the source of truth; `.md`
files on disk are). New engine behavior ships with tests here.

| Path | What |
| --- | --- |
| `vault-core/src/vault.rs` | Note CRUD incl. REL-11 path containment (`resolve_inside`) |
| `vault-core/src/sync.rs` | Sync state machine: fetch → merge → commit → push |
| `vault-core/src/git_backend.rs`, `gix_backend.rs` | `GitBackend` trait: gix transport + git2/libgit2 push |
| `vault-core/src/merge.rs`, `links.rs`, `history.rs`, `exclude.rs` | Diff3 merge, link graph, history/restore, exclusions |
| `vault-core/src/error.rs` | THE error classifier (`error_code` → FND-13 codes) |
| `vault-core/src/bin/vault-cli` | Headless test harness (`make bench`, crash injection) |
| `vault-core/tests/` | Sync/convergence suites incl. SIGKILL tests |

### `vault-client` — application layer ("TDLib client")

Assembles `vault-core` into the full `docs/api.md` surface every shell
consumes — application assembly belongs here, never in shells
(`src-tauri` commands and `vault-ffi` are thin delegates). Binding-free:
no FFI derives here; rename DTO fields/codes only in lockstep with
`docs/api.md`. The agent/AI commands are the exception: they live in
the Tauri shell only and never enter this crate or the dispatcher.

| Path | What |
| --- | --- |
| `vault-client/src/ops.rs` | Stateless ops: vault lifecycle/clone, notes, search, git state/actions/branches/remotes, history, files/images |
| `vault-client/src/dto.rs` | Canonical wire DTOs (camelCase serde) — the contract |
| `vault-client/src/session.rs` | `VaultSession`: events, filesystem watcher, auto-sync, sync jobs (`sync_start`/`poll_job`/`cancel_job`) |
| `vault-client/src/lib.rs` | Exports + `ClientError` classification |

### `vault-ffi` — UniFFI bindings for mobile shells

The mobile surface is the JSON dispatcher in `src/dispatch.rs`:
`vault_invoke(command, args_json)` plus `JsonVaultSession`
(`invoke`/`open`/`create`/`root`/`poll_events_json`/`sync_start`/
`poll_job`/`cancel_job`), routing only to `vault_client::ops` /
`VaultSession` and returning the same `docs/api.md` shapes Tauri
returns. It exposes the full mobile command set (36 commands; see the
JSON-dispatcher section of `docs/api.md`). The desktop-only agent/AI
commands (`agent_detect`, `agent_run`, `agent_stop`, `ai_text`,
`ai_ask`, `ai_stop`) are never exported here. The Expo mobile app
consumes this surface through its local Expo module
(`apps/mobile/modules/vault-ffi/`). Beside it, `src/uniffi_api.rs`
carries the typed md-syntax exports (`md_parse_spans`,
`md_extract_outline`, `md_extract_links`, `md_diff_lines`). Every
function is synchronous and blocking (disk/Git/
SQLite work); native callers must invoke off the main thread. All
foreign bindings live in this crate: `vault-client` is binding-free.

| Path | What |
| --- | --- |
| `vault-ffi/src/lib.rs` | `VaultClientError` (one variant per `docs/api.md` code) plus `VaultCredentials`, the `sync_start` parameter type |
| `vault-ffi/src/dispatch.rs` | JSON dispatcher over the same `docs/api.md` shapes Tauri returns |
| `vault-ffi/src/uniffi_api.rs` | Typed md-syntax exports |
| `vault-ffi/src/bin/` | `uniffi-bindgen` binary used by `make generate` |

Output lands in `apps/mobile/generated/kotlin-bindings/` and
`apps/mobile/generated/swift-bindings/` (`make generate`, CI
drift-checks).

### `md-syntax` — pure Markdown primitives

Spans, outline, links, and line diffs over plain text. No filesystem,
no I/O, WASM-safe: shared by the Rust engine, the Android preview
(via UniFFI), and planned for the web (`vault-wasm`). UTF-8/UTF-16
offset correctness is tested here — callers must not re-derive spans.

### `vault-wasm` — web binding for the shared core

wasm-bindgen surface over `md-syntax` (JSON in/out:
`md_parse_spans_json`, `md_extract_outline_json`,
`md_extract_links_json`, `md_diff_lines_json`, `md_protocol_version`).
Build: `cargo build -p vault-wasm --target wasm32-unknown-unknown`.
First web convergence step (shared Markdown parsing); until the
OPFS/`Vault` storage-trait step lands, web keeps its TypeScript backend
behind the same `docs/api.md` DTOs, with link logic contract-tested on
both sides.
