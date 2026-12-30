# Production readiness: risks, backup plan and incremental rollout

md is a local-first Android app in alpha. This note records the storage/performance
model, the backup plan, the production risk register and the staged rollout plan.

## Storage model: there is no server database

| Layer | What it is | Source of truth? | Loss impact |
|---|---|---|---|
| Vault files | Plain `.md` files (+ `assets/`) in app-private storage | **Yes** | Real data loss if not pushed/exported |
| `.git` repository | Local history of the vault | **Yes** (history) | Loses history/undo, not current files |
| Git remote (e.g. GitHub) | Off-device backup of the vault | Backup | Device loss becomes recoverable from remote |
| `.app-cache/vault-index.json` | Derived full-text search cache | No — rebuildable | Rebuilt on next launch; no data loss |
| SecureStore (`md.github-token`, `md.accent`, `md.vault-folder`) | Device preferences + PAT | Settings only | Re-enter token/theme; vault still opens via fallback |

### Bottlenecks and what changed (alpha.5)

- **Write amplification (the "database" bottleneck):** the editor autosaves every
  500 ms and used to rewrite the whole index JSON on every save. `VaultIndexer`
  now updates memory immediately, caches per-note tags/lowercase fields and
  coalesces disk writes into one debounced persist (`INDEX_PERSIST_DEBOUNCE_MS`),
  with `flush()` for explicit persistence. A killed process loses at most the
  derived cache tail — never notes.
- **Read/scan cost:** `syncIndex()` reads Markdown files with bounded
  concurrency (`INDEX_READ_CONCURRENCY = 8`) instead of a serial scan and only
  re-indexes notes whose content hash changed; search no longer re-lowercases
  bodies or re-extracts tags per query. The cache is also flushed when the app
  leaves the foreground. If vaults grow, the next step is to persist file
  mtime/size with each cached note so unchanged files are not re-read at all.
- **Fallback plan if the cache is large, corrupt or slow:** delete
  `.app-cache/vault-index.json` (it is git-excluded) or rebuild from Markdown.
  If vaults grow past ~5–10k notes, the next step is a per-folder index shard or
  SQLite FTS on device; the JSON cache is an implementation detail behind
  `VaultIndexer`, so hosts would not change.
- **Index exclusion:** `.app-cache/` is written to `.git/info/exclude` and reset
  out of the index before every commit/push on Android, so private/gitignored
  notes never leak through the cache.

## Backup plan

1. **Primary:** push the vault to a private GitHub repository (Connect GitHub
   account or Source control → remote). Every commit is an off-device snapshot.
2. **Local export:** vault files are plain Markdown under app-private storage;
   a debug build or device file manager can copy them, and Git clones are
   portable to any machine.
3. **Signing key:** the release keystore is stored in GitHub Actions secrets
   (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
   `ANDROID_KEY_PASSWORD`) and backed up outside the repo at
   `~/.config/md-release/` (keystore + credentials). Losing it means future
   builds cannot update-install over existing releases — keep both copies safe.
4. **Release artifacts:** every release keeps its APK + `.sha256` on GitHub
   Releases; the previous release stays downloadable until its replacement is
   verified.
5. **Recovery drill:** fresh install → Connect GitHub account → choose the
   existing repository → `Clone & open vault`; or `Clone from URL…` with the
   repo HTTPS URL and a PAT.

## Production risk register

