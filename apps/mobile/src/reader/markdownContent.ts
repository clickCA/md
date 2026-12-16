import { isImageRef } from "./links";

export interface ReaderChunk {
  key: string;
  text: string;
  startLine: number;
  endLine: number;
}

export const READER_CHUNK_LINES = 250;

function wikiLabel(inner: string): string {
  const [rawTarget, ...rest] = inner.split("|");
  const target = rawTarget.trim();
  const alias = rest.join("|").trim();
  return alias || target.split("#")[0].trim() || target;
}

function expandImageEmbeds(text: string): string {
  return text.replace(/!\[\[([^\]\n]+)\]\]/g, (match, inner: string) => {
    const [rawSrc, ...rest] = inner.split("|");
    const src = rawSrc.trim();
    const alias = rest.join("|").trim();
    if (!src || !isImageRef(src)) return match;
    return `![${alias && !/^\d+$/.test(alias) ? alias : ""}](<${src}>)`;
  });
}

function expandWikilinks(text: string): string {
  const expanded = expandImageEmbeds(text);
  return expanded.replace(/!?\[\[([^\]\n]+)\]\]/g, (_match, inner: string) => {
    return `[${wikiLabel(inner)}](#wiki:${encodeURIComponent(inner)})`;
  });
}

function fenceMarker(line: string): string | null {
  const match = /^\s*(```+|~~~+)/.exec(line);
  return match ? match[1][0] : null;
}

function transformOutsideInlineCode(text: string): string {
  return text
    .split(/(`[^`\n]*`)/g)
    .map((part, index) => (index % 2 === 1 ? part : expandWikilinks(part)))
    .join("");
}

export function prepareReaderContent(content: string): string {
  const lines = content.split("\n");
  const out: string[] = [];
  let fenceChar: string | null = null;
  let plainStart = 0;

  const flushPlain = (end: number) => {
    if (plainStart >= end) return;
    const block = lines.slice(plainStart, end).join("\n");
    const tasked = block.replace(
      /^(\s*[-*+]\s+)\[([ xX])\](\s+)/gm,
      (_m, prefix: string, mark: string, gap: string) =>
        `${prefix}${mark === " " ? "☐" : "☑"}${gap}`,
    );
    out.push(transformOutsideInlineCode(tasked));
  };

  for (let i = 0; i < lines.length; i++) {
    const marker = fenceMarker(lines[i]);
    if (fenceChar) {
      out.push(lines[i]);
      if (marker === fenceChar) fenceChar = null;
      plainStart = i + 1;
      continue;
    }
    if (marker) {
      flushPlain(i);
      fenceChar = marker;
      out.push(lines[i]);
      plainStart = i + 1;
    }
  }
  flushPlain(lines.length);
  return out.join("\n");
}

interface Block {
  lines: string[];
  startLine: number;
}

function splitBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let current: string[] = [];
  let start = 0;
  let fenceChar: string | null = null;
  let blanks: string[] = [];

  const push = () => {
    if (current.length > 0) blocks.push({ lines: current, startLine: start });
    current = [];
  };

  lines.forEach((line, index) => {
    const marker = fenceMarker(line);
    if (fenceChar) {
      if (current.length === 0) start = index;
      current.push(line);
      if (marker === fenceChar) fenceChar = null;
      return;
    }
    if (line.trim() === "") {
      if (current.length > 0) {
        push();
        blanks = [line];
        start = index;
      } else {
        blanks.push(line);
        if (blocks.length === 0 && current.length === 0) start = index;
      }
      return;
    }
    if (current.length === 0) {
      if (blanks.length > 0 && blocks.length > 0) {
        blocks[blocks.length - 1].lines.push(...blanks);
      } else if (blanks.length > 0) {
        blocks.push({ lines: [...blanks], startLine: start });
      }
      blanks = [];
      start = index;
    }
    current.push(line);
    if (marker) fenceChar = marker;
  });
  push();
  if (blanks.length > 0) {
    if (blocks.length > 0) blocks[blocks.length - 1].lines.push(...blanks);
    else blocks.push({ lines: blanks, startLine: 0 });
  }
  return blocks;
}

function splitLongBlock(block: Block, maxLines: number): Block[] {
  if (block.lines.length <= maxLines) return [block];
  const [first] = block.lines;
  const marker = fenceMarker(first);
  const last = block.lines[block.lines.length - 1];
  const isFenceBlock = marker !== null && fenceMarker(last) === marker;
  if (isFenceBlock && block.lines.length > 2) {
    const body = block.lines.slice(1, -1);
    const pieces: Block[] = [];
    for (let i = 0; i < body.length; i += maxLines - 2) {
      const slice = body.slice(i, i + maxLines - 2);
      pieces.push({
        lines: [first, ...slice, last],
        startLine: block.startLine + 1 + i,
      });
    }
    return pieces;
  }
  const pieces: Block[] = [];
  for (let i = 0; i < block.lines.length; i += maxLines) {
    pieces.push({
      lines: block.lines.slice(i, i + maxLines),
      startLine: block.startLine + i,
    });
  }
  return pieces;
}

export function chunkReaderContent(
  content: string,
  maxLines: number = READER_CHUNK_LINES,
): ReaderChunk[] {
  const lines = content.split("\n");
  const blocks = splitBlocks(lines).flatMap((block) => splitLongBlock(block, maxLines));
  const chunks: ReaderChunk[] = [];
  let current: Block[] = [];
  let currentLines = 0;

  const flush = () => {
    if (current.length === 0) return;
    const textLines = current.flatMap((block) => block.lines);
    chunks.push({
      key: `chunk-${current[0].startLine}`,
      text: textLines.join("\n"),
      startLine: current[0].startLine,
      endLine: current[0].startLine + textLines.length,
    });
    current = [];
    currentLines = 0;
  };

  for (const block of blocks) {
    if (currentLines > 0 && currentLines + block.lines.length > maxLines) flush();
    current.push(block);
    currentLines += block.lines.length;
  }
  flush();
  return chunks.length > 0
    ? chunks
    : [{ key: "chunk-0", text: content, startLine: 0, endLine: lines.length }];
}

export function chunkIndexForLine(chunks: ReaderChunk[], line: number): number {
  const target = Math.max(0, line - 1);
  const index = chunks.findIndex((chunk) => target >= chunk.startLine && target < chunk.endLine);
  return index >= 0 ? index : Math.max(0, chunks.length - 1);
}
