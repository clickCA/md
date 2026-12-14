# apps/core/vault-ffi — UniFFI facade for Android

Synchronous, typed export layer over `vault-client` for the one
remaining native shell: Android (`apps/android`). No logic of its
own — plain owned DTOs, FND-13 error codes, blocking calls (Android
must invoke off the main thread).

| Path | What |
| --- | --- |
| `src/lib.rs` | Stateless ops (create/probe/clone, note CRUD, search, sync) mirroring `docs/api.md` |
| `src/uniffi_api.rs` | UniFFI-exported free functions + error mapping to `VaultClientError` |
| `src/bin/` | `uniffi-bindgen` binary used by `scripts/gen-bindings.sh` |

Output lands in `apps/generated/kotlin-bindings/` (`make gen-bindings`,
CI drift-checks). The old JSON C ABI/JNI shim was deleted 2026-12-14 —
Android uses UniFFI types (incl. `VaultSession` from `vault-client`) only.
