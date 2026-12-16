# Web — browser/PWA host for `@md/ui`

The same React UI as desktop, running in a browser with the Tauri boundary
swapped for TypeScript. Built by `vite.config.ts` (`--mode web`, port 1421)
into `dist-web/`. See `docs/RUNNING.md` §1 (boundary swap, storage, degrades).

| Path           | What                                                                                                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html`   | Web entry (loads `src/main.tsx`)                                                                                                                                                       |
| `src/main.tsx` | Installs the browser backend, then mounts `@md/ui`                                                                                                                                     |
| `src/backend/` | OPFS vault: filesystem, registry/vault manager, command handlers behind the same `invoke()` DTOs (git sync/history/agent degrade with typed errors — use desktop/Android for real git) |
| `src/tauri/`   | Shims aliased over `@tauri-apps/api/*` + plugins (core invoke, dialog, opener, clipboard, updater, process)                                                                            |
| `public/`      | PWA manifest, service worker (`sw.js`), icons — also reused as the desktop `publicDir`                                                                                                 |
| `worker/`      | Cloudflare Worker serving `dist-web/`; config in `wrangler.toml`                                                                                                                       |
| `e2e/`         | Chromium smoke test (`make web-smoke`)                                                                                                                                                 |

Run: `make dev` → http://localhost:1421 · `make build-web` · `make deploy-web`.

`e2e/web-smoke.mjs` boots the built PWA in Chromium and creates a vault
end-to-end against the OPFS backend (`make web-smoke`, builds `dist-web/`
first). It is the post-build sanity gate for the web bundle, not part of
`make check`'s unit suites.

`worker/` is a static host only: it serves the built `dist-web/` assets
plus `/api/health`, with SPA fallback (config: `wrangler.toml`); sync
never happens there. Deploy: `make deploy-web` (needs `wrangler login` once).
