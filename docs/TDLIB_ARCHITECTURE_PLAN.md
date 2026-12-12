# TDLib-Style Cross-Platform Architecture Plan (Agent Handoff / Interrupt)

> **Purpose:** Copy this document (or point an active coding-agent session at `docs/TDLIB_ARCHITECTURE_PLAN.md`) to steer ongoing work onto Telegram's **TDLib + Thin Native UI** architecture.
>
> **Status:** Actionable refactor plan building on `docs/adr/2026-12-12-shared-rust-core-native-ui.md` and `docs/NATIVE_PLAN.md`.

---

## 0. Interrupt Brief (Paste Directly Into Another Agent Session)

```text
Pause expanding per-platform UI slices directly over low-level vault-core or
hand-written JSON FFI wrappers. Read `docs/TDLIB_ARCHITECTURE_PLAN.md` and
shift to the TDLib-style architecture before adding more UI features:

1. Enforce REL-11 path containment inside `core/vault-core`, and consolidate
   all application/domain assembly currently trapped in
   `legacy/tauri-app/src-tauri/src/commands/*` into a single shared Rust
   application crate (`core/vault-client`).
2. Replace stateless per-call `Vault::open` + blocking calls with a long-lived
   stateful `VaultSession` handle that owns threading, auto-sync scheduling,
   file watching (REL-5), and a push `VaultEvent` stream.
3. Replace hand-written Kotlin/Swift/C# JSON parsers in `core/vault-ffi` +
   `packages/ffi-bindings` with UniFFI-generated typed bindings before
   expanding from 10 ops to the full `docs/api.md` contract.
4. Expose shared Markdown parsing (highlight spans, outline, resolved links,
   diff hunks) from Rust (`core/md-syntax`, modeled on TDLib's `formattedText`
   entities) so native editors don't re-implement Markdown parsing 5 times.
5. Generate native design tokens from `packages/design-tokens/tokens.json`
   (sRGB/hex outputs for SwiftUI, Compose, WinUI, GTK, CSS).
6. Drive ONE native flagship (Linux or Android) to full parity end-to-end
   first, and share one SwiftUI package across iOS + macOS.

Hard rules:
- `make check` must remain green after every phase/PR.
- Never break REL-1..REL-12 (`docs/PRODUCT_REQUIREMENTS.md`) or `docs/api.md`.
- Update ADRs and stale docs in the same commit as architecture changes.
```

---

## 1. Why This Change (The TDLib Blueprint)

Telegram's **TDLib** (`tdlib/td`) enables thin native clients across OSes (Android, iOS, macOS, Windows, Linux, Web) without duplicating core logic or drifting across platforms:

1. **Long-lived stateful client handle** — keeps DB/repo handles, caches, locks, and worker threads alive; never re-opens storage on every call.
2. **Core-owned threading + push event stream** — clients send non-blocking commands and subscribe to typed updates (`SyncProgress`, `ExternalChange`, `ConflictDetected`, `AuthRequired`, `StatusChanged`). UIs never manage engine threads or accidentally block the UI thread.
3. **Single typed schema + generated bindings** — one source of truth generates typed Kotlin, Swift, C#, and C bindings (zero hand-written JSON parsing per platform).
4. **Shared text/entity parsing (`formattedText`)** — the core parses markup/links into typed spans; each native UI only maps span kinds onto its platform text view (`NSAttributedString`, `AnnotatedString`, `ITextRange`, `PangoAttrList`).
5. **Pragmatic UI sharing** — Apple platforms share Swift modules across iOS + macOS; platforms ship serially to real parity rather than 5 shallow slices in parallel.

---

## 2. Current Leaks & Gaps in `md` (Verified in Repo)

| Problem | Concrete Location | Risk / Impact |
| --- | --- | --- |
| **Domain logic trapped in legacy Tauri commands** | `legacy/tauri-app/src-tauri/src/commands/{dto,git,notes,vault,fsx}.rs` | 10-state git `relation` ladder, `status_dto`, `note_statuses`, `note_base`, `note_snapshot`, `note_move`, `folder_create`, `save_image` are unavailable to `vault-ffi` and native apps. |
| **App state machine trapped in React hook** | `legacy/tauri-app/src/hooks/useVault.ts` | Auto-sync debounce (`AUTOSYNC_DELAY_MS`), dirty buffer + `diskRef` (`REL-7`), `staleNotes`, and auth-retry loop would be re-implemented 5× in native UIs. |
| **`REL-11` path safety duplicated & bypassed** | `commands/mod.rs::contained_path` vs `core/vault-ffi/src/lib.rs::resolve_inside`; `core/vault-core/src/vault.rs` uses `self.root.join(rel)`; `platforms/linux/src/main.rs:92` uses `std::fs::read_to_string(root.join(path))` | Linux native app currently bypasses path-escape protection completely, and two adapters maintain separate containment checks. |
| **Stateless re-open on every call** | `core/vault-ffi/src/lib.rs:178` (`Vault::open` per call); `core/vault-core/src/sync.rs:19` leaks global `'static Mutex<()>` per path | Re-opens Git + SQLite on every keystroke/read/search; requires global mutex leak workaround. |
| **Blocking calls / main-thread freeze** | `platforms/linux/src/main.rs:291` calls `sync_with` on the GTK main thread; other platforms manually wrap `Dispatchers.IO` / `Task.Run` / `Task.detached` | Linux freezes on sync/search; no way to stream sync phases, file-watcher events (`REL-5`), or desktop agent output. |
| **Hand-written JSON FFI ×3 covering only 10/35 ops** | `core/vault-ffi/src/cabi.rs`, `platforms/android/.../VaultFfi.kt` (5 ops), `packages/ffi-bindings/apple/.../VaultFfiClient.swift` (4 ops), `platforms/windows/VaultFfi.cs` (5 ops) | High drift risk and ~105 manual JSON marshallers if expanded to full `docs/api.md` parity. |
| **Unmitigated "Editor rewrite ×5"** | `platforms/{linux,android,windows}` use plain text widgets; `core/vault-core/src/links.rs` & `merge.rs` aren't exposed as editor primitives | Every native UI would otherwise invent its own Markdown parser, outline, wikilink resolver, and diff view. |
| **Unusable design tokens on native** | `packages/design-tokens/tokens.json` stores raw `oklch(...)` CSS strings | SwiftUI, Compose, WinUI, and GTK cannot consume raw `oklch` strings without codegen. |
| **Stale documentation after 2026-12-12 ADR flips** | `AGENTS.md`, `docs/ARCHITECTURE.md`, `packages/ffi-bindings/README.md`, `docs/adr/2026-12-12-*.md` | Contradictory repo guidance (`crates/` vs `core/`, Tauri vs native, "folders were deleted" in `ffi-bindings/README.md`). |

---

## 3. Target Layering

```text
platforms/{linux,android,ios,macos,windows,web}     Thin native UIs + OS chrome (Keychain, pickers, menus)
        │  UniFFI typed bindings (Android/Apple/Windows)
        │  Direct Rust rlib (Linux)
        │  WASM + TS adapter (Web)
        ▼
core/vault-ffi         Thin UniFFI (+ optional C ABI) export layer — zero business logic
        ▼
core/vault-client      Stateful application layer ("TDLib Client"):
                       • VaultSession (open Vault + Db + per-session lock + worker pool)
                       • Full docs/api.md command surface (shared with legacy/tauri-app)
                       • VaultEvent push stream (sync phases, external changes, conflicts, status)
                       • Auto-sync scheduler + file watcher (REL-5)
                       • Shared base/stale coordination helpers (REL-7)
        │
        ├── core/md-syntax   Pure Rust (no_std/WASM-safe): Markdown spans, outline, links, diff hunks
        ▼
core/vault-core        Pure domain engine: Git (gix + libgit2 push), sync state machine, merge,
                       FTS5 search, .quireignore, history, SQLite journal, REL-11 path containment
```

---

## 4. Phased Execution Plan

Execute phases strictly in order. **Do not start a new platform UI feature before its underlying phase is green.**

### Phase A — Core Hardening & Single Application Facade (Zero UI Churn)

**Goal:** Eliminate every leak between `vault-core`, `legacy/tauri-app`, `vault-ffi`, and `platforms/linux`.

1. **Enforce `REL-11` inside `core/vault-core/src/vault.rs`:**
   - Add a single canonical `Vault::resolve_inside(&self, rel: &str) -> Result<PathBuf>` (with a typed `PathEscape` marker handled in `core/vault-core/src/error.rs::error_code` -> `"path-escape"`).
   - Add `Vault::read_note(&self, rel: &str)`, `Vault::move_note(&self, from: &str, to: &str)`, and `Vault::create_folder(&self, rel: &str)`.
   - Call `resolve_inside` inside `read_note`, `write_note`, `write_note_checked`, `delete_note`, `move_note`, `create_folder`, and binary/image helpers.
   - Add unit tests covering `..`, absolute paths, Windows prefixes, and symlink escapes.

2. **Create `core/vault-client` (workspace member in root `Cargo.toml`):**
   - Move domain/DTO assembly out of `legacy/tauri-app/src-tauri/src/commands/` into `core/vault-client`:
     - Vault ops: `vault_probe`, `vault_make`, `vault_status`, `vault_set_sync_excluded`, `vault_sync`, `vault_sync_from`, `vault_clone`
     - Note ops: `note_list`, `note_read`, `note_write`, `note_delete`, `note_statuses`, `note_base`, `note_snapshot`, `note_move`, `folder_create`, `broken_links`, `search_notes`
     - File/image ops: `save_image`, `read_file_bytes`, `vault_path`
     - Git & history ops: `git_state` (including the 10-state `relation` ladder), `git_action`, `git_branches`, `git_branch_create`, `git_branch_switch`, `git_remotes`, `git_remote_*`, `note_history`, `vault_history`, `note_revision`, `note_restore`, `vault_restore`
   - Define one canonical owned DTO set + `ClientError { code, message }` matching `docs/api.md` field-for-field.
   - Refactor `legacy/tauri-app/src-tauri/src/commands/*` to delegate directly to `core/vault-client` (Tauri commands become 5-line thin wrappers; `agent.rs` and `ai.rs` stay desktop-only).
   - Point `platforms/linux/Cargo.toml` at `vault-client` instead of `vault-core`, removing all direct `std::fs` calls from `platforms/linux/src/main.rs`.

**Exit Gate:**
- `make check` green.
- `cargo test -p vault-core -p vault-client -p vault-ffi` green.
- Zero `std::fs::read_to_string` / `contained_path` duplication outside `core/vault-core`.

---

### Phase B — Stateful `VaultSession` + Push `VaultEvent` Stream (TDLib Core Pattern)

**Goal:** Eliminate per-call `Vault::open`, centralize threading/auto-sync/watching, and make UIs reactive.

1. **Design `VaultSession` in `core/vault-client`:**
   - `VaultSession::open(root, listener: Arc<dyn VaultEventListener>)` holds:
     - Open `Vault` (or pooled read/write handles so note reads/search never block behind an active sync, preserving `REL-9`)
     - Per-session sync mutex (replace/deprecate leaked `'static Mutex` where session-scoped; keep `vault_mutation_guard` only if multi-session same-process access remains possible)
     - Dedicated background worker thread/runtime for all disk/Git/SQLite/network work
     - Optional debounced auto-sync scheduler (`5s` after write, refocus trigger — mirroring `useVault.ts`)
     - Desktop filesystem watcher (`notify` crate, debounced, `.git`/`.tmp` filtered) emitting external change events (`REL-5`)
   - Define typed `VaultEvent` enum:
     - `StatusChanged(VaultStatus)`
     - `SyncPhase { phase: SyncPhase }` (`Idle | Committing | Fetching | Merging | Pushing`)
     - `SyncFinished(SyncResult)`
     - `SyncFailed { code: String, message: String }` (so UIs react to `"auth"` consistently)
     - `ExternalChanges { paths: Vec<String> }`
     - `ConflictsDetected(Vec<Conflict>)`
     - `NoteStale { path: String }`
   - Explicit `VaultSession::close()` for clean teardown (`REL-12`).

2. **Migrate `platforms/linux/src/main.rs` to `VaultSession`:**
   - Dispatch all calls off the GTK main thread via `VaultSession` and marshal `VaultEvent` back to the GTK main loop (`glib::MainContext`).
   - Verify sync/search never block UI rendering.

**Exit Gate:**
- Integration tests for `VaultSession`: concurrent edit + sync (`REL-9`), external file edit detection (`REL-5`), crash recovery (`REL-4`), clean open/switch/close (`REL-12`).
- `make check` and `make linux` green.

---

### Phase C — UniFFI Schema & Generated Typed Bindings (Replace Hand-Written JSON)

**Goal:** One schema generates Kotlin, Swift, and C# clients for the full `VaultSession` + `docs/api.md` surface.

1. **Wire UniFFI in `core/vault-ffi`:**
   - Export `VaultSession`, `VaultEventListener` (callback interface), `VaultEvent`, `ClientError`, and all `docs/api.md` DTOs via UniFFI (`uniffi` proc-macros or `.udl`).
   - Generate bindings into `packages/ffi-bindings/`:
     - `packages/ffi-bindings/kotlin/` (Android)
     - `packages/ffi-bindings/swift/` (shared iOS + macOS SPM package)
     - `packages/ffi-bindings/csharp/` (Windows, via `uniffi-bindgen-cs`)
   - Add a `make gen-bindings` target and a CI drift check verifying generated bindings match `core/vault-ffi`.
   - Retire hand-written JSON marshalling in `VaultFfi.kt`, `VaultFfiClient.swift`, and `VaultFfi.cs` once generated bindings pass all contract tests (keep a minimal C ABI shim only if external C embedders still require it).

2. **Keep cross-language contract tests:**
   - Port `packages/ffi-bindings/fixtures/` tests to run against the generated bindings in CI (`native-ci.yml`).

**Exit Gate:**
- `make check`, `make test-ffi`, `make android-app`, and `.github/workflows/native-ci.yml` green on Linux, Android, Apple, and Windows.

---

### Phase D — Shared `core/md-syntax` (TDLib `formattedText` Pattern for Editors)

**Goal:** Eliminate Markdown/link/outline/diff drift across native editors.

1. **Create `core/md-syntax` (pure Rust, zero `std::fs`, WASM-compatible):**
   - Extract pure link-parsing logic from `core/vault-core/src/links.rs`, pure `.quireignore` matching from `exclude.rs`, and pure line diffing from `merge.rs` (or depend on shared pure modules).
   - Implement fast incremental document analysis returning plain DTOs (exported via `vault-client` + UniFFI + WASM):
     - `parse_spans(text, encoding: Utf8 | Utf16) -> Vec<SyntaxSpan>` (headings, bold, italic, code, fenced code blocks + language, blockquotes, lists, task checkboxes, wikilinks, markdown links, images, frontmatter)
     - `extract_outline(text) -> Vec<HeadingItem>`
     - `extract_links(text) -> Vec<ParsedLink>`
     - `diff_lines(base, current) -> Vec<DiffLine>`
2. **Native editors consume `SyntaxSpan`:**
   - Each platform maps `SpanKind` -> native styling (`GtkTextTag`/`Pango`, `AnnotatedString`, `NSAttributedString`, `ITextRange`) without parsing Markdown itself.

**Exit Gate:**
- Snapshot/property tests in `core/md-syntax` verifying UTF-8 and UTF-16 offset accuracy (including emoji/CJK/CRLF).
- Same link-resolution semantics verified against `core/vault-core/tests/links_tests.rs`.

---

### Phase E — Design Token Codegen + Platform Consolidation

**Goal:** Keep UIs visually unified and maintainable without 6× duplicated UI effort.

1. **Generate native tokens from `packages/design-tokens/tokens.json`:**
   - Add `make gen-tokens` converting `oklch(...)` -> sRGB hex/RGBA and emitting:
     - `packages/design-tokens/generated/tokens.css` (web + landing + GTK CSS)
     - `packages/design-tokens/generated/Tokens.swift` (iOS + macOS)
     - `packages/design-tokens/generated/Tokens.kt` (Android Compose)
     - `packages/design-tokens/generated/Tokens.xaml` (Windows WinUI)
2. **Share one SwiftUI UI package across Apple (`packages/apple-ui`):**
   - `platforms/ios` and `platforms/macos` both import `packages/apple-ui` + `packages/ffi-bindings/swift`.
   - Keep only OS chrome in `platforms/ios` (sandbox container, mobile navigation) and `platforms/macos` (multiwindow, menus, folder picker, shortcuts, desktop-only agent panel).
3. **Ship platforms serially to parity (do NOT build 5 half-finished UIs in parallel):**
   - Recommended order:
     1. **Linux** (fastest local loop on this host) *or* **Android** (highest mobile payoff) -> drive to full `docs/NATIVE_PLAN.md` parity checklist + two-device acceptance loop (`docs/PRODUCT_REQUIREMENTS.md`).
     2. **Second flagship** (the other of Linux/Android).
     3. **Apple (`packages/apple-ui` -> iOS + macOS)** on macOS runners.
     4. **Windows (WinUI 3)**.
   - Keep `legacy/tauri-app/` intact as the parity reference until a platform passes all 4 parity gates in `docs/NATIVE_PLAN.md`.
4. **Incremental Web WASM convergence (`core/vault-wasm`):**
   - First expose `core/md-syntax` (links, outline, diff, exclusions) to `platforms/web` via `wasm-bindgen`, replacing duplicated TS logic in `platforms/web/web/src/backend/links.ts`.
   - Defer full `Vault` storage-trait abstraction until after Phases A–D stabilize.

---

### Phase F — Documentation & ADR Hygiene (Do Alongside Phase A)

Clean up stale contradictions immediately so humans and agents share one mental model:

- [ ] Add ADR `docs/adr/2026-12-13-tdlib-vault-client-architecture.md` recording `vault-client`, `VaultSession` + `VaultEvent`, UniFFI, `md-syntax`, and shared `packages/apple-ui`.
- [ ] Mark superseded status clearly on `docs/adr/2026-12-12-native-per-platform.md` and `docs/adr/2026-12-12-same-ui-per-platform-shells.md`.
- [ ] Update `packages/ffi-bindings/README.md` (currently claims native app folders were deleted).
- [ ] Reconcile `docs/ARCHITECTURE.md` (`crates/` -> `core/`, add `vault-client` & `md-syntax` layers) and `AGENTS.md` (reflect `core/` + `platforms/` + `legacy/tauri-app/` accurately).

---

## 5. Non-Negotiable Constraints for Every PR

1. **Canonical verification:** Run `make check` before finishing any PR (plus `make linux` / `make android-app` when touching those platforms).
2. **Reliability invariants (`docs/PRODUCT_REQUIREMENTS.md`):**
   - `REL-1`/`REL-2`: Atomic write-then-rename; never lose acknowledged writes.
   - `REL-4`: Sync crash convergence (`core/vault-core/tests/kill_tests.rs` stays green and extended for any sync changes).
   - `REL-7`: Guarded writes with `base` -> `stale` error, never silent clobber.
   - `REL-9`: One mutating sync per vault at a time; note editing/search never blocked by fetch.
   - `REL-11`: Path containment enforced in `vault-core`, tested against traversal.
3. **Contract discipline (`docs/api.md`):** Never rename DTO fields or error codes (`auth | vault | path-escape | invalid-input | io | internal | stale`) without updating `docs/api.md` and tests in the same commit.
4. **Engine purity:** `core/vault-core`, `core/vault-client`, and `core/md-syntax` never import UI/Tauri/OS-windowing crates. Credentials are never persisted or logged.
5. **Android 16 KB page alignment:** Never remove `-Wl,-z,max-page-size=16384` in `.cargo/config.toml`.
