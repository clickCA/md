# ffi-bindings

Generated foreign bindings for the Rust core (Phase C,
`docs/adr/2026-12-13-tdlib-vault-client-architecture.md`). Regenerate with
`make gen-bindings`; CI drift-checks (`git diff --exit-code`).

| Path | Contents | Consumer |
| --- | --- | --- |
| `kotlin/` | UniFFI-generated Kotlin (`uniffi.vault_client` session + `uniffi.vault_ffi` free ops) | `platforms/android` (JNA) |
| `swift/` | SwiftPM package: generated Swift + FFI headers/modulemaps for both namespaces | `platforms/ios`, `platforms/macos` via `packages/apple-ui` |
| `c/vault_ffi.h` | C ABI header (JSON-in/out, protocol v1) | Windows P/Invoke (`platforms/windows/VaultFfi.cs`) until `uniffi-bindgen-cs` runs in CI |
| `fixtures/` | Shared wire fixtures asserted Rust-side (`core/vault-ffi` tests) | all clients |

Schema owner: `core/vault-client` (DTO records, `VaultSession` Object,
`VaultClientError`) + `core/vault-ffi` (free-function exports, JSON shim).
Contract: `docs/api.md` — never rename fields/codes without updating it.
