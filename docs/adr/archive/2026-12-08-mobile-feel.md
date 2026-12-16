# ADR: Mobile feel is shell polish + haptics, not a UI framework

> Archived 2026-12-16: superseded — see docs/adr/README.md index. Gesture/CSS spec now in docs/ARCHITECTURE.md; haptics half superseded (#159).

Date: 2026-12-08
Status: accepted
Scope: `legacy/tauri-app/src/index.css`, `legacy/tauri-app/src/lib/haptics.ts`,
`legacy/tauri-app/src/components/quire/MobileDrawer.tsx`, `legacy/tauri-app/src-tauri` (haptics plugin)

> **Status update (2026-12-16, #159):** the haptics half of this ADR is
> superseded — the Tauri Android shell is gone and the RN app uses
> `expo-haptics`, so the Tauri haptics stack was deleted. The CSS and
> gesture halves stand.

## Context

On Android the app runs inside the System WebView, so WebView defaults are
what make a Tauri app feel like a website: a grey tap flash, the 300 ms
double-tap-zoom wait, accidental text selection on chrome, and no tactile
response. A common recommendation list suggests importing a gesture library
(@use-gesture/Motion), a component kit (Ionic/Konsta) and a haptics plugin.

Much of that list is already true in this codebase and must not be rebuilt:
`MobileDrawer` is pointer-driven with a rubber-band, velocity tracking and the
closed-form spring in `lib/spring.ts`, animating only `transform`/`opacity`
via rAF; `ImageViewer` uses `touch-none` with transform-based pan/zoom;
`html/body` are overflow-locked with `overscroll-behavior: none`, inner
containers own scrolling; safe-area insets are applied by the shell, drawer,
modals and overlays; and no `invoke()` runs inside a touch/scroll handler
(editor saves are debounced 700 ms).

## Decision

- **Keep the existing gesture stack.** No @use-gesture, Motion, Ionic or
  Konsta: the drawer's motion is already native-shaped, tested, and has no
  framework overhead. A dependency would duplicate it, not improve it.
- **Fix the WebView defaults in `index.css`**: transparent tap highlight,
  `touch-action: manipulation` on controls, and `user-select`/callout disabled
  on interactive chrome (buttons, links, labels, tabs, menu items) while text
  surfaces stay selectable.
- **Adopt `tauri-plugin-haptics`** (official; native waveforms on
  Android/iOS, documented no-op on desktop) behind `lib/haptics.ts`:
  lazy-imported only on mobile, every call best-effort and swallowed on
  failure. Trigger a light impact when a drawer gesture settles and a
  selection tick when the theme switch flips. Register the plugin in
  `lib.rs` and grant `haptics:default` in the main capability.

## Consequences

- The haptic wrapper is unit-tested by mocking the plugin and the platform;
  actual vibration is device behavior the browser suite cannot observe (the
  Android e2e harness could assert it later through logcat).
- Desktop builds carry the plugin as a no-op dependency; the JS plugin is
  never loaded there.
- Chrome text is no longer long-press selectable, which is the intended
  native behavior; note content, inputs and previews are unaffected.
