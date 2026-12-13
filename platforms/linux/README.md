# Linux — Rust + GTK 4 (libadwaita styling), direct core import

Native Linux app per `docs/NATIVE_PLAN.md` (VetCare architecture): thin
GTK 4 shell (`src/main.rs`, gtk4-rs) importing `core/vault-core`
*directly as a Rust crate — zero FFI*. All domain logic (vault, git sync,
search, guarded writes) lives in `core/`; this app owns widgets only.

| | |
| --- | --- |
| Build | `make linux` (detached Cargo project; needs libgtk-4-dev) |
| Run | `make linux-run` |
| Storage | User-chosen vault folder; SQLite index inside the vault |
| Status | ✅ built + launch-smoke-verified on the dev host |
