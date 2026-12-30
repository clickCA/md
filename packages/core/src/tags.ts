/**
 * Obsidian-style note tags. Tags can live in YAML frontmatter (`tags: [a, b]`
 * or a `tags:` list) or inline as `#tag` / `#parent/child` inside the note
 * body. Code blocks and inline code are ignored, headings never count, and a
 * tag must contain at least one letter (so `#123` is not a tag).
 */

export interface TagSummary {
  tag: string;
  count: number;
  paths: string[];
}

export interface TaggedNote {
  path: string;
  content: string;
}

// Frontmatter must open with a `key: value` line; `---` followed by a blank
// line is a horizontal rule, not metadata.
const FRONTMATTER_RE = /^---\r?\n([A-Za-z0-9_-]+:[^\n]*(?:\r?\n[\s\S]*?)?)\r?\n---(?=\r?\n|$)/;
const INLINE_TAG_RE = /(^|[^\p{L}\p{N}_/&#])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu;

export function normalizeTag(raw: string): string | null {
  const tag = raw.trim().replace(/^#+/, '').replace(/\/+$/, '').toLowerCase();
  if (!tag || tag.length > 64) return null;
  if (!/^[\p{L}\p{N}_][\p{L}\p{N}_/-]*$/u.test(tag)) return null;
  if (!/\p{L}/u.test(tag)) return null;
  return tag;
}

function stripCode(text: string): string {
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '')
    .replace(/`[^`\n]*`/g, '');
}

function tagsFromFrontmatterValue(value: string): string[] {
  const trimmed = value.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (!trimmed) return [];
  const pieces = trimmed.includes(',') ? trimmed.split(',') : trimmed.split(/\s+/);
  return pieces.map((piece) => piece.trim().replace(/^['"]|['"]$/g, ''));
}

function frontmatterTags(frontmatter: string): string[] {
  const lines = frontmatter.split(/\r?\n/);
  const found: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const inline = line.match(/^\s*tags?\s*:\s*(.+)$/i);
    if (inline) {
      found.push(...tagsFromFrontmatterValue(inline[1]!));
      continue;
    }
    if (/^\s*tags?\s*:\s*$/i.test(line)) {
      for (let cursor = index + 1; cursor < lines.length; cursor++) {
        const item = lines[cursor]!.match(/^\s*-\s+(.+)$/);
        if (!item) break;
        found.push(item[1]!.trim().replace(/^['"]|['"]$/g, ''));
      }
    }
  }
  return found;
}

/** All normalized tags in `content`, in order of first appearance, unique. */
export function extractTags(content: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const tag = normalizeTag(raw);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  };

  let body = content;
  const frontmatter = content.match(FRONTMATTER_RE);
  if (frontmatter) {
    for (const raw of frontmatterTags(frontmatter[1]!)) add(raw);
    body = content.slice(frontmatter[0].length);
  }

  const withoutCode = stripCode(body);
  for (const match of withoutCode.matchAll(INLINE_TAG_RE)) {
    add(match[2]!);
  }
  return tags;
}

/** Every tag across the vault with note counts, most used first. */
export function collectTags(notes: Iterable<TaggedNote>): TagSummary[] {
  const byTag = new Map<string, TagSummary>();
  for (const note of notes) {
    for (const tag of extractTags(note.content)) {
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Appends `#tag` on its own line at the end of the note. No-op when the note
 * already carries the tag (inline or frontmatter) or the tag is invalid.
 */
export function addTagToContent(content: string, rawTag: string): string {
  const tag = normalizeTag(rawTag);
  if (!tag) return content;
  if (extractTags(content).includes(tag)) return content;
  if (!content.trim()) return `#${tag}\n`;
  const separator = content.endsWith('\n\n') ? '' : content.endsWith('\n') ? '\n' : '\n\n';
  return `${content}${separator}#${tag}\n`;
}

function removeFrontmatterTag(content: string, tag: string): string {
  const match = content.match(FRONTMATTER_RE);
  if (!match) return content;
  const eol = match[0].includes('\r\n') ? '\r\n' : '\n';
  const lines = match[1]!.split(/\r?\n/);
  const output: string[] = [];
  let changed = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const inline = line.match(/^(\s*tags?\s*:\s*)(.+)$/i);
    if (inline) {
      const rawPieces = inline[2]!.trim().replace(/^\[/, '').replace(/\]$/, '');
      const pieces = rawPieces
        ? rawPieces.includes(',')
          ? rawPieces.split(',')
          : rawPieces.split(/\s+/)
        : [];
      const kept = pieces
        .map((piece) => piece.trim().replace(/^['"]|['"]$/g, ''))
        .filter((piece) => normalizeTag(piece) !== tag);
      if (kept.length !== pieces.length) changed = true;
      if (kept.length > 0) {
        const bracketed = /^\s*\[/.test(inline[2]!);
        output.push(
          `${inline[1]}${bracketed ? `[${kept.join(', ')}]` : kept.join(', ')}`
        );
      }
      continue;
    }
    if (/^\s*tags?\s*:\s*$/i.test(line)) {
      const items: string[] = [];
      let cursor = index + 1;
      for (; cursor < lines.length; cursor++) {
        const item = lines[cursor]!.match(/^\s*-\s+(.+)$/);
        if (!item) break;
        items.push(lines[cursor]!);
      }
      const kept = items.filter((item) => {
        const value = item.match(/^\s*-\s+(.+)$/)![1]!.trim().replace(/^['"]|['"]$/g, '');
        return normalizeTag(value) !== tag;
      });
      if (kept.length !== items.length) changed = true;
      if (kept.length > 0) output.push(line, ...kept);
      index = cursor - 1;
      continue;
    }
    output.push(line);
  }

  if (!changed) return content;
  const rest = content.slice(match[0].length);
  const header = output.length > 0 ? `---${eol}${output.join(eol)}${eol}---` : `---${eol}---`;
  return `${header}${rest}`;
}

/** Same code ranges as `stripCode`, but length-preserving so indices still line up. */
function maskCode(text: string): string {
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, (block) =>
      block.replace(/[^\n]/g, ' ')
    )
    .replace(/`[^`\n]*`/g, (span) => ' '.repeat(span.length));
}

interface TextLine {
  text: string;
  eol: string;
}

/** Splits text into lines while keeping each line's exact terminator. */
function splitLinesKeepEol(text: string): TextLine[] {
  const lines: TextLine[] = [];
  const pattern = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match[0] === '') break;
    lines.push({ text: match[1] ?? '', eol: match[2] ?? '' });
    if (match.index + match[0].length >= text.length) break;
  }
  return lines;
}

function removeRanges(line: string, ranges: Array<[number, number]>): string {
  if (ranges.length === 0) return line;
  const merged: Array<[number, number]> = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const previous = merged[merged.length - 1];
    if (previous && start <= previous[1]) {
      previous[1] = Math.max(previous[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  let output = '';
  let cursor = 0;
  for (const [start, end] of merged) {
    output += line.slice(cursor, start);
    cursor = end;
  }
  return output + line.slice(cursor);
}

/**
 * Removes inline `#tag` occurrences only; code fences, inline code and every
 * unrelated character (hard-break spaces, blank lines, frontmatter body) are
 * preserved byte-for-byte. A line that contained only removed tags is dropped,
 * along with one adjacent blank line that the tag itself introduced.
 */
function removeInlineTags(body: string, tag: string): string {
  if (!body) return body;
  const lines = splitLinesKeepEol(body);
  const maskedLines = splitLinesKeepEol(maskCode(body));
  const pattern = new RegExp(
    `(^|[^\\p{L}\\p{N}_/&#])#${escapeRegExp(tag)}(?![\\p{L}\\p{N}_/\\-])`,
    'giu'
  );

  const out: TextLine[] = [];
  let skipNextBlank = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (skipNextBlank) {
      skipNextBlank = false;
      if (line.text.trim() === '') continue;
    }

    const masked = maskedLines[index]?.text ?? '';
    const ranges: Array<[number, number]> = [];

    for (const match of masked.matchAll(pattern)) {
      if (match.index === undefined) continue;
      const prefixLength = match[1]?.length ?? 0;
      const tagStart = match.index + prefixLength;
      const tagEnd = match.index + match[0].length;
      const before = line.text.slice(0, tagStart);
      const after = line.text.slice(tagEnd);
      const beforeSpace = before.match(/[ \t]+$/)?.[0] ?? '';
      const afterSpace = after.match(/^[ \t]+/)?.[0] ?? '';
      const restAfter = after.slice(afterSpace.length);

      let start = tagStart;
      let end = tagEnd;
      if (restAfter !== '') {
        if (afterSpace) {
          // `#tag text` → `text`; keeps the preceding space in `a #tag text`.
          end += afterSpace.length;
        } else if (beforeSpace) {
          // `#tag,` and `a #tag,` → `,` and `a,`.
          start -= beforeSpace.length;
        }
      } else {
        // The tag is the last non-space token on the line.
        end += afterSpace.length;
        if (beforeSpace) start -= beforeSpace.length;
      }
      ranges.push([start, end]);
    }

    if (ranges.length === 0) {
      out.push(line);
      continue;
    }

    const nextText = removeRanges(line.text, ranges);
    if (nextText.trim() === '') {
      // Drop the whole line. Tidy a blank line that sat next to a standalone tag.
      if (out.length > 0 && out[out.length - 1]!.text.trim() === '') {
        out.pop();
      } else if (out.length === 0) {
        skipNextBlank = true;
      }
      continue;
    }
    out.push({ text: nextText, eol: line.eol });
  }

  return out.map((line) => `${line.text}${line.eol}`).join('');
}

/**
 * Removes a tag from frontmatter tags lists and inline `#tag` occurrences.
 * Longer tags such as `#project/alpha` are untouched when removing `#project`,
 * and tags inside code fences or inline code are ignored just like extraction.
 * No-op when the tag is not present or invalid.
 */
export function removeTagFromContent(content: string, rawTag: string): string {
  const tag = normalizeTag(rawTag);
  if (!tag) return content;

  const withFrontmatter = removeFrontmatterTag(content, tag);
  const frontmatter = withFrontmatter.match(FRONTMATTER_RE);
  const header = frontmatter ? frontmatter[0] : '';
  const body = frontmatter ? withFrontmatter.slice(header.length) : withFrontmatter;
  return header + removeInlineTags(body, tag);
}
