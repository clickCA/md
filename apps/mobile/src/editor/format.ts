export interface TextRange {
  start: number;
  end: number;
}

/** Replacement for a range of the document plus where the caret lands. */
export interface TextEdit {
  text: string;
  selection: TextRange;
}

export type FormatAction =
  "bold" | "italic" | "heading" | "bulletList" | "task" | "inlineCode" | "link";

const INLINE_MARKERS: Partial<Record<FormatAction, string>> = {
  bold: "**",
  italic: "*",
  inlineCode: "`",
};

const HEADING_MARK = /^(\s*)(#{1,6}) /;
const LIST_MARK = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] )/;
const TASK_MARK = /^(\s*)(- \[[ xX]\] )/;

function clampRange(text: string, range: TextRange): TextRange {
  const start = Math.max(0, Math.min(Math.min(range.start, range.end), text.length));
  const end = Math.max(start, Math.min(Math.max(range.start, range.end), text.length));
  return { start, end };
}

function isAloneMarker(text: string, pos: number, marker: string, before: boolean): boolean {
  const slice = before
    ? text.slice(pos - marker.length, pos)
    : text.slice(pos, pos + marker.length);
  if (slice !== marker) return false;
  if (marker.length !== 1) return true;
  const neighbour = before ? text[pos - 2] : text[pos + 1];
  return neighbour !== marker;
}

function wrap(text: string, { start, end }: TextRange, marker: string): TextEdit {
  const selected = text.slice(start, end);
  const surrounded =
    isAloneMarker(text, start, marker, true) && isAloneMarker(text, end, marker, false);
  if (start === end) {
    if (surrounded) {
      const next = text.slice(0, start - marker.length) + text.slice(end + marker.length);
      const caret = start - marker.length;
      return { text: next, selection: { start: caret, end: caret } };
    }
    const next = text.slice(0, start) + marker + marker + text.slice(end);
    const caret = start + marker.length;
    return { text: next, selection: { start: caret, end: caret } };
  }
  const inner =
    selected.length >= marker.length * 2 && selected.startsWith(marker) && selected.endsWith(marker)
      ? selected.slice(marker.length, selected.length - marker.length)
      : null;
  if (inner !== null) {
    const next = text.slice(0, start) + inner + text.slice(end);
    return { text: next, selection: { start, end: start + inner.length } };
  }
  if (surrounded) {
    const next = text.slice(0, start - marker.length) + selected + text.slice(end + marker.length);
    return {
      text: next,
      selection: { start: start - marker.length, end: end - marker.length },
    };
  }
  const next = text.slice(0, start) + marker + selected + marker + text.slice(end);
  return {
    text: next,
    selection: { start: start + marker.length, end: end + marker.length },
  };
}

interface LineEdit {
  at: number;
  remove: number;
  insert: string;
}

function lineOffsets(text: string, selection: TextRange): number[] {
  const blockStart = text.lastIndexOf("\n", selection.start - 1) + 1;
  let blockEnd = text.indexOf("\n", selection.end);
  if (blockEnd === -1) blockEnd = text.length;
  if (
    selection.end > selection.start &&
    selection.end > blockStart &&
    text[selection.end - 1] === "\n"
  ) {
    blockEnd = selection.end - 1;
  }
  const offsets: number[] = [];
  let at = blockStart;
  for (;;) {
    offsets.push(at);
    const newline = text.indexOf("\n", at);
    if (newline === -1 || newline >= blockEnd) break;
    at = newline + 1;
  }
  return offsets;
}

function applyLineEdits(text: string, selection: TextRange, edits: LineEdit[]): TextEdit {
  const ordered = [...edits].sort((a, b) => a.at - b.at);
  let next = text;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const edit = ordered[i];
    next = next.slice(0, edit.at) + edit.insert + next.slice(edit.at + edit.remove);
  }
  const map = (pos: number): number => {
    let delta = 0;
    for (const edit of ordered) {
      if (edit.at + edit.remove <= pos) {
        delta += edit.insert.length - edit.remove;
      } else if (edit.at <= pos) {
        return edit.at + delta + edit.insert.length;
      } else {
        break;
      }
    }
    return pos + delta;
  };
  const start = map(selection.start);
  const end = map(selection.end);
  return {
    text: next,
    selection: { start, end: selection.start === selection.end ? start : Math.max(start, end) },
  };
}

function lineText(text: string, at: number): string {
  const newline = text.indexOf("\n", at);
  return text.slice(at, newline === -1 ? text.length : newline);
}

function headingEdits(text: string, offsets: number[]): LineEdit[] {
  return offsets.map((at) => {
    const line = lineText(text, at);
    const match = HEADING_MARK.exec(line);
    if (!match) return { at: at + (/^\s*/.exec(line)?.[0].length ?? 0), remove: 0, insert: "# " };
    const level = match[2].length;
    const nextLevel = level >= 6 ? 0 : level + 1;
    return {
      at: at + match[1].length,
      remove: match[0].length - match[1].length,
      insert: nextLevel === 0 ? "" : `${"#".repeat(nextLevel)} `,
    };
  });
}

function listEdits(text: string, offsets: number[], task: boolean): LineEdit[] {
  const lines = offsets.map((at) => lineText(text, at));
  const target = task ? "- [ ] " : "- ";
  const hasTarget = (line: string): boolean =>
    task ? TASK_MARK.test(line) : LIST_MARK.test(line) && !TASK_MARK.test(line);
  const allMarked = lines.every(hasTarget);
  return offsets.map((at, index) => {
    const line = lines[index];
    const marker = LIST_MARK.exec(line);
    const indent = /^\s*/.exec(line)?.[0].length ?? 0;
    if (allMarked) {
      const match = (task ? TASK_MARK : LIST_MARK).exec(line);
      if (!match) return { at, remove: 0, insert: "" };
      return { at: at + match[1].length, remove: match[0].length - match[1].length, insert: "" };
    }
    if (marker) {
      return {
        at: at + marker[1].length,
        remove: marker[0].length - marker[1].length,
        insert: target,
      };
    }
    return { at: at + indent, remove: 0, insert: target };
  });
}

function insertLink(text: string, { start, end }: TextRange): TextEdit {
  if (start === end) {
    const snippet = "[](url)";
    const next = text.slice(0, start) + snippet + text.slice(end);
    const caret = start + 1;
    return { text: next, selection: { start: caret, end: caret } };
  }
  const selected = text.slice(start, end);
  const snippet = `[${selected}](url)`;
  const next = text.slice(0, start) + snippet + text.slice(end);
  const urlStart = start + selected.length + 3;
  return { text: next, selection: { start: urlStart, end: urlStart + 3 } };
}

export function applyFormat(text: string, range: TextRange, action: FormatAction): TextEdit {
  const selection = clampRange(text, range);
  const marker = INLINE_MARKERS[action];
  if (marker) return wrap(text, selection, marker);
  if (action === "link") return insertLink(text, selection);
  const offsets = lineOffsets(text, selection);
  if (action === "heading") return applyLineEdits(text, selection, headingEdits(text, offsets));
  return applyLineEdits(text, selection, listEdits(text, offsets, action === "task"));
}
