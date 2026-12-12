# ADR: web build keeps the browser as the vault; the Worker only serves the PWA

Date: 2026-12-08
Status: accepted
Scope: `legacy/tauri-app/web/`, `legacy/tauri-app/worker/`, `legacy/tauri-app/vite.web.config.ts`, `legacy/tauri-app/wrangler.toml`, `Makefile`

## Context

md ships as a Tauri app whose engine (`vault-core`) is Rust over a real
filesystem with native git. We want a browser version ("webbase") plus a
Cloudflare Worker deployment, borrowing the approach of the Inkstone notebook
(React PWA + Hono Worker + D1/R2).

The engine cannot run in a browser unchanged (`std::fs`, libgit2/gix). Three
paths were considered:

- **A. Server-side vault**: notes in D1/R2, a TypeScript API, the React client
  talking to it. Most of Inkstone applies, but md grows a second engine and
  stops being local-first.
- **B. Browser-side vault**: notes in the browser filesystem, git from the
  browser later, Worker only serves assets.
- **C. Rust-in-Worker/WASM**: keep one engine, but requires a virtual FS and a
  wasm git transport — the hardest path.

## Decision

**B.** Notes live as plain Markdown files in OPFS under `/vaults/<name>`; the
browser registry, remotes and settings live in `localStorage` under `md.web.*`.
The Worker serves the built PWA (`ASSETS` binding, SPA fallback) and owns
`/api/*` for a future sync/health surface. No server database, accounts or
auth are introduced.

The Tauri boundary is swapped, not forked: Vite aliases `@tauri-apps/api/core`
and the plugin modules to `legacy/tauri-app/web/src/tauri/` shims, whose `invoke`
dispatches to `legacy/tauri-app/web/src/backend/commands.ts`. The UI source is shared
unchanged (one `isWeb` check in `platform.ts` selects the vault-manager flow).

## Consequences

- The web vault is per-browser-profile; git sync/history/restore, cloning,
  branches, agent runs and inline AI degrade with typed errors until a browser
  git layer exists. The native app remains the full product.
- No Cloudflare data services (D1/R2/KV/DO) and no auth are needed, so the
  deployment stays a static PWA plus a tiny Worker.
- `make test` includes the web backend tests; `make build` includes the web
  bundle, so the deployment cannot rot.
