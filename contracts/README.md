# contracts/

Hand-maintained, platform-neutral sources that generators turn into per-app
files. Nothing here is imported directly by an app.

| Path | What |
| --- | --- |
| `tokens.json` | Canonical design tokens. `tools/md-codegen` generates `apps/android/generated/Tokens.kt` and the UI's generated CSS variables. |

Run `make generate` after editing. Never edit generated outputs.
