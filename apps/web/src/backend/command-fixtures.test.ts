// Shared command-fixture corpus (issue #160) through the web handlers.
// Format and exclusions: `tools/contracts/README.md`.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { invoke } from "../tauri/core";
import { installWebBackend } from "./commands";
import { join, MemoryFs } from "./fs";
import { loadRemotes, saveRemotes, type StorageLike } from "./registry";

const ADAPTER = "web";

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

interface Expect {
  result?: unknown;
  resultSubset?: unknown;
  error?: string;
}
interface FixtureCase {
  name: string;
  adapters?: string[];
  args: Record<string, unknown>;
  expect: Expect;
}
interface Fixture {
  command: string;
  dir?: string;
  setup?: {
    makeVault?: boolean;
    remoteUrl?: string;
    notes?: Record<string, string>;
    remotes?: Record<string, string>;
  };
  cases: FixtureCase[];
}

function loadFixtures(): Fixture[] {
  const dir = fileURLToPath(new URL("../../../../tools/contracts/commands/", import.meta.url));
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => JSON.parse(readFileSync(`${dir}${name}`, "utf8")) as Fixture);
}

const substString = (s: string, vars: [string, string][]): string =>
  vars.reduce((out, [k, v]) => out.split(k).join(v), s);

function subst(value: unknown, vars: [string, string][]): unknown {
  if (typeof value === "string") return substString(value, vars);
  if (Array.isArray(value)) return value.map((v) => subst(v, vars));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, subst(v, vars)]));
  }
  return value;
}

function globMatch(pattern: string, text: string): boolean {
  const p = [...pattern];
  const t = [...text];
  let pi = 0;
  let ti = 0;
  let star = -1;
  let retry = 0;
  while (ti < t.length) {
    if (pi < p.length && (p[pi] === "?" || p[pi] === t[ti])) {
      pi++;
      ti++;
    } else if (pi < p.length && p[pi] === "*") {
      star = pi;
      retry = ti;
      pi++;
    } else if (star >= 0) {
      pi = star + 1;
      retry++;
      ti = retry;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === "*") pi++;
  return pi === p.length;
}

function matches(template: unknown, actual: unknown, subset: boolean): boolean {
  if (template === "$any") return true;
  if (template === "$anyString") return typeof actual === "string";
  if (template === "$anyNumber") return typeof actual === "number";
  if (typeof template === "string" && template.startsWith("$glob:")) {
    return typeof actual === "string" && globMatch(template.slice(6), actual);
  }
  if (Array.isArray(template)) {
    return (
      Array.isArray(actual) &&
      template.length === actual.length &&
      template.every((t, i) => matches(t, actual[i], subset))
    );
  }
  if (template !== null && typeof template === "object") {
    if (actual === null || typeof actual !== "object" || Array.isArray(actual)) return false;
    const t = template as Record<string, unknown>;
    const a = actual as Record<string, unknown>;
    if (!subset && Object.keys(t).length !== Object.keys(a).length) return false;
    return Object.entries(t).every(([k, v]) => k in a && matches(v, a[k], subset));
  }
  return template === actual;
}

const baseVars = (): [string, string][] => [
  ["$REMOTE2", "/vaults/remote2.git"],
  ["$REMOTE", "/vaults/remote.git"],
  ["$HOME", "/vaults/vaults"],
  ["$BASE", "/vaults"],
  ["$DIR", "/vaults/work"],
  ["$OLDEST_OID", ""],
  ["$OID", ""],
];

const applies = (c: FixtureCase): boolean =>
  c.adapters === undefined || c.adapters.includes(ADAPTER);

const fixtures = loadFixtures();
const covered = fixtures
  .filter((f) => f.cases.some(applies))
  .map((f) => f.command)
  .sort();

describe("shared command fixtures (web)", () => {
  it("covers the documented web command set", () => {
    expect(covered).toEqual(
      [
        "broken_links",
        "default_vault_dir",
        "folder_create",
        "git_action",
        "git_branch_create",
        "git_branch_switch",
        "git_branches",
        "git_remote_add",
        "git_remote_remove",
        "git_remote_rename",
        "git_remote_set_primary",
        "git_remotes",
        "git_state_cmd",
        "note_base",
        "note_delete",
        "note_list",
        "note_move",
        "note_read",
        "note_snapshot",
        "note_statuses",
        "note_write",
        "read_file_bytes",
        "save_image",
        "search_notes",
        "vault_clone",
        "vault_list",
        "vault_make",
        "vault_path",
        "vault_probe",
        "vault_set_sync_excluded",
        "vault_status",
        "vault_sync",
        "vault_sync_from",
        "vaults_home",
      ].sort(),
    );
  });

  for (const fixture of fixtures) {
    const cases = fixture.cases.filter(applies);
    if (cases.length === 0) continue;
    describe(fixture.command, () => {
      const vars = baseVars();
      const root = substString(fixture.dir ?? "$DIR", vars);
      let fs: MemoryFs;
      let storage: MemoryStorage;

      beforeAll(async () => {
        fs = new MemoryFs();
        storage = new MemoryStorage();
        installWebBackend({ fs, storage, now: () => 1234 });
        const setup = fixture.setup ?? {};
        if (setup.makeVault !== false) {
          await invoke("vault_make", {
            dir: root,
            ...(setup.remoteUrl !== undefined
              ? { remoteUrl: substString(setup.remoteUrl, vars) }
              : {}),
          });
        }
        for (const [rel, content] of Object.entries(setup.notes ?? {})) {
          await fs.write(join(root, rel), content);
        }
        // `sync`, `branches` and bare-remote seeding have no web analogue:
        // the web vault has no HEAD, so committed state is out of scope here.
        for (const [name, url] of Object.entries(setup.remotes ?? {})) {
          const config = loadRemotes(storage, root);
          config.remotes[name] = substString(url, vars);
          saveRemotes(storage, root, config);
        }
      });

      for (const fixtureCase of cases) {
        it(fixtureCase.name, async () => {
          const args = subst(fixtureCase.args, vars) as Record<string, unknown>;
          const { expect: want } = fixtureCase;
          const ctx = `fixture ${fixture.command} case ${fixtureCase.name}`;
          if (want.error !== undefined) {
            let code: string | undefined;
            let thrown: unknown;
            try {
              const got = await invoke(fixture.command, args);
              throw new Error(`${ctx}: expected error ${want.error}, got ${JSON.stringify(got)}`);
            } catch (err) {
              if (err instanceof Error && err.message.startsWith(ctx)) throw err;
              thrown = err;
              const c = (err as { code?: unknown } | null)?.code;
              code = typeof c === "string" ? c : "internal";
            }
            expect(code, `${ctx} (thrown: ${JSON.stringify(thrown)})`).toBe(want.error);
            return;
          }
          const got = (await invoke(fixture.command, args)) ?? null;
          if ("result" in want) {
            expect(matches(subst(want.result, vars), got, false), ctx).toBe(true);
          } else {
            expect(matches(subst(want.resultSubset, vars), got, true), ctx).toBe(true);
          }
        });
      }
    });
  }
});
