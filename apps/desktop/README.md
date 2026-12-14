# Desktop + Web — Tauri app and PWA (React + Vite)

Home of the desktop app and the web build
(`docs/adr/2026-12-14-tauri-desktop-native-android.md`). One React UI
(`src/`), two shells:

|                | Desktop (Tauri)                                                                         |
| -------------- | --------------------------------------------------------------------------------------- |
| Shell          | `src-tauri/` — thin commands delegating to `apps/core/vault-client` ops (`docs/api.md`) |
| Frontend entry | `index.html` + `vite.config.ts` (port 1420)                                             |
| Run / build    | `make desktop` · `make desktop-build`                                                   |

|                 | Web PWA                                                                                 |
| --------------- | --------------------------------------------------------------------------------------- |
| Entry / public  | `web/index.html`, `web/public/` (manifest, service worker)                              |
| Browser backend | `web/src/` (OPFS vault; `@tauri-apps/*` modules shimmed to `invoke()` handlers)         |
| Worker          | `worker/index.ts` (serves `dist-web/` + `/api/health`), config in `wrangler.toml`       |
| Run / build     | `make dev` → http://localhost:1421 · `make build-web` → `dist-web/` · `make deploy-web` |
| Tests           | `make test-web` (backend unit tests) · `make web-smoke` (Chromium e2e)                  |

Details: `docs/WEB.md` (web), `docs/RUNNING.md` §1–2 (both).
