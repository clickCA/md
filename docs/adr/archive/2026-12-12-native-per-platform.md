# Native application per platform (apps/ + packages/ + crates/)

> Archived 2026-12-16: superseded — see docs/adr/README.md index.

**Date:** 2026-12-12 · **Status:** Superseded by `2026-12-13-tdlib-vault-client-architecture.md` (layout decision stands; execution details there) · **Plan:** `docs/NATIVE_PLAN.md`

## Context

`md` ships today as one Tauri 2 + React codebase (`legacy/tauri-app/`) producing
Windows/macOS/Linux/Android binaries, plus a web/PWA build, all over the
shared Rust engine in `core/vault-core`. iOS is still pending. The product
decision is to give every platform a **fully native UI** instead of a
WebView shell.

## Decision

- One native app per platform under `apps/{web,android,ios,windows,linux,macos,landing}`:
  React/PWA (web), Kotlin + Jetpack Compose (Android), SwiftUI (iOS, macOS),
  C# + WinUI 3 (Windows), C + GTK 4 (Linux).
- Shared code shrinks to three things: `core/vault-core` (engine,
  unchanged), `core/vault-ffi` (new UniFFI facade mirroring the
  `docs/api.md` contract and its typed error codes), and
  `packages/design-tokens` (extracted from `legacy/tauri-app/src/theme.css`).
- Folder restructure is big-bang; the legacy Tauri shell remains as the
  parity reference until each platform meets the parity definition in
  `docs/NATIVE_PLAN.md`, then is deleted.
- Web keeps its TypeScript OPFS backend behind the same DTOs (browsers
  cannot load the Rust engine; WASM convergence is optional and later).

## Consequences

- The Markdown editor/preview is re-implemented per platform — the largest
  cost, with no shared UI code. Feature parity is gated per platform
  (command-surface checklist + the two-device acceptance loop in
  `docs/PRODUCT_REQUIREMENTS.md`), not by folder existence.
- iOS/macOS artifacts require macOS runners and an Apple Developer account;
  Windows/macOS stay unsigned until a separate signing decision.
- Agent/inline-AI subprocess features remain desktop-only, as today.
- `docs/api.md` remains the contract of record: `vault-ffi` DTOs must match
  it field-for-field, in this repo, in the same commit as any change.
