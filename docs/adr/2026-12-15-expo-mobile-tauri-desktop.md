# Expo mobile + Tauri desktop (supersedes the Android half of 2026-12-14)

**Date:** 2026-12-15 · **Status:** Accepted (supersedes
`2026-12-14-tauri-desktop-native-android.md` in part — the Android
half; the desktop half stands) · **Plan:** `docs/NATIVE_PLAN.md`
(historical record, superseded)

## Context

- `2026-12-14-tauri-desktop-native-android.md` put Android on
  native Kotlin/Jetpack Compose over `core/vault-ffi` (UniFFI)
  and desktop on Tauri 2 over the shared React UI. The desktop
  half is unchanged and stands; the Android half is reversed
  here.
- The Compose app is a 418-line MVP (a single
  `apps/android/app/src/main/java/com/clickca/md/MainActivity.kt`
  with a plain text-field editor). Its scope is still
  capture/read/write/search/sync, with no parity path to the
  desktop feature set.
- The earlier Tauri WebView Android app was removed for UX
  reasons CSS could not fix — five pain points: drawer/back
  conflicts, scrolling lag, keyboard and typing, website look,
  and slow startup. `docs/adr/archive/2026-12-08-mobile-feel.md`
  polished WebView defaults and haptics inside that shell, but it
  cannot supply the native surfaces mobile needs (reliable background
  sync, a share-in target, Keystore-backed credentials — the
  reasons `2026-12-14` already gave for leaving the WebView).
- The React UI in `@md/ui` is DOM-only (CodeMirror, Tailwind,
  Base UI) and cannot run in React Native, so mobile needs its
  own UI rather than another WebView host for `@md/ui`.

## Decision

- **Android: Expo SDK 58 React Native app in `apps/mobile`**
  (`applicationId` `com.clickca.md`) with **no WebView in the
  shell**. Native screens own the drawer, system back, lists,
  keyboard and startup. Whether the editor is an isolated
  WebView-hosted CodeMirror or a native text input is decided
  by the editor spike and recorded under Spike outcomes below;
  either way it sits inside the native shell, behind an Editor
  interface.
- **Engine access goes through one JSON dispatcher in
  `core/vault-ffi`** speaking the same `docs/api.md` contract
  as the Tauri commands and the web backend — one dispatcher
  for Android now and iOS later, instead of a hand-mirrored
  typed surface per platform. This respects the layering in
  `2026-12-13-tdlib-vault-client-architecture.md`: the
  dispatcher routes only to `vault-client` ops /
  `VaultSession`, never to the filesystem or Git directly.
- **Desktop (Tauri), web PWA and landing page are unchanged.**
  `@md/ui` remains the desktop/web UI.
- **Platform priority:** P0 = Linux desktop, Android and
  Windows desktop. P1 = desktop + web follow-ups. iOS/macOS
  later and CI-only.
- **No EAS.** Builds stay on local Gradle and GitHub runners.
  The debug-APK policy and the release asset name
  `md-android-arm64-native-debug.apk` stay unchanged.
- **Layout:** `apps/mobile` replaces `apps/android`; DOM-free
  logic both UIs need moves to the new workspace package
  `packages/shared`. Per `2026-12-14-repository-layout.md`, a
  new top-level folder needs an ADR — this is it for both
  moves.

## Consequences

- A second UI to maintain for mobile; `@md/ui` stays the
  desktop/web UI and carries no React Native code.
- `packages/shared` becomes the home for DOM-free logic (the
  IPC contract, shared hooks) both UIs reuse; host-only code
  stays in its host.
- The Compose app in `apps/android` is deleted once the
  engine-bridge, native-integrations and shell-feel spikes
  pass; until then it remains the shipping Android shell.
- The WebView-polish and haptics half of
  `docs/adr/archive/2026-12-08-mobile-feel.md` is superseded for
  Android by the native shell, and with it the CDP-over-WebView e2e
  rationale of `docs/adr/archive/2026-12-07-android-e2e.md`: a
  native shell's views are visible to Maestro again.
- The JSON dispatcher becomes the cross-platform command
  contract alongside the Tauri commands and the web backend;
  the typed FFI surface it replaces is deleted as part of the
  track, not maintained in parallel.

## Spike outcomes

### Engine bridge

### Native integrations

### Shell feel

### Editor feel (#130)

