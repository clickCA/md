# apps/generated/

Machine-generated outputs — **never hand-edit**. Regenerate with the
`make` targets below; CI drift-checks (`git diff --exit-code`).

| Path | Produced by | Consumer |
| --- | --- | --- |
| `kotlin-bindings/` | `make gen-bindings` (UniFFI from `apps/core/vault-ffi`) | `apps/android` (Gradle source dir) |
| `design-tokens/Tokens.kt` | `make gen-tokens` (`scripts/gen-tokens.mjs`) | `apps/android` (Gradle source dir) |
| `design-tokens/tokens.css` | `make gen-tokens` | (reference output; desktop/landing read `apps/desktop/src/theme.css`) |

`design-tokens/tokens.json` is the one hand-maintained input here —
the canonical oklch palette that `theme.css` mirrors.

Schema owner: `apps/core/vault-client` (DTOs, `VaultSession`,
`VaultClientError`) + `apps/core/vault-ffi` (free-function exports).
Contract: `docs/api.md`.
