import { describe, expect, it, vi } from 'vitest';
import { findOrphanedAssets, pruneOrphanedAssets } from './asset-gc';

describe('findOrphanedAssets & pruneOrphanedAssets', () => {
  it('identifies unreferenced assets while preserving linked ones', async () => {
    const files: Record<string, string> = {
      'notes/active.md':
        'Check ![[keep-wiki.webp|400]] and ![alt](assets/2026-12/keep-std.webp)',
      'assets/2026-12/keep-wiki.webp': '<binary>',
      'assets/2026-12/keep-std.webp': '<binary>',
      'assets/2026-11/deleted-note-img.webp': '<binary>',
    };

    const mockGit = {
      listAllPaths: vi.fn(async () => Object.keys(files)),
      readFile: vi.fn(async (path: string) => files[path]!),
      deletePath: vi.fn(async (path: string) => {
        delete files[path];
      }),
    };

    const scan = await findOrphanedAssets(mockGit);

    expect(scan.totalAssets).toBe(3);
    expect(scan.referencedAssets.sort()).toEqual([
      'assets/2026-12/keep-std.webp',
      'assets/2026-12/keep-wiki.webp',
    ]);
    expect(scan.orphanedAssets).toEqual(['assets/2026-11/deleted-note-img.webp']);

    const removed = await pruneOrphanedAssets(mockGit, scan.orphanedAssets);
    expect(removed).toBe(1);
    expect(mockGit.deletePath).toHaveBeenCalledWith(
      'assets/2026-11/deleted-note-img.webp'
    );
  });

  it('ignores external image urls', async () => {
    const files: Record<string, string> = {
      'notes/active.md': '![remote](https://example.com/a.png) ![data](data:image/png;base64,xx)',
      'assets/local.webp': '<binary>',
    };
    const mockGit = {
      listAllPaths: vi.fn(async () => Object.keys(files)),
      readFile: vi.fn(async (path: string) => files[path]!),
    };

    const scan = await findOrphanedAssets(mockGit);
    expect(scan.orphanedAssets).toEqual(['assets/local.webp']);
  });

  it('never deletes outside assets/', async () => {
    const mockGit = { deletePath: vi.fn(async (_path: string) => {}) };

    const removed = await pruneOrphanedAssets(mockGit, [
      'notes/important.md',
      'assets/orphan.webp',
    ]);

    expect(removed).toBe(1);
    expect(mockGit.deletePath).toHaveBeenCalledTimes(1);
    expect(mockGit.deletePath).toHaveBeenCalledWith('assets/orphan.webp');
  });
});
