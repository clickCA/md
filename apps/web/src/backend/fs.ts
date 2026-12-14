/**
 * The filesystem the web vault runs on.
 *
 * Production uses the Origin Private File System (OPFS); tests use the
 * in-memory implementation below. Paths are virtual and absolute:
 * `/vaults/work/notes/a.md`. Vault notes stay plain files either way, which
 * is what keeps the web build faithful to md's local-first model.
 */

export interface WebFs {
  exists(path: string): Promise<boolean>;
  isDir(path: string): Promise<boolean>;
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  write(path: string, data: Uint8Array | string): Promise<void>;
  mkdirp(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Immediate children of a directory. */
  list(path: string): Promise<string[]>;
  /** Every file below a directory (absolute paths). */
  walk(path: string): Promise<string[]>;
}

export const segments = (path: string): string[] => path.split("/").filter(Boolean);

export const norm = (path: string): string => "/" + segments(path).join("/");

export function join(...parts: string[]): string {
  return norm(parts.flatMap(segments).join("/"));
}

/**
 * Vault-relative containment (REL-11 parity with the native engine):
 * normalize `rel` against `root` segment by segment (`..` pops; internal normalization like `dir/../note.md` is allowed), and throw a
 * typed `path-escape` error if the result leaves the root. Absolute
 * `rel` values are escapes by definition (API paths are vault-relative).
 */
export function resolveInside(root: string, rel: string): string {
  const escape = (): never => {
    throw { code: "path-escape", message: `path escapes vault: ${rel}` };
  };
  if (rel.startsWith("/")) escape();
  const rootSegs = segments(norm(root));
  const out: string[] = [...rootSegs];
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length <= rootSegs.length) escape();
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return "/" + out.join("/");
}

export function parent(path: string): string {
  return norm(segments(path).slice(0, -1).join("/"));
}

export function base(path: string): string {
  return segments(path).at(-1) ?? "";
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** In-memory WebFs: the browser-vault logic under test without a DOM. */
export class MemoryFs implements WebFs {
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Set<string>(["/"]);

  private key(path: string): string {
    return norm(path);
  }

  private ensureDirs(path: string): void {
    const parts = segments(path);
    for (let i = 1; i <= parts.length; i++) this.dirs.add("/" + parts.slice(0, i).join("/"));
  }

  async exists(path: string): Promise<boolean> {
    const key = this.key(path);
    return this.files.has(key) || this.dirs.has(key);
  }

  async isDir(path: string): Promise<boolean> {
    return this.dirs.has(this.key(path));
  }

  async readBytes(path: string): Promise<Uint8Array> {
    const data = this.files.get(this.key(path));
    if (!data) throw new Error(`ENOENT: ${path}`);
    return data.slice();
  }

  async readText(path: string): Promise<string> {
    return decoder.decode(await this.readBytes(path));
  }

  async write(path: string, data: Uint8Array | string): Promise<void> {
    const key = this.key(path);
    this.ensureDirs(parent(key));
    this.files.set(key, typeof data === "string" ? encoder.encode(data) : data.slice());
  }

  async mkdirp(path: string): Promise<void> {
    this.ensureDirs(this.key(path));
  }

  async remove(path: string): Promise<void> {
    const key = this.key(path);
    if (this.files.delete(key)) return;
    this.dirs.delete(key);
    const prefix = key === "/" ? "/" : key + "/";
    // Deleting the current entry while iterating a Map/Set is safe and skips
    // the removed ones, which is exactly a recursive delete.
    for (const file of this.files.keys()) if (file.startsWith(prefix)) this.files.delete(file);
    for (const dir of this.dirs) if (dir.startsWith(prefix)) this.dirs.delete(dir);
  }

  async list(path: string): Promise<string[]> {
    const key = this.key(path);
    const prefix = key === "/" ? "/" : key + "/";
    const names = new Set<string>();
    const collect = (entry: string) => {
      if (!entry.startsWith(prefix)) return;
      const [first, ...rest] = entry.slice(prefix.length).split("/");
      if (first && (rest.length === 0 || this.dirs.has(prefix + first))) names.add(first);
    };
    for (const file of this.files.keys()) collect(file);
    for (const dir of this.dirs) if (dir !== key) collect(dir);
    return [...names].sort();
  }

  async walk(path: string): Promise<string[]> {
    const key = this.key(path);
    const prefix = key === "/" ? "/" : key + "/";
    return [...this.files.keys()].filter((f) => f.startsWith(prefix)).sort();
  }
}

/* ── OPFS (browser) ──────────────────────────────────────────────────────
   Hand-rolled handle types keep this independent of lib.dom's evolving
   File System Access typings. */

interface OpfsFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void> }>;
}

interface OpfsDirHandle {
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<OpfsDirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<OpfsFileHandle>;
  removeEntry(name: string, opts?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterableIterator<[string, { kind: "file" | "directory" }]>;
}

async function opfsRoot(): Promise<OpfsDirHandle> {
  return (await navigator.storage.getDirectory()) as unknown as OpfsDirHandle;
}

export function opfsFs(): WebFs {
  const dir = async (path: string, create = false): Promise<OpfsDirHandle> => {
    let handle = await opfsRoot();
    for (const part of segments(path)) {
      handle = await handle.getDirectoryHandle(part, { create });
    }
    return handle;
  };
  const file = async (path: string, create = false): Promise<OpfsFileHandle> => {
    const parentHandle = await dir(parent(path), create);
    return parentHandle.getFileHandle(base(path), { create });
  };

  return {
    async exists(path) {
      try {
        await file(path);
        return true;
      } catch {
        try {
          await dir(path);
          return true;
        } catch {
          return false;
        }
      }
    },

    async isDir(path) {
      try {
        await dir(path);
        return true;
      } catch {
        return false;
      }
    },

    async readBytes(path) {
      const handle = await file(path);
      return new Uint8Array(await (await handle.getFile()).arrayBuffer());
    },

    async readText(path) {
      const handle = await file(path);
      return (await handle.getFile()).text();
    },

    async write(path, data) {
      const handle = await file(path, true);
      const writable = await handle.createWritable();
      await writable.write(typeof data === "string" ? encoder.encode(data) : data);
      await writable.close();
    },

    async mkdirp(path) {
      await dir(path, true);
    },

    async remove(path) {
      try {
        const parentHandle = await dir(parent(path));
        await parentHandle.removeEntry(base(path), { recursive: true });
      } catch {
        /* already gone */
      }
    },

    async list(path) {
      const handle = await dir(path);
      const names: string[] = [];
      for await (const [name] of handle.entries()) names.push(name);
      return names.sort();
    },

    async walk(path) {
      const out: string[] = [];
      const start = norm(path);
      const visit = async (handle: OpfsDirHandle, prefix: string): Promise<void> => {
        for await (const [name, entry] of handle.entries()) {
          const child = `${prefix}/${name}`;
          if (entry.kind === "directory") {
            await visit(await handle.getDirectoryHandle(name), child);
          } else {
            out.push(child);
          }
        }
      };
      await visit(await dir(start), start === "/" ? "" : start);
      return out.sort();
    },
  };
}
