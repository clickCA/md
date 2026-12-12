/**
 * Web shim for `@tauri-apps/plugin-dialog`.
 *
 * The web build uses the sandboxed vault manager (`isWeb` implies mobile UI),
 * so the directory picker is never on the main path. If it is called anyway,
 * return `null` (the same "user cancelled" answer) instead of pretending a
 * native path exists.
 */

export interface OpenDialogOptions {
  directory?: boolean;
  multiple?: boolean;
  title?: string;
}

export async function open(_options: OpenDialogOptions = {}): Promise<string | string[] | null> {
  return null;
}
