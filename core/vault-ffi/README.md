# core/vault-ffi — UniFFI facade for Android

Synchronous, typed export layer over `vault-client` for the one
remaining native shell: Android (`apps/mobile`, via the vault-ffi
Expo module). No logic of its own — plain owned DTOs, FND-13 error
codes, blocking calls (Android must invoke off the main thread).
All foreign bindings live in this crate: `vault-client` is
binding-free plain Rust (its `VaultSession`/ops are called directly
by Tauri and by the dispatcher below).

| Path | What |
| --- | --- |
| `src/lib.rs` | Stateless ops (create/probe/clone, note CRUD, search, sync) mirroring `docs/api.md`, plus the UniFFI error type `VaultClientError` |
| `src/uniffi_api.rs` | UniFFI-exported free functions + error mapping to `VaultClientError` |
| `src/dispatch.rs` | JSON dispatcher: `vault_invoke(command, args_json)` + `JsonVaultSession` (`invoke`/`open`/`create`/`root`/`poll_events_json`/`sync_start`/`poll_job`/`cancel_job`) over the same `docs/api.md` shapes Tauri returns |
| `src/bin/` | `uniffi-bindgen` binary used by the `make generate` target |

Output lands in `apps/mobile/generated/kotlin-bindings/` (`make generate`,
CI drift-checks). The old JSON C ABI/JNI shim was deleted 2026-12-14 —
Android uses UniFFI types from this crate only (`uniffi.vault_ffi`,
incl. `VaultClientException` and `JsonVaultSession`); the typed
`uniffi.vault_client` surface was removed in #137.
