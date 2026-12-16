# tools/contracts/

Hand-maintained, platform-neutral sources that generators turn into per-app
files. Nothing here is imported directly by an app.

| Path | What |
| --- | --- |
| `tokens.json` | Canonical design tokens. `tools/md-codegen` generates the UI's CSS variables and the mobile app's React Native tokens. |

Run `make generate` after editing. Never edit generated outputs.
