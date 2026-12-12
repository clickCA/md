# legacy/ — parity reference, not the target architecture

`tauri-app/` is the original Tauri 2 + React app (package name `md-app`).
It is **kept only as the feature-parity reference** for the native apps in
`platforms/` (see `docs/NATIVE_PLAN.md`): every command/UI behavior there
is the spec the native shells must match. It still builds and ships via
`release.yml` until parity lands, then this folder is deleted.

Day-to-day work happens in `core/`, `platforms/`, and `server/` — not here.
Paths in Make/CI still reference this folder by its real location
(`legacy/tauri-app/…`); the pnpm package name remains `md-app`, so
`pnpm --filter md-app …` commands are unchanged.
