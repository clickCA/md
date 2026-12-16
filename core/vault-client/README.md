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

Desktop consumes ops/session in-process; Android via UniFFI
(`apps/android/generated/kotlin-bindings/`). Rename DTO fields/codes only in
lockstep with `docs/api.md`.
