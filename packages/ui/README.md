# @md/ui — shared React UI package

The React application mounted by the Tauri desktop host (`apps/desktop`) and
the browser/PWA host (`apps/web`).

- Root export: the `App` component.
- `@md/ui/mount`: mounts the app and applies persisted typography.
- Browser tests live beside components and run in Chromium (`make test-js`).

The UI reaches the platform only through `@tauri-apps/*` imports. Desktop
resolves the real packages; web aliases them to its TypeScript backend.

## Layout (`src/`)

One UI for desktop (Tauri) and web (PWA) — **no UI call-site changes
between modes**. Rules: `docs/api.md` is the command contract (rename
commands/DTOs in lockstep); mode detection is `lib/platform.ts`
(`isWeb` = `--mode web`).

| Path                                    | What                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `src/mount.tsx`                         | Shared host entry helper used by desktop and web                                                  |
| `src/App.tsx`, `theme.css`, `index.css` | App shell + design system                                                                         |
| `src/components/quire/`                 | Vault/workspace/editor surfaces (largest folder)                                                  |
| `src/components/ui/`                    | Small reusable primitives                                                                         |
| `src/components/dialogs/`               | Modal dialogs                                                                                     |
| `src/lib/`                              | Pure TS helpers — must not call `invoke` directly (adapters live in components/ipc-style modules) |
| `src/hooks/`                            | React hooks (incl. back-gesture overlay handling)                                                 |
| `src/test/`                             | Vitest browser-test setup + fixtures (tests live next to components as `*.test.tsx`)              |
