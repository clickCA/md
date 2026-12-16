# Repository layout: apps, packages, core, contracts, tools

**Date:** 2026-12-14 · **Status:** Accepted (amends the layout bullet in
`2026-12-14-tauri-desktop-native-android.md`; supersedes the same-day move of
`core/` and generated outputs under `apps/`)

## Context

The app split settled the shells, but three later moves in two days placed the
shared Rust engine and generated files under `apps/`, then deleted the landing
page's old top-level locations. The result matched no written rule: `apps/`
contained a non-app Rust workspace, and `apps/generated/` mixed the
hand-edited token source with machine output. The token palette also existed
twice—hand-copied in CSS and JSON—with only a README asking contributors to
keep them synchronized.

## Decision

- **`apps/` holds only things that ship:** `desktop` (Tauri host), `web`
  (browser/PWA host), `android`, and `landing`.
- **`packages/ui` is `@md/ui`**, a real workspace package because the same
  React UI has two hosts. Shared JS lint/format/TypeScript config lives at
  the repo root; no extra task runner is introduced.
- **`packages/shared` is `@md/shared`**, the DOM-free IPC contract package,
  because it gained a second consumer when the IPC seam became an explicitly
  injected transport each host registers (desktop Tauri, web shim, and the
  future mobile module adapter) instead of a Vite module swap.
- **`core/` is the shared Rust engine** and the future `md-core` extraction
  point. Its crate boundaries and dependency direction are unchanged.
- **`contracts/` holds hand-maintained, platform-neutral non-code sources**,
  starting with `tokens.json`. The Rust `tools/md-codegen` crate generates
  Kotlin and CSS from it, so the palette has one source.
- **`tools/` holds build-time tooling that does not ship:** `md-codegen` and
  the local release assembler. `make` remains the only cross-language entry
  point.
- **Generated outputs live beside their sole consumer** and carry an
  `@@generated` header: Android bindings/tokens under
  `apps/android/generated/`, UI token CSS at
  `packages/ui/src/tokens.generated.css`. `make generate-check` gates drift.
- A new top-level folder requires an ADR. `packages/`, `server/`,
  `api-types/`, and task-runner overlays are added only when a second
  consumer or implementation makes them real.

## Consequences

- Moving between the UI, hosts, engine, contracts and tools follows folder
  names rather than historical accidents.
- The previous JavaScript token generator and shell binding script are gone;
  generation is covered by the Rust fmt/clippy/test gates.
- `theme.css` now contains only Tailwind mappings and theme primitives. The
  landing page continues to import it, so it inherits the generated palette.
