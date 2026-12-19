export interface WikiLinkMatch {
  /** e.g. "[[architecture|System Design]]" or "![[diagram.webp]]" */
  raw: string;
  /** e.g. "architecture" */
  target: string;
  /** e.g. "System Design" (defaults to target) */
  alias: string;
  /** true for `![[...]]` embeds (images, transclusions) */
  embed: boolean;
  /** Resolved vault path, or null when the note does not exist yet */
  resolvedPath: string | null;
  start: number;
  end: number;
}

const WIKILINK_REGEX = /(!?)\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g;

const normalizeTarget = (target: string): string =>
  target
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .replace(/\.md$/i, '')
    .toLowerCase();

const withoutMdExtension = (path: string): string => path.replace(/\.md$/i, '');

/**
 * Resolves a wiki-link target the way Obsidian does:
 *   1. exact vault-relative path ("projects/2026/roadmap")
 *   2. shortest unique filename ("roadmap" -> "projects/2026/roadmap.md")
 * Matching is case-insensitive and tolerates a missing `.md`.
 */
export function resolveWikiTarget(target: string, allPaths: string[]): string | null {
  const normalized = normalizeTarget(target);
  if (!normalized) return null;

  const exact = allPaths.find(
    (path) => withoutMdExtension(path).toLowerCase() === normalized
  );
  if (exact) return exact;

  const byFilename = allPaths.find((path) => {
    const filename = path.split('/').pop() ?? '';
    return withoutMdExtension(filename).toLowerCase() === normalized;
  });
  return byFilename ?? null;
}

export function extractWikiLinks(markdown: string, allPaths: string[]): WikiLinkMatch[] {
  const matches: WikiLinkMatch[] = [];

  for (const match of markdown.matchAll(WIKILINK_REGEX)) {
    const [raw, bang = '', rawTarget = '', rawAlias] = match;
    const target = rawTarget.trim();
    if (!target) continue;

    const start = match.index ?? 0;
    matches.push({
      raw,
      target,
      alias: (rawAlias ?? rawTarget).trim(),
      embed: bang === '!',
      resolvedPath: resolveWikiTarget(target, allPaths),
      start,
      end: start + raw.length,
    });
  }

  return matches;
}

/**
 * Rewrites wiki-links into ordinary Markdown so any renderer can display them:
 *   [[note]]           -> [note](wikilink://<encoded path>)
 *   [[note|alias]]     -> [alias](wikilink://<encoded path>)
 *   [[missing]]        -> [missing](wikilink-new://<encoded title>)
 *   ![[image.webp]]    -> ![image.webp](<mapped asset url>)
 *
 * `assetUrlMap` lets the host map vault asset paths to something the renderer
 * can load (blob:, asset://, https://, ...).
 */
export function preprocessWikiLinks(
  markdown: string,
  allPaths: string[],
  assetUrlMap: Record<string, string> = {}
): string {
  return markdown.replace(
    WIKILINK_REGEX,
    (raw: string, bang: string, rawTarget: string, rawAlias?: string) => {
      const target = rawTarget.trim();
      const alias = (rawAlias ?? rawTarget).trim();
      const resolved = resolveWikiTarget(target, allPaths);

      if (bang === '!') {
        const url = resolved ? (assetUrlMap[resolved] ?? resolved) : target;
        return `![${alias}](${url})`;
      }

      if (resolved) {
        return `[${alias}](wikilink://${encodeURIComponent(resolved)})`;
      }
      return `[${alias}](wikilink-new://${encodeURIComponent(target)})`;
    }
  );
}

/** Pulls the target out of a `wikilink://` or `wikilink-new://` href. */
export function parseWikiHref(href: string): { target: string; isNew: boolean } | null {
  if (href.startsWith('wikilink://')) {
    return { target: decodeURIComponent(href.slice('wikilink://'.length)), isNew: false };
  }
  if (href.startsWith('wikilink-new://')) {
    return { target: decodeURIComponent(href.slice('wikilink-new://'.length)), isNew: true };
  }
  return null;
}
