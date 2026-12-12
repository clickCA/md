/**
 * Web shim for `@tauri-apps/plugin-updater`.
 *
 * The web build is updated by reloading the deployed page (the service
 * worker swaps the shell), so there is never a native update to install.
 */

export interface Update {
  version: string;
  body?: string;
  install: () => Promise<void>;
  downloadAndInstall: (onEvent?: (event: unknown) => void) => Promise<void>;
}

export async function check(): Promise<Update | null> {
  return null;
}
