import { describe, expect, it } from "vitest";

/**
 * Guard: `@md/shared` is the DOM-free package — no DOM globals in sources,
 * no `react-dom`/Tauri imports, and React is a peer dependency only (the
 * host's copy, web or React Native), never a bundled runtime dependency.
 * `react-dom` + the Playwright stack are dev-only, for the browser hook
 * suites. (This test file is excluded from the scan: it necessarily names
 * the patterns it forbids.)
 */

declare global {
  interface ImportMeta {
    glob(
      pattern: string,
      options: { query: string; import: string; eager: boolean },
    ): Record<string, string>;
  }
}

const sources = {
  ...import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob("./**/*.tsx", { query: "?raw", import: "default", eager: true }),
};
const manifest = import.meta.glob("../package.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const isTestFile = (path: string) => path.includes(".test.") || path.includes("/test/");

describe("@md/shared stays DOM-free", () => {
  it("references no document./window. globals in non-test sources", () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !isTestFile(path))
      .filter(([, text]) => /\bdocument\s*\./.test(text) || /\bwindow\s*\./.test(text))
      .map(([path]) => path);
    expect(Object.keys(sources).length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it("imports neither react-dom nor any Tauri package in non-test sources", () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !isTestFile(path))
      .filter(
        ([, text]) => /from\s+["']react-dom/.test(text) || /from\s+["']@tauri-apps\//.test(text),
      )
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("depends on neither react-dom nor any Tauri package at runtime", () => {
    const raw = Object.values(manifest)[0];
    expect(raw, "packages/shared/package.json must be readable").toBeTypeOf("string");
    const pkg = JSON.parse(raw) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    const runtime = Object.keys(pkg.dependencies ?? {});
    expect(runtime).not.toContain("react");
    expect(runtime).not.toContain("react-dom");
    expect(runtime.filter((n) => n.startsWith("@tauri-apps/"))).toEqual([]);
    // The hooks run against the host's React (web, desktop, React Native).
    expect(pkg.peerDependencies?.react).toBeTypeOf("string");
  });
});
