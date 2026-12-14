# Architecture & Package Boundaries

**Status:** Authoritative. TDLib-style layering adopted 2026-12-13
(`docs/adr/2026-12-13-tdlib-vault-client-architecture.md`); app split
amended 2026-12-14 (`docs/adr/2026-12-14-tauri-desktop-native-android.md`):
one Rust application core, Tauri desktop + web (shared React UI),
native Android.

## Repository layout

```
md/
├── core/                        ← all domain logic (Rust, zero UI/Tauri)
│   ├── vault-core/              ←   engine: vault lifecycle, git sync/merge,
│   │   │                            search index, exclusions, history, journal
│   │   ├── src/vault.rs         ←     note ops incl. REL-11 resolve_inside
│   │   ├── src/sync.rs          ←     sync state machine (fetch/merge/commit/push)
│   │   ├── src/error.rs         ←     THE error classifier (error_code)
│   │   └── src/db.rs            ←     SQLite journal + conflicts (rebuildable)
│   ├── vault-client/            ←   application layer ("TDLib client")
│   │   ├── src/ops.rs           ←     full docs/api.md surface (stateless ops)
│   │   ├── src/dto.rs           ←     canonical wire DTOs (camelCase serde)
│   │   └── src/session.rs       ←     VaultSession: events, watcher, auto-sync
│   ├── vault-ffi/               ←   UniFFI exports for Android (Kotlin bindings)
│   └── md-syntax/               ←   pure Markdown spans/outline/links/diff
├── apps/                        ← md-desktop / md-android (future repo split)
│   ├── desktop/                 ←   Tauri 2 desktop (src-tauri) + same React UI
│   │                              in web/PWA mode (+ OPFS backend + Worker)
│   ├── android/                 ←   Kotlin/Compose over UniFFI VaultSession
│   └── landing/                 ←   Astro site
├── generated/                   ← generated outputs: design-tokens/ (CSS+Kotlin), kotlin-bindings/
└── docs/                        ← adr/, api.md, NATIVE_PLAN.md, WEB.md
```

## Layers and dependency direction

```
apps/desktop (Tauri shell → vault-client directly; web mode → OPFS backend)
apps/android (Compose)
      │  UniFFI generated Kotlin bindings (Android only)
      ▼
core/vault-ffi            thin export layer: UniFFI, zero logic
      │
      ▼
core/vault-client         application assembly: VaultSession + ops + DTOs + ClientError
      │  search/notes/git/history ops, auto-sync, watcher, events
      ├── core/md-syntax    pure Markdown primitives (spans/outline/links/diff)
      ▼
core/vault-core           domain engine: git, merge, FTS5, journal, REL-11 containment
      ├── gix + git2/libgit2  transports (in-process, never a git subprocess)
      ├── rusqlite            journal/conflicts/index (rebuildable)
      └── imara-diff          merge + line diffs
```

Desktop is Tauri again (2026-12-14, superseding the alpha.13 deletion):
`apps/desktop/src-tauri` commands are thin delegates over
`core/vault-client` ops — the same surface the web mode shims in
TypeScript and Android consumes via UniFFI. The React UI lives in
`apps/desktop/src` and is shared by desktop and web verbatim.

**Rules (enforced by review, documented here per FND-09):**

1. `vault-core` must not depend on Tauri, React, or anything UI — it is buildable and
   testable headlessly (`cargo test -p vault-core`), which keeps mobile ports possible.
2. No shell touches the filesystem or Git directly; every effect crosses
   `vault-client` (stateless ops or `VaultSession`) — path containment is
   enforced inside `vault-core` (REL-11), never re-implemented per shell.
   The legacy agent feature (`commands/agent.rs`) is the single deliberate
   exception: it spawns the user's own coding-agent CLI as an external
   subprocess (see `docs/adr/2026-11-06-coding-agent-panel.md`).
3. Every command, DTO field, and error code is part of the UI contract — documented in
   `docs/api.md`; rename in lockstep or not at all.
4. Markdown files on disk are the source of truth; SQLite (`db.rs`) is a rebuildable
   index/journal, never a second copy of note contents.
5. Frontend shared helpers (`src/lib/*`) stay pure TypeScript — no Tauri `invoke` calls
   except `lib/ipc.ts`-style adapters and components that own their data loading.

### Android shell behavior — historical (deleted Tauri app, `apps/desktop/src` lineage)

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
| Frontend dev     | `make dev`                  | Vite (apps/desktop)                           |
| Typecheck        | `make typecheck`            | `tsc --noEmit`                                |
| Lint / format    | `make lint` / `make format` | oxlint + Prettier (JS); clippy + rustfmt (Rust) |
| Frontend tests   | `make test-js`              | Vitest in Chromium (Playwright)                |
| Rust tests       | `make test-rust`            | workspace tests incl. crash-recovery suite     |
| Build            | `make build`                | `vite build` + `cargo build`                   |
| Bundle budget    | `make bundle-check`         | size-limit: entry + total JS after a build    |
| Supply chain     | `make supply-chain`         | `cargo deny check` (needs cargo-deny)          |
| Everything       | `make check`                | all except supply-chain, plus landing + budget |

CI runs the same gates on `ubuntu-latest` (`.github/workflows/ci.yml`; its
Rust job apt-installs the Tauri/WebKitGTK dev libraries `md-desktop`
needs), plus Android build gates in `.github/workflows/android-ci.yml`.
The former `md-ci` builder image was removed — see
`docs/adr/2026-12-13-remove-ci-builder-image.md`.

## Decision records

Architecture decisions live in `docs/adr/` (Git stack, sync model, and the in-process
sync-flow validation). Unresolved assumptions become spikes with written outcomes —
never silent folklore.
