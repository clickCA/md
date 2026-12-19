export type ConflictResolution = 'local' | 'remote' | 'both' | 'custom';

export interface CleanSegment {
  kind: 'clean';
  text: string;
}

export interface ConflictSegment {
  kind: 'conflict';
  id: string;
  localLabel: string;
  remoteLabel: string;
  localText: string;
  remoteText: string;
  /** Present for diff3-style conflicts generated with `merge.conflictStyle = diff3`. */
  baseLabel?: string;
  baseText?: string;
  /** The original marker block, kept so unresolved hunks round-trip byte-for-byte. */
  raw: string;
  resolution?: ConflictResolution;
  resolvedText?: string;
}

export type DocumentSegment = CleanSegment | ConflictSegment;

// Matches `<<<<<<< ours ... ======= ... >>>>>>> theirs` and the diff3 variant
// that adds a `||||||| base` section between the two sides.
const CONFLICT_REGEX =
  /^<{7}[ \t]*(.*)\r?\n([\s\S]*?)(?:^\|{7}[ \t]*(.*)\r?\n([\s\S]*?))?^={7}\r?\n([\s\S]*?)^>{7}[ \t]*(.*)$/gm;

const stripTrailingNewline = (text: string): string => text.replace(/\r?\n$/, '');

/**
 * Splits a conflicted Markdown file into clean text and discrete conflict
 * hunks so the UI can offer per-hunk resolution without showing raw markers.
 */
export function parseConflictedMarkdown(raw: string): DocumentSegment[] {
  const segments: DocumentSegment[] = [];
  let lastIndex = 0;
  let hunkIndex = 0;

  for (const match of raw.matchAll(CONFLICT_REGEX)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      segments.push({ kind: 'clean', text: raw.slice(lastIndex, index) });
    }

    const [
      full,
      localLabel = '',
      localText = '',
      baseLabel,
      baseText,
      remoteText = '',
      remoteLabel = '',
    ] = match;

    segments.push({
      kind: 'conflict',
      id: `hunk-${hunkIndex++}`,
      localLabel: localLabel.trim() || 'HEAD',
      remoteLabel: remoteLabel.trim() || 'origin',
      localText: stripTrailingNewline(localText),
      remoteText: stripTrailingNewline(remoteText),
      ...(baseText !== undefined
        ? { baseLabel: (baseLabel ?? '').trim() || 'base', baseText: stripTrailingNewline(baseText) }
        : {}),
      raw: full,
    });

    lastIndex = index + full.length;
  }

  if (lastIndex < raw.length) {
    segments.push({ kind: 'clean', text: raw.slice(lastIndex) });
  }

  return segments;
}

/** Applies a resolution choice to one hunk and returns the updated segment. */
export function resolveConflict(
  segment: ConflictSegment,
  resolution: ConflictResolution,
  customText?: string
): ConflictSegment {
  let resolvedText: string;
  switch (resolution) {
    case 'local':
      resolvedText = segment.localText;
      break;
    case 'remote':
      resolvedText = segment.remoteText;
      break;
    case 'both':
      resolvedText = [segment.localText, segment.remoteText]
        .filter((part) => part.length > 0)
        .join('\n');
      break;
    case 'custom':
      resolvedText = customText ?? '';
      break;
  }
  return { ...segment, resolution, resolvedText };
}

export function hasUnresolvedConflicts(segments: DocumentSegment[]): boolean {
  return segments.some((segment) => segment.kind === 'conflict' && !segment.resolution);
}

/**
 * Reassembles the document. Resolved hunks are replaced by their chosen text;
 * unresolved hunks keep their original markers so the file stays conflicted
 * until the user is done.
 */
export function compileResolvedMarkdown(segments: DocumentSegment[]): string {
  return segments
    .map((segment) => {
      if (segment.kind === 'clean') return segment.text;
      return segment.resolution ? segment.resolvedText ?? '' : segment.raw;
    })
    .join('');
}
