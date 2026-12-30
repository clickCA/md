import type { NativeGitPort, RepoState } from '@md/core';

const SEED_FILES: Record<string, string> = {
  'Welcome.md': `# Welcome

This is your vault. Every note is a plain Markdown file on disk, and the whole
vault syncs through an ordinary Git remote.

- Click the sync pill in the top right to open the Git drawer.
- Conflicted notes open in the three-way resolver instead of the editor.
- Everything you type is written straight back to the file.

No lock-in, no proprietary format, no database of record.
`,
  'Projects/Alpha.md': `# Alpha

## Goals

- [x] Sketch the folder tree
- [ ] Wire the slide-over drawer
- [ ] Polish the conflict cards

> Keep the canvas calm: no toolbars while writing.
`,
  'Projects/Beta.md': `# Beta

Ideas parked for the next cycle:

1. Command palette
2. Backlinks panel
3. Daily notes shortcut
`,
  'Journal/2026-12-19.md': `# 2026-12-19

Started the rebuild from the blueprint today. The tree builder and the
conflict parser are covered by tests; the UI is next.
`,
  'Inbox.md': `# Inbox

Quick capture goes here.
`,
  'Shared/Meeting Notes.md': `# Meeting Notes

<<<<<<< HEAD
Action items from the desktop sync review:
- Ship the slide-over Git drawer
- Debounce autosave
=======
Action items from the mobile sync review:
- Add the swipe drawer shell
- Verify the JGit rebase flow
>>>>>>> origin/main

Follow-up next week.
`,
};

// The committed (HEAD) version of the demo vault. Alpha differs from the
// working copy and Inbox is untracked, so the diff viewer has something to
// show out of the box.
const HEAD_SEED_FILES: Record<string, string> = { ...SEED_FILES };
HEAD_SEED_FILES['Projects/Alpha.md'] = `# Alpha

## Goals

- [x] Sketch the folder tree
- [ ] Wire the slide-over drawer

> Keep the canvas calm: no toolbars while writing.
`;
delete HEAD_SEED_FILES['Inbox.md'];

