# Architecture & Package Boundaries

**Status:** Authoritative. TDLib-style layering adopted 2026-12-13
(`docs/adr/2026-12-13-tdlib-vault-client-architecture.md`); the app split
was amended 2026-12-14 (`docs/adr/2026-12-14-tauri-desktop-native-android.md`,
desktop half stands) and again 2026-12-15
(`docs/adr/2026-12-15-expo-mobile-tauri-desktop.md`, Android half): one
Rust application core, Tauri desktop + web PWA hosts mounting `@md/ui`
over `@md/shared`, and the Expo React Native mobile app
(`apps/mobile/`) over the `vault-ffi` JSON dispatcher. Folder placement
is governed by `docs/adr/2026-12-14-repository-layout.md` as amended by
`docs/adr/2026-12-16-root-consolidation.md`.

## Repository layout

```
md/
├── apps/                        ← only shipping hosts
│   ├── desktop/                 ← Tauri 2 host (entry + src-tauri shell)
│   ├── web/                     ← browser/PWA host (OPFS backend + Worker)
│   ├── mobile/                  ← Expo / React Native host (CNG: no committed android/ or ios/)
│   │   ├── app/                 ← expo-router routes
│   │   ├── src/                 ← shell, theme, vault manager, JS adapters
│   │   ├── modules/vault-ffi/   ← local Expo module over vault-ffi
│   │   ├── generated/           ← UniFFI Kotlin + Swift bindings (make generate)
│   │   └── __tests__/           ← jest-expo tests
│   └── landing/                 ← Astro site
├── packages/
│   ├── ui/                      ← @md/ui: shared React app (desktop/web) + browser tests
│   └── shared/                  ← @md/shared: DOM-free IPC contract + shared hooks
├── core/                        ← all domain logic (Rust, zero UI/Tauri)
│   ├── vault-core/              ←   engine: vault lifecycle, git sync/merge,
│   │                                search index, exclusions, history, journal
│   ├── vault-client/            ←   application layer ("TDLib client"):
│   │                                ops + DTOs + VaultSession
│   ├── vault-ffi/               ←   JSON dispatcher (vault_invoke) + typed md-syntax exports
│   ├── md-syntax/               ←   pure Markdown spans/outline/links/diff
│   └── vault-wasm/              ←   md-syntax for the browser (wasm-bindgen JSON surface)
├── tools/                       ← non-shipping tooling, sources, budgets
│   ├── contracts/
│   │   └── tokens.json          ← canonical design tokens (generated to CSS + RN tokens)
│   ├── bench/
│   │   └── budget.txt           ← nightly perf budget (`make bench-check`)
│   └── md-codegen/              ← Rust generators (make generate)
└── docs/                        ← adr/ (index + archive/), api.md, guides (see docs/README.md)
```

## Layers and dependency direction

