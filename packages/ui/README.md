# @md/ui — shared React UI package

The React application mounted by the Tauri desktop host (`apps/desktop`) and
the browser/PWA host (`apps/web`).

- Root export: the `App` component.
- `@md/ui/mount`: mounts the app and applies persisted typography.
- Browser tests live beside components and run in Chromium (`make test-js`).

The UI reaches the platform only through `@tauri-apps/*` imports. Desktop
resolves the real packages; web aliases them to its TypeScript backend.
