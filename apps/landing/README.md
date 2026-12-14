# Landing — Astro site

Astro + Tailwind marketing/download page
(`docs/adr/2026-12-14-tauri-desktop-native-android.md`).

| | |
| --- | --- |
| Build | `make build-landing` (output `apps/landing/dist`, committed on purpose) |
| Dev | `make dev-landing` |
| Deploy | `publish-distributions.yml` → Cloudflare Pages project `md-landing` |
| Design tokens | imports `apps/desktop/src/theme.css` — never fork the palette |

CI fails when a rebuild would change the committed `dist` (see the
`landing` job in `.github/workflows/ci.yml`).
