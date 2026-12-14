# apps/desktop/src-tauri — Tauri desktop shell (Rust)

Thin native shell for Windows/macOS/Linux. Every command delegates to
`apps/core/vault-client` ops — **no domain logic, no filesystem/Git access
in this folder** (path containment REL-11 lives in `vault-core`).

| Path | What |
| --- | --- |
| `src/lib.rs` | App entry: plugins (opener/dialog/clipboard/updater/process), logging, command registry |
| `src/main.rs` | Binary entry (`md_desktop_lib::run()`) |
| `src/commands/` | One file per `docs/api.md` group: `vault`, `notes`, `git`, `fsx` (files/images), `agent` (spawns user CLIs — desktop-only), `ai` (inline AI via same CLIs), shared `mod.rs` (`blocking` pool, child-process helpers) |
| `src/error.rs` | Structured `AppError` payloads (FND-13 codes) |
| `capabilities/` | Tauri permissions for the main window |
| `tauri.conf.json` | Bundle config: devUrl :1420, updater endpoints/pubkey, icons |

Run: `make desktop` (dev) · `make desktop-build` (bundle).
Linux build deps: WebKitGTK 4.1 + GTK 3 dev libraries (see `docs/RUNNING.md` §0).
This crate is the `md-desktop` Cargo workspace member.
