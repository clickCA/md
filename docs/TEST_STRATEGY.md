# Test Strategy — how each guarantee is proven

**Status:** Authoritative companion to `docs/PRODUCT_REQUIREMENTS.md` (the guarantees,
REL-*). This file maps every guarantee to the tests that hold it today and names the
gap where none exist. Gap closure is ordered in `docs/IMPLEMENTATION_BACKLOG.md`.

## Test layers in this repo

| Layer | Where | Notes |
| --- | --- | --- |
| Rust engine integration | `crates/vault-core/tests/*.rs` (75 tests) | real temp repos + real bare remotes; no Git mocking; includes foreign-git interop, proptest and bounded soak |
| Crash injection | `VAULT_SPIKE_ABORT_STATE` abort hook (`lib.rs`), driven via `vault-cli` subprocesses | aborts at `fetching/merging/committing/pushing` (sync) and `writing` (note save) |
| Rust unit | in-src (`exclude`, `links`, `gix_backend`) + `md-app/src-tauri` (argv/parsing pins) | |
| Browser component tests | `md-app/src/**/*.test.tsx` (51 files, ~322 tests) | Vitest in Playwright Chromium; Tauri boundary mocked once (`src/test/setup.ts`) |
| Real-app Android e2e | `md-app/e2e/android/*.test.mjs` | `make android-e2e` on a booted emulator: debug APK, no mocks, Playwright over CDP into the real WebView driving the real Rust backend; disk state asserted through `adb run-as` |
| Performance snapshot | `make bench` (2k notes), `bench_tests.rs` | release-build only, never part of `make test` |

## Guarantee → proof map

| ID | Guarantee | Proven today | Gap |
| --- | --- | --- | --- |
| REL-1 | Acknowledged saves persist | `note_write` is temp+fsync+rename (`vault::atomic_write`); durability boundary stated in the requirements doc; `useFlushOnHide` lands the pending 700 ms autosave on app hide/pagehide (Android may kill the webview) | — |
| REL-2 | Atomic writes | `write_tests.rs`: replace, crash-mid-write keeps old content + self-heal, bad-target failure | — |
| REL-3 | Git safety | `sync_tests.rs` conflict-copy cases + `sync_merges_instead_of_force_pushing` pins that remote commits stay ancestors; `explicit_force_publish_rewrites_and_take_remote_adopts` pins the two explicit paths; conflict-copy names include the loser oid so same-second clashes cannot overwrite a version | — |
| REL-4 | Sync recovery | `kill_tests.rs`: abort at every sync state (incl. clone fetch/materialize) → re-sync converges; conflict cycle survives abort; `failed_push_reports_error_and_next_sync_converges` (push transport dies); `materialize_failure_keeps_vault_valid_and_retry_converges` (read-only worktree); `proptest_tests.rs` random write/sync sequences | no long soak (E8) |
| REL-5 | External compatibility | `search_tests.rs` external edit/create/delete; sync converges two clones (`sync_tests.rs`); `interop_tests.rs` drives the system `git` as a foreign client (create/edit/rename/delete, reverse direction, divergence without history rewrite) | foreign-client runs on Windows/macOS not exercised in CI |
| REL-6 | Index disposability | index is stat-verified per query with line-scan fallback (`vault.rs`); `search_tests.rs` covers rebuild-after-changes and corrupt-index recovery (drop the FTS table → next query rebuilds from disk) | — |
| REL-7 | Editor consistency | dirty notes keep their buffer on refresh (`useVault.ts`); AI stale-invalidation tested (`NoteEditorAi.test.tsx`) | `note_write` is blind — a stale autosave can overwrite newer disk content; no concurrent-edit detector |
| REL-8 | AI safety | tool-disabled single-shot backend pinned by argv tests; accept/discard/stale tested in browser suite | — |
| REL-9 | One mutation at a time | engine-level per-vault mutation guard (`vault_mutation_guard`); `concurrency_tests.rs` pins serialization, per-vault scope and that editing is never blocked; `useVault.autosync.test.tsx` pins the 5 s debounce, hidden-app suppression, visible-resume and the disabled preference | — |
| REL-10 | Honest status | sync journal records state+outcome; typed errors (`api.md` error model); failed push and failed materialize tests assert the journal says `error`, never `ok` | sync-panel UI rendering of a partial cycle |
| REL-11 | Path safety | `contained_path` in the command layer now normalizes `..` (the old `starts_with` check accepted `vault/../x`) and is wired into note read/write/delete/move/folder-create, restore, file bytes and vault path; unit tests cover the escape shapes | symlink-based escapes are not rejected (lexical containment only) |
| REL-12 | Vault lifetime | clone cases incl. empty remote (`sync_tests.rs`), branch round-trips (`branch_tests.rs`), clone interrupted after fetch/materialize converges (`kill_tests.rs`) | mobile process death during save/sync |
| cross-platform | Same contract per platform | CI runs Linux tests; releases build Win/macOS/Linux/Android; Android e2e runs the real app on an emulator (`android-e2e` gate) | no Windows/macOS test execution; mobile kill-during-save/sync lifecycle still untested |
| soak/perf | Long-run behavior | `make bench` snapshot; `soak_tests.rs` bounded repeated sync + open/close cycles (`SOAK_CYCLES` raises the count) | no nightly 100-cycle / 10k-note tier in CI (E7/E8) |

## Deliberate design choices (not gaps)

- **No filesystem watcher**: the index is stat-verified on every query and the full
  tree is re-read on every sync cycle; external changes surface on next search/sync
  or on window focus (`autoSyncNow` triggers). This is the mobile-portable design;
  the guarantee is convergence (`REL-5`), not instantaneity.
- **`git` CLI is not used for vault operations** (in-process gix + libgit2 only);
  tests shell out to `git` solely to *inspect* fixtures, and the planned interop
  harness will use it to *act* as a foreign client.

## CI execution tiers (from the reliability plan)

| Tier | Runs | Today |
| --- | --- | --- |
| Every PR | lint, format, typecheck, browser tests, Rust tests, builds | `ci.yml` — done |
| Merge to main | + landing dist sync guard | done |
| Nightly | fault injection beyond kill tests, property-based runs, soak, bench regression | missing (backlog E7) |
