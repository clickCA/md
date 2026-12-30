/**
 * Line-level text diff for the review screen. Markdown notes are small, so a
 * classic longest-common-subsequence table is plenty; very large rewrites fall
 * back to "replace everything" instead of allocating a huge table.
 */

export type DiffLineKind = 'context' | 'add' | 'remove' | 'gap';

export interface DiffLine {
  kind: DiffLineKind;
  /** 1-based line number in the old file, or null for added lines. */
  oldLine: number | null;
  /** 1-based line number in the new file, or null for removed lines. */
  newLine: number | null;
  /** Line content; for `gap` rows this is the count of skipped lines. */
  text: string;
}

export interface FileDiff {
  lines: DiffLine[];
  additions: number;
  deletions: number;
}

type Op = { kind: 'context' | 'add' | 'remove'; text: string };

const MAX_TABLE_CELLS = 4_000_000;

function splitLines(text: string): string[] {
  if (text === '') return [];
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function diffMiddle(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ kind: 'add' as const, text }));
  if (m === 0) return a.map((text) => ({ kind: 'remove' as const, text }));

  if ((n + 1) * (m + 1) > MAX_TABLE_CELLS) {
    return [
      ...a.map((text) => ({ kind: 'remove' as const, text })),
      ...b.map((text) => ({ kind: 'add' as const, text })),
    ];
  }

  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + (j + 1)]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + (j + 1)]!);
    }
  }

  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'context', text: a[i]! });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + (j + 1)]!) {
      ops.push({ kind: 'remove', text: a[i]! });
      i += 1;
    } else {
      ops.push({ kind: 'add', text: b[j]! });
      j += 1;
    }
  }
  while (i < n) ops.push({ kind: 'remove', text: a[i++]! });
  while (j < m) ops.push({ kind: 'add', text: b[j++]! });
  return ops;
}

function computeOps(oldText: string, newText: string): Op[] {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldLines[oldEnd - 1] === newLines[newEnd - 1]
  ) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  return [
    ...oldLines.slice(0, prefix).map((text) => ({ kind: 'context' as const, text })),
    ...diffMiddle(oldLines.slice(prefix, oldEnd), newLines.slice(prefix, newEnd)),
    ...oldLines.slice(oldEnd).map((text) => ({ kind: 'context' as const, text })),
  ];
}

/**
 * Renders the diff as unified-style rows with `context` unchanged lines kept
 * around each change. Returns an empty `lines` array when both texts match.
 */
export function diffLines(oldText: string, newText: string, context = 3): FileDiff {
  const ops = computeOps(oldText, newText);

  let oldLine = 1;
  let newLine = 1;
  let additions = 0;
  let deletions = 0;
  const numbered = ops.map((op) => {
    if (op.kind === 'add') {
      additions += 1;
      return { kind: op.kind, oldLine: null, newLine: newLine++, text: op.text };
    }
    if (op.kind === 'remove') {
      deletions += 1;
      return { kind: op.kind, oldLine: oldLine++, newLine: null, text: op.text };
    }
    return { kind: op.kind, oldLine: oldLine++, newLine: newLine++, text: op.text };
  });

  if (additions === 0 && deletions === 0) {
    return { lines: [], additions: 0, deletions: 0 };
  }

  const keep = new Array<boolean>(numbered.length).fill(false);
  numbered.forEach((line, index) => {
    if (line.kind === 'context') return;
    const from = Math.max(0, index - context);
    const to = Math.min(numbered.length - 1, index + context);
    for (let cursor = from; cursor <= to; cursor++) keep[cursor] = true;
  });

  const lines: DiffLine[] = [];
  let cursor = 0;
  while (cursor < numbered.length) {
    if (keep[cursor]) {
      lines.push(numbered[cursor]!);
      cursor += 1;
      continue;
    }
    let skipped = 0;
    while (cursor < numbered.length && !keep[cursor]) {
      skipped += 1;
      cursor += 1;
    }
    lines.push({ kind: 'gap', oldLine: null, newLine: null, text: String(skipped) });
  }

  return { lines, additions, deletions };
}
