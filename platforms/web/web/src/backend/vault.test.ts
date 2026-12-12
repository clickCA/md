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
