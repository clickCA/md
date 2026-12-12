# Landing — Astro site

Astro + Tailwind marketing page (moved from `landing/` in the Phase 1
native restructure, `docs/NATIVE_PLAN.md`).

| | |
| --- | --- |
| Build | `make build-landing` (output `platforms/landing/dist`, committed on purpose) |
| Dev | `make dev-landing` |
| Deploy | `publish-distributions.yml` → Cloudflare Pages project `md-landing` |
| Design tokens | imports `legacy/tauri-app/theme.css` (workspace dep) — never fork the palette |

CI fails when a rebuild would change the committed `dist` (see the
`landing` job in `.github/workflows/ci.yml`).
