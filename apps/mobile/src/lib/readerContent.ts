// Turns raw vault markdown into what the reader renders: wikilinks and
// embeds expanded to standard markdown links, task list markers swapped for
// checkbox glyphs, and long notes split into chunks so each render stays
// cheap.

function wikiLabel(inner: string): string {
  const [rawTarget, ...rest] = inner.split("|");
  const target = rawTarget.trim();
  const alias = rest.join("|").trim();
  return alias || target.split("#")[0].trim() || target;
}

/** Maps an embed target (`![[name.png]]`) to its vault path when it can be found. */
export type EmbedResolver = (src: string) => string;

function expandImageEmbeds(text: string, resolveEmbed?: EmbedResolver): string {
  return text.replace(/!\[\[([^\]\n]+)\]\]/g, (match, inner: string) => {
    const [rawSrc, ...rest] = inner.split("|");
    const raw = rawSrc.trim();
    const alias = rest.join("|").trim();
    if (!raw || !/\.(png|jpe?g|gif|svg|webp|avif|bmp)$/i.test(raw)) return match;
    const src = resolveEmbed ? resolveEmbed(raw) : raw;
    return `![${alias && !/^\d+$/.test(alias) ? alias : ""}](<${src}>)`;
  });
}

function expandWikilinks(text: string, resolveEmbed?: EmbedResolver): string {
  return expandImageEmbeds(text, resolveEmbed).replace(
    /!?\[\[([^\]\n]+)\]\]/g,
    (_match, inner: string) => `[${wikiLabel(inner)}](#wiki:${encodeURIComponent(inner)})`,
  );
}

function transformOutsideInlineCode(text: string, resolveEmbed?: EmbedResolver): string {
  return text
    .split(/(`[^`\n]*`)/g)
    .map((part, index) => (index % 2 === 1 ? part : expandWikilinks(part, resolveEmbed)))
    .join("");
}

function fenceMarker(line: string): string | null {
  const match = /^\s*(```+|~~~+)/.exec(line);
  return match ? match[1][0] : null;
}

