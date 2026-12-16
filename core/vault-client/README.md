# core/vault-client — application layer ("TDLib client")

Assembles `vault-core` into the full `docs/api.md` surface that every
shell consumes. This is where application assembly belongs — never in
shells (`src-tauri` commands and `vault-ffi` are thin delegates here).

| Path | What |
| --- | --- |
| `src/ops.rs` | Stateless ops: vault lifecycle/clone, notes, search, git state/actions/branches/remotes, history, files/images |
| `src/dto.rs` | Canonical wire DTOs (camelCase serde) — the contract |
| `src/session.rs` | `VaultSession`: events, filesystem watcher, auto-sync, sync jobs (`sync_start`/`poll_job`/`cancel_job`) |
| `src/lib.rs` | Exports + `ClientError` classification |

This crate is binding-free: no foreign-function derives or scaffolding
live here. Desktop (Tauri) consumes ops/session in-process; the Expo
mobile app goes through `core/vault-ffi` via its local Expo module
(`apps/mobile/modules/vault-ffi/`) — the JSON dispatcher
(`vault_invoke` / `JsonVaultSession`) and typed md-syntax exports over
these same ops/session methods, with generated Kotlin bindings in
`apps/mobile/generated/kotlin-bindings/`. The agent/AI commands are
the exception: they live in the Tauri shell only and never enter this
crate or the dispatcher. Rename DTO fields/codes only
in lockstep with `docs/api.md`.
