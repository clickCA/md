import { describe, expect, it } from 'vitest';
import {
  extractWikiLinks,
  parseWikiHref,
  preprocessWikiLinks,
  resolveWikiTarget,
} from './wikilinks';

const VAULT_PATHS = [
  'notes/architecture.md',
  'projects/2026/roadmap.md',
  'assets/2026-12/diagram-abc.webp',
];

describe('resolveWikiTarget', () => {
  it('resolves Obsidian-style shortest filename matches case-insensitively', () => {
    expect(resolveWikiTarget('Architecture', VAULT_PATHS)).toBe('notes/architecture.md');
    expect(resolveWikiTarget('roadmap.md', VAULT_PATHS)).toBe(
      'projects/2026/roadmap.md'
    );
  });

  it('resolves exact relative paths', () => {
    expect(resolveWikiTarget('projects/2026/roadmap', VAULT_PATHS)).toBe(
      'projects/2026/roadmap.md'
    );
  });

  it('returns null for notes that do not exist yet', () => {
    expect(resolveWikiTarget('Brand New Idea', VAULT_PATHS)).toBeNull();
    expect(resolveWikiTarget('   ', VAULT_PATHS)).toBeNull();
  });
});

describe('extractWikiLinks', () => {
  it('extracts links with aliases, embeds and unresolved targets', () => {
    const markdown =
      'See [[architecture|System Design]], [[roadmap]], [[Missing Note]] and ![[diagram-abc.webp|Diagram]].';

    const links = extractWikiLinks(markdown, VAULT_PATHS);

    expect(links).toHaveLength(4);
    expect(links[0]).toMatchObject({
      target: 'architecture',
      alias: 'System Design',
      embed: false,
      resolvedPath: 'notes/architecture.md',
    });
    expect(links[1]).toMatchObject({
      target: 'roadmap',
      alias: 'roadmap',
      resolvedPath: 'projects/2026/roadmap.md',
    });
    expect(links[2]).toMatchObject({ target: 'Missing Note', resolvedPath: null });
    expect(links[3]).toMatchObject({
      target: 'diagram-abc.webp',
      alias: 'Diagram',
      embed: true,
      resolvedPath: 'assets/2026-12/diagram-abc.webp',
    });
  });

  it('ignores malformed or empty links', () => {
    expect(extractWikiLinks('[[  ]] [[unclosed [[a|]]', VAULT_PATHS)).toEqual([]);
  });

  it('does not leak regex state between calls', () => {
    const markdown = '[[architecture]]';
    expect(extractWikiLinks(markdown, VAULT_PATHS)).toHaveLength(1);
    expect(extractWikiLinks(markdown, VAULT_PATHS)).toHaveLength(1);
  });
});

describe('preprocessWikiLinks', () => {
  it('converts note links and missing notes into standard Markdown', () => {
    const markdown = 'Read [[architecture|the architecture doc]] or create [[Scratchpad]].';
    const output = preprocessWikiLinks(markdown, VAULT_PATHS);

    expect(output).toContain(
      '[the architecture doc](wikilink://notes%2Farchitecture.md)'
    );
    expect(output).toContain('[Scratchpad](wikilink-new://Scratchpad)');
  });

  it('converts embeds using the asset url map', () => {
    const output = preprocessWikiLinks('![[diagram-abc.webp|System Diagram]]', VAULT_PATHS, {
      'assets/2026-12/diagram-abc.webp':
        'asset://localhost/vault/assets/2026-12/diagram-abc.webp',
    });

    expect(output).toBe(
      '![System Diagram](asset://localhost/vault/assets/2026-12/diagram-abc.webp)'
    );
  });

  it('falls back to the resolved path for unmapped embeds', () => {
    expect(preprocessWikiLinks('![[diagram-abc.webp]]', VAULT_PATHS)).toBe(
      '![diagram-abc.webp](assets/2026-12/diagram-abc.webp)'
    );
  });
});

describe('parseWikiHref', () => {
  it('round-trips resolved and new targets', () => {
    expect(parseWikiHref('wikilink://notes%2Farchitecture.md')).toEqual({
      target: 'notes/architecture.md',
      isNew: false,
    });
    expect(parseWikiHref('wikilink-new://Scratchpad')).toEqual({
      target: 'Scratchpad',
      isNew: true,
    });
    expect(parseWikiHref('https://example.com')).toBeNull();
  });
});
