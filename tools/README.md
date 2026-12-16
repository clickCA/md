# tools/

Build-time tooling that does not ship in any app.

| Path | What |
| --- | --- |
| `md-codegen/` | Rust generator for design tokens and the UI corpus fixture. Canonical invocation: `make generate`. |
| `contracts/` | Hand-maintained, platform-neutral sources (currently `tokens.json`) that `md-codegen` turns into per-app files. |
| `bench/` | Nightly perf budget (`budget.txt`); the benchmark binary stays in `core/vault-core`. |
| `release-local.sh` | Assembles desktop, web and Expo Android APK artifacts into `dist-release/`. Canonical invocation: `make release-local`. |
