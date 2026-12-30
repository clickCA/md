import { describe, expect, it } from 'vitest';
import { buildObsidianTree } from './tree';
import type { FileNode } from './tree';

const flatten = (nodes: FileNode[], acc: string[] = []): string[] => {
  for (const node of nodes) {
    acc.push(`${node.type}:${node.path}`);
    if (node.children) flatten(node.children, acc);
  }
  return acc;
};

describe('buildObsidianTree', () => {
  it('builds a nested tree with folders sorted above files', () => {
    const tree = buildObsidianTree([
      'Welcome.md',
      'Projects/Alpha.md',
      'Projects/Sub/Beta.md',
      'Journal/2026-12-19.md',
      'Archive/old.md',
    ]);

    expect(tree.map((node) => node.name)).toEqual([
      'Archive',
      'Journal',
      'Projects',
      'Welcome.md',
    ]);
    expect(flatten(tree)).toEqual([
      'folder:Archive',
      'file:Archive/old.md',
      'folder:Journal',
      'file:Journal/2026-12-19.md',
      'folder:Projects',
      'folder:Projects/Sub',
      'file:Projects/Sub/Beta.md',
      'file:Projects/Alpha.md',
      'file:Welcome.md',
    ]);
  });

  it('sorts naturally and case-insensitively', () => {
    const tree = buildObsidianTree(['note10.md', 'note2.md', 'Note1.md']);
    expect(tree.map((node) => node.name)).toEqual(['Note1.md', 'note2.md', 'note10.md']);
  });

  it('attaches statuses to files only', () => {
    const tree = buildObsidianTree(
      ['Projects/Alpha.md', 'Projects/Beta.md', 'Inbox.md'],
      { 'Projects/Alpha.md': 'M', 'Projects/Beta.md': 'C', 'Inbox.md': 'U' }
    );

    const projects = tree.find((node) => node.name === 'Projects');
    expect(projects?.status).toBeUndefined();
    expect(projects?.children?.map((node) => [node.name, node.status])).toEqual([
      ['Alpha.md', 'M'],
      ['Beta.md', 'C'],
    ]);
    expect(tree.find((node) => node.name === 'Inbox.md')?.status).toBe('U');
  });

  it('ignores .git and .app-cache contents', () => {
    const tree = buildObsidianTree([
      '.git/HEAD',
      '.app-cache/index.json',
      'notes/today.md',
    ]);
    expect(flatten(tree)).toEqual(['folder:notes', 'file:notes/today.md']);
  });

  it('normalizes backslashes and leading ./ segments', () => {
    const tree = buildObsidianTree(['.\\Notes\\today.md']);
    expect(flatten(tree)).toEqual(['folder:Notes', 'file:Notes/today.md']);
  });

  it('does not duplicate shared folders and keeps deeper paths', () => {
    const tree = buildObsidianTree(['a/b.md', 'a/c.md', 'a/d/e.md']);
    const a = tree.find((node) => node.name === 'a');
    expect(a?.children?.map((node) => node.path)).toEqual(['a/d', 'a/b.md', 'a/c.md']);
  });

  it('keeps a folder when a path collides with a file of the same name', () => {
    const tree = buildObsidianTree(['notes', 'notes/today.md']);
    const notes = tree.find((node) => node.path === 'notes');
    expect(notes?.type).toBe('folder');
    expect(notes?.children?.map((node) => node.path)).toEqual(['notes/today.md']);
  });

  it('returns an empty tree for empty input', () => {
    expect(buildObsidianTree([])).toEqual([]);
  });

  it('hides dotfiles and hidden folders anywhere in the tree', () => {
    const tree = buildObsidianTree([
      '.gitignore',
      '.gitattributes',
      'Projects/.DS_Store',
      'Projects/.hidden/note.md',
      '.obsidian/app.json',
      'Welcome.md',
    ]);
    expect(flatten(tree)).toEqual(['file:Welcome.md']);
  });

  it('includes empty folders from the folders list, sorted with other folders', () => {
    const tree = buildObsidianTree(
      ['Welcome.md', 'Projects/Alpha.md'],
      { 'Projects/Alpha.md': 'M' },
      ['Projects', 'Archive', 'Archive/2025', 'Empty', '.git', '.app-cache']
    );
    expect(flatten(tree)).toEqual([
      'folder:Archive',
      'folder:Archive/2025',
      'folder:Empty',
      'folder:Projects',
      'file:Projects/Alpha.md',
      'file:Welcome.md',
    ]);
    const archive = tree.find((node) => node.path === 'Archive');
    expect(archive?.children?.map((node) => node.name)).toEqual(['2025']);
  });

  it('treats a folder path with a matching file path as a folder', () => {
    const tree = buildObsidianTree(['Inbox', 'Inbox/Note.md'], { 'Inbox/Note.md': 'U' }, ['Inbox']);
    expect(flatten(tree)).toEqual(['folder:Inbox', 'file:Inbox/Note.md']);
  });
});