export interface MockGitOptions {
  /** Simulated network latency in ms. */
  latency?: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * In-memory NativeGitPort used by the browser build (and by UI tests). It
 * behaves like a small git working tree so the whole interface is demoable
 * without a backend.
 */
export function createMockGitPort({ latency = 0 }: MockGitOptions = {}): NativeGitPort {
  const files = new Map<string, string>(Object.entries(SEED_FILES));
  const headFiles = new Map<string, string>(Object.entries(HEAD_SEED_FILES));
  const folders = new Set(['Archive', 'Journal', 'Projects', 'Shared']);
  const branches = ['main', 'feature/sync-pill', 'docs/conflict-helpers'];
  let branch = 'main';
  let ahead = 1;
  let behind = 2;
  let remoteUrl: string | null = null;
  let changes: RepoState['changes'] = [
    { path: 'Projects/Alpha.md', status: 'M' },
    { path: 'Inbox.md', status: 'U' },
    { path: 'Shared/Meeting Notes.md', status: 'C' },
  ];

  const wait = async () => {
    if (latency > 0) await sleep(latency);
  };

  const state = (): RepoState => ({
    branch,
    branches: [...branches],
    ahead,
    behind,
    changes: changes.map((change) => ({ ...change })),
    hasConflicts: changes.some((change) => change.status === 'C'),
  });

  const markLocal = (path: string) => {
    const existing = changes.find((change) => change.path === path);
    if (existing) return; // modified/untracked/conflicted already
    changes.push({ path, status: 'M' });
  };

  return {
    async listAllPaths() {
      await wait();
      return [...files.keys()];
    },

    async listFolders() {
      await wait();
      return [...folders].sort();
    },

    async createFolder(path) {
      await wait();
      const parts = path.split('/').filter(Boolean);
      for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join('/'));
    },

    async readFile(path) {
      await wait();
      const content = files.get(path);
      if (content === undefined) throw new Error(`File not found: ${path}`);
      return content;
    },

    async writeFile(path, content) {
      await wait();
      files.set(path, content);
      const parts = path.split('/').filter(Boolean);
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'));
      markLocal(path);
    },

    async deletePath(path) {
      await wait();
      const inside = (candidate: string) =>
        candidate === path || candidate.startsWith(`${path}/`);
      for (const key of [...files.keys()]) if (inside(key)) files.delete(key);
      for (const folder of [...folders]) if (inside(folder)) folders.delete(folder);
      changes = changes.filter((change) => !inside(change.path));
    },

    async renamePath(oldPath, newPath) {
      await wait();
      const content = files.get(oldPath);
      if (content !== undefined) {
        files.delete(oldPath);
        files.set(newPath, content);
      } else {
        const inside = (candidate: string) =>
          candidate === oldPath || candidate.startsWith(`${oldPath}/`);
        const rewrite = (candidate: string) =>
          candidate === oldPath ? newPath : `${newPath}${candidate.slice(oldPath.length)}`;
        for (const folder of [...folders]) {
          if (inside(folder)) {
            folders.delete(folder);
            folders.add(rewrite(folder));
          }
        }
        for (const key of [...files.keys()]) {
          if (!inside(key)) continue;
          const value = files.get(key)!;
          files.delete(key);
          files.set(rewrite(key), value);
        }
      }
      // Moving a folder also moves any committed files inside it, so the diff
      // does not pretend every moved note was rewritten.
      for (const key of [...headFiles.keys()]) {
        if (key === oldPath || key.startsWith(`${oldPath}/`)) {
          const value = headFiles.get(key)!;
          headFiles.delete(key);
          const rewritten = key === oldPath ? newPath : `${newPath}${key.slice(oldPath.length)}`;
          headFiles.set(rewritten, value);
        }
      }
      changes = changes.map((change) => {
        if (change.path === oldPath) return { ...change, path: newPath };
        if (change.path.startsWith(`${oldPath}/`)) {
          return { ...change, path: `${newPath}${change.path.slice(oldPath.length)}` };
        }
        return change;
      });
    },

    async getRepoState() {
      await wait();
      return state();
    },

    async readFileAtHead(path) {
      await wait();
      return headFiles.get(path) ?? null;
    },

    async fetch() {
      await wait();
      behind = Math.max(behind, 2);
      return state();
    },

    async pullRebase() {
      await wait();
      behind = 0;
      return state();
    },

    async commitAndPush(_message) {
      await wait();
      headFiles.clear();
      for (const [path, content] of files) headFiles.set(path, content);
      changes = [];
      ahead = 0;
      return state();
    },

    async checkoutBranch(name, _autoStash) {
      await wait();
      if (!branches.includes(name)) throw new Error(`Unknown branch: ${name}`);
      branch = name;
      return state();
    },

    async createBranch(name) {
      await wait();
      if (!branches.includes(name)) branches.push(name);
      branch = name;
      return state();
    },

    async markResolved(path, finalContent) {
      await wait();
      files.set(path, finalContent);
      changes = changes.map((change) =>
        change.path === path ? { ...change, status: 'M' } : change
      );
    },

    async continueRebaseOrMerge() {
      await wait();
      changes = changes.filter((change) => change.status !== 'C');
      behind = 0;
      return state();
    },

    async abortRebaseOrMerge() {
      await wait();
      changes = changes.filter((change) => change.status !== 'C');
      behind = 2;
      return state();
    },

    async getRemoteUrl() {
      await wait();
      return remoteUrl;
    },

    async setRemoteUrl(url, initialPush = false) {
      await wait();
      remoteUrl = url;
      if (initialPush) {
        changes = [];
        ahead = 0;
      }
      return state();
    },
  };
}
