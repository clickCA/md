# Web — PWA (React + Vite on Cloudflare Workers)

Home of the web app under the native per-platform plan
(`docs/NATIVE_PLAN.md`). Contains the React UI (`src/`, moved here when
the legacy Tauri shell was deleted in alpha.13), the browser backend
(`web/src/`, OPFS vault + Tauri-boundary shims), and the Worker.
Build/deploy details: `docs/WEB.md`.

|                 |                                                                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Entry / public  | `web/index.html`, `web/public/` (manifest, service worker)                                                                    |
| Browser backend | `web/src/` (OPFS vault, Tauri-boundary shims in `web/src/tauri/`)                                                             |
| Worker          | `worker/index.ts` (serves `dist-web/` + `/api/health`), config in `wrangler.toml`                                             |
| Engine access   | TypeScript OPFS backend behind the `docs/api.md` DTOs — browsers cannot load `vault-core`; WASM convergence is optional/later |
| Build           | `make build-web` → `platforms/web/dist-web`                                                                                   |
| Deploy          | `make deploy-web` (needs `wrangler login` once)                                                                               |
| Tests           | `make test-web` (backend unit tests) · `make web-smoke` (Chromium e2e)                                                        |
