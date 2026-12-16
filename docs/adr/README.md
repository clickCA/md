# ADRs

Index of architecture decision records. Active ADRs stay in `docs/adr/`;
superseded ones move to `docs/adr/archive/` (nothing is deleted — `git mv`
preserves history) and remain link targets for historical references.

## Active (15)

| File | Date | Governs |
| --- | --- | --- |
| [2026-10-12-git.md](2026-10-12-git.md) | 2026-10-12 | Git stack for vault sync |
| [2026-10-29-sync-flow.md](2026-10-29-sync-flow.md) | 2026-10-29 | Sync flow runs in-process — no git subprocess |
| [2026-10-30-auto-sync.md](2026-10-30-auto-sync.md) | 2026-10-30 | Auto-sync when the app is active |
| [2026-10-30-search-index.md](2026-10-30-search-index.md) | 2026-10-30 | Search is an FTS5 index, rebuilt on drift |
| [2026-11-06-auto-update.md](2026-11-06-auto-update.md) | 2026-11-06 | Desktop auto-update (`tauri-plugin-updater`) |
| [2026-11-06-coding-agent-panel.md](2026-11-06-coding-agent-panel.md) | 2026-11-06 | Coding-agent panel runs the user's CLI in the vault |
| [2026-11-06-inline-ai-surface.md](2026-11-06-inline-ai-surface.md) | 2026-11-06 | Inline AI is a narrow surface, distinct from the agent panel |
| [2026-11-21-centralized-test-tauri-mocks.md](2026-11-21-centralized-test-tauri-mocks.md) | 2026-11-21 | One canonical Tauri mock; shared test factories |
| [2026-12-08-web-pwa-on-workers.md](2026-12-08-web-pwa-on-workers.md) | 2026-12-08 | Web PWA on Workers: browser is the vault, Worker only serves |
| [2026-12-13-remove-ci-builder-image.md](2026-12-13-remove-ci-builder-image.md) | 2026-12-13 | No md-ci builder image; Rust jobs on the host runner |
| [2026-12-13-tdlib-vault-client-architecture.md](2026-12-13-tdlib-vault-client-architecture.md) | 2026-12-13 | `vault-client` / `VaultSession` architecture in the Rust core |
| [2026-12-14-repository-layout.md](2026-12-14-repository-layout.md) | 2026-12-14 | Repository layout: `apps/`, `packages/`, `core/`, `contracts/`, `tools/` |
| [2026-12-14-tauri-desktop-native-android.md](2026-12-14-tauri-desktop-native-android.md) | 2026-12-14 | Tauri desktop (Android half superseded 2026-12-15) |
| [2026-12-15-agent-pick-up-issue-skill.md](2026-12-15-agent-pick-up-issue-skill.md) | 2026-12-15 | Agent pick-up-issue skill (manual merge) |
| [2026-12-15-expo-mobile-tauri-desktop.md](2026-12-15-expo-mobile-tauri-desktop.md) | 2026-12-15 | Expo mobile + Tauri desktop |

## Archived (6)

| File | Superseded by |
| --- | --- |
| [archive/2026-11-06-ci-builder-image.md](archive/2026-11-06-ci-builder-image.md) | [2026-12-13-remove-ci-builder-image.md](2026-12-13-remove-ci-builder-image.md) |
| [archive/2026-12-07-android-e2e.md](archive/2026-12-07-android-e2e.md) | [2026-12-15-expo-mobile-tauri-desktop.md](2026-12-15-expo-mobile-tauri-desktop.md) (CDP-over-WebView rationale) |
| [archive/2026-12-08-mobile-feel.md](archive/2026-12-08-mobile-feel.md) | Gesture/CSS spec embodied in `docs/ARCHITECTURE.md`; haptics half superseded (#159, `expo-haptics`) |
| [archive/2026-12-12-native-per-platform.md](archive/2026-12-12-native-per-platform.md) | [2026-12-13-tdlib-vault-client-architecture.md](2026-12-13-tdlib-vault-client-architecture.md) |
| [archive/2026-12-12-same-ui-per-platform-shells.md](archive/2026-12-12-same-ui-per-platform-shells.md) | [2026-12-13-tdlib-vault-client-architecture.md](2026-12-13-tdlib-vault-client-architecture.md) (same day) |
| [archive/2026-12-12-shared-rust-core-native-ui.md](archive/2026-12-12-shared-rust-core-native-ui.md) | [2026-12-14-tauri-desktop-native-android.md](2026-12-14-tauri-desktop-native-android.md) (native-UI half reversed; core half via 2026-12-13 tdlib ADR) |
