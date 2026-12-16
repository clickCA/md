# packages/ui/src — the shared React UI

One UI for desktop (Tauri) and web (PWA). It talks to Rust only through
`invoke()` from `@tauri-apps/api/core` — on desktop that reaches
`apps/desktop/src-tauri` commands, in web mode the Vite alias swaps it for
the TypeScript OPFS backend in `apps/web/src/`. **No UI call-site changes
between modes.**

| Path                                | What                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| `mount.tsx`                         | Shared host entry helper used by desktop and web                                                  |
| `App.tsx`, `theme.css`, `index.css` | App shell + design system                                                                         |
| `components/quire/`                 | Vault/workspace/editor surfaces (largest folder)                                                  |
| `components/ui/`                    | Small reusable primitives                                                                         |
| `components/dialogs/`               | Modal dialogs                                                                                     |
| `lib/`                              | Pure TS helpers — must not call `invoke` directly (adapters live in components/ipc-style modules) |
| `hooks/`                            | React hooks (incl. back-gesture overlay handling)                                                 |
| `test/`                             | Vitest browser-test setup + fixtures (tests live next to components as `*.test.tsx`)              |

Rules: `docs/api.md` is the command contract — rename commands/DTOs in
lockstep. Mode detection: `lib/platform.ts` (`isWeb` = `--mode web`).
