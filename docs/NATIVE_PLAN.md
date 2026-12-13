# Native per-platform plan

**Status:** Adopted 2026-12-12, **re-amended same day to the VetCare
architecture** (see `docs/adr/2026-12-12-shared-rust-core-native-ui.md`,
which supersedes both earlier same-day ADRs): **shared Rust core +
fully native UI per platform**. `core/` owns all domain logic,
`server/` is the Axum static host, `platforms/<os>/` are six thin native
apps. The sections below are the original record; where they conflict
with the VetCare ADR/table, the ADR wins.

## Decision (summary)

| Question | Decision |
| --- | --- |
| Native approach | **Fully native UI per platform.** SwiftUI (iOS, macOS), Jetpack Compose (Android), WinUI 3 (Windows), GTK 4 (Linux), React/PWA (web). Only the engine is shared. |
| Folder layout | **`apps/ + packages/ + crates/`** monorepo (the target sketched in `docs/ARCHITECTURE.md` since Phase 1). |
| Migration style | **Big-bang folder restructure first**, then per-platform code. The legacy `legacy/tauri-app/` Tauri shell is the parity reference and is deleted only when a platform reaches parity (see *Parity*). |

Non-negotiables carry over unchanged: `core/vault-core` stays UI-free and
testable headlessly; Markdown files on disk are the source of truth; SQLite is
a rebuildable index; the reliability guarantees in
`docs/PRODUCT_REQUIREMENTS.md` (REL-1…REL-12) gate every platform; DTO/error
shapes in `docs/api.md` are the parity contract for the new FFI surface.

## Target folder structure

```
md/
├── apps/
│   ├── web/                 ← React 19 + Vite PWA on Cloudflare Workers
│   │   ├── web/             ←   entry, public/ (manifest, service worker)
│   │   ├── src/             ←   browser backend (OPFS vault, commands)
│   │   └── worker/          ←   Cloudflare Worker (see docs/WEB.md)
│   ├── android/             ← Kotlin + Jetpack Compose (Gradle)
│   │   └── app/src/main/java/com/clickca/md/
│   ├── ios/                 ← SwiftUI (Xcode project; needs a macOS host)
│   ├── macos/               ← SwiftUI, multiwindow (shares Apple FFI client)
│   ├── windows/             ← C# + WinUI 3 (.NET 8, Windows App SDK)
│   ├── linux/               ← C + GTK 4 (libadwaita styling, meson build)
│   └── landing/             ← Astro site (moves from landing/)
├── packages/
│   ├── design-tokens/       ← shared colors/radius/type (from src/theme.css)
│   └── ffi-bindings/        ← generated UniFFI bindings, per platform
├── crates/
│   ├── vault-core/          ← shared Rust engine (unchanged boundary)
│   └── vault-ffi/           ← NEW: FFI facade over vault-core (UniFFI-ready)
├── docs/                    ← adr/, api.md, ARCHITECTURE.md, this plan
└── legacy/tauri-app/                  ← LEGACY Tauri shell (parity reference, deleted
                               per platform once parity lands; see Sequence)
```

## Shared layers

1. **`core/vault-core`** — engine, unchanged: vault lifecycle, git backends
   (gix + libgit2 push), sync state machine, merge, search index, exclusions,
   history. Every current guarantee (crash convergence, `kill_tests.rs`, …)
   is inherited by all platforms for free.
2. **`core/vault-ffi`** — the *only* new shared code. A thin facade that
   mirrors the `docs/api.md` command surface with plain owned DTOs and the
   same typed error codes (`auth | vault | path-escape | invalid-input | io |
   internal | stale`), generated into platform bindings with UniFFI:
   Kotlin/JNI for Android, Swift + XCFramework for iOS/macOS, and a C ABI
   (`cdylib`) P/Invoked from C# on Windows. Linux is the exception: the GTK
   app may link `vault-core` directly, or consume the same C ABI — either
   way it crosses no second engine.
3. **`packages/design-tokens`** — the monochrome + blue-accent token set
   extracted from `legacy/tauri-app/src/theme.css`, so every native UI matches without
   forking the design system (the rule `landing/` already follows).
