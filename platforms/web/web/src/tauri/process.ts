/** Web shim for `@tauri-apps/plugin-process`: reload the page instead. */

export async function relaunch(): Promise<void> {
  window.location.reload();
}
