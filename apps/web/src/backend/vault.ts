/**
 * Browser vault: plain Markdown files under a directory of the web
 * filesystem. This is the web counterpart of `vault-core::Vault` for the
 * commands the UI needs; git-backed features live in the native engine and
 * degrade explicitly here.
 */

import { Exclusions } from "./exclude";
import { base, join, resolveInside, type WebFs } from "./fs";

/** Marks a directory as an md vault (the web stand-in for `.git/`). */
export const VAULT_MARKER = ".md-vault";

export interface NoteFile {
  path: string;
  content: string;
}

export class WebVault {
  constructor(
    readonly fs: WebFs,
    readonly root: string,
  ) {}

  static async open(fs: WebFs, dir: string): Promise<WebVault> {
    const vault = new WebVault(fs, dir);
    if (!(await vault.isVault())) {
      throw { code: "vault", message: `not a vault: ${dir}` };
    }
    return vault;
  }

  async isVault(): Promise<boolean> {
    return this.fs.exists(join(this.root, VAULT_MARKER));
  }

  async init(): Promise<void> {
    await this.fs.mkdirp(this.root);
    if (!(await this.isVault())) {
      await this.fs.write(join(this.root, VAULT_MARKER), "md web vault\n");
    }
  }

  /** `.quireignore` rules for this vault (empty when absent). */
  async exclusions(): Promise<Exclusions> {
    const path = join(this.root, ".quireignore");
    if (!(await this.fs.exists(path))) return Exclusions.empty();
    try {
      return Exclusions.parse(await this.fs.readText(path));
    } catch {
      return Exclusions.empty();
    }
  }

  /** Absolute paths of every visible (non-excluded) Markdown note, sorted. */
  async notePaths(): Promise<string[]> {
    const exclusions = await this.exclusions();
    return (await this.fs.walk(this.root)).filter(
      (p) => p.endsWith(".md") && !exclusions.isExcluded(this.rel(p)),
    );
  }

  rel(absolute: string): string {
    const root = join(this.root);
    return absolute === root ? base(absolute) : absolute.slice(root.length + 1);
  }

  abs(rel: string): string {
    return resolveInside(this.root, rel);
  }

  async notes(): Promise<NoteFile[]> {
    const out: NoteFile[] = [];
    for (const path of await this.notePaths()) {
      const rel = this.rel(path);
      try {
        out.push({ path: rel, content: await this.readNote(rel) });
      } catch {
        // Non-UTF-8 / unreadable notes are skipped, never shown empty
        // (an autosave would destroy their bytes) — mirrors the engine.
      }
    }
    return out;
  }

  async readNote(rel: string): Promise<string> {
    const bytes = await this.fs.readBytes(this.abs(rel));
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw { code: "io", message: `note is not valid UTF-8: ${rel}` };
    }
  }

  async writeNote(rel: string, content: string, base?: string): Promise<void> {
    if (base !== undefined) {
      let current: string;
      try {
        current = await this.readNote(rel);
      } catch {
        throw {
          code: "stale",
          message: `note changed on disk since it was loaded: ${rel}`,
        };
      }
      if (current !== base) {
        throw {
          code: "stale",
          message: `note changed on disk since it was loaded: ${rel}`,
        };
      }
    }
    await this.fs.write(this.abs(rel), content);
  }

  async deleteNote(rel: string): Promise<void> {
    await this.fs.remove(this.abs(rel));
  }

  async moveNote(from: string, to: string): Promise<void> {
    const data = await this.fs.readBytes(this.abs(from));
    await this.fs.write(this.abs(to), data);
    await this.fs.remove(this.abs(from));
  }

  async createFolder(rel: string): Promise<void> {
    await this.fs.mkdirp(this.abs(rel));
  }
}

export interface SearchMatch {
  line: number;
  snippet: string;
}

export interface SearchHit {
  path: string;
  matches: SearchMatch[];
}

/** Up to 5 lines (1-based) containing every term, with 120-char snippets. */
export function matchingLines(content: string, terms: string[]): SearchMatch[] {
  const matches: SearchMatch[] = [];
  content.split("\n").forEach((line, index) => {
    if (matches.length >= 5) return;
    const lower = line.toLowerCase();
    if (!terms.every((t) => lower.includes(t))) return;
    const trimmed = line.trim();
    const chars = [...trimmed];
    const snippet = chars.length > 120 ? `${chars.slice(0, 120).join("")}…` : trimmed;
    matches.push({ line: index + 1, snippet });
  });
  return matches;
}

/** Full-scan search (the web vault has no FTS index yet). */
export async function searchVault(
  vault: WebVault,
  query: string,
  limit: number,
): Promise<SearchHit[]> {
  const terms = query
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.toLowerCase());
  if (terms.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const note of await vault.notes()) {
    const matches = matchingLines(note.content, terms);
    if (matches.length > 0) {
      hits.push({ path: note.path, matches });
      if (hits.length >= limit) break;
    }
  }
  return hits;
}
