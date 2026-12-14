# apps/desktop/web — browser (PWA) entry + backend

The same React UI as desktop, running in a browser with the Tauri
boundary swapped for TypeScript. Built by `vite.web.config.ts`
(`--mode web`, port 1421) into `../dist-web/`. See `docs/WEB.md`.

| Path           | What                                                                                                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html`   | Web entry (loads `src/main.tsx` below, registers the service worker in prod)                                                                                                           |
| `src/main.tsx` | Installs the browser backend, then mounts `../../src/App`                                                                                                                              |
| `src/backend/` | OPFS vault: filesystem, registry/vault manager, command handlers behind the same `invoke()` DTOs (git sync/history/agent degrade with typed errors — use desktop/Android for real git) |
| `src/tauri/`   | Shims aliased over `@tauri-apps/api/*` + plugins (core invoke, dialog, opener, clipboard, updater, process)                                                                            |
| `public/`      | PWA manifest, service worker (`sw.js`), icons — also reused as the desktop `publicDir`                                                                                                 |

Run: `make dev` → http://localhost:1421.