export function prepareReaderContent(content: string, resolveEmbed?: EmbedResolver): string {
  const lines = content.split(/\r?\n/);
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
    out.push(transformOutsideInlineCode(tasked, resolveEmbed));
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

export interface ReaderChunk {
  key: string;
  text: string;
}

const READER_CHUNK_LINES = 250;

/** Splits content on blank lines (never inside a code fence) into bounded chunks. */
export function chunkReaderContent(
  content: string,
  maxLines: number = READER_CHUNK_LINES,
): ReaderChunk[] {
  const lines = content.split("\n");
  if (lines.length <= maxLines) return [{ key: "chunk-0", text: content }];

  const chunks: ReaderChunk[] = [];
  let current: string[] = [];
  let fenceChar: string | null = null;
  let pending: string[] = [];

  const flush = () => {
    if (current.length === 0) return;
    chunks.push({ key: `chunk-${chunks.length}`, text: current.join("\n") });
    current = [];
  };

  for (const line of lines) {
    const marker = fenceMarker(line);
    if (fenceChar) {
      if (marker === fenceChar) fenceChar = null;
      current.push(line);
      continue;
    }
    if (marker) {
      fenceChar = marker;
      pending = [];
      current.push(line);
      continue;
    }
    if (line.trim() === "") {
      pending.push(line);
      continue;
    }
    if (current.length + pending.length >= maxLines) {
      flush();
      pending = [];
    }
    if (pending.length > 0) {
      current.push(...pending);
      pending = [];
    }
    current.push(line);
  }
  if (pending.length > 0) current.push(...pending);
  flush();
  return chunks.length > 0 ? chunks : [{ key: "chunk-0", text: content }];
}

export function decodeSafe(value: string): string {
  if (!value.includes("%")) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeVaultPath(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.length > 0 ? parts.join("/") : null;
}

const parseLinkTarget = (raw: string): string => decodeSafe(raw).split("|")[0].split("#")[0].trim();

const withMd = (target: string): string => (target.endsWith(".md") ? target : `${target}.md`);

/** Finds the note a wikilink or relative `.md` link points at, Obsidian-style. */
export function resolveNoteTarget(
  raw: string,
  fromPath: string | null,
  notes: string[],
): string | null {
  const target = parseLinkTarget(raw);
  if (!target) return null;
  const clean = target.replace(/^\.\//, "");
  const candidates: string[] = [];
  if (fromPath) {
    const base = fromPath.split("/").slice(0, -1).join("/");
    for (const candidate of [clean, withMd(clean)]) {
      const joined = normalizeVaultPath(base ? `${base}/${candidate}` : candidate);
      if (joined) candidates.push(joined);
    }
  }
  for (const candidate of [clean, withMd(clean)]) {
    const normalized = normalizeVaultPath(candidate);
    if (normalized) candidates.push(normalized);
  }
  const pathSet = new Set(notes);
  for (const candidate of candidates) {
    if (pathSet.has(candidate)) return candidate;
  }
  const suffixHits = notes.filter((path) =>
    candidates.some((candidate) => path.endsWith(`/${candidate}`)),
  );
  if (suffixHits.length === 1) return suffixHits[0];
  const title = clean.replace(/\.md$/, "").split("/").pop() ?? "";
  const titleHits = notes.filter(
    (path) => (path.split("/").pop() ?? "").replace(/\.md$/, "") === title,
  );
  return titleHits.length === 1 ? titleHits[0] : null;
}

/**
 * Turns an image src into a loadable URI: only `http:`/`https:` remote images
 * and vault-relative asset paths are allowed. Any other URI scheme (`file:`,
 * `data:`, `javascript:`, ...) returns null so it renders as a missing image
 * instead of loading.
 */
export function resolveImageUri(
  src: string,
  notePath: string,
  vaultUri: string,
  notes: string[],
): string | null {
  const raw = src.trim().replace(/^<|>$/g, "");
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  const decoded = decodeSafe(raw).replace(/^\.\//, "");
  const known = new Set(notes);
  let resolved: string | null = null;
  const direct = normalizeVaultPath(decoded);
  if (direct && known.has(direct)) {
    resolved = direct;
  } else {
    const base = notePath.includes("/") ? notePath.slice(0, notePath.lastIndexOf("/")) : "";
    const relative = normalizeVaultPath(base ? `${base}/${decoded}` : decoded);
    resolved = relative && known.has(relative) ? relative : (relative ?? direct);
  }
  if (!resolved) return null;
  return `${vaultUri}/${resolved.split("/").map(encodeURIComponent).join("/")}`;
}

export type ReaderLink =
  | { type: "note"; path: string }
  | { type: "external"; url: string }
  | { type: "unresolved"; target: string }
  | { type: "ignore" };

/** Classifies a link pressed inside a note. */
export function classifyReaderHref(
  href: string,
  fromPath: string,
  notes: string[],
): ReaderLink {
  const trimmed = href.trim();
  if (!trimmed) return { type: "ignore" };
  if (trimmed.startsWith("#wiki:")) {
    const inner = decodeSafe(trimmed.slice("#wiki:".length));
    const path = resolveNoteTarget(inner, fromPath, notes);
    return path ? { type: "note", path } : { type: "unresolved", target: parseLinkTarget(inner) };
  }
  if (trimmed.startsWith("#")) return { type: "ignore" };
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return /^(?:https?|mailto):/i.test(trimmed)
      ? { type: "external", url: trimmed }
      : { type: "ignore" };
  }
  const target = parseLinkTarget(trimmed.replace(/^<|>$/g, ""));
  if (!target) return { type: "ignore" };
  const path = resolveNoteTarget(target, fromPath, notes);
  return path ? { type: "note", path } : { type: "unresolved", target };
}
