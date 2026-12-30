export type ChangeStatus = 'M' | 'U' | 'C';

export interface FileNode {
  id: string;
  name: string;
  path: string;
  type: 'file' | 'folder';
  children?: FileNode[];
  status?: ChangeStatus; // Modified, Untracked, Conflicted
}

const isHiddenSegment = (part: string): boolean => part.startsWith('.');

const normalizePath = (rawPath: string): string =>
  rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');

/**
 * Turns raw repository file paths (and optional empty folder paths) into a
 * nested folder tree.
 *
 * Hidden files and folders (`.git`, `.app-cache`, `.gitignore`, `.gitkeep`,
 * `.DS_Store`, …) never appear. Folders are sorted above files at every level,
 * `.md` extensions are kept in `name` (the UI strips them for display), and
 * conflict/modified badges are attached from `statusMap`.
 */
export function buildObsidianTree(
  paths: string[],
  statusMap: Record<string, ChangeStatus> = {},
  folders: string[] = []
): FileNode[] {
  const root: FileNode[] = [];

  const addEntry = (rawPath: string, isFile: boolean) => {
    const fullPath = normalizePath(rawPath);
    if (!fullPath) return;
    const parts = fullPath.split('/').filter(Boolean);
    if (parts.length === 0 || parts.some(isHiddenSegment)) return;

    let currentLevel = root;
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index]!;
      const partPath = parts.slice(0, index + 1).join('/');
      const last = index === parts.length - 1;
      const entryIsFile = last && isFile;

      let existing = currentLevel.find((node) => node.name === part);
      if (!existing) {
        existing = {
          id: partPath,
          name: part,
          path: partPath,
          type: entryIsFile ? 'file' : 'folder',
          children: entryIsFile ? undefined : [],
          status: entryIsFile ? statusMap[partPath] : undefined,
        };
        currentLevel.push(existing);
      } else if (!entryIsFile && existing.type === 'file') {
        // The same path was registered as a file earlier; a folder under it wins.
        existing.type = 'folder';
        existing.children = [];
        existing.status = undefined;
      } else if (entryIsFile && existing.type === 'folder') {
        // A path cannot be both a file and a folder; keep the folder.
        continue;
      } else if (entryIsFile && existing.type === 'file') {
        existing.status = statusMap[partPath];
      }

      if (existing.type === 'folder') {
        existing.children ??= [];
        currentLevel = existing.children;
      }
    }
  };

  for (const folder of folders) addEntry(folder, false);
  for (const path of paths) addEntry(path, true);

  const sortNodes = (nodes: FileNode[]): FileNode[] =>
    [...nodes]
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      })
      .map((node) =>
        node.children ? { ...node, children: sortNodes(node.children) } : node
      );

  return sortNodes(root);
}