```
packages/ui (@md/ui — shared React UI, desktop/web) + packages/shared (@md/shared — DOM-free IPC contract + hooks)
  ├── apps/desktop (Tauri host → vault-client directly)
  └── apps/web (PWA host → OPFS backend)
apps/mobile (Expo / React Native)
      │  local Expo module (apps/mobile/modules/vault-ffi)
      ▼
core/vault-ffi            JSON dispatcher (vault_invoke / JsonVaultSession): routing only, zero logic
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
`core/vault-client` ops — the same surface the web host shims in
TypeScript and the mobile host reaches through the `vault-ffi` JSON
dispatcher via its local Expo module. The React UI lives in
`packages/ui` (`@md/ui`) and is mounted verbatim by the desktop and web
hosts; `@md/shared` holds the DOM-free contract and hooks both sides
register their transport into. Mobile has its own React Native UI in
`apps/mobile` — `@md/ui` carries no React Native code.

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
5. Frontend shared helpers stay pure TypeScript — no direct Tauri
   `invoke` calls; the typed contract lives in `@md/shared` (`packages/shared`)
   behind an injected transport each host registers, and components that own
   their data loading call that shared `invoke`. The DOM-free vault state
   (`useVault`, `useNoteAutosave`, diff/spring/`cn`, DTOs and the vault model)
   lives there too; host-specific capabilities the hooks need (app
   visibility, file-manager reveal, device-local storage) sit behind the
   `Host` registration (`registerHost`) each shell provides — the browser
   implementation lives in `@md/ui` (`lib/browserHost.ts`, registered from
   `mount.tsx`). What remains in `@md/ui/src/lib` is DOM-coupled by
   construction (e.g. typography CSS custom properties).

### Android shell behavior — Expo (`apps/mobile`, current)

- **Edge-to-edge + safe areas:** SDK 58 Android is edge-to-edge by
  default (see `apps/mobile/app.config.ts`); the root layout mounts
  `SafeAreaProvider` and every surface compensates with
  `useSafeAreaInsets` — never a global padding assumption.
- **System back:** a single `BackHandler` in `OverlayStackProvider`
  drains an overlay stack (`src/shell/overlayStack.ts`). Every
  modal/sheet/drawer registers while open via `useRegisterOverlay`;
  back pops the topmost overlay and leaves the app only when nothing
  is open — the RN replacement for the historical `useBackClose`
  history-entry trick below.
- **Drawer:** `src/shell/AppDrawer.tsx` (gesture-handler + Reanimated,
  parameters in `drawerMath.ts` ported from `@md/shared`'s
  `spring.ts`): ~2% overshoot open, near-critical close, 1:1 drag with
  rubber-banding past both edges, snap by release velocity then
  position, left 28px edge pull, vertical scrolling inside the panel
  stays native, haptic tick on settle. Drawer content is the file
  tree's future home (#144).
- **Theme:** `ThemeProvider` resolves `useColorScheme` synchronously
  on first render — NativeWind CSS variables from the generated tokens
  plus the root background land in the same frame (no flash), and the
  status-bar icon style follows the resolved scheme.

### Android shell behavior — historical spec (deleted Tauri app, `packages/ui` lineage)

Retained as the historical spec for how the app should behave on a
phone: the Expo shell above follows it through ported equivalents
(overlay-stack back handling, the gesture drawer, safe-area
compensation), and the web PWA on phones follows it directly through
the `@md/ui` components below. New phone surfaces on either host
should keep this intent.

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
  closing are damped-spring slides (`@md/shared`'s `spring.ts`, closed-form oscillator;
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

| Concern        | Command (repo root)         | Notes                                           |
| -------------- | --------------------------- | ----------------------------------------------- |
| Frontend dev   | `make dev`                  | Vite (apps/desktop)                             |
| Typecheck      | `make typecheck`            | `tsc --noEmit`                                  |
| Lint / format  | `make lint` / `make format` | oxlint + Prettier (JS); clippy + rustfmt (Rust) |
| Frontend tests | `make test-js`              | Vitest in Chromium (Playwright)                 |
| Mobile tests   | `make test-mobile`          | jest-expo (React Native component tests)        |
| Rust tests     | `make test-rust`            | workspace tests incl. crash-recovery suite      |
| Build          | `make build`                | `vite build` + `cargo build`                    |
| Bundle budget  | `make bundle-check`         | size-limit: entry + total JS after a build      |
| Supply chain   | `make supply-chain`         | `cargo deny check` (needs cargo-deny)           |
| Everything     | `make check`                | all except supply-chain, plus landing + budget  |

CI runs the same gates on `ubuntu-latest` (`.github/workflows/ci.yml`; its
Rust job apt-installs the Tauri/WebKitGTK dev libraries `md-desktop`
needs). Mobile gates live in `.github/workflows/mobile-ci.yml`:
`vault-ffi` test/clippy/fmt, the Kotlin binding drift check
(`make generate`), and the Expo Android APK build (`make mobile-app`);
`ci.yml` additionally runs the jest-expo smoke test (`make test-mobile`).
The former `md-ci` builder image was removed — see
`docs/adr/2026-12-13-remove-ci-builder-image.md`.

## Decision records

Architecture decisions live in `docs/adr/` (Git stack, sync model, and the in-process
sync-flow validation). Unresolved assumptions become spikes with written outcomes —
never silent folklore.
