# Shared Rust core + fully native UI per platform (VetCare architecture)

> Archived 2026-12-16: superseded by docs/adr/2026-12-14-tauri-desktop-native-android.md — see docs/adr/README.md index.

**Date:** 2026-12-12 · **Status:** Accepted (supersedes
`2026-12-12-same-ui-per-platform-shells.md`) · **Plan:** `docs/NATIVE_PLAN.md`

## Context

Re-implementing the domain rules (sync state machine, merge/conflict
invariants, search index, exclusions, history, SQLite journal) per
platform guarantees drift and data bugs. The repo already started the
right split: `vault-core` owns all of it, UI-free. The same-UI (Tauri
WebView) alternative was tried and reversed the same day: the product
decision is VetCare-style — one Rust core, thin native UI per OS.

## Decision

- **`core/` (Rust) owns 100% of domain logic** — vault lifecycle, git
  sync/merge, search, exclusions, history, SQLite persistence. Zero UI.
  - `core/vault-core` — engine (moved from `crates/`).
  - `core/vault-ffi` — C ABI + JNI facade (UniFFI-generated bindings are
    the planned replacement for the hand-written surface).
  - `core/vault-wasm` — planned wasm-bindgen binding for web; blocked on
    a storage-trait refactor of vault-core (web uses its TS OPFS backend
    behind the same DTOs until then).
- **`server/` (Rust)** — single Axum binary for static web hosting +
  `/api/health`. It is *not* a sync backend: md syncs via git remotes
  client-side, and a proprietary cloud sync is a product non-goal.
- **`platforms/<os>/`** — six thin native apps (web, android, ios,
  windows, linux, macos) per the table in `docs/NATIVE_PLAN.md`, each
  calling core directly or through generated bindings, each with its
  platform-native storage sandbox.
- Legacy Tauri shell (`legacy/tauri-app/`) remains the parity reference for the
  desktop/Android UI feature set until the native apps reach parity;
  it is not part of the target architecture.

## Consequences

- One implementation of every reliability guarantee (REL-1…12) serves all
  platforms; per-platform work is UI chrome + bindings + store plumbing.
- Linux binds core by direct crate import (zero FFI); Android/iOS/macOS/
  Windows bind via `vault-ffi` (JNI today, UniFFI next).
- Pipelines: `native-ci.yml` (per-platform build gates), `native-release.yml`
  (gated tag releases), `scripts/release-local.sh` (local twin),
  `release.yml` (legacy Tauri bundles until parity).
