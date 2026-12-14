import { beforeAll, describe, expect, it } from "vitest";
import { invoke } from "../tauri/core";
import { installWebBackend } from "./commands";
import { MemoryFs } from "./fs";
import type { StorageLike } from "./registry";

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const DIR = "/vaults/work";

beforeAll(() => {
  installWebBackend({ fs: new MemoryFs(), storage: new MemoryStorage(), now: () => 1234 });
});

describe("web command surface", () => {
  it("creates a vault that probes and lists back", async () => {
    const status = await invoke<{ root: string }>("vault_make", {
      dir: DIR,
      remoteUrl: null,
    });
    expect(status.root).toBe(DIR);

    const probe = await invoke<{ isVault: boolean; exists: boolean }>("vault_probe", { dir: DIR });
    expect(probe).toMatchObject({ isVault: true, exists: true });

    const listed = await invoke<{ dir: string }[]>("vault_list");
    expect(listed.map((v) => v.dir)).toContain(DIR);
  });

  it("round-trips notes through snapshot and search", async () => {
    await invoke("note_write", { dir: DIR, path: "notes/a.md", content: "hello world\n" });
    await invoke("note_write", { dir: DIR, path: "notes/b.md", content: "second note\n" });

    const snapshot = await invoke<{ path: string; content: string; committed: null }[]>(
      "note_snapshot",
      { dir: DIR },
    );
    expect(snapshot).toEqual([
      { path: "notes/a.md", content: "hello world\n", committed: null },
      { path: "notes/b.md", content: "second note\n", committed: null },
    ]);

    const hits = await invoke<{ path: string }[]>("search_notes", { dir: DIR, query: "hello" });
    expect(hits.map((h) => h.path)).toEqual(["notes/a.md"]);

    const broken = await invoke<unknown[]>("broken_links", { dir: DIR });
    expect(broken).toEqual([]);
  });

  it("manages the remote list", async () => {
    const added = await invoke<{ primary: string; remotes: { name: string; url: string }[] }>(
      "git_remote_add",
      { dir: DIR, name: "origin", url: "https://example.com/v.git" },
    );
    expect(added.primary).toBe("origin");
    expect(added.remotes.map((r) => [r.name, r.url])).toEqual([
      ["origin", "https://example.com/v.git"],
    ]);

    await invoke("git_remote_add", { dir: DIR, name: "mirror", url: "https://example.com/m.git" });
    const primary = await invoke<{ primary: string }>("git_remote_set_primary", {
      dir: DIR,
      name: "mirror",
    });
    expect(primary.primary).toBe("mirror");

    const removed = await invoke<{ remotes: unknown[] }>("git_remote_remove", {
      dir: DIR,
      name: "mirror",
    });
    expect(removed.remotes).toHaveLength(1);
  });

  it("rejects non-https remotes", async () => {
    await expect(
      invoke("git_remote_add", { dir: DIR, name: "ssh", url: "git@example.com:v.git" }),
    ).rejects.toMatchObject({ code: "invalid-input" });
  });

  it("degrades native-only features with a typed error", async () => {
    await expect(invoke("agent_run", { dir: DIR })).rejects.toMatchObject({ code: "internal" });
    await expect(invoke("ai_text", { dir: DIR })).rejects.toMatchObject({ code: "internal" });
    expect(await invoke("agent_detect")).toEqual(
      expect.arrayContaining([expect.objectContaining({ available: false })]),
    );
  });
});

describe("web backend regressions (bug hunt 2026-12-13)", () => {
  it("save_image never collides within the same millisecond", async () => {
    const a = await invoke<string>("save_image", { dir: DIR, data: "aGVsbG8=", ext: "png" });
    const b = await invoke<string>("save_image", { dir: DIR, data: "d29ybGQ=", ext: "png" });
    expect(a).toBe("assets/paste-1234.png"); // frozen clock in beforeAll
    expect(b).toBe("assets/paste-1234-1.png");
  });

  it("note_write with ../ path is refused as path-escape", async () => {
    await expect(
      invoke("note_write", { dir: DIR, path: "../escape.md", content: "x\n" }),
    ).rejects.toMatchObject({ code: "path-escape" });
  });
});
