/** Web shim for `@tauri-apps/plugin-opener`. */

export async function openUrl(url: string): Promise<void> {
  window.open(url, "_blank", "noopener,noreferrer");
}

/** The browser has no file manager; keep the call harmless. */
export async function revealItemInDir(_path: string): Promise<void> {}
