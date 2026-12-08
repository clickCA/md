import { describe, expect, it } from "vitest";
import { base, join, MemoryFs, norm, parent } from "./fs";

describe("path helpers", () => {
  it("normalizes slashes", () => {
    expect(norm("a//b/")).toBe("/a/b");
    expect(join("/vaults", "/work/", "notes/a.md")).toBe("/vaults/work/notes/a.md");
    expect(parent("/vaults/work/a.md")).toBe("/vaults/work");
    expect(base("/vaults/work/a.md")).toBe("a.md");
    expect(parent("/a")).toBe("/");
  });
});

describe("MemoryFs", () => {
  it("writes files with their parent directories", async () => {
    const fs = new MemoryFs();
    await fs.write("/vault/notes/a.md", "hello");
    expect(await fs.exists("/vault/notes/a.md")).toBe(true);
    expect(await fs.isDir("/vault/notes")).toBe(true);
    expect(await fs.readText("/vault/notes/a.md")).toBe("hello");
    expect(await fs.list("/vault")).toEqual(["notes"]);
    expect(await fs.walk("/vault")).toEqual(["/vault/notes/a.md"]);
  });

  it("removes files and directories recursively", async () => {
    const fs = new MemoryFs();
    await fs.write("/v/a.md", "a");
    await fs.write("/v/sub/b.md", "b");
    await fs.remove("/v");
    expect(await fs.exists("/v/a.md")).toBe(false);
    expect(await fs.exists("/v/sub/b.md")).toBe(false);
    expect(await fs.exists("/v")).toBe(false);
  });
});
