import type { NativeGitPort } from './port';
import { extractTags, type TagSummary } from './tags';

export interface IndexedNote {
  path: string;
  title: string;
  hash: string;
  content: string;
  /** Derived once at index/update time and persisted with the note. */
  tags: string[];
}

export interface SearchHit {
  path: string;
  title: string;
  score: number;
  snippet: string;
  /** Tags on the note (inline `#tag` and YAML frontmatter). */
  tags: string[];
}

interface SerializedIndex {
  version: 1;
  notes: Record<string, IndexedNote>;
}

/** Persisted note shape, including v1 entries written before `tags` existed. */
interface CachedNote {
  title?: unknown;
  hash?: unknown;
  content?: unknown;
  tags?: unknown;
}

interface LowercaseNote {
  title: string;
  path: string;
  body: string;
}

export const INDEX_FILE_PATH = '.app-cache/vault-index.json';

/** Coalesces bursts of autosave updates into a single cache write. */
export const INDEX_PERSIST_DEBOUNCE_MS = 1500;

/** Maximum number of note files read at once during `syncIndex()`. */
export const INDEX_READ_CONCURRENCY = 8;

/**
 * FNV-1a: tiny, synchronous, and good enough to skip unchanged notes during a
 * sync or branch switch. Not a security hash.
 */
