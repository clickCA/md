# Web — PWA (React + Vite on Cloudflare Workers)

Home of the web app under the native per-platform plan
(`docs/NATIVE_PLAN.md`). Moved here from `legacy/tauri-app/web/` + `legacy/tauri-app/worker/`
in the Phase 1 big-bang restructure; the shared React UI still lives in
`legacy/tauri-app/src` until the native apps reach parity (web is its reference
consumer). Build/deploy details: `docs/WEB.md`.

| | |
| --- | --- |
| Entry / public | `web/index.html`, `web/public/` (manifest, service worker) |
| Browser backend | `web/src/` (OPFS vault, Tauri-boundary shims in `web/src/tauri/`) |
| Worker | `worker/index.ts` (serves `dist-web/` + `/api/health`), config in `legacy/tauri-app/wrangler.toml` |
| Engine access | TypeScript OPFS backend behind the `docs/api.md` DTOs — browsers cannot load `vault-core`; WASM convergence is optional/later |
| Build | `make build-web` → `platforms/web/dist-web` |
| Deploy | `make deploy-web` (needs `wrangler login` once) |
| Tests | `make test-web` (backend unit tests) · `make web-smoke` (Chromium e2e) |
