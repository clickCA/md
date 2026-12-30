import { describe, expect, it } from 'vitest';
import { diffLines } from './diff';

const shape = (oldText: string, newText: string) =>
  diffLines(oldText, newText).lines.map((line) => `${line.kind}:${line.text}`);

describe('diffLines', () => {
  it('returns no lines when texts are identical', () => {
    expect(diffLines('a\nb\n', 'a\nb\n')).toEqual({ lines: [], additions: 0, deletions: 0 });
    expect(diffLines('', '')).toEqual({ lines: [], additions: 0, deletions: 0 });
  });

  it('treats a new file as all additions and a deleted file as all removals', () => {
    const added = diffLines('', '# New\n\nBody\n');
    expect(added.additions).toBe(3);
    expect(added.deletions).toBe(0);
    expect(added.lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text])).toEqual([
      ['add', null, 1, '# New'],
      ['add', null, 2, ''],
      ['add', null, 3, 'Body'],
    ]);

    const removed = diffLines('one\ntwo\n', '');
    expect(removed.additions).toBe(0);
    expect(removed.deletions).toBe(2);
    expect(removed.lines.every((line) => line.kind === 'remove' && line.newLine === null)).toBe(true);
  });

  it('shows a modified line as removal followed by addition with line numbers', () => {
    const diff = diffLines('# Title\n\nOld line\n', '# Title\n\nNew line\n');
    expect(diff.additions).toBe(1);
    expect(diff.deletions).toBe(1);
    expect(
      diff.lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text])
    ).toEqual([
      ['context', 1, 1, '# Title'],
      ['context', 2, 2, ''],
      ['remove', 3, null, 'Old line'],
      ['add', null, 3, 'New line'],
    ]);
  });

  it('collapses unchanged regions beyond the context window into gap rows', () => {
    const oldLines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    const newLines = [...oldLines];
    newLines[1] = 'line 2 changed';
    newLines[17] = 'line 18 changed';
    const diff = diffLines(oldLines.join('\n'), newLines.join('\n'), 2);
    expect(diff.additions).toBe(2);
    expect(diff.deletions).toBe(2);
    const gaps = diff.lines.filter((line) => line.kind === 'gap');
    expect(gaps.length).toBe(1);
    expect(Number(gaps[0]!.text)).toBeGreaterThan(0);
    expect(diff.lines[0]).toMatchObject({ kind: 'context', oldLine: 1, newLine: 1 });
    expect(diff.lines.some((line) => line.text === 'line 2 changed')).toBe(true);
    expect(diff.lines.some((line) => line.text === 'line 10')).toBe(false);
  });

  it('ignores CRLF differences and trailing newline differences', () => {
    expect(diffLines('a\r\nb\r\n', 'a\nb').lines).toEqual([]);
  });

  it('handles repeated lines without losing additions or deletions', () => {
    expect(shape('a\na\na\n', 'a\nb\na\n')).toEqual([
      'context:a',
      'remove:a',
      'add:b',
      'context:a',
    ]);
  });
});
