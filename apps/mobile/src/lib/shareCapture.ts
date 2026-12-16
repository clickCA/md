/**
 * Share-in capture (#128 spike): shared text → a Markdown note.
 *
 * `expo-share-intent` delivers `ACTION_SEND` text (text/plain or
 * text/markdown) as `shareIntent.text`; this module turns it into a
 * vault-relative note path and writes it through the engine's
 * stateless `note_write` (path containment, atomic write and the
 * `stale` guard all stay in vault-core — the shell only chooses a
 * name). Pure helpers are separated from the IPC call so the naming
 * rules are unit-testable without a device.
 */
import { vaultIpc, type VaultIpc } from "./ipc";

export interface ShareIntentLike {
  text?: string | null;
  webUrl?: string | null;
  meta?: { title?: string | null } | null;
}

/** The text worth saving: shared text, else the extracted URL. */
export function extractSharedText(intent: ShareIntentLike): string | null {
  const text = intent.text?.trim();
  if (text) return intent.text as string;
  const url = intent.webUrl?.trim();
  return url ? url : null;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** `20261216-103045` in local time — sortable, filesystem-safe. */
export function shareTimestamp(date: Date): string {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
    `-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`
  );
}

/**
 * Slug from the share title or the text's first line: lowercase
 * ASCII words joined by `-`, capped, falling back to `share`.
 * Path separators and `..` can never survive (words only).
 */
export function slugifyShareTitle(title: string | undefined, text: string): string {
  const source = title?.trim() || text.split("\n").find((line) => line.trim()) || "";
  const words = source
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .match(/[a-z0-9]+/g);
  if (!words || words.length === 0) return "share";
  return words.slice(0, 8).join("-").slice(0, 48);
}

/** Suggested vault-relative path: `inbox/share-<stamp>-<slug>.md`. */
export function suggestedSharePath(
  text: string,
  title?: string | null,
  now: Date = new Date(),
): string {
  return `inbox/share-${shareTimestamp(now)}-${slugifyShareTitle(title ?? undefined, text)}.md`;
}

/** Note body: an H1 title when the sender gave one, then the raw text. */
export function shareNoteContent(text: string, title?: string | null): string {
  const trimmedTitle = title?.trim();
  if (!trimmedTitle || text.includes(trimmedTitle)) return text;
  return `# ${trimmedTitle}\n\n${text}`;
}

export interface SaveSharedTextDeps {
  ipc: Pick<VaultIpc, "invoke" | "defaultVaultDir">;
}

/**
 * Write shared text as a note and resolve with its vault-relative
 * path. `path` defaults to a timestamped inbox name; an explicit
 * path (the capture sheet's editable filename) must be a bare
 * `.md` name or an `inbox/…` path — containment is still enforced
 * by the engine underneath.
 */
export async function saveSharedText(
  deps: SaveSharedTextDeps,
  text: string,
  options: { title?: string | null; path?: string; now?: Date } = {},
): Promise<string> {
  const path = options.path?.trim() || suggestedSharePath(text, options.title, options.now);
  await deps.ipc.invoke("note_write", {
    dir: deps.ipc.defaultVaultDir(),
    path,
    content: shareNoteContent(text, options.title),
  });
  return path;
}

/** Real-deps binding used by the capture sheet. */
export function saveSharedTextDefault(
  text: string,
  options: { title?: string | null; path?: string; now?: Date } = {},
): Promise<string> {
  return saveSharedText({ ipc: vaultIpc }, text, options);
}
