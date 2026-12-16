import { describe, expect, it } from "vitest";

/**
 * Guard: `@md/shared` is the DOM-free contract package — no DOM globals in
 * sources, and no react / react-dom / Tauri dependencies in the manifest.
 * (This test file is excluded from the scan: it necessarily names the
 * patterns it forbids.)
 */

declare global {
  interface ImportMeta {
    glob(
      pattern: string,
      options: { query: string; import: string; eager: boolean },
    ): Record<string, string>;
  }
}

const sources = import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true });
const manifest = import.meta.glob("../package.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("@md/shared stays DOM-free", () => {
  it("references no document./window. globals in non-test sources", () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !path.endsWith(".test.ts"))
      .filter(([, text]) => /\bdocument\s*\./.test(text) || /\bwindow\s*\./.test(text))
      .map(([path]) => path);
    expect(Object.keys(sources).length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it("depends on neither react-dom nor any Tauri package", () => {
    const raw = Object.values(manifest)[0];
    expect(raw, "packages/shared/package.json must be readable").toBeTypeOf("string");
    const pkg = JSON.parse(raw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const names = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ];
    expect(names).not.toContain("react");
    expect(names).not.toContain("react-dom");
    expect(names.filter((n) => n.startsWith("@tauri-apps/"))).toEqual([]);
  });
});
