import type { NativeGitPort } from './port';
import { collectTags, extractTags, type TagSummary } from './tags';
import { extractWikiLinks } from './wikilinks';

export interface IndexedNote {
  path: string;
  title: string;
  hash: string;
  content: string;
  /** Resolved target note paths for outgoing [[wiki-links]]. */
  outgoingLinks: string[];
}

export interface BacklinkEntry {
  sourcePath: string;
  sourceTitle: string;
  snippet: string;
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

export const INDEX_FILE_PATH = '.app-cache/vault-index.json';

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

function buildSnippet(content: string, matchIndex: number, radius = 55): string {
  const start = Math.max(0, matchIndex - radius);
  const end = Math.min(content.length, matchIndex + radius);
  const slice = content.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${slice}${end < content.length ? '…' : ''}`;
}

/**
 * Incremental full-text search + backlink index persisted inside
 * `.app-cache/vault-index.json` (ignored by git, rebuilt per device).
 */
export class VaultIndexer {
  private notes = new Map<string, IndexedNote>();
  private backlinks = new Map<string, BacklinkEntry[]>();

  constructor(
    private readonly git: Pick<NativeGitPort, 'listAllPaths' | 'readFile' | 'writeFile'>
  ) {}

  /**
   * Loads the cached index, then re-indexes only added, changed or deleted
   * Markdown notes. Call after opening a vault, pullRebase or checkoutBranch.
   */
  async syncIndex(): Promise<void> {
    await this.loadFromCache();

    const allPaths = await this.git.listAllPaths();
    const markdownPaths = allPaths.filter((path) => path.toLowerCase().endsWith('.md'));
    const markdownSet = new Set(markdownPaths);
    let dirty = false;

    for (const cachedPath of Array.from(this.notes.keys())) {
      if (!markdownSet.has(cachedPath)) {
        this.notes.delete(cachedPath);
        dirty = true;
      }
    }

    for (const path of markdownPaths) {
      const content = await this.git.readFile(path);
      const hash = hashText(content);
      const existing = this.notes.get(path);
      if (existing && existing.hash === hash) continue;

      this.notes.set(path, {
        path,
        title: extractTitle(path, content),
        hash,
        content,
        outgoingLinks: this.resolveOutgoingLinks(content, markdownPaths),
      });
      dirty = true;
    }

    this.rebuildBacklinkGraph();
    if (dirty) await this.persistToCache();
  }

  /** Re-indexes one note immediately (call debounced from the editor). */
  async updateSingleNote(path: string, content: string): Promise<void> {
    const knownPaths = Array.from(this.notes.keys());
    if (!knownPaths.includes(path)) knownPaths.push(path);

    this.notes.set(path, {
      path,
      title: extractTitle(path, content),
      hash: hashText(content),
      content,
      outgoingLinks: this.resolveOutgoingLinks(content, knownPaths),
    });

    this.rebuildBacklinkGraph();
    await this.persistToCache();
  }

  /** Case-insensitive multi-term search across titles, paths and bodies. */
  search(query: string, limit = 20): SearchHit[] {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const firstTerm = terms[0];
    if (!firstTerm) return [];

    const hits: SearchHit[] = [];

    for (const note of this.notes.values()) {
      const titleLower = note.title.toLowerCase();
      const pathLower = note.path.toLowerCase();
      const bodyLower = note.content.toLowerCase();

      const matchesAll = terms.every(
        (term) =>
          titleLower.includes(term) || pathLower.includes(term) || bodyLower.includes(term)
      );
      if (!matchesAll) continue;

      let score = 0;
      for (const term of terms) {
        if (titleLower === term) score += 100;
        else if (titleLower.includes(term)) score += 40;
        if (pathLower.includes(term)) score += 15;
        if (bodyLower.includes(term)) score += 10;
      }

      const firstBodyIndex = bodyLower.indexOf(firstTerm);
      const snippet =
        firstBodyIndex >= 0
          ? buildSnippet(note.content, firstBodyIndex)
          : note.content.slice(0, 110).replace(/\s+/g, ' ');

      hits.push({
        path: note.path,
        title: note.title,
        score,
        snippet,
        tags: extractTags(note.content),
      });
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** Every indexed note, for an empty quick-switcher query. */
  listAllNotes(limit = 25): SearchHit[] {
    return Array.from(this.notes.values())
      .sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, limit)
      .map((note) => ({
        path: note.path,
        title: note.title,
        score: 1,
        snippet: note.path,
        tags: extractTags(note.content),
      }));
  }

  /** Notes that link to `targetPath` via [[wiki-links]]. */
  getBacklinks(targetPath: string): BacklinkEntry[] {
    return this.backlinks.get(targetPath) ?? [];
  }

  /** Tags of one indexed note (frontmatter + inline `#tags`). */
  getTagsForNote(path: string): string[] {
    const note = this.notes.get(path);
    return note ? extractTags(note.content) : [];
  }

  /** Every tag in the vault with note counts, most used first. */
  getAllTags(): TagSummary[] {
    return collectTags(
      Array.from(this.notes.values()).map((note) => ({ path: note.path, content: note.content }))
    );
  }

  private resolveOutgoingLinks(content: string, knownPaths: string[]): string[] {
    const links = extractWikiLinks(content, knownPaths);
    return Array.from(
      new Set(
        links
          .map((link) => link.resolvedPath)
          .filter((path): path is string => path !== null)
      )
    );
  }

  private rebuildBacklinkGraph(): void {
    this.backlinks.clear();

    for (const source of this.notes.values()) {
      for (const targetPath of source.outgoingLinks) {
        if (targetPath === source.path) continue;

        const list = this.backlinks.get(targetPath) ?? [];
        const targetName = targetPath.split('/').pop()?.replace(/\.md$/i, '') ?? '';
        const index = source.content
          .toLowerCase()
          .indexOf(`[[${targetName.toLowerCase()}`);
        const snippet =
          index >= 0 ? buildSnippet(source.content, index, 45) : source.title;

        list.push({ sourcePath: source.path, sourceTitle: source.title, snippet });
        this.backlinks.set(targetPath, list);
      }
    }
  }

  private async loadFromCache(): Promise<void> {
    try {
      const raw = await this.git.readFile(INDEX_FILE_PATH);
      const parsed = JSON.parse(raw) as SerializedIndex;
      if (parsed.version === 1 && parsed.notes) {
        this.notes = new Map(Object.entries(parsed.notes));
      }
    } catch {
      // First launch (or corrupted cache): rebuild from the vault.
    }
  }

  private async persistToCache(): Promise<void> {
    const payload: SerializedIndex = {
      version: 1,
      notes: Object.fromEntries(this.notes.entries()),
    };
    await this.git.writeFile(INDEX_FILE_PATH, JSON.stringify(payload));
  }
}
