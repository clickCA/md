export type ChangeStatus = 'M' | 'U' | 'C';

export interface FileNode {
  id: string;
  name: string;
  path: string;
  type: 'file' | 'folder';
  children?: FileNode[];
  status?: ChangeStatus; // Modified, Untracked, Conflicted
}

const IGNORED_PREFIXES = ['.git/', '.app-cache/'];

/**
 * Turns raw repository file paths into a nested folder tree.
 *
 * Folders are sorted above files at every level, `.md` extensions are kept in
 * `name` (the UI strips them for display), and conflict/modified badges are
 * attached from `statusMap`.
 */
export function buildObsidianTree(
  paths: string[],
  statusMap: Record<string, ChangeStatus> = {}
): FileNode[] {
  const root: FileNode[] = [];

  for (const rawPath of paths) {
    const fullPath = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!fullPath) continue;
    if (IGNORED_PREFIXES.some((prefix) => fullPath.startsWith(prefix))) continue;

    const parts = fullPath.split('/').filter(Boolean);
    let currentLevel = root;
    let currentPath = '';

    parts.forEach((part, index) => {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isFile = index === parts.length - 1;

      let existing = currentLevel.find((node) => node.name === part);
      if (!existing) {
        existing = {
          id: currentPath,
          name: part,
          path: currentPath,
          type: isFile ? 'file' : 'folder',
          children: isFile ? undefined : [],
          status: isFile ? statusMap[currentPath] : undefined,
        };
        currentLevel.push(existing);
      } else if (!isFile && existing.type === 'file') {
        // The same path was registered as a file earlier; a folder under it wins.
        existing.type = 'folder';
        existing.children = [];
        existing.status = undefined;
      } else if (isFile && existing.type === 'folder') {
        // A path cannot be both a file and a folder; keep the folder.
        return;
      }

      if (!isFile) currentLevel = existing.children!;
    });
  }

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
