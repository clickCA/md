/**
 * Vault-relative path helpers shared by mobile and desktop. All paths use `/`
 * regardless of platform, never start with `/`, and never contain `..`.
 */

export type EntryKind = 'note' | 'folder' | 'any';

export function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

export function nameOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? path : path.slice(index + 1);
}

export function joinVaultPath(...parts: string[]): string {
  return parts
    .map((part) => part.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
}

/** True when `path` equals `ancestor` or lives somewhere below it. */
export function isSameOrDescendant(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}

/** Rewrites a path after `oldPrefix` (file or folder) was renamed/moved. */
export function replacePathPrefix(path: string, oldPrefix: string, newPrefix: string): string {
  if (path === oldPrefix) return newPrefix;
  if (path.startsWith(`${oldPrefix}/`)) {
    const rest = path.slice(oldPrefix.length + 1);
    return newPrefix ? `${newPrefix}/${rest}` : rest;
  }
  return path;
}

/**
 * Validates a single note or folder name (no slashes). Returns a user-facing
 * error message, or null when the name is acceptable.
 *
 * The restrictions are deliberately portable: a vault synced through Git may
 * be opened on Windows, macOS, Android and iOS, so characters that one of
 * those filesystems rejects are refused everywhere.
 */
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function validateEntryName(raw: string): string | null {
  const name = raw.trim();
  if (!name) return 'Enter a name first.';
  if (name === '.' || name === '..') return 'That name is not allowed.';
  if (name.startsWith('.')) return 'Names cannot start with a dot (.) — hidden files are reserved.';
  if (/[\\/]/.test(name)) return 'Names cannot contain “/” or “\\”.';
  if (/[<>:"|?*\u0000-\u001f]/.test(name)) {
    return 'Names cannot contain < > : " | ? * or control characters.';
  }
  if (/[. ]$/.test(name)) return 'Names cannot end with a dot or a space.';
  if (WINDOWS_RESERVED_NAME.test(name.split('.')[0] ?? '')) {
    return 'That name is reserved by Windows (CON, PRN, AUX, NUL, COM1–9, LPT1–9). Choose another name.';
  }
  if (name.length > 120) return 'That name is too long (120 characters max).';
  return null;
}

/** Adds `.md` to a note name unless it already ends with it. */
export function ensureNoteExtension(name: string): string {
  const trimmed = name.trim();
  return /\.md$/i.test(trimmed) ? trimmed : `${trimmed}.md`;
}

/** True when any existing path or folder collides with `candidate`. */
export function hasPathCollision(
  candidate: string,
  existing: string[],
  ignorePrefix = ''
): boolean {
  const lower = candidate.toLowerCase();
  return existing.some((path) => {
    if (ignorePrefix && isSameOrDescendant(path, ignorePrefix)) return false;
    return path.toLowerCase() === lower;
  });
}

/** Picks `Untitled.md`, `Untitled 2.md`, … inside `folder` ('' for root). */
export function nextUntitledNotePath(folder: string, existing: string[]): string {
  const taken = new Set(existing.map((path) => path.toLowerCase()));
  let attempt = 1;
  for (;;) {
    const name = attempt === 1 ? 'Untitled.md' : `Untitled ${attempt}.md`;
    const candidate = joinVaultPath(folder, name);
    if (!taken.has(candidate.toLowerCase())) return candidate;
    attempt += 1;
  }
}

/** Picks `New folder`, `New folder 2`, … inside `folder` ('' for root). */
export function nextFolderPath(folder: string, existing: string[]): string {
  const taken = new Set(existing.map((path) => path.toLowerCase()));
  let attempt = 1;
  for (;;) {
    const name = attempt === 1 ? 'New folder' : `New folder ${attempt}`;
    const candidate = joinVaultPath(folder, name);
    if (!taken.has(candidate.toLowerCase())) return candidate;
    attempt += 1;
  }
}

/**
 * Folders that can receive `movingPath`: not itself or its descendants, and no
 * existing note/folder with the same name inside the destination.
 */
export function availableMoveTargets(
  movingPath: string,
  folders: string[],
  existing: string[]
): string[] {
  const movingName = nameOf(movingPath);
  return folders
    .filter((folder) => !folder.split('/').some((part) => part.startsWith('.')))
    .filter((folder) => !isSameOrDescendant(folder, movingPath))
    .filter(
      (folder) => !hasPathCollision(joinVaultPath(folder, movingName), existing, movingPath)
    )
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}
