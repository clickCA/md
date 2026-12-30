import { describe, expect, it, vi } from 'vitest';
import { VaultIndexer } from './indexer';

const makeDisk = (): Record<string, string> => ({
  'notes/architecture.md': '# System Architecture\n\nUses native Git on mobile.',
  'notes/daily.md':
    '# Daily Log\n\nReviewed [[architecture]] and sync state machine.',
});

const makeGit = (disk: Record<string, string>) => ({
  listAllPaths: vi.fn(async () => Object.keys(disk)),
  readFile: vi.fn(async (path: string) => {
    if (!(path in disk)) throw new Error('ENOENT');
    return disk[path]!;
  }),
  writeFile: vi.fn(async (path: string, data: string) => {
    disk[path] = data;
  }),
});

describe('VaultIndexer', () => {
  it('builds search, backlinks, and persists the cache inside .app-cache', async () => {
    const disk = makeDisk();
    const indexer = new VaultIndexer(makeGit(disk));

    await indexer.syncIndex();

    expect(disk['.app-cache/vault-index.json']).toBeDefined();

    // Title match ranks above body match.
    expect(indexer.search('architecture').map((hit) => hit.path)).toEqual([
      'notes/architecture.md',
      'notes/daily.md',
    ]);

    expect(indexer.getBacklinks('notes/architecture.md')).toHaveLength(1);
    expect(indexer.getBacklinks('notes/architecture.md')[0]).toMatchObject({
      sourcePath: 'notes/daily.md',
      sourceTitle: 'Daily Log',
    });
  });

  it('is incremental: updates changed notes and drops deleted ones', async () => {
    const disk = makeDisk();
    const indexer = new VaultIndexer(makeGit(disk));
    await indexer.syncIndex();
    expect(indexer.search('architecture')).toHaveLength(2);

    disk['notes/daily.md'] = '# Daily Log\n\nNow about the sync engine.';
    delete disk['notes/architecture.md'];

    await indexer.syncIndex();

    expect(indexer.search('architecture')).toHaveLength(0);
    expect(indexer.search('sync engine').map((hit) => hit.path)).toContain(
      'notes/daily.md'
    );
    expect(indexer.getBacklinks('notes/architecture.md')).toEqual([]);
  });

  it('lists all notes for an empty quick-switcher query', async () => {
    const disk = makeDisk();
    const indexer = new VaultIndexer(makeGit(disk));
    await indexer.syncIndex();

    expect(indexer.listAllNotes().map((hit) => hit.path)).toEqual([
      'notes/architecture.md',
      'notes/daily.md',
    ]);
    expect(indexer.listAllNotes(1).map((hit) => hit.path)).toEqual([
      'notes/architecture.md',
    ]);
    expect(indexer.listAllNotes()[0]).toMatchObject({
      title: 'System Architecture',
      snippet: 'notes/architecture.md',
      score: 1,
    });
  });

  it('carries note tags on search hits and quick-switcher notes', async () => {
    const disk = {
      'notes/tagged.md': '# Tagged\n\nPlanning notes for #project/alpha with a #ideas spark.',
    };
    const indexer = new VaultIndexer(makeGit(disk));
    await indexer.syncIndex();

    const hit = indexer.search('tagged')[0];
    expect(hit).toMatchObject({ path: 'notes/tagged.md' });
    expect(hit?.tags).toEqual(expect.arrayContaining(['project/alpha', 'ideas']));
    expect(indexer.listAllNotes()[0]?.tags).toEqual(expect.arrayContaining(['project/alpha', 'ideas']));
  });

  it('re-indexes a single note without scanning the vault', async () => {
    const disk = makeDisk();
    const git = makeGit(disk);
    const indexer = new VaultIndexer(git);
    await indexer.syncIndex();

    await indexer.updateSingleNote(
      'notes/new.md',
      '# New Note\n\nLinks to [[roadmap]] and [[architecture]].'
    );

    expect(indexer.search('new note').map((hit) => hit.path)).toEqual(['notes/new.md']);
    expect(git.listAllPaths).toHaveBeenCalledTimes(1); // only the initial sync
    expect(indexer.getBacklinks('notes/architecture.md').map((entry) => entry.sourcePath)).toContain('notes/new.md');
  });
});
