# scripts/

Repo-level generators and release tooling. Canonical invocations are
`make` targets — these scripts are their implementations, not entry
points to invent new ones around.

| Script | Make target | What |
| --- | --- | --- |
| `gen-bindings.sh` | `make gen-bindings` | UniFFI Kotlin bindings → `apps/generated/kotlin-bindings/` |
| `gen-tokens.mjs` | `make gen-tokens` | Design tokens → `apps/generated/design-tokens/` |
| `release-local.sh` | `make release-local` | Assemble desktop + web + Android artifacts into `dist-release/` (ignored output) |
