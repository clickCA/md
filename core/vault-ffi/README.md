# core/vault-ffi — JSON dispatcher for mobile shells

The mobile surface is the JSON dispatcher in `src/dispatch.rs`:
`vault_invoke(command, args_json)` plus `JsonVaultSession`
(`invoke`/`open`/`create`/`root`/`poll_events_json`/`sync_start`/
`poll_job`/`cancel_job`), routing only to `vault_client::ops` /
`VaultSession` and returning the `vault-client` DTOs' `Serialize`
shapes — the same `docs/api.md` contract Tauri returns. It exposes the
full mobile command set (36 commands; see the JSON-dispatcher section
of `docs/api.md` for the list and argument shapes). The desktop-only
agent/AI commands (`agent_detect`, `agent_run`, `agent_stop`,
`ai_text`, `ai_ask`, `ai_stop`) are never exported here. The Expo
mobile app consumes this surface through its local Expo module
(`apps/mobile/modules/vault-ffi/`). Beside the dispatcher,
`src/uniffi_api.rs` carries the typed md-syntax exports
(`md_parse_spans`, `md_extract_outline`, `md_extract_links`,
`md_diff_lines`).

Every function is synchronous and blocking (disk/Git/SQLite work);
native callers must invoke off the main thread. All foreign bindings
live in this crate: `vault-client` is binding-free plain Rust.

| Path | What |
| --- | --- |
| `src/lib.rs` | `VaultClientError` (one variant per `docs/api.md` code) plus `VaultCredentials`, the `sync_start` parameter type |
| `src/dispatch.rs` | JSON dispatcher over the same `docs/api.md` shapes Tauri returns |
| `src/uniffi_api.rs` | Typed md-syntax exports |
| `src/bin/` | `uniffi-bindgen` binary used by the `make generate` target |

Output lands in `apps/mobile/generated/kotlin-bindings/` (`make generate`,
CI drift-checks) as `uniffi.vault_ffi`, incl. `VaultClientException` and
`JsonVaultSession`.
