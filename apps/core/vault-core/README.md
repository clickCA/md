# apps/core/vault-core — the engine

Vault lifecycle, note ops, git sync state machine (journaled,
crash-convergent — see `tests/kill_tests.rs`), three-way merge,
FTS5 search, `.quireignore` exclusions, history, and the rebuildable
SQLite index/journal (`db.rs` — never the source of truth; `.md`
files on disk are).

| Path | What |
| --- | --- |
| `src/vault.rs` | Note CRUD incl. REL-11 path containment (`resolve_inside`) |
| `src/sync.rs` | Sync state machine: fetch → merge → commit → push |
| `src/git_backend.rs`, `src/gix_backend.rs` | `GitBackend` trait: gix transport + git2/libgit2 push |
| `src/merge.rs`, `src/links.rs`, `src/history.rs`, `src/exclude.rs` | Diff3 merge, link graph, history/restore, exclusions |
| `src/error.rs` | THE error classifier (`error_code` → FND-13 codes) |
| `src/bin/vault-cli` | Headless test harness (`make bench`, crash injection) |
| `tests/` | Sync/convergence suites incl. SIGKILL tests |

New engine behavior ships with tests here. UI-free by rule.
