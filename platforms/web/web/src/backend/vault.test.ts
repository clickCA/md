import { describe, expect, it } from "vitest";
import { MemoryFs } from "./fs";
import { matchingLines, searchVault, WebVault } from "./vault";

async function vault(): Promise<WebVault> {
  const fs = new MemoryFs();
  const v = new WebVault(fs, "/vaults/work");
  await v.init();
  return v;
}

describe("WebVault", () => {
  it("creates, reads, moves and deletes plain Markdown files", async () => {
    const v = await vault();
    expect(await v.isVault()).toBe(true);
    await v.writeNote("notes/a.md", "hello\n");
    expect(await v.readNote("notes/a.md")).toBe("hello\n");
    expect(await v.notePaths()).toEqual(["/vaults/work/notes/a.md"]);

    await v.moveNote("notes/a.md", "archive/a.md");
    expect((await v.notes()).map((n) => n.path)).toEqual(["archive/a.md"]);

    await v.deleteNote("archive/a.md");
    expect(await v.notes()).toEqual([]);
  });

  it("refuses to open a directory that is not a vault", async () => {
    await expect(WebVault.open(new MemoryFs(), "/nope")).rejects.toMatchObject({
      code: "vault",
    });
  });
});

describe("search", () => {
  it("requires every term on the line and caps the snippet", () => {
    const content = ["alpha beta", "alpha only", "beta alpha", "x".repeat(200)].join("\n");
    const matches = matchingLines(content, ["alpha", "beta"]);
    expect(matches.map((m) => m.line)).toEqual([1, 3]);
    expect(matchingLines("x".repeat(200), ["x"])[0].snippet).toHaveLength(121);
  });

  it("scans notes in order and respects the limit", async () => {
    const v = await vault();
    await v.writeNote("a.md", "needle\n");
    await v.writeNote("b.md", "hay\nneedle again\n");
    await v.writeNote("c.md", "needle\n");
    const hits = await searchVault(v, "needle", 2);
    expect(hits.map((h) => h.path)).toEqual(["a.md", "b.md"]);
    expect(hits[1].matches[0].line).toBe(2);
  });
});

describe("WebVault regression fixes (bug hunt 2026-12-13)", () => {
  it("refuses path escapes with path-escape (BUG-18)", async () => {
    const v = await vault();
    await expect(v.writeNote("../escape.md", "x\n")).rejects.toMatchObject({
      code: "path-escape",
    });
    await expect(v.readNote("a/../../escape.md")).rejects.toMatchObject({
      code: "path-escape",
    });
    await expect(v.writeNote("/etc/passwd.md", "x\n")).rejects.toMatchObject({
      code: "path-escape",
    });
    // Internal normalization stays legal, like the native engine.
    await v.writeNote("dir/../ok.md", "ok\n");
    expect(await v.readNote("ok.md")).toBe("ok\n");
    expect(await v.notePaths()).toEqual(["/vaults/work/ok.md"]);
  });

  it("honors guarded writes: stale base refused (BUG-10)", async () => {
    const v = await vault();
    await v.writeNote("g.md", "v1\n");
    await v.writeNote("g.md", "v2\n"); // someone else's edit lands first
    await expect(v.writeNote("g.md", "v1 edit\n", "v1\n")).rejects.toMatchObject({
      code: "stale",
    });
    expect(await v.readNote("g.md")).toBe("v2\n");
    await v.writeNote("g.md", "v3\n", "v2\n");
    expect(await v.readNote("g.md")).toBe("v3\n");
  });

  it("hides .quireignore-excluded notes from paths, notes and search (BUG-11)", async () => {
    const v = await vault();
    await v.fs.write("/vaults/work/.quireignore", "private/\n");
    await v.writeNote("private/secret.md", "treasure\n");
    await v.writeNote("public.md", "treasure too\n");
    expect(await v.notePaths()).toEqual(["/vaults/work/public.md"]);
    expect((await v.notes()).map((n) => n.path)).toEqual(["public.md"]);
    const hits = await searchVault(v, "treasure", 10);
    expect(hits.map((h) => h.path)).toEqual(["public.md"]);
  });

  it("invalid-UTF-8 notes error on read and are skipped in notes() (BUG-07)", async () => {
    const v = await vault();
    await v.fs.write("/vaults/work/bin.md", new Uint8Array([0xff, 0x61, 0x80, 0x0a]));
    await v.writeNote("text.md", "ok\n");
    await expect(v.readNote("bin.md")).rejects.toMatchObject({ code: "io" });
    expect((await v.notes()).map((n) => n.path)).toEqual(["text.md"]);
  });
});
