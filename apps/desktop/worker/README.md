# apps/desktop/worker — Cloudflare Worker for the web PWA

Static host only: serves the built `../dist-web/` assets plus
`/api/health`, with SPA fallback. Sync never happens here (client-side
git; in-browser OPFS until WASM lands). Config: `../wrangler.toml`.

Deploy: `make deploy-web` (needs `wrangler login` once).
