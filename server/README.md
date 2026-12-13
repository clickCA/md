# server — Axum static hosting for the web build

Per the shared-core architecture (`docs/NATIVE_PLAN.md`): `core/` owns all
domain logic; this server owns **no** domain logic and **no sync**. md
syncs through ordinary git remotes client-side (`core/vault-core`), and the
product boundary (`docs/PRODUCT_REQUIREMENTS.md`) explicitly excludes a
proprietary cloud service — so unlike a document-sync backend, `md-server`
only hosts the already-built PWA (`platforms/web/dist-web`) and answers
`/api/health`, mirroring the Cloudflare Worker in `platforms/web/worker`.

```bash
make build-web
cargo run --release -p md-server   # MD_SERVER_ADDR=0.0.0.0:8080 to expose
# GET /api/health -> {"status":"ok","service":"md-server",...}
```
