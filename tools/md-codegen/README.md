# md-codegen

Rust replacement for the former JavaScript/shell generators.

```bash
make generate        # tokens + UniFFI Kotlin bindings
cargo run -p md-codegen corpus [vault-dir]
```

`tokens` reads `contracts/tokens.json` and writes Android's `Tokens.kt`,
the UI token CSS, and the React Native tokens for the Expo app
(`apps/mobile/src/theme/tokens.generated.ts`). The mobile file carries
`light` and `dark` objects keyed by the same kebab-case names as the CSS
variables; values are CSS colour strings (`#rrggbb`, `#rrggbbaa` with
alpha) converted from OKLCH with the same sRGB conversion as the Kotlin
emitter, because React Native styles do not take `oklch(...)`. The
hand-written `apps/mobile/src/theme/theme.ts` maps those tokens onto the
NativeWind colour names `@md/ui`'s `theme.css` uses. `corpus` samples
Markdown notes from a real vault into the gitignored test fixture consumed
by the UI corpus sweep.
