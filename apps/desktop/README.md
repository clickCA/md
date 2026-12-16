# Desktop — Tauri host for `@md/ui`

The Windows/macOS/Linux app (`docs/adr/2026-12-14-tauri-desktop-native-android.md`).

| Path                            | What                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------- |
| `src/main.tsx`                  | Thin entry: mounts `@md/ui`                                                   |
| `index.html` + `vite.config.ts` | Desktop frontend build (port 1420)                                            |
| `src-tauri/`                    | Thin Rust shell; commands delegate to `core/vault-client` ops (`docs/api.md`) |

The shared React UI lives in `packages/ui`; the browser host lives in
`apps/web`. Run: `make desktop` · `make desktop-build`.

### `src-tauri/` — Tauri shell (Rust)

Thin native shell: every command delegates to `core/vault-client` ops —
**no domain logic, no filesystem/Git access here** (path containment
REL-11 lives in `vault-core`). Linux build deps: WebKitGTK 4.1 + GTK 3
dev libraries (see `docs/RUNNING.md` §0). Crate: `md-desktop`.

| Path                        | What                                                                                                                                                                                                                 |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src-tauri/src/lib.rs`      | App entry: plugins (opener/dialog/clipboard/updater/process), logging, command registry                                                                                                                              |
| `src-tauri/src/main.rs`     | Binary entry (`md_desktop_lib::run()`)                                                                                                                                                                               |
| `src-tauri/src/commands/`   | One file per `docs/api.md` group: `vault`, `notes`, `git`, `fsx` (files/images), `agent` (spawns user CLIs — desktop-only), `ai` (inline AI via same CLIs), shared `mod.rs` (`blocking` pool, child-process helpers) |
| `src-tauri/src/error.rs`    | Structured `AppError` payloads (FND-13 codes)                                                                                                                                                                        |
| `src-tauri/capabilities/`   | Tauri permissions for the main window                                                                                                                                                                                |
| `src-tauri/tauri.conf.json` | Bundle config: devUrl :1420, updater endpoints/pubkey, icons                                                                                                                                                         |
