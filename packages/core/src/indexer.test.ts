import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hashText,
  INDEX_PERSIST_DEBOUNCE_MS,
  INDEX_READ_CONCURRENCY,
  VaultIndexer,
} from './indexer';

const makeDisk = (): Record<string, string> => ({
  'notes/architecture.md': '# System Architecture\n\nUses native Git on mobile.',
  'notes/daily.md': '# Daily Log\n\nReviewed architecture and sync state machine.',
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

afterEach(() => {
  vi.useRealTimers();
});

describe('VaultIndexer', () => {
  it('builds search results and persists the cache inside .app-cache', async () => {
    const disk = makeDisk();
    const indexer = new VaultIndexer(makeGit(disk));

    await indexer.syncIndex();

    expect(disk['.app-cache/vault-index.json']).toBeDefined();

    // Title match ranks above body match.
    expect(indexer.search('architecture').map((hit) => hit.path)).toEqual([
      'notes/architecture.md',
      'notes/daily.md',
    ]);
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
    expect(indexer.search('sync engine').map((hit) => hit.path)).toContain('notes/daily.md');
  });

  it('carries note tags on search hits and getTagsForNote', async () => {
    const disk: Record<string, string> = {
      'notes/tagged.md': '# Tagged\n\nPlanning notes for #project/alpha with a #ideas spark.',
    };
    const indexer = new VaultIndexer(makeGit(disk));
    await indexer.syncIndex();

    const hit = indexer.search('tagged')[0];
    expect(hit).toMatchObject({ path: 'notes/tagged.md' });
    expect(hit?.tags).toEqual(['project/alpha', 'ideas']);
    expect(indexer.getTagsForNote('notes/tagged.md')).toEqual(['project/alpha', 'ideas']);
    expect(indexer.getAllTags().map((summary) => summary.tag)).toEqual(['ideas', 'project/alpha']);

    // Tags are computed once and persisted with the note.
    const persisted = JSON.parse(disk['.app-cache/vault-index.json']!);
    expect(persisted.notes['notes/tagged.md'].tags).toEqual(['project/alpha', 'ideas']);
  });

  it('re-indexes a single note without scanning the vault', async () => {
    const disk = makeDisk();
    const git = makeGit(disk);
    const indexer = new VaultIndexer(git);
    await indexer.syncIndex();

    await indexer.updateSingleNote('notes/new.md', '# New Note\n\nFresh content.');

    expect(indexer.search('new note').map((hit) => hit.path)).toEqual(['notes/new.md']);
    expect(git.listAllPaths).toHaveBeenCalledTimes(1); // only the initial sync
    await indexer.flush();
  });

  it('uses cached tags for hits, getTagsForNote and getAllTags without re-extracting', async () => {
    const content = '# Cached\n\nBody without inline tags.';
    const disk: Record<string, string> = {
      'notes/cached.md': content,
      '.app-cache/vault-index.json': JSON.stringify({
        version: 1,
        notes: {
          'notes/cached.md': {
            path: 'notes/cached.md',
            title: 'Cached',
            hash: hashText(content),
            content,
            tags: ['from-cache'],
          },
        },
      }),
    };
    const git = makeGit(disk);
    const indexer = new VaultIndexer(git);

    await indexer.syncIndex();

    expect(indexer.search('cached')[0]?.tags).toEqual(['from-cache']);
    expect(indexer.getTagsForNote('notes/cached.md')).toEqual(['from-cache']);
    expect(indexer.getAllTags()).toEqual([
      { tag: 'from-cache', count: 1, paths: ['notes/cached.md'] },
    ]);
    // Cache already carries tags and matches disk: no rewrite needed.
    expect(git.writeFile).not.toHaveBeenCalled();
  });

  it('loads an old v1 cache without tags, recomputes them and rewrites the cache', async () => {
    const content = '# Tagged\n\nNotes for #project/alpha.';
    const disk: Record<string, string> = {
      'notes/tagged.md': content,
      '.app-cache/vault-index.json': JSON.stringify({
        version: 1,
        notes: {
          'notes/tagged.md': {
            path: 'notes/tagged.md',
            title: 'Tagged',
            hash: hashText(content),
            content,
          },
        },
      }),
    };
    const git = makeGit(disk);
    const indexer = new VaultIndexer(git);

    await indexer.syncIndex();

    expect(indexer.getTagsForNote('notes/tagged.md')).toEqual(['project/alpha']);
    expect(indexer.search('tagged')[0]?.tags).toEqual(['project/alpha']);
    expect(indexer.getAllTags()).toEqual([
      { tag: 'project/alpha', count: 1, paths: ['notes/tagged.md'] },
    ]);

    expect(git.writeFile).toHaveBeenCalledTimes(1);
    const persisted = JSON.parse(disk['.app-cache/vault-index.json']!);
    expect(persisted.notes['notes/tagged.md'].tags).toEqual(['project/alpha']);
  });

  it('updateSingleNote updates search immediately and persists once after the debounce', async () => {
    vi.useFakeTimers();
    const disk = makeDisk();
    const git = makeGit(disk);
    const indexer = new VaultIndexer(git);
    await indexer.syncIndex();
    git.writeFile.mockClear();

    await indexer.updateSingleNote(
      'notes/architecture.md',
      '# System Architecture\n\nNow with #fresh tag.'
    );
    await indexer.updateSingleNote('notes/daily.md', '# Daily Log\n\nAlso #fresh.');

    // In-memory view reflects both edits right away.
    expect(indexer.search('fresh').map((hit) => hit.path)).toEqual([
      'notes/architecture.md',
      'notes/daily.md',
    ]);
    expect(indexer.getTagsForNote('notes/architecture.md')).toEqual(['fresh']);
    expect(indexer.getAllTags()).toEqual([
      { tag: 'fresh', count: 2, paths: ['notes/architecture.md', 'notes/daily.md'] },
    ]);
    expect(git.writeFile).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(INDEX_PERSIST_DEBOUNCE_MS - 1);
    expect(git.writeFile).not.toHaveBeenCalled();

    // A later edit resets the debounce window instead of writing early.
    await indexer.updateSingleNote('notes/daily.md', '# Daily Log\n\nAlso #fresh and #later.');
    await vi.advanceTimersByTimeAsync(1);
    expect(git.writeFile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(INDEX_PERSIST_DEBOUNCE_MS - 2);
    expect(git.writeFile).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(git.writeFile).toHaveBeenCalledTimes(1);
    const persisted = JSON.parse(disk['.app-cache/vault-index.json']!);
    expect(persisted.notes['notes/architecture.md'].tags).toEqual(['fresh']);
    expect(persisted.notes['notes/daily.md'].tags).toEqual(['fresh', 'later']);
  });

  it('flush persists immediately, cancels the pending timer and is a no-op when clean', async () => {
    vi.useFakeTimers();
    const disk = makeDisk();
    const git = makeGit(disk);
    const indexer = new VaultIndexer(git);
    await indexer.syncIndex();
    git.writeFile.mockClear();

    await indexer.updateSingleNote('notes/new.md', '# New\n\n#flushme');
    expect(git.writeFile).not.toHaveBeenCalled();

    await indexer.flush();
    expect(git.writeFile).toHaveBeenCalledTimes(1);
    const persisted = JSON.parse(disk['.app-cache/vault-index.json']!);
    expect(persisted.notes['notes/new.md'].tags).toEqual(['flushme']);

    // The debounced timer was cancelled, so nothing fires later.
    await vi.advanceTimersByTimeAsync(INDEX_PERSIST_DEBOUNCE_MS * 3);
    expect(git.writeFile).toHaveBeenCalledTimes(1);

    // Clean flush does not write again.
    await indexer.flush();
    expect(git.writeFile).toHaveBeenCalledTimes(1);
  });

  it('syncIndex cancels a pending debounced write and persists dirty changes once', async () => {
    vi.useFakeTimers();
    const disk = makeDisk();
    const git = makeGit(disk);
    const indexer = new VaultIndexer(git);
    await indexer.syncIndex();
    git.writeFile.mockClear();

    const updated = '# System Architecture\n\nNow mentions #synced.';
    disk['notes/architecture.md'] = updated;
    await indexer.updateSingleNote('notes/architecture.md', updated);
    expect(git.writeFile).not.toHaveBeenCalled();

    await indexer.syncIndex();
    expect(git.writeFile).toHaveBeenCalledTimes(1);
    const persisted = JSON.parse(disk['.app-cache/vault-index.json']!);
    expect(persisted.notes['notes/architecture.md'].tags).toEqual(['synced']);

    // Pending timer was cancelled: nothing else fires after the debounce window.
    await vi.advanceTimersByTimeAsync(INDEX_PERSIST_DEBOUNCE_MS * 3);
    expect(git.writeFile).toHaveBeenCalledTimes(1);
  });

  it('keeps ranking, snippets and tags identical for case-insensitive search', async () => {
    const disk = {
      'notes/alpha.md': `# Alpha\n\n${'a'.repeat(80)} needle ${'b'.repeat(80)} #tag-one`,
      'notes/beta.md': '# Beta Needle\n\nshort needle body.',
      'notes/gamma.md': '# Gamma\n\nNothing matching here.',
    };
    const indexer = new VaultIndexer(makeGit(disk));
    await indexer.syncIndex();

    expect(indexer.search('NEEDLE')).toEqual([
      {
        path: 'notes/beta.md',
        title: 'Beta Needle',
        score: 50,
        snippet: '# Beta Needle short needle body.',
        tags: [],
      },
      {
        path: 'notes/alpha.md',
        title: 'Alpha',
        score: 10,
        snippet: `…${'a'.repeat(54)} needle ${'b'.repeat(48)}…`,
        tags: ['tag-one'],
      },
    ]);
    expect(indexer.search('needle body').map((hit) => hit.path)).toEqual(['notes/beta.md']);
  });

  it('reads changed notes with bounded concurrency and deterministic order', async () => {
    const disk: Record<string, string> = {};
    for (let index = 0; index < 20; index++) {
      const name = String(index).padStart(2, '0');
      disk[`notes/note-${name}.md`] = `# Note ${index}\n\nshared body ${index}`;
    }
    let inFlight = 0;
    let maxInFlight = 0;
    const git = {
      listAllPaths: vi.fn(async () => Object.keys(disk)),
      readFile: vi.fn(async (path: string) => {
        if (!(path in disk)) throw new Error('ENOENT');
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        return disk[path]!;
      }),
      writeFile: vi.fn(async (path: string, data: string) => {
        disk[path] = data;
      }),
    };
    const indexer = new VaultIndexer(git);

    await indexer.syncIndex();

    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(INDEX_READ_CONCURRENCY);
    expect(indexer.search('shared').map((hit) => hit.path)).toEqual(
      Object.keys(disk).filter((path) => path.endsWith('.md'))
    );

    // Incremental sync still drops deleted notes and picks up changed ones.
    disk['notes/note-05.md'] = '# Note 5\n\nchanged content';
    delete disk['notes/note-07.md'];
    maxInFlight = 0;

    await indexer.syncIndex();

    expect(maxInFlight).toBeLessThanOrEqual(INDEX_READ_CONCURRENCY);
    expect(indexer.search('changed').map((hit) => hit.path)).toEqual(['notes/note-05.md']);
    expect(indexer.search('shared').map((hit) => hit.path)).toEqual(
      Object.keys(disk).filter(
        (path) =>
          path.endsWith('.md') &&
          path !== 'notes/note-05.md' &&
          path !== 'notes/note-07.md'
      )
    );
  });

  it('propagates read errors from unreadable notes', async () => {
    const disk = makeDisk();
    const git = makeGit(disk);
    git.listAllPaths.mockResolvedValue([...Object.keys(disk), 'notes/missing.md']);
    const indexer = new VaultIndexer(git);

    await expect(indexer.syncIndex()).rejects.toThrow('ENOENT');
  });
});
