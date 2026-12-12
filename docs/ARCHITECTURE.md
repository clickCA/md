# Architecture & Package Boundaries

**Status:** Authoritative for Phase 1 (FND-09). The layout below reflects the repository
as it exists; the plan's `apps/` + `packages/` sketch is a target, not a mandate — modules
stay together until there is a real reuse or dependency-boundary benefit.

## Repository layout

```
md/                          ← repo root: Cargo workspace + pnpm workspace
├── crates/
│   └── vault-core/          ← Rust domain core (engine)
│       ├── src/vault.rs     ←   vault lifecycle, note ops, materialization
│       ├── src/gix_backend.rs ←  Git transport (gix + libgit2 push), behind GitBackend
│       ├── src/sync.rs      ←   sync state machine (fetch/merge/commit/push)
│       ├── src/merge.rs     ←   line-level three-way merge (imara-diff)
│       ├── src/exclude.rs   ←   `.quireignore` app-view path exclusions
│       ├── src/history.rs   ←   git-log history browse + additive restore
│       └── src/db.rs        ←   SQLite journal + conflict records (rebuildable index)
├── legacy/tauri-app/                  ← Tauri 2 + web application (shared React UI)
│   ├── src/                 ← React UI (presentation + hooks)
│   │   ├── components/quire/   markdown editor, viewer, panels
│   │   ├── hooks/useVault.ts   application state over the command surface
│   │   └── lib/                pure helpers (ipc, vault model)
│   ├── src-tauri/           ← Tauri shell (adapter layer)
│   │   ├── src/commands/    ←   THE UI ⇄ Rust boundary (see docs/api.md)
│   │   │   └── agent.rs     ←   coding-agent CLI integration (subprocess)
│   │   └── src/error.rs     ←   structured AppError → { code, message }
│   ├── web/                 ← browser build: Tauri-boundary shims + OPFS vault backend
│   └── worker/              ← Cloudflare Worker serving the web PWA (see docs/WEB.md)
└── docs/                    ← adr/, api.md, this file
```

## Native per-platform programme (target)

Adopted 2026-12-12, re-amended same day to the VetCare architecture
(ADRs in `docs/adr/2026-12-12-*.md`, plan in `docs/NATIVE_PLAN.md`):
**shared Rust core + fully native UI per platform**. `core/vault-core`
owns all domain logic (zero UI/Tauri), `core/vault-ffi` is the C ABI/JNI
facade, `server/` is the Axum static web host (sync stays git),
`platforms/{web,android,ios,windows,linux,macos}` are thin native apps,
and `platforms/landing` + `packages/{design-tokens,ffi-bindings}` complete
the layout. The legacy Tauri shell (`legacy/tauri-app/`) remains the parity
reference until the native apps reach parity. Pipelines:
`.github/workflows/native-ci.yml` (build gates),
`native-release.yml` (gated tag releases), `release.yml` (legacy
bundles), local twin `scripts/release-local.sh` (`make release-local`).

## Layers and dependency direction

```
React UI (legacy/tauri-app/src)          TypeScript, no fs/git access
      │  invoke("cmd", args)   only via the documented command surface
      ▼
Tauri commands (legacy/tauri-app/src-tauri/src/commands)   adapter: DTO ⇄ domain, AppError, tracing
      │  vault-core public API
      ▼
vault-core (crates/)           Rust engine: knows nothing about Tauri
      │
      ├── gix + git2/libgit2    Git transports (in-process — never a git subprocess)
      ├── rusqlite              journal, conflicts, metadata (rebuildable index)
      └── imara-diff            merge
```

**Rules (enforced by review, documented here per FND-09):**

1. `vault-core` must not depend on Tauri, React, or anything UI — it is buildable and
   testable headlessly (`cargo test -p vault-core`), which keeps mobile ports possible.
2. The UI never touches the filesystem or Git directly; every effect crosses
   `commands/` (Tauri dialog/opener/clipboard-manager/updater/process plugins are the
   only exceptions). The agent feature (`commands/agent.rs`) is the single deliberate
   exception: it spawns the user's own coding-agent CLI as an external subprocess (see
   `docs/adr/2026-11-06-coding-agent-panel.md`).
3. Every command, DTO field, and error code is part of the UI contract — documented in
   `docs/api.md`; rename in lockstep or not at all.
