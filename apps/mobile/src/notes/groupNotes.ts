import { buildTree, type TreeNode } from "@md/shared";

export type NoteListRow =
  | {
      kind: "folder";
      key: string;
      path: string;
      name: string;
      depth: number;
      collapsed: boolean;
    }
  | { kind: "file"; key: string; path: string; name: string; depth: number };

export function flattenNoteTree(
  notes: string[],
  collapsed: ReadonlySet<string> = new Set(),
): NoteListRow[] {
  const tree = buildTree(
    notes.map((path) => ({ path, content: "", committed: null })),
    [],
  );
  const rows: NoteListRow[] = [];
  const walk = (nodes: TreeNode[], depth: number) => {
    for (const node of nodes) {
      if (node.type === "folder") {
        const isCollapsed = collapsed.has(node.path);
        rows.push({
          kind: "folder",
          key: `folder:${node.path}`,
          path: node.path,
          name: node.name,
          depth,
          collapsed: isCollapsed,
        });
        if (!isCollapsed) walk(node.children, depth + 1);
      } else {
        rows.push({
          kind: "file",
          key: `file:${node.path}`,
          path: node.path,
          name: node.name,
          depth,
        });
      }
    }
  };
  walk(tree, 0);
  return rows;
}
