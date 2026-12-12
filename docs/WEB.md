# Web build (browser PWA on Cloudflare Workers)

The same React UI as the desktop app, running in a browser with the Tauri
boundary swapped for a browser backend. Notes stay plain Markdown files in the
browser's Origin Private File System (OPFS); the Cloudflare Worker only serves
the PWA. See `docs/adr/2026-12-08-web-pwa-on-workers.md` for the decision.

## Layout

| Path                        | Purpose                                               |
| --------------------------- | ----------------------------------------------------- |
| `legacy/tauri-app/vite.web.config.ts` | web Vite config (`root: web/`, aliases Tauri modules) |
| `platforms/web/web/index.html`     | web entry                                             |
| `platforms/web/web/src/main.tsx`   | mounts the shared `src/App.tsx`                       |
| `platforms/web/web/src/tauri/`     | shims for `@tauri-apps/api/core` + plugins            |
| `platforms/web/web/src/backend/`   | browser vault: OPFS filesystem, registry, commands    |
| `platforms/web/worker/index.ts`    | Worker serving the built assets + `/api/health`       |
| `legacy/tauri-app/wrangler.toml`      | Worker deployment (assets binding, SPA fallback)      |
| `platforms/web/web/public/`        | manifest, service worker, icons                       |

## Commands

| Command           | Purpose                                            |
| ----------------- | -------------------------------------------------- |
| `make dev-web`    | Vite dev server for the web build                  |
| `make build-web`  | production PWA bundle in `platforms/web/dist-web`         |
| `make test-web`   | backend unit tests (Vitest, node)                  |
| `make web-smoke` | boot the built PWA in Chromium, create a vault end to end |
| `make deploy-web` | build + `wrangler deploy` (needs `wrangler login`) |

## How the boundary swap works

The UI calls `invoke("command", args)` from `@tauri-apps/api/core`. The web Vite
config aliases that module to `web/src/tauri/core.ts`, whose `invoke` dispatches
to handlers registered by `web/src/backend/commands.ts`. No UI call site
changes. The same alias trick covers the opener/dialog/clipboard/updater/process
plugins.

`isWeb` in `src/lib/platform.ts` (true only under `--mode web`) makes the app
use the sandboxed vault manager instead of the native folder picker.

## What works / what degrades

Works: vault create/open/list, note CRUD/move, folders, snapshot, full-scan
search, broken-link report, image save, file bytes, remote URL management,
selective-sync setting, PWA install/offline shell.

Degrades with a typed error (or empty result): git sync/history/restore,
clone, branch operations, agent runs and inline AI (they execute local CLIs).
The browser vault is local to one browser profile; use the native app for git
sync until the browser git layer lands.

## Storage

- Notes: OPFS, plain files under `/vaults/<name>`.
- Registry/settings/remotes: `localStorage` keys prefixed `md.web.`
- Shell cache: service worker `md-web-v1`.

## Deployment

```sh
wrangler login          # once
make deploy-web         # builds platforms/web/dist-web and deploys md-web
```

`pnpm --filter md-app deploy:web:check` does a wrangler dry run without
publishing.
