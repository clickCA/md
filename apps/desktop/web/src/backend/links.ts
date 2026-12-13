/**
 * Broken internal link report for the web build: the same dialect and
 * resolution rules as `vault-core/src/links.rs` (wikilinks, aliases,
 * fragments, percent encoding, source-relative and suffix matches), over
 * the in-browser note set.
 */

export type LinkKind = "wiki" | "markdown";

export interface LinkRef {
  source: string;
  target: string;
  line: number;
  kind: LinkKind;
  text: string;
}

interface NoteSet {
  paths: Set<string>;
  titles: Map<string, string>;
}

export interface SourceNote {
  path: string;
  content: string;
}

export function brokenLinks(notes: SourceNote[]): LinkRef[] {
  const paths = new Set(notes.map((n) => n.path));
  const titles = new Map<string, string>();
  for (const path of [...paths].sort()) {
    const stem = (path.split("/").pop() ?? path).replace(/\.md$/, "");
    if (!titles.has(stem)) titles.set(stem, path);
  }
  const set: NoteSet = { paths, titles };

  const broken: LinkRef[] = [];
  for (const note of notes) {
    note.content.split("\n").forEach((line, index) => {
      for (const [target, kind, text] of extract(line)) {
        if (!resolves(target, note.path, set)) {
          broken.push({ source: note.path, target, line: index + 1, kind, text });
        }
      }
    });
  }
  return broken.sort(
    (a, b) =>
      a.source.localeCompare(b.source) || a.line - b.line || a.target.localeCompare(b.target),
  );
}

/** Extract link targets from one line: wikilinks first, then Markdown. */
function extract(line: string): [string, LinkKind, string][] {
  const out: [string, LinkKind, string][] = [];
  let i = 0;
  while (i < line.length) {
    if (line.startsWith("[[", i)) {
      const end = line.indexOf("]]", i + 2);
      if (end >= 0) {
        const inner = line.slice(i + 2, end);
        if (!inner.includes("[")) {
          const pipe = inner.indexOf("|");
          const targetPart = pipe >= 0 ? inner.slice(0, pipe) : inner;
          const alias = pipe >= 0 ? inner.slice(pipe + 1) : undefined;
          const target = targetPart.split("#")[0].trim();
          if (target) out.push([target, "wiki", alias ?? target]);
          i = end + 2;
          continue;
        }
      }
    }
    if (line[i] === "]" && line[i + 1] === "(") {
      const end = line.indexOf(")", i + 2);
      if (end >= 0) {
        const raw = line.slice(i + 2, end);
        const open = line.lastIndexOf("[", i);
        const textStart = open >= 0 ? open + 1 : i;
        const target = noteMarkdownTarget(raw);
        if (target) out.push([target, "markdown", line.slice(textStart, i)]);
        i = end + 1;
        continue;
      }
    }
    i++;
  }
  return out;
}

/** Keep only internal note targets: no URLs, no pure anchors, no images. */
function noteMarkdownTarget(raw: string): string | null {
  const t = raw.trim();
  if (
    !t ||
    t.startsWith("http://") ||
    t.startsWith("https://") ||
    t.startsWith("mailto:") ||
    t.startsWith("#") ||
    t.startsWith("wiki:")
  ) {
    return null;
  }
  const stripped = t.split("#")[0].trim();
  if (!stripped) return null;
  const last = stripped.split("/").pop() ?? stripped;
  if (last.includes(".") && !stripped.endsWith(".md")) return null;
  return stripped;
}

function resolves(target: string, source: string, notes: NoteSet): boolean {
  let t = target;
  try {
    t = decodeURIComponent(t);
  } catch {
    /* invalid escapes stay as written */
  }
  t = t.split("|")[0].split("#")[0].trim();
  if (!t) return true;

  const withExt = t.endsWith(".md") ? t : `${t}.md`;
  const dirs = source.split("/").slice(0, -1);
  const prefix = dirs.length ? `${dirs.join("/")}/` : "";
  const candidates = [t, withExt];
  if (prefix) candidates.push(prefix + t, prefix + withExt);

  const normalized = normalize(prefix + withExt);
  if (normalized !== prefix + withExt) {
    candidates.push(normalized);
    const normalizedBare = normalize(prefix + t);
    if (normalizedBare !== prefix + t) candidates.push(normalizedBare);
  }

  return (
    candidates.some((c) => notes.paths.has(c) || uniqueSuffix(notes, c)) ||
    notes.titles.has(t.replace(/\.md$/, ""))
  );
}

function uniqueSuffix(notes: NoteSet, candidate: string): boolean {
  const needle = `/${candidate}`;
  let hits = 0;
  for (const path of notes.paths) {
    if (path === candidate || path.endsWith(needle)) {
      hits++;
      if (hits > 1) return false;
    }
  }
  return hits === 1;
}

/** `a/b/../c.md` → `a/c.md`; `./x` → `x`. Purely lexical. */
export function normalize(path: string): string {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}
