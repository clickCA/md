# ffi-bindings

Generated foreign bindings for the Rust core. Regenerate with
`make gen-bindings`; CI drift-checks (`git diff --exit-code`).

| Path | Contents | Consumer |
| --- | --- | --- |
| `kotlin/` | UniFFI-generated Kotlin (`uniffi.vault_client` session + `uniffi.vault_ffi` free ops) | `apps/android` (JNA) |

Schema owner: `core/vault-client` (DTO records, `VaultSession` Object,
`VaultClientError`) + `core/vault-ffi` (free-function exports).
Contract: `docs/api.md` — never rename fields/codes without updating it.

Desktop does not use these bindings: the Tauri shell calls
`core/vault-client` directly in-process.
