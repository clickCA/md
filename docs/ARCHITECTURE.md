# Architecture & Package Boundaries

**Status:** Authoritative. TDLib-style layering adopted 2026-12-13
(`docs/adr/2026-12-13-tdlib-vault-client-architecture.md`); app split
amended 2026-12-14 (`docs/adr/2026-12-14-tauri-desktop-native-android.md`):
one Rust application core, Tauri desktop + web hosts over the shared
`@md/ui` package, native Android. Folder placement is governed by
`docs/adr/2026-12-14-repository-layout.md`.

## Repository layout

```
md/
├── apps/                        ← only shipping hosts
│   ├── desktop/                 ← Tauri 2 host (entry + src-tauri shell)
│   ├── web/                     ← browser/PWA host (OPFS backend + Worker)
│   ├── android/                 ← Kotlin/Compose over UniFFI VaultSession
│   │   └── generated/           ← UniFFI bindings + Tokens.kt (make generate)
│   └── landing/                 ← Astro site
├── packages/
│   └── ui/                      ← @md/ui: shared React app + browser tests
├── core/                        ← all domain logic (Rust, zero UI/Tauri)
│   ├── vault-core/              ←   engine: vault lifecycle, git sync/merge,
│   │                                search index, exclusions, history, journal
│   ├── vault-client/            ←   application layer ("TDLib client"):
│   │                                ops + DTOs + VaultSession
│   ├── vault-ffi/               ←   UniFFI exports for Android (Kotlin bindings)
│   ├── md-syntax/               ←   pure Markdown spans/outline/links/diff
│   └── vault-wasm/              ←   md-syntax for the browser (planned)
├── contracts/
│   └── tokens.json              ← canonical design tokens (generated to CSS/Kotlin)
├── tools/
│   └── md-codegen/              ← Rust generators (make generate)
└── docs/                        ← adr/, api.md, NATIVE_PLAN.md, WEB.md
```

## Layers and dependency direction

```
packages/ui (@md/ui — shared React UI)
  ├── apps/desktop (Tauri host → vault-client directly)
  └── apps/web (PWA host → OPFS backend)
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
`core/vault-client` ops — the same surface the web host shims in
TypeScript and Android consumes via UniFFI. The React UI lives in
`packages/ui` (`@md/ui`) and is mounted verbatim by the desktop and web
hosts.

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

### Android shell behavior — historical (deleted Tauri app, `packages/ui` lineage)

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

### Android shell behavior — Expo RN app (`apps/mobile`, #141)

The RN replacements for the historical rules above; the WebView-era
behaviour they preserve is specified in the historical section:

- **Root layout:** `app/_layout.tsx` nests `GestureHandlerRootView` →
  `SafeAreaProvider` → `ThemeProvider` → `OverlayStackProvider` → the
  expo-router `Stack`. Edge-to-edge is the platform default at
  targetSdk 36 (see the `app.config.ts` comment); screens that mount
  at the top consume `useSafeAreaInsets()` themselves (the shell
  header and drawer content do).
- **System back:** `src/shell/OverlayStackProvider.tsx` owns one
  `BackHandler` listener and a stack (`src/shell/overlayStack.ts`)
  that overlays register with via `useBackClose(open, close)` — the
  RN replacement for the history-entry trick. Back pops the topmost
  overlay (drawer, sheets, dialogs) and only falls through to the
  router default — pop the route, or leave the app at `/` — when
  nothing is open. New overlays must call `useBackClose`.
- **Mobile drawer:** `src/shell/ShellDrawer.tsx`
  (`react-native-gesture-handler` + Reanimated, all motion on the UI
  thread) keeps the historical gesture contract: 1:1 panel drag
  rubber-banded past both edges, release snaps by velocity then
  position, left-28px edge pull reveals a closed drawer, vertical
  scrolling inside the panel stays native (`failOffsetY`). Spring
  parameters live in `src/shell/drawerMath.ts`, ported from
  `@md/shared`'s `spring.ts` family (open ~2% overshoot, close
  near-critical); a light `expo-haptics` impact fires when a settle
  spring finishes (`src/shell/haptics.ts`). The drawer registers
  itself with the overlay stack while open and stays mounted
  off-screen (removed from the accessibility tree) while closed.
  Drawer content at `/` is a placeholder until the file tree (#144).
- **Theme:** `src/theme/ThemeProvider.tsx` publishes the resolved
  system scheme (`useColorScheme`, null-safe via `resolveScheme`),
  the generated-token theme (`src/theme/theme.ts` over
  `tokens.generated.ts` from #127) as NativeWind `--color-*`
  variables painted on the provider's root view before children
  mount — no light flash on a dark-mode launch — plus the matching
  status-bar icon style. Screens read it with `useTheme()`.
- **Dev screens stay reachable:** `/engine-spike` (vault-ffi bridge,
  #126) and `/shell-spike` (shell feel, #129) are linked from the
  shell and its drawer; they are scaffolding, not product UI.

## Build, quality gates, and CI

| Concern        | Command (repo root)         | Notes                                           |
| -------------- | --------------------------- | ----------------------------------------------- |
| Frontend dev   | `make dev`                  | Vite (apps/desktop)                             |
| Typecheck      | `make typecheck`            | `tsc --noEmit`                                  |
| Lint / format  | `make lint` / `make format` | oxlint + Prettier (JS); clippy + rustfmt (Rust) |
| Frontend tests | `make test-js`              | Vitest in Chromium (Playwright)                 |
| Rust tests     | `make test-rust`            | workspace tests incl. crash-recovery suite      |
| Build          | `make build`                | `vite build` + `cargo build`                    |
| Bundle budget  | `make bundle-check`         | size-limit: entry + total JS after a build      |
| Supply chain   | `make supply-chain`         | `cargo deny check` (needs cargo-deny)           |
| Everything     | `make check`                | all except supply-chain, plus landing + budget  |

CI runs the same gates on `ubuntu-latest` (`.github/workflows/ci.yml`; its
Rust job apt-installs the Tauri/WebKitGTK dev libraries `md-desktop`
needs), plus Android build gates in `.github/workflows/android-ci.yml`.
The former `md-ci` builder image was removed — see
`docs/adr/2026-12-13-remove-ci-builder-image.md`.

## Decision records

Architecture decisions live in `docs/adr/` (Git stack, sync model, and the in-process
sync-flow validation). Unresolved assumptions become spikes with written outcomes —
never silent folklore.
