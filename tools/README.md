# tools/

Build-time tooling that does not ship in any app.

| Path | What |
| --- | --- |
| `md-codegen/` | Rust generator for design tokens and the UI corpus fixture. Canonical invocation: `make generate`. |
| `release-local.sh` | Assembles desktop, web and Android artifacts into `dist-release/`. Canonical invocation: `make release-local`. |
