# tools/contracts/

Hand-maintained, platform-neutral sources that generators turn into per-app
files. Nothing here is imported directly by an app.

| Path | What |
| --- | --- |
| `tokens.json` | Canonical design tokens. `tools/md-codegen` generates the UI's CSS variables (`packages/ui/src/tokens.generated.css`) and the mobile app's React Native tokens (`apps/mobile/src/theme/tokens.generated.ts`). |

Run `make generate` after editing. Never edit generated outputs.
