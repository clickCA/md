# Same UI for all platforms (native shells, shared React UI)

> Archived 2026-12-16: superseded — see docs/adr/README.md index.

**Date:** 2026-12-12 · **Status:** Superseded same day by
`2026-12-13-tdlib-vault-client-architecture.md` (the same-UI experiment was
reversed in favor of shared-core + native UI) · **Plan:** `docs/NATIVE_PLAN.md`

## Context

The per-platform programme first chose fully native UIs (SwiftUI, Compose,
WinUI 3, GTK 4). The resulting slices were rushed, low-quality, and could
never match the polished shared React UI in `legacy/tauri-app/src` (editor, preview,
search, panels, AI surfaces) — re-implementing all of it five times is the
expensive path for a worse product.

## Decision

- **One UI everywhere:** `legacy/tauri-app/src` (React) is the only interface;
  `legacy/tauri-app/src-tauri` (Tauri 2 commands over `core/vault-core`) is the
  only shell. Each platform is a native binary built from that same code:
  Windows/macOS/Linux desktop, Android, iOS (pending signing), and the
  web/PWA build (`platforms/web`, TS backend behind the same command surface).
- `apps/<platform>/` folders hold only bundling config
  (`tauri.conf.json` layered via `--config`) and build instructions —
  no platform-only UI code. Per-platform adaptation stays inside the
  shared UI (`src/lib/platform.ts`, safe-area/back/drawer behavior), as it
  already did for Android/web.
- The throwaway native UI slices (GTK C app, Compose app, SwiftUI/WinUI
  stubs, Swift package) are deleted. `core/vault-ffi` (C ABI + JNI over
  `vault-core`) is retained as an embedder library and contract-tested,
  but the app shells use the Tauri command layer.
- Folder layout from the earlier ADR stands: `apps/ + packages/ + crates/`
  (landing and web already moved; desktop/Android/iOS shells remain
  generated inside `legacy/tauri-app/src-tauri/gen/` by Tauri tooling).

## Consequences

- Feature parity across platforms is automatic — a UI change ships
  everywhere at once; platform work reduces to bundling, signing, and
  store/release plumbing.
- Pipelines: `release.yml` remains the single tag-triggered release
  (desktop + Android legs, plus a gated iOS leg);
  `.github/workflows/native-ci.yml` is the per-platform build gate;
  `scripts/release-local.sh` is the local twin.
- WebView-engine differences (WebKitGTK on Linux, WKWebView on Apple,
  WebView2 on Windows) remain the known variance — handled in the shared
  UI/CSS, not forked per platform.
