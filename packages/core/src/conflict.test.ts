import { describe, expect, it } from 'vitest';
import {
  compileResolvedMarkdown,
  hasUnresolvedConflicts,
  parseConflictedMarkdown,
  resolveConflict,
} from './conflict';
import type { ConflictSegment } from './conflict';

const conflicted = `# Meeting Notes

Before.

<<<<<<< HEAD
Desktop action items:
- Ship the drawer
=======
Mobile action items:
- Add the swipe shell
>>>>>>> origin/main

After.
`;

const conflictSegments = (raw: string): ConflictSegment[] =>
  parseConflictedMarkdown(raw).filter(
    (segment): segment is ConflictSegment => segment.kind === 'conflict'
  );

describe('parseConflictedMarkdown', () => {
  it('splits clean text and conflict hunks with labels', () => {
    const segments = parseConflictedMarkdown(conflicted);
    expect(segments.map((segment) => segment.kind)).toEqual([
      'clean',
      'conflict',
      'clean',
    ]);

    const [hunk] = conflictSegments(conflicted);
    expect(hunk?.localLabel).toBe('HEAD');
    expect(hunk?.remoteLabel).toBe('origin/main');
    expect(hunk?.localText).toBe('Desktop action items:\n- Ship the drawer');
    expect(hunk?.remoteText).toBe('Mobile action items:\n- Add the swipe shell');
    expect(hunk?.resolution).toBeUndefined();
  });

  it('handles multiple hunks and assigns stable ids', () => {
    const raw = `<<<<<<< ours\na\n=======\nb\n>>>>>>> theirs\nmiddle\n<<<<<<< ours\nc\n=======\nd\n>>>>>>> theirs\n`;
    const hunks = conflictSegments(raw);
    expect(hunks.map((hunk) => hunk.id)).toEqual(['hunk-0', 'hunk-1']);
    expect(hunks.map((hunk) => [hunk.localText, hunk.remoteText])).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('parses diff3-style conflicts with a base section', () => {
    const raw = `<<<<<<< HEAD\nlocal\n||||||| base\noriginal\n=======\nremote\n>>>>>>> origin\n`;
    const [hunk] = conflictSegments(raw);
    expect(hunk?.localText).toBe('local');
    expect(hunk?.baseText).toBe('original');
    expect(hunk?.remoteText).toBe('remote');
  });

  it('handles CRLF line endings', () => {
    const raw = 'intro\r\n<<<<<<< HEAD\r\nlocal\r\n=======\r\nremote\r\n>>>>>>> origin\r\noutro\r\n';
    const [hunk] = conflictSegments(raw);
    expect(hunk?.localText).toBe('local');
    expect(hunk?.remoteText).toBe('remote');
    expect(parseConflictedMarkdown(raw).at(-1)).toEqual({ kind: 'clean', text: '\r\noutro\r\n' });
  });

  it('returns a single clean segment when there are no conflicts', () => {
    const segments = parseConflictedMarkdown('# Just a note\n');
    expect(segments).toEqual([{ kind: 'clean', text: '# Just a note\n' }]);
  });

  it('does not share regex state between calls', () => {
    expect(conflictSegments(conflicted)).toHaveLength(1);
    expect(conflictSegments(conflicted)).toHaveLength(1);
  });
});

describe('resolveConflict', () => {
  it('resolves to local, remote or both', () => {
    const [hunk] = conflictSegments(conflicted);
    if (!hunk) throw new Error('expected a hunk');

    expect(resolveConflict(hunk, 'local').resolvedText).toBe(
      'Desktop action items:\n- Ship the drawer'
    );
    expect(resolveConflict(hunk, 'remote').resolvedText).toBe(
      'Mobile action items:\n- Add the swipe shell'
    );
    expect(resolveConflict(hunk, 'both').resolvedText).toBe(
      'Desktop action items:\n- Ship the drawer\nMobile action items:\n- Add the swipe shell'
    );
    expect(resolveConflict(hunk, 'custom', 'merged manually').resolvedText).toBe(
      'merged manually'
    );
  });

  it('does not mutate the original segment', () => {
    const [hunk] = conflictSegments(conflicted);
    if (!hunk) throw new Error('expected a hunk');
    resolveConflict(hunk, 'remote');
    expect(hunk.resolution).toBeUndefined();
    expect(hunk.resolvedText).toBeUndefined();
  });
});

describe('compileResolvedMarkdown', () => {
  it('keeps raw markers for unresolved hunks', () => {
    const segments = parseConflictedMarkdown(conflicted);
    expect(compileResolvedMarkdown(segments)).toBe(conflicted);
  });

  it('replaces resolved hunks and leaves the rest of the document intact', () => {
    const segments = parseConflictedMarkdown(conflicted).map((segment) =>
      segment.kind === 'conflict' ? resolveConflict(segment, 'remote') : segment
    );

    const compiled = compileResolvedMarkdown(segments);
    expect(compiled).toBe(`# Meeting Notes

Before.

Mobile action items:
- Add the swipe shell

After.
`);
    expect(compiled).not.toContain('<<<<<<<');
  });

  it('round-trips resolved content through the parser', () => {
    const segments = parseConflictedMarkdown(conflicted).map((segment) =>
      segment.kind === 'conflict' ? resolveConflict(segment, 'both') : segment
    );
    const recompiled = compileResolvedMarkdown(parseConflictedMarkdown(compileResolvedMarkdown(segments)));
    expect(recompiled).toBe(compileResolvedMarkdown(segments));
  });
});

describe('hasUnresolvedConflicts', () => {
  it('tracks resolution state', () => {
    const segments = parseConflictedMarkdown(conflicted);
    expect(hasUnresolvedConflicts(segments)).toBe(true);

    const resolved = segments.map((segment) =>
      segment.kind === 'conflict' ? resolveConflict(segment, 'local') : segment
    );
    expect(hasUnresolvedConflicts(resolved)).toBe(false);
  });
});