4. **Web is the exception that proves the rule:** browsers cannot load the
   Rust engine, so `platforms/web` keeps today's TypeScript OPFS backend
   (`legacy/tauri-app/web/src/backend/`) behind the same command shapes. Compiling
   `vault-core` to WASM is a later, optional convergence — not required for
   web parity.

Threading rule (carried from the Tauri layer): FFI calls that touch disk,
Git, or SQLite are blocking; every native UI must invoke them off the main
thread (the `commands::blocking` pool pattern in today's shell).

## Per-platform summary

| Platform | Stack | Consumes engine via | Sandbox / storage | Distribution |
| --- | --- | --- | --- | --- |
| Web | React + Vite PWA, Cloudflare Worker | TS OPFS backend (same DTOs) | OPFS `/vaults/<name>` | `make deploy-web` |
| Android | Kotlin + Jetpack Compose | UniFFI Kotlin bindings (JNI) | App-specific sandbox dir (no raw paths — same rule as today) | Signed arm64 APK/AAB |
| iOS | SwiftUI | UniFFI Swift + XCFramework | App sandbox container | TestFlight / App Store (needs macOS + Apple Developer account) |
| macOS | SwiftUI (windows, menus, shortcuts) | Same XCFramework as iOS | User-chosen folder or sandbox | Universal `.dmg` (unsigned until signing decision) |
| Windows | C# + WinUI 3 | P/Invoke `vault_ffi.dll` (C ABI) | User-chosen folder | NSIS/MSI (unsigned until signing decision) |
| Linux | C + GTK 4 | Direct `vault-core` link or C ABI | User-chosen folder | deb/rpm/AppImage + pacman repo (unchanged channels) |

Platform-only surfaces follow today's rules: the coding-agent panel and
inline-AI subprocess features are **desktop-only** (Windows/Linux/macOS) —
they spawn the user's own CLIs and cannot exist on mobile/web. Credential
storage is per platform (Keychain, Android Keystore, Windows Credential
Manager, libsecret on Linux) behind the existing `credentials?` parameter;
credentials are never persisted by the engine.

## Parity definition (per platform)

An app counts as *done* — and its legacy counterpart deletable — when all of:

1. Every `docs/api.md` command group works through `vault-ffi` (or the web
   backend): vault lifecycle/clone, notes CRUD + guarded writes (`stale`),
   search, broken links, files/images, git state/actions/branches/remotes,
   history browse/restore.
2. Editor + preview render/edit Markdown with the same semantics as today's
   CodeMirror stack (this is the largest per-platform rewrite cost and is
   **not** shared code).
3. The two-device acceptance loop in `docs/PRODUCT_REQUIREMENTS.md` passes
   against a desktop-Git middle device, with fault injection at save/sync.
4. That platform's gate is green (the `make check` equivalents in CI):
   formatting, lint, tests for that app, plus `cargo test -p vault-core
   -p vault-ffi` (REL-4 crash suite included).

## Sequence

1. **Phase 0 — this plan + structure (done in this change):** this document,
   the ADR, `core/vault-ffi` v0 (create/open/list/read/write/delete/
   search/sync/clone over `vault-core`, with `path-escape` + `stale` typed
   errors and tests), per-platform scaffold folders under `apps/`, and
   `packages/design-tokens`.
2. **Phase 1 — big-bang folder move:** `landing/` → `platforms/landing`,
   `legacy/tauri-app/web` + `legacy/tauri-app/worker` → `platforms/web`, React UI → `platforms/web/src`
   (web is its only remaining consumer), `src-tauri` → kept as the legacy
   reference under `legacy/tauri-app/` until Phase 3 deletes it. Makefile, pnpm
   workspace, and CI paths updated in the same PR; `make check` must stay
   green throughout.
3. **Phase 2 — `vault-ffi` UniFFI wiring:** generate Kotlin/Swift bindings
   into `packages/ffi-bindings/`, C ABI export for Windows/Linux, CI jobs
   per platform (GitHub-hosted macOS/Windows runners; Android on Linux).
4. **Phase 3 — per-platform apps, in order:** web (reference parity) →
   Android → iOS → Windows → Linux → macOS. Each lands as a vertical slice
   (vault list → note list/read/write → sync) before polish (search,
   history, git panel, images).
5. **Phase 4 — legacy deletion:** when Windows, Linux, macOS, and Android
   all meet the parity definition, delete `legacy/tauri-app/src-tauri` and the Tauri
   build legs in `release.yml`; iOS follows its own signing track.

## Risks and open questions

- **Editor rewrite ×5.** CodeMirror (web) has no native equivalent; each
  platform needs its own Markdown editing surface. Budget accordingly —
  this, not the FFI, is the long pole.
- **iOS/macOS builds need a Mac.** No iOS/macOS artifact can be compiled on
  the current Linux host or in the `md-ci` container; those legs need
  `macos-latest` GitHub runners and an Apple Developer account for device
  installs/TestFlight.
- **Windows/macOS remain unsigned** until a signing decision is made
  (existing policy in `AGENTS.md`); native shells do not change that.
- **FFI async surface:** sync/clone are long blocking calls. The FFI v0 API
  is synchronous by design (callers offload to a worker thread); a streaming
  progress callback for sync is a Phase 2 decision, mirroring Tauri's
  `Channel` used by agent commands today.
- **`make check` scope during transition:** until Phase 1 lands, canonical
  gates still run against `legacy/tauri-app/`; scaffolds under `apps/` are
  intentionally outside the gates (they are targets, not yet buildable on
  every host) and join `make check` per platform as they land.

## Transitional state (today)

`legacy/tauri-app/` remains canonical and shippable (legacy Tauri shell + shared
React UI). Phase 1 has landed: `platforms/landing/` (from `landing/`) and
`platforms/web/` (from `legacy/tauri-app/web` + `legacy/tauri-app/worker`) are the canonical homes.
Phase 2 landed as a hand-written JSON C ABI (`core/vault-ffi/src/cabi.rs`,
header in `packages/ffi-bindings/c/`) plus a JNI bridge for Android —
generated UniFFI bindings remain a future replacement for those two
hand-written surfaces, not a blocker. Phase 3 vertical slices exist for
every platform: built + launch-verified here for Linux/Android/Web;
written and built by `.github/workflows/native-ci.yml` for
Windows/iOS/macOS (no such toolchains on a Linux host). `make
release-local` assembles the local release bundle; `native-release.yml`
is the gated publishing twin.

## Status by phase

| Phase | State |
| --- | --- |
| 0 — plan + structure + `vault-ffi` v0 | ✅ done |
| 1 — big-bang folder move (`core/`, `platforms/`, `server/`) | ✅ done |
| 2 — FFI surfaces | ✅ superseded by TDLib Phase C below |
| 3 — per-platform apps | 🔶 slices: web ✅ · linux ✅ flagship · android ✅ · windows 🔶 CI · ios/macos 🔶 CI |
| 4 — legacy Tauri deletion | ⬜ gated on per-platform parity (TDLib Phase E order) |
| TDLib A — REL-11 in core + `vault-client` consolidation | ✅ done |
| TDLib B — `VaultSession` + events/watcher/auto-sync + sync jobs (`sync_start`/`poll_job`/`cancel_job`) | ✅ done (Linux on worker thread) |
| TDLib C — UniFFI typed bindings (Kotlin/Swift) | ✅ done (C# via JSON shim until bindgen-cs in CI) |
| TDLib D — `core/md-syntax` | ✅ done (spans/outline/links/diff, UTF-8+16 tests) |
| TDLib E — tokens codegen + `packages/apple-ui` + `core/vault-wasm` (md-syntax on web) | ✅ done (Linux flagship; Apple CI-verified; web WASM wiring pending storage trait) |
| Release six platforms (`alpha.12`) | ✅ web · linux · android · windows · macos artifacts + iOS **Simulator** zip (device/TestFlight awaits signing) |
| TDLib F — docs/ADR hygiene | ✅ done (this table + ADR 2026-12-13) |