export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function extractTitle(path: string, content: string): string {
  const heading = content.match(/^#\s+(.+)$/m);
  if (heading?.[1]) return heading[1].trim();
  return path.split('/').pop()?.replace(/\.md$/i, '') ?? path;
}

function normalizeNote(path: string, content: string): IndexedNote {
  return {
    path,
    title: extractTitle(path, content),
    hash: hashText(content),
    content,
    tags: extractTags(content),
  };
}

function lowercaseNote(note: IndexedNote): LowercaseNote {
  return {
    title: note.title.toLowerCase(),
    path: note.path.toLowerCase(),
    body: note.content.toLowerCase(),
  };
}

function matchesEveryTerm(lower: LowercaseNote, terms: readonly string[]): boolean {
  return terms.every(
    (term) =>
      lower.title.includes(term) || lower.path.includes(term) || lower.body.includes(term)
  );
}

function scoreNote(lower: LowercaseNote, terms: readonly string[]): number {
  let score = 0;
  for (const term of terms) {
    if (lower.title === term) score += 100;
    else if (lower.title.includes(term)) score += 40;
    if (lower.path.includes(term)) score += 15;
    if (lower.body.includes(term)) score += 10;
  }
  return score;
}

function buildSnippet(content: string, matchIndex: number, radius = 55): string {
  const start = Math.max(0, matchIndex - radius);
  const end = Math.min(content.length, matchIndex + radius);
  const slice = content.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${slice}${end < content.length ? '…' : ''}`;
}

/** Same ordering/counts as `collectTags`, but from already-extracted tags. */
function summarizeTags(notes: Iterable<IndexedNote>): TagSummary[] {
  const byTag = new Map<string, TagSummary>();
  for (const note of notes) {
    for (const tag of note.tags) {
      const existing = byTag.get(tag);
      if (existing) {
        existing.count += 1;
        existing.paths.push(note.path);
      } else {
        byTag.set(tag, { tag, count: 1, paths: [note.path] });
      }
    }
  }
  return Array.from(byTag.values()).sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag)
  );
}

function parseCachedNote(
  path: string,
  raw: CachedNote | null | undefined
): { note: IndexedNote; upgraded: boolean } | null {
  if (!raw || typeof raw !== 'object' || typeof raw.content !== 'string') return null;
  if (Array.isArray(raw.tags)) {
    return {
      note: {
        path,
        title: typeof raw.title === 'string' ? raw.title : extractTitle(path, raw.content),
        hash: typeof raw.hash === 'string' ? raw.hash : hashText(raw.content),
        content: raw.content,
        tags: raw.tags.filter((tag): tag is string => typeof tag === 'string'),
      },
      upgraded: false,
    };
  }
  // Older v1 cache without tags: recompute now and mark the cache for rewrite.
  return { note: normalizeNote(path, raw.content), upgraded: true };
}

/**
 * Maps items with at most `limit` pending calls, preserving input order in the
 * result. On the first failure it stops starting new work, waits for in-flight
 * calls to settle, then rethrows that error.
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  let failed = false;
  let firstError: unknown;

  const worker = async (): Promise<void> => {
    while (!failed) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await mapper(items[index]!, index);
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
        }
        return;
      }
    }
  };

  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (failed) throw firstError;
  return results;
}

/**
 * Incremental full-text search index persisted inside
 * `.app-cache/vault-index.json` (ignored by git, rebuilt per device).
 *
 * The cache is derived from Markdown files, so losing an unflushed write on
 * process death is safe: the next `syncIndex()` rebuilds it from the vault.
 */
export class VaultIndexer {
  private notes = new Map<string, IndexedNote>();
  /** Lowercased search fields, derived lazily and never persisted. */
  private lowercaseNotes = new Map<string, LowercaseNote>();
  private dirty = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  /** Serializes cache writes so an older snapshot can never land last. */
  private persistChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly git: Pick<NativeGitPort, 'listAllPaths' | 'readFile' | 'writeFile'>
  ) {}

  /**
   * Loads the cached index, then re-indexes only added, changed or deleted
   * Markdown notes. Call after opening a vault, pullRebase or checkoutBranch.
   */
  async syncIndex(): Promise<void> {
    // A full sync supersedes a pending debounced write; wait for any write
    // already in flight so loadFromCache reads a complete file.
    this.cancelScheduledPersist();
    await this.persistChain;

    await this.loadFromCache();

    const allPaths = await this.git.listAllPaths();
    const markdownPaths = allPaths.filter((path) => path.toLowerCase().endsWith('.md'));
    const markdownSet = new Set(markdownPaths);

    for (const cachedPath of Array.from(this.notes.keys())) {
      if (!markdownSet.has(cachedPath)) {
        this.notes.delete(cachedPath);
        this.lowercaseNotes.delete(cachedPath);
        this.dirty = true;
      }
    }

    // Snapshot identity lets us skip notes the editor updated while reads
    // were in flight, so a stale read never clobbers a newer in-memory edit.
    const previousNotes = markdownPaths.map((path) => this.notes.get(path));
    const contents = await mapWithConcurrency(markdownPaths, INDEX_READ_CONCURRENCY, (path) =>
      this.git.readFile(path)
    );

    for (let index = 0; index < markdownPaths.length; index++) {
      const path = markdownPaths[index]!;
      const existing = previousNotes[index];
      if (this.notes.get(path) !== existing) continue;

      const content = contents[index]!;
      if (existing && existing.hash === hashText(content)) continue;

      this.notes.set(path, normalizeNote(path, content));
      this.lowercaseNotes.delete(path);
      this.dirty = true;
    }

    // Cancel a timer scheduled by an edit that landed during the reads; the
    // write below includes that edit. Edits arriving during the write itself
    // schedule a fresh timer, so they are not lost.
    this.cancelScheduledPersist();
    if (this.dirty) await this.persistNow();
  }

  /**
   * Re-indexes one note immediately in memory and schedules one debounced
   * cache write. Autosave calls this after every ~500 ms pause, so persisting
   * synchronously would rewrite the whole JSON cache on every edit.
   */
  async updateSingleNote(path: string, content: string): Promise<void> {
    this.notes.set(path, normalizeNote(path, content));
    this.lowercaseNotes.delete(path);
    this.schedulePersist();
  }

  /**
   * Cancels any pending debounced write and persists dirty changes now.
   * Call before backgrounding/killing the app; if it dies earlier the cache is
   * simply rebuilt on the next sync because it is derived data.
   */
  async flush(): Promise<void> {
    this.cancelScheduledPersist();
    await this.persistNow();
  }

  /** Case-insensitive multi-term search across titles, paths and bodies. */
  search(query: string, limit = 20): SearchHit[] {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const firstTerm = terms[0];
    if (!firstTerm) return [];

    const hits: SearchHit[] = [];

    for (const note of this.notes.values()) {
      const lower = this.lowercaseFor(note);
      if (!matchesEveryTerm(lower, terms)) continue;

      const firstBodyIndex = lower.body.indexOf(firstTerm);
      const snippet =
        firstBodyIndex >= 0
          ? buildSnippet(note.content, firstBodyIndex)
          : note.content.slice(0, 110).replace(/\s+/g, ' ');

      hits.push({
        path: note.path,
        title: note.title,
        score: scoreNote(lower, terms),
        snippet,
        tags: [...note.tags],
      });
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** Tags of one indexed note (frontmatter + inline `#tags`). */
  getTagsForNote(path: string): string[] {
    const note = this.notes.get(path);
    return note ? [...note.tags] : [];
  }

  /** Every tag in the vault with note counts, most used first. */
  getAllTags(): TagSummary[] {
    return summarizeTags(this.notes.values());
  }

  private lowercaseFor(note: IndexedNote): LowercaseNote {
    const cached = this.lowercaseNotes.get(note.path);
    if (cached) return cached;
    const computed = lowercaseNote(note);
    this.lowercaseNotes.set(note.path, computed);
    return computed;
  }

  private schedulePersist(): void {
    this.dirty = true;
    // Trailing debounce: each edit resets the single timer, so continuous
    // typing produces one write after the user pauses.
    this.cancelScheduledPersist();
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      // Cache is derived: a failed background write must not crash the app.
      // `persistNow` keeps `dirty` set so the next edit/flush/sync retries.
      void this.persistNow().catch(() => {});
    }, INDEX_PERSIST_DEBOUNCE_MS);
  }

  private cancelScheduledPersist(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
  }

  private async loadFromCache(): Promise<void> {
    try {
      const raw = await this.git.readFile(INDEX_FILE_PATH);
      const parsed = JSON.parse(raw) as {
        version?: unknown;
        notes?: Record<string, CachedNote | null> | null;
      };
      if (parsed.version !== 1 || !parsed.notes || typeof parsed.notes !== 'object') return;

      const notes = new Map<string, IndexedNote>();
      let upgraded = false;
      for (const [path, rawNote] of Object.entries(parsed.notes)) {
        const cached = parseCachedNote(path, rawNote);
        if (!cached) continue;
        notes.set(path, cached.note);
        if (cached.upgraded) upgraded = true;
      }
      this.notes = notes;
      this.lowercaseNotes.clear();
      if (upgraded) this.dirty = true;
    } catch {
      // First launch (or corrupted cache): rebuild from the vault.
    }
  }

  private async persistNow(): Promise<void> {
    const run = async (): Promise<void> => {
      if (!this.dirty) return;
      const payload: SerializedIndex = {
        version: 1,
        notes: Object.fromEntries(this.notes.entries()),
      };
      const serialized = JSON.stringify(payload);
      this.dirty = false;
      try {
        await this.git.writeFile(INDEX_FILE_PATH, serialized);
      } catch (error) {
        this.dirty = true;
        throw error;
      }
    };
    const next = this.persistChain.then(run, run);
    this.persistChain = next.catch(() => {});
    return next;
  }
}
