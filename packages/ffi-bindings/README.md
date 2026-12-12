# ffi-bindings

Engine bindings for `core/vault-ffi` (see
`docs/adr/2026-12-12-same-ui-per-platform-shells.md`).

The apps themselves all use the Tauri command layer (`legacy/tauri-app/src-tauri`)
over `vault-core` with the shared React UI — these bindings are for
*embedders* of the engine and for contract testing:

| Path | Contents | Consumer |
| --- | --- | --- |
| `c/vault_ffi.h` | C ABI header (JSON-in/out over `vault_ffi_call`) | Linux/Windows embedders, C tests |

The Kotlin/Swift/WinUI app folders that briefly consumed a native FFI
client were deleted with the native-UI slices; generated UniFFI bindings
would land here (`android/`, `apple/`, `windows/`) if embedder demand
appears. The contract is `docs/api.md` plus the DTOs in
`core/vault-ffi/src/lib.rs`.
