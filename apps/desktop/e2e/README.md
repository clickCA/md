# apps/desktop/e2e — browser end-to-end smoke test

`web-smoke.mjs` boots the built PWA in Chromium and creates a vault
end-to-end against the OPFS backend. Run: `make web-smoke`
(builds `dist-web/` first). Not part of `make check`'s unit suites —
it is the post-build sanity gate for the web bundle.