| Risk | Impact | Mitigation (alpha.5) | Residual / next step |
|---|---|---|---|
| Release key loss or leak | Cannot ship updates / rogue updates | Private keystore only in GitHub secrets + offline backup; no debug key for releases | Restrict repo admin access, rotate only via migration release |
| PAT leak (logs, URLs, `.git/config`) | Repo read/write | SecureStore only; tokens passed out-of-band; URL policy rejects userinfo/non-HTTPS in core + Kotlin; redacted display | Prefer fine-grained PATs; add sign-out/revoke UI |
| Token sent to a non-GitHub host | Credential phishing | https-only policy; tokens never in URL; `git://` only anonymous | Consider host allowlist for token use |
| Data loss on device (autosave race, uninstall) | Notes lost | Flush before switches/renames/Git actions; Git history; `allowBackup=false` (explicit sync instead of hidden backup) | Onboarding nudge to connect a remote; export vault |
| Merge conflicts | Confusing markers | Friendly errors, 3-way resolver UI, abort rebase/merge | Conflict E2E on device; guided copy |
| Large vault performance | Slow search/sync | Debounced index writes, cached tags/lowercase, bounded parallel reads | Benchmark 5k notes; shard index/SQLite FTS if needed |
| Cache corruption / cache leak into Git | Broken search / private note leak | Cache rebuild on parse error; `.git/info/exclude` + index reset before commit | Add periodic cache schema version bump |
| Transitive dependency advisories (`domutils`, `css-what`, `minimatch` via `react-native-svg`/`expo`) | Low reachability (unused CSS engine, build-time fingerprint) | Tracked; not force-overridden because the patched majors are ESM-only and break `css-select 5` | Re-check on every `react-native-svg` / Expo bump; `pnpm audit` gate when upstream fixes land |
| R8 minification off | Larger APK, easier reverse engineering | Accepted: JGit reflection breaks when shrunk; no secrets in the APK | Keep JGit rules + re-enable only with instrumentation tests |
| Android fragmentation (OEM launchers, API 24–37) | Icon alias switch or gesture edge cases | Standard `activity-alias` switching, fallback hint when icon switch fails, no-op on unsupported devices | Test matrix on API 24/29/33/36 devices |
| Supply-chain compromise in CI | Tampered release | SHA-pinned actions, least-privilege permissions, `persist-credentials: false`, tag validation, write token only in publish step, checksum + signature | Add `npm audit signatures`/provenance attestation; branch protection review |
| Debug-signed old alphas (≤ alpha.4) | Update spoofing | alpha.5+ uses the private release key; docs require fresh install over old alphas | Old releases deleted; keep only signed alpha.5+ |

## Incremental rollout plan

No telemetry is collected; rollout gates use CI, device verification and
tester feedback.

1. **Stage 0 — Alpha (now):** tag `v0.1.0-alpha.N`, pipeline tests + release build,
   install the pipeline APK fresh on an API 36 emulator, run the smoke checklist
   in `.opencode/skills/android-emulator/references/md-scenarios.md`, keep a
   single maintained pre-release.
2. **Stage 1 — Closed beta (next):** 10–25 testers via the GitHub pre-release
   link; each tester uses a real GitHub private repo for at least one
   create/push/clone cycle; collect issues via GitHub Issues. Exit when real
   GitHub writes, conflict resolution and large-vault search have been exercised
   on device.
3. **Stage 2 — Open beta:** keep `--prerelease`, widen distribution, add a
   crash/ANR signal (Play vitals or opt-in crash reporting) before any store
   listing. Exit gate: no P0/P1 data-loss or auth issues for two consecutive
   releases.
4. **Stage 3 — Staged production (Play):** internal testing → closed testing →
   open testing → staged rollout 5% → 20% → 50% → 100%, pausing/rolling back on
   crash-free sessions < 99% or any data-loss report. Each step is a fresh
   versionCode from the tag (`major*1000000 + minor*10000 + patch*100 + pre`).
5. **Rollback:** Android does not allow downgrades; halt the staged rollout in
   Play or replace the GitHub pre-release asset, then publish a new higher
   versionCode. For sideloaded alpha, the previous APK stays available until the
   replacement passes the release checklist. Feature-level kill switches are
   constants in `App.tsx` / `SettingsPanel.tsx` (accent picker, launcher icon
   switch, Connect GitHub entry) that can ship disabled in a hotfix.

### Release checklist (every alpha)

- [ ] `pnpm test` + `pnpm typecheck` green locally and CI green on the commit.
- [ ] Release notes/CHANGELOG updated; screenshots refreshed if UI changed.
- [ ] Annotated tag `vX.Y.Z-alpha.N` pushed; Release workflow green (tests,
      signed APK, metadata artifact, GitHub pre-release).
- [ ] Downloaded APK SHA-256 matches the published `.sha256`; notes have no
      placeholders; screenshot URLs return 200.
- [ ] `apksigner verify --print-certs` shows the md release certificate;
      `versionName`/`versionCode` match the tag.
- [ ] Fresh install on emulator: onboarding → GitHub dialog 401 → vault →
      Settings swatch + icon alias + relaunch → search tags → Source control →
      Diff → empty crash log.
- [ ] Old pre-releases removed after the new one is verified.