Prototypes (dev-only route `apps/mobile/app/editor-spike.tsx`, fake
documents, not product UI — #155 builds the real editor):

- **(a) Isolated WebView:** `react-native-webview` hosting a minimal
  CodeMirror 6 bundle (`basicSetup` + Markdown, esbuild-bundled to a
  613,735-byte iife JS / 614,105-byte HTML string in the generated
  `src/editor/webviewEditorHtml.ts`; regenerate with
  `pnpm --filter md-mobile bundle:webview-editor`), wrapped in a
  native screen with native header/toolbar,
  `hideKeyboardAccessoryView` and
  `keyboardDisplayRequiresUserAction={false}`. The issue's context
  cited webview 14.0.1, but its prop types collapse to `never` under
  RN 0.88 / TS 7; the spike uses 17.1.0.
- **(b) Native:** multiline RN `TextInput`, plus a styled preview:
  nested `<Text>` segments cut from engine spans. To make spans
  reachable from JS, the vault-ffi JSON dispatcher gained a
  vault-independent `md_parse_spans {text}` command (both dispatch
  tables; Rust contract test in `dispatch_tests.rs`). An editable
  styled native *view* (Android `EditText` reapplying spans per
  change, preserving IME composition and caret) was **not** built —
  it is the known main cost of this direction and belongs to #155,
  not a spike.
- Both load the same documents from `src/editor/bench.ts`: the
  1,843-byte small note (every span kind, emoji/ZWJ/accents) and a
  generated 10,000-line note (612,713 bytes). The screen owns the
  state and swaps implementations mid-edit; `[editor-spike]` logcat
  lines + the on-screen stats bar carry handler timings, change
  counts, selection, keyboard height and span-fetch times.

Measurements actually taken (host, release profiles unless noted):

| Signal | Result |
| --- | --- |
| `md_parse_spans` over the dispatcher, 10k lines / 612,713 B / 19,980 spans, ×20, incl. JSON | **median 10.6 ms** (min 9.0, max 14.0) release; 384 ms median in a debug profile — always parse release .so off the JS thread (the Expo module already runs engine calls on its executor) |
| JS span segmentation (`segmentText`) | small note 0.32 ms; large note 79.6 ms for 9,600 synthetic spans / 19,200 segments (real engine spans ≈2×) — debounced preview only, never per keystroke |
| WebView editor bundle | 613,735 bytes of JS parsed on every WebView creation, before first paint of the editor |
| Automated gates | mobile jest 38/38 (bench docs + UTF-16 segmentation incl. ZWJ emoji), vault-ffi dispatch contract test for `md_parse_spans` (stateless + session), `tsc`, oxlint green |

Build-level observations (code-inspected, not device-measured): the
spike bridge sends the **full document per keystroke** to JS in both
implementations (WebView `postMessage`; RN controlled `TextInput`
`onChangeText`) — O(document) per keystroke at 10k lines, so #155
should keep the native field uncontrolled (`defaultValue` + local
buffering, JS reads on save/toolbar actions) and a WebView variant
would need delta messages. The native path gets IME composition,
autocorrect, cursor handles and selection from the platform text
view by construction; the WebView path gets rich editing (undo,
multi-selection, Markdown syntax) from CodeMirror but re-enters the
keyboard/back/scroll behaviour that killed the earlier WebView app
(`2026-12-08-mobile-feel.md`) — the exact surface this spike exists
to measure on a device.

**Unverified (no emulator/device run in this spike):** typing
latency keystroke→glyph, Gboard/AOSP autocorrect and emoji
composition, cursor handles, scroll frame stats on the 10k note,
time-to-open on device, system-back interplay beyond the handler
logic, keyboard-resize behaviour, and everything on a physical
arm64 device. The in-screen instrumentation is in place so the
device session planned with #155 can capture these numbers without
rebuilding the prototypes (`adb shell screenrecord` +
`make android-log`); treat the decision below as revisitable if
that recording contradicts it.

**Decision: native (b) — `TextInput` first, styled native view
after.** The bar for keeping an isolated WebView editor was high
(keyboard/typing is a stated pain point), and nothing measured here
clears it: the WebView costs a 614 KB parse per open plus a
full-document bridge per keystroke, in exchange for editing
features whose on-device feel is precisely what remains unverified.
The native direction's costs are now bounded and mostly proven:
engine spans reach JS in ~11 ms even at 10k lines, segmentation is
a debounced-preview cost, and the remaining unknown — an editable
styled native view — is a contained #155/#156 build inside the
module, not a shell-wide risk. Default stands: editor v1 ships
behind the interface below on `TextInput`; if device measurement
under #155/#157 shows platform-text behaviour unacceptable, the
interface lets the shell swap implementations without touching
call sites.

**Editor component interface** (implemented by both prototypes in
`apps/mobile/src/editor/types.ts`; offsets are UTF-16 code units
throughout — JS strings, RN selection events, CodeMirror positions
and `md_parse_spans` all agree):

```ts
interface EditorSelection { start: number; end: number }

interface EditorProps {
  value: string;                                   // controlled document
  onChange(text: string, selection: EditorSelection): void;
  onSave(base: string): void;                     // host-owned affordance;
                                                  // base = snapshot at load,
                                                  // engine write is
                                                  // note_write{path,content,base}
                                                  // (`stale` = file moved)
  selection?: EditorSelection;                     // controlled range
  onSelectionChange?(selection: EditorSelection): void;
  autoCorrect?: boolean;
}
```

Hosts own saving and pass the loaded base through `onSave(base)`;
editors never write files themselves. Span styling, when the styled
view lands, consumes `md_parse_spans` results (`start_utf16` /
`end_utf16`) debounced off the keystroke path.