4. Markdown files on disk are the source of truth; SQLite (`db.rs`) is a rebuildable
   index/journal, never a second copy of note contents.
5. Frontend shared helpers (`src/lib/*`) stay pure TypeScript — no Tauri `invoke` calls
   except `lib/ipc.ts`-style adapters and components that own their data loading.

### Android shell behavior (legacy/tauri-app/src)

- **Edge-to-edge:** `MainActivity` calls `enableEdgeToEdge()` and the web page uses
  `viewport-fit=cover`, so the app draws behind the Android status bar; every
  surface that mounts at the screen top (app shell in `App.tsx`, drawer, command
  palette, image viewer’s header/footer, welcome screen) compensates with
  `env(safe-area-inset-top)` / `-bottom` (0 on desktop). New chrome must do the same —
  don’t rely on a global body padding, the shell is `h-dvh` + `overflow-hidden`.
- **System back gesture:** the React app has no router; Tauri’s generated
  `WryActivity` routes back presses to webview history. Overlays (drawer, palette,
  diffs, dialogs, image viewer) each hold one history entry while open via
  `hooks/useBackClose.ts`, so back closes the topmost overlay instead of leaving the
  app. Any new full-screen overlay should call it.
- **Mobile drawer gestures + motion:** `MobileDrawer.tsx` owns both. Opening and
  closing are damped-spring slides (`lib/spring.ts`, closed-form oscillator;
  ~2% overshoot on open, near-critical close) with the drawer mounted only while
  it is visible — a closing drawer animates out, then its content unmounts. A
  pull on the panel body drags it 1:1 with the finger (rubber-banded past both
  edges) and snaps by release velocity, then position; a pull started within the
  left 28px screen edge reveals a closed drawer live. Vertical scroll inside the
  drawer stays native (`touch-action: pan-y`) — the panel only grabs clearly
  horizontal pulls, and the edge pull hands back to the page unless it proves
  horizontal intent, so neither breaks scrolling or taps. `Workspace.tsx` just
  feeds `open` / `onOpenChange`; the gesture details live in the component.
- **Overscroll:** `html`/`body` set `overscroll-behavior: none` — the system's
  pull-to-refresh / edge stretch would fight the drawer's edge pull on the locked
  shell. Inner scrollers (editor, panels, dialogs) keep native behavior.
- **Desktop-only surfaces:** the AI agent side panel (`AgentPanel.tsx`) is
  `lg:flex` — its header toggle is hidden below `lg` (the Android AI entry points
  are the AI-note / AI-ask / folder-summary modals via the command palette), and
  so is the outline inspector toggle. Don't render a toggle for a surface that
  can't appear.

## Build, quality gates, and CI

| Concern          | Command (repo root)         | Notes                                         |
| ---------------- | --------------------------- | --------------------------------------------- |
| Frontend dev     | `make dev`                  | Vite + Tauri (md-app)                          |
| Typecheck        | `make typecheck`            | `tsc --noEmit`                                |
| Lint / format    | `make lint` / `make format` | oxlint + Prettier (JS); clippy + rustfmt (Rust) |
| Frontend tests   | `make test-js`              | Vitest in Chromium (Playwright)                |
| Rust tests       | `make test-rust`            | workspace tests incl. crash-recovery suite     |
| Build            | `make build`                | `vite build` + `cargo build`                   |
| Bundle budget    | `make bundle-check`         | size-limit: entry + total JS after a build    |
| Supply chain     | `make supply-chain`         | `cargo deny check` (needs cargo-deny)          |
| Everything       | `make check`                | all except supply-chain, plus landing + budget |

CI runs the same gates on `ubuntu-latest` (`.github/workflows/ci.yml`). Tauri's Linux
system prerequisites (GTK/WebKit) are needed to compile `legacy/tauri-app/src-tauri` locally on
Debian/Ubuntu; CI provides them via the `ghcr.io/clickca/md-ci` builder image
(`docker/ci/Dockerfile`) — the Rust job runs inside it instead of installing them
per run (`make docker-ci` builds it locally; see docs/adr/2026-11-06-ci-builder-image.md).

## Decision records

Architecture decisions live in `docs/adr/` (Git stack, sync model, and the in-process
sync-flow validation). Unresolved assumptions become spikes with written outcomes —
never silent folklore.
