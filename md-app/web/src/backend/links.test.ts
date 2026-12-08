import { describe, expect, it } from "vitest";
import { brokenLinks, normalize } from "./links";

const note = (path: string, content: string) => ({ path, content });

describe("brokenLinks", () => {
  it("reports unresolved wikilinks and keeps resolvable ones", () => {
    const broken = brokenLinks([
      note("a.md", "See [[b]] and [[missing]] and [[b|alias]]."),
      note("b.md", "# B"),
    ]);
    expect(broken.map((l) => l.target)).toEqual(["missing"]);
    expect(broken[0]).toMatchObject({ source: "a.md", line: 1, kind: "wiki", text: "missing" });
  });

  it("resolves fragments, aliases and source-relative markdown links", () => {
    const broken = brokenLinks([
      note("dir/a.md", "[sibling](b.md#heading) [gone](c.md)"),
      note("dir/b.md", "[[#local heading]]"),
    ]);
    expect(broken.map((l) => l.target)).toEqual(["c.md"]);
    expect(broken[0].kind).toBe("markdown");
  });

  it("resolves unique suffixes and titles, but not ambiguous suffixes", () => {
    const notes = [
      note("x/a.md", "[[a]] [[deep/uniq]]"),
      note("deep/uniq.md", ""),
      note("y/a.md", ""),
    ];
    const broken = brokenLinks(notes);
    // `a` is ambiguous by suffix but exists as a title; `uniq` matches one path.
    expect(broken).toEqual([]);
  });

  it("skips external and image markdown targets", () => {
    const broken = brokenLinks([
      note("a.md", "[web](https://example.com) [img](pic.png) [anchor](#x)"),
    ]);
    expect(broken).toEqual([]);
  });

  it("normalizes dot segments", () => {
    expect(normalize("a/b/../c.md")).toBe("a/c.md");
    expect(normalize("./x/y.md")).toBe("x/y.md");
    expect(normalize("a/../../b.md")).toBe("b.md");
  });
});
