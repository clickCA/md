/**
 * Browser implementation of the Tauri command surface (see docs/api.md).
 *
 * Vault content lives in the web filesystem (OPFS in production); vault
 * bookkeeping in localStorage. Commands backed by native git / external
 * agent CLIs degrade with a typed error (or an empty result the UI already
 * handles) instead of pretending to work.
 */

import { register } from "../tauri/core";
import { base, opfsFs, resolveInside, type WebFs } from "./fs";
import { brokenLinks } from "./links";
import {
  getSetting,
  loadRemotes,
  primaryRemoteUrl,
  saveRemotes,
  setSetting,
  VaultRegistry,
  type RemoteConfig,
  type StorageLike,
} from "./registry";
import { searchVault, WebVault } from "./vault";

export interface WebBackendOptions {
  /** Default: OPFS (browser). Tests inject MemoryFs. */
  fs?: WebFs;
  /** Default: localStorage. Tests inject a Map-backed store. */
  storage?: StorageLike;
  now?: () => number;
}

const str = (value: unknown): string => String(value ?? "");

const fail = (code: string, message: string): never => {
  throw { code, message };
};

function base64ToBytes(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function installWebBackend(options: WebBackendOptions = {}): void {
  const fs = options.fs ?? opfsFs();
  const storage = options.storage ?? (globalThis.localStorage as StorageLike);
  const now = options.now ?? (() => Date.now());
  const registry = new VaultRegistry(storage);

  const open = (dir: unknown): Promise<WebVault> => WebVault.open(fs, str(dir));
  const remotes = (dir: unknown): RemoteConfig => loadRemotes(storage, str(dir));

  const statusDto = (vault: WebVault) => ({
    root: vault.root,
    head: null,
    remoteMain: null,
    // Nothing is "committed" in the browser, so there is no pending state to
    // report; the git panel explains that sync needs a remote + the native app.
    pending: false,
    syncExcluded: getSetting(storage, vault.root, "sync_excluded") === "1",
    conflicts: [],
    lastRun: null,
  });

  const remotesDto = (dir: string) => {
    const config = remotes(dir);
    return {
      primary: config.primary,
      remotes: Object.entries(config.remotes)
        .map(([name, url]) => ({
          name,
          url,
          primary: name === config.primary,
          relation: "not-published",
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  };

  const syncDto = (dir: string, remote?: string) => {
    const config = remotes(dir);
    const url = remote ? config.remotes[remote] : config.remotes[config.primary];
    if (!url) {
      return {
        action: "no remote configured (local vault)",
        head: null,
        remote: null,
        conflicts: [],
      };
    }
    return fail(
      "vault",
      `git sync is not available in the web build yet (${url}) — notes are safe locally`,
    );
  };

  const unavailable = (what: string) => () =>
    fail("internal", `${what} is not available in the web build`);

  /* ── vault lifecycle ─────────────────────────────────────────────── */

  register("default_vault_dir", () => registry.defaultDir());
  register("vaults_home", () => registry.home());

  register("vault_probe", async ({ dir }) => {
    const d = str(dir);
    const vault = new WebVault(fs, d);
    const isVault = await vault.isVault();
    return {
      exists: await fs.exists(d),
      isVault,
      remoteUrl: isVault ? primaryRemoteUrl(storage, d) : null,
      noteCount: isVault ? (await vault.notePaths()).length : null,
    };
  });

  register("vault_make", async ({ dir, remoteUrl }) => {
    const d = str(dir);
    const vault = new WebVault(fs, d);
    await vault.init();
    if (remoteUrl) {
      const config = remotes(d);
      config.remotes[config.primary] = str(remoteUrl);
      saveRemotes(storage, d, config);
    }
    registry.add({ name: base(d), dir: d });
    registry.remember(d);
    return statusDto(vault);
  });

  register("vault_list", async () => {
    const out = [];
    for (const entry of registry.list()) {
      const vault = new WebVault(fs, entry.dir);
      if (!(await vault.isVault())) continue;
      out.push({
        name: entry.name,
        dir: entry.dir,
        remoteUrl: primaryRemoteUrl(storage, entry.dir),
        noteCount: (await vault.notePaths()).length,
      });
    }
    return out;
  });

  register("vault_clone", () => fail("vault", "cloning is not available in the web build yet"));

  register("vault_status", async ({ dir }) => statusDto(await open(dir)));

  register("vault_set_sync_excluded", async ({ dir, on }) => {
    const vault = await open(dir);
    setSetting(storage, vault.root, "sync_excluded", on ? "1" : "0");
    return statusDto(vault);
  });

  register("vault_sync", async ({ dir }) => syncDto(str(dir)));
  register("vault_sync_from", async ({ dir, remote }) => syncDto(str(dir), str(remote)));

  /* ── notes ──────────────────────────────────────────────────────── */

  register("note_list", async ({ dir }) => {
    const vault = await open(dir);
    return (await vault.notePaths()).map((p) => vault.rel(p));
  });

  register("note_read", async ({ dir, path }) => (await open(dir)).readNote(str(path)));

  register("note_write", async ({ dir, path, content, base }) => {
    await (
      await open(dir)
    ).writeNote(
      str(path),
      str(content),
      base === undefined || base === null ? undefined : str(base),
    );
  });

  register("note_delete", async ({ dir, path }) => {
    await (await open(dir)).deleteNote(str(path));
  });

  register("note_move", async ({ dir, from, to }) => {
    await (await open(dir)).moveNote(str(from), str(to));
  });

  register("folder_create", async ({ dir, path }) => {
    await (await open(dir)).createFolder(str(path));
  });

  register("note_statuses", async ({ dir }) => {
    const vault = await open(dir);
    return (await vault.notePaths()).map((p) => ({ path: vault.rel(p), status: "untracked" }));
  });

  register("note_base", () => null);

  register("note_snapshot", async ({ dir }) =>
    (await (await open(dir)).notes()).map((n) => ({ ...n, committed: null })),
  );

  register("search_notes", async ({ dir, query }) => searchVault(await open(dir), str(query), 200));

  register("broken_links", async ({ dir }) => brokenLinks(await (await open(dir)).notes()));

  /* ── files ──────────────────────────────────────────────────────── */

  register("save_image", async ({ dir, data, ext }) => {
    const vault = await open(dir);
    const safeExt = str(ext)
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 5)
      .toLowerCase();
    if (!safeExt) fail("invalid-input", "invalid image extension");
    // Same-millisecond saves must not overwrite each other.
    let rel = `assets/paste-${now()}.${safeExt}`;
    for (let n = 1; await vault.fs.exists(vault.abs(rel)); n++) {
      rel = `assets/paste-${now()}-${n}.${safeExt}`;
    }
    await vault.fs.write(vault.abs(rel), base64ToBytes(str(data)));
    return rel;
  });

  register("read_file_bytes", async ({ dir, path }) => {
    const vault = await open(dir);
    return bytesToBase64(await vault.fs.readBytes(vault.abs(str(path))));
  });

  register("vault_path", ({ dir, path }) => resolveInside(str(dir), str(path)));

  /* ── git ────────────────────────────────────────────────────────── */

  register("git_state_cmd", async ({ dir }) => {
    const d = str(dir);
    const remoteUrl = primaryRemoteUrl(storage, d);
    return {
      remoteUrl,
      branch: "main",
      head: null,
      remote: null,
      relation: remoteUrl ? "not-published" : "no-remote",
    };
  });

  register("git_action", unavailable("git actions"));

  register("git_branches", () => ({ current: "main", branches: ["main"] }));

  register("git_branch_create", unavailable("branch creation"));
  register("git_branch_switch", unavailable("branch switching"));

  register("git_remotes", async ({ dir }) => remotesDto(str(dir)));

  register("git_remote_add", async ({ dir, name, url }) => {
    const d = str(dir);
    const u = str(url);
    if (!u.startsWith("https://") && !u.startsWith("http://")) {
      fail("invalid-input", "remote url must be an https url — ssh is not supported");
    }
    const config = remotes(d);
    config.remotes[str(name)] = u;
    saveRemotes(storage, d, config);
    return remotesDto(d);
  });

  register("git_remote_remove", async ({ dir, name }) => {
    const d = str(dir);
    const config = remotes(d);
    delete config.remotes[str(name)];
    if (config.primary === str(name)) {
      config.primary = Object.keys(config.remotes).sort()[0] ?? "origin";
    }
    saveRemotes(storage, d, config);
    return remotesDto(d);
  });

  register("git_remote_rename", async ({ dir, from, to }) => {
    const d = str(dir);
    const config = remotes(d);
    const old = str(from);
    const url = config.remotes[old];
    if (!url) fail("vault", `no such remote: ${old}`);
    delete config.remotes[old];
    config.remotes[str(to)] = url;
    if (config.primary === old) config.primary = str(to);
    saveRemotes(storage, d, config);
    return remotesDto(d);
  });

  register("git_remote_set_primary", async ({ dir, name }) => {
    const d = str(dir);
    const config = remotes(d);
    if (!config.remotes[str(name)]) fail("vault", `no such remote: ${str(name)}`);
    config.primary = str(name);
    saveRemotes(storage, d, config);
    return remotesDto(d);
  });

  /* ── history ───────────────────────────────────────────────────── */

  register("note_history", () => []);
  register("vault_history", () => []);
  register("note_revision", unavailable("history browsing"));
  register("note_restore", unavailable("history restore"));
  register("vault_restore", unavailable("vault restore"));

  /* ── agent + inline AI (they run local CLIs; the web has none) ──── */

  register("agent_detect", () =>
    ["opencode", "codex", "claude"].map((id) => ({
      id,
      label: id === "claude" ? "Claude Code" : id,
      available: false,
      installHint: "not available in the web build",
    })),
  );
  register("agent_run", unavailable("agent runs"));
  register("agent_stop", () => null);

  register("ai_text", unavailable("AI runs"));
  register("ai_ask", unavailable("AI runs"));
  register("ai_stop", () => null);
}
