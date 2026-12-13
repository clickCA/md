# TDLib-style architecture: vault-client, VaultSession, UniFFI, md-syntax

**Date:** 2026-12-13 · **Status:** Accepted · **Plan:** `docs/TDLIB_ARCHITECTURE_PLAN.md`

Supersedes the shell-only readings of the 2026-12-12 ADRs; the
shared-core + native-UI decision itself stands.

## Decision (summary)

1. **All application assembly lives in `core/vault-client`** — the full
   `docs/api.md` surface (vault lifecycle incl. clone slug/status,
   notes, git + relation ladder, history, files) as stateless ops over
   `core/vault-core`. Legacy Tauri commands are thin delegates;
   `agent`/`ai` stay desktop-only in the legacy shell. REL-11 path
   containment is enforced inside `vault-core` (`resolve_inside` +
   typed `PathEscape`), classified once by `vault_core::error::error_code`.
2. **`VaultSession`** (in vault-client) is the long-lived handle:
   held vault for status/sync, per-call handles for notes/search so
   editing never blocks behind sync (REL-9), poll-based external-change
   watcher (REL-5), debounced auto-sync tick, typed `VaultEvent`
   stream (pull + Rust listener; foreign shells pull).
3. **UniFFI typed bindings** (0.33) are the foreign schema: DTO records,
   `VaultClientError` enum, `VaultSession` Object — generated Kotlin +
   Swift committed under `packages/ffi-bindings/` (`make gen-bindings`,
   CI drift check). The JSON C ABI remains only as the Windows
   P/Invoke shim until `uniffi-bindgen-cs` runs in CI.
4. **`core/md-syntax`** provides shared Markdown primitives (spans with
   UTF-8+UTF-16 offsets, outline, links, line diff) so native editors
   don't re-implement parsing; link resolution stays in vault-core.
5. **Design tokens** are generated (`make gen-tokens`): oklch →
   sRGB CSS/GTK/Swift/Kotlin/XAML, committed outputs, drift-checked by
   regeneration in review.
6. **Platforms ship serially**: Linux is the flagship (session +
   worker thread + md-syntax outline + tokens), Android second
   (generated session client), Apple via one shared `packages/apple-ui`
   SwiftUI package, Windows last. Legacy Tauri stays as parity
   reference until a platform passes the parity gates.

## Consequences

- One error classifier, one DTO set, one session implementation —
  drift between shells is a compile error, not a runtime surprise.
- Foreign clients fail closed on protocol/shape mismatch (protocol
  version in every envelope; strict generated decoders).
- `make check` + per-platform gates remain the merge bar; REL-1..12
  and `docs/api.md` are unchanged.
