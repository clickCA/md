jest.mock("../../modules/vault-ffi/src/VaultFfiModule", () => ({
  __esModule: true,
  default: {
    invoke: jest.fn(async () => "null"),
    sessionOpen: jest.fn(async (root: string) => root),
    sessionInvoke: jest.fn(async () => "null"),
    sessionClose: jest.fn(async () => undefined),
    defaultVaultDir: jest.fn(() => "/data/files/vaults/default"),
    sandboxDir: jest.fn(() => "/data/files"),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

import type { CredentialStoreLike } from "./credentials";
import type { VaultIpc } from "./ipc";
import { createVaultManager, LAST_VAULT_KEY, type VaultManager } from "./vaultManager";

function fakeStore(initial: Record<string, string> = {}): CredentialStoreLike & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItemAsync: jest.fn(async (key: string) => data.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      data.delete(key);
    }),
  };
}

type Handler = (command: string, args?: Record<string, unknown>) => unknown;

function recordingManager(
  handler: Handler,
  opts: {
    store?: ReturnType<typeof fakeStore>;
    credentials?: { username: string; password: string } | null;
  } = {},
): {
  manager: VaultManager;
  calls: [string, Record<string, unknown> | undefined][];
  store: ReturnType<typeof fakeStore>;
} {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  const store = opts.store ?? fakeStore();
  const ipc: Pick<VaultIpc, "invoke" | "sandboxDir"> = {
    sandboxDir: () => "/data/files",
    invoke: async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push([command, args]);
      return handler(command, args) as T;
    },
  };
  const manager = createVaultManager({
    ipc,
    store,
    loadCredentials: async () => opts.credentials ?? null,
    storeCredentials: async (credentials) => {
      store.data.set("md.sync.username", credentials.username);
      store.data.set("md.sync.password", credentials.password);
    },
  });
  return { manager, calls, store };
}

describe("vaultsHome / listVaults", () => {
  it("vaults_home takes the module sandbox dir as baseDir", async () => {
    const { manager, calls } = recordingManager((command) =>
      command === "vaults_home" ? "/data/files/vaults" : [],
    );
    await expect(manager.vaultsHome()).resolves.toBe("/data/files/vaults");
    expect(calls).toEqual([["vaults_home", { baseDir: "/data/files" }]]);
  });

  it("vault_list takes the home container", async () => {
    const infos = [{ name: "a", dir: "/data/files/vaults/a", remoteUrl: null, noteCount: 2 }];
    const { manager, calls } = recordingManager((command) =>
      command === "vault_list" ? infos : "/data/files/vaults",
    );
    await expect(manager.listVaults()).resolves.toEqual(infos);
    expect(calls).toEqual([
      ["vaults_home", { baseDir: "/data/files" }],
      ["vault_list", { home: "/data/files/vaults" }],
    ]);
  });
});

describe("searchNotes", () => {
  it("trims the query and calls search_notes with dir + query", async () => {
    const hits = [{ path: "a.md", matches: [{ line: 2, snippet: "kyoto" }] }];
    const { manager, calls } = recordingManager((command) =>
      command === "search_notes" ? hits : [],
    );
    await expect(manager.searchNotes("/v", "  kyoto ")).resolves.toEqual(hits);
    expect(calls).toEqual([["search_notes", { dir: "/v", query: "kyoto" }]]);
  });

  it("returns no hits for a blank query without calling the engine", async () => {
    const { manager, calls } = recordingManager(() => {
      throw new Error("engine must not be called");
    });
    await expect(manager.searchNotes("/v", "   ")).resolves.toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("createVault", () => {
  it("sanitises the name, joins it under the home, and nulls a blank remote", async () => {
    const { manager, calls } = recordingManager((command) =>
      command === "vaults_home" ? "/data/files/vaults/" : { root: "/x" },
    );
    const created = await manager.createVault("  My Notes!! ", "   ");
    expect(created).toEqual({ dir: "/data/files/vaults/My-Notes", name: "My-Notes" });
    expect(calls).toContainEqual([
      "vault_make",
      { dir: "/data/files/vaults/My-Notes", remoteUrl: null },
    ]);
  });

  it("passes a trimmed remote URL through to vault_make", async () => {
    const { manager, calls } = recordingManager((command) =>
      command === "vaults_home" ? "/data/files/vaults" : { root: "/x" },
    );
    await manager.createVault("notes", " https://example.com/n.git ");
    expect(calls).toContainEqual([
      "vault_make",
      { dir: "/data/files/vaults/notes", remoteUrl: "https://example.com/n.git" },
    ]);
  });
});

describe("cloneVault", () => {
  it("uses the manager shape {home,url,name} and omits credentials when absent", async () => {
    const info = {
      name: "owner-repo",
      dir: "/data/files/vaults/owner-repo",
      remoteUrl: "https://x/r.git",
      noteCount: 3,
    };
    const { manager, calls } = recordingManager((command) =>
      command === "vaults_home" ? "/data/files/vaults" : info,
    );
    await expect(manager.cloneVault(" https://x/r.git ", "")).resolves.toEqual(info);
    expect(calls).toContainEqual([
      "vault_clone",
      { home: "/data/files/vaults", url: "https://x/r.git", name: null },
    ]);
    expect(JSON.stringify(calls)).not.toContain("credentials");
  });

  it("passes credentials per call only — never in the outcome", async () => {
    const info = {
      name: "n",
      dir: "/data/files/vaults/n",
      remoteUrl: "https://x/r.git",
      noteCount: 0,
    };
    const { manager, calls } = recordingManager((command) =>
      command === "vaults_home" ? "/data/files/vaults" : info,
    );
    const outcome = await manager.cloneVault("https://x/r.git", "n", {
      username: "u",
      password: "secret-pw",
    });
    expect(calls).toContainEqual([
      "vault_clone",
      {
        home: "/data/files/vaults",
        url: "https://x/r.git",
        name: "n",
        credentials: { username: "u", password: "secret-pw" },
      },
    ]);
    expect(JSON.stringify(outcome)).not.toContain("secret-pw");
  });

  it("propagates typed errors distinctly (auth stays auth, never swallowed)", async () => {
    const { manager } = recordingManager((command) => {
      if (command === "vault_clone") throw { code: "auth", message: "authentication required" };
      if (command === "vaults_home") return "/data/files/vaults";
      return null;
    });
    await expect(manager.cloneVault("https://x/r.git", "n")).rejects.toEqual({
      code: "auth",
      message: "authentication required",
    });
  });

  it("a bad URL surfaces the engine's invalid-input code", async () => {
    const { manager } = recordingManager((command) => {
      if (command === "vault_clone")
        throw { code: "invalid-input", message: "ssh remotes are not supported" };
      if (command === "vaults_home") return "/data/files/vaults";
      return null;
    });
    await expect(manager.cloneVault("git@x:r.git", "n")).rejects.toMatchObject({
      code: "invalid-input",
    });
  });
});

describe("last vault persistence + reopen", () => {
  it("remember/read round-trips through the store", async () => {
    const store = fakeStore();
    const { manager } = recordingManager(() => null, { store });
    await manager.rememberVault("/data/files/vaults/a");
    expect(store.data.get(LAST_VAULT_KEY)).toBe("/data/files/vaults/a");
    await expect(manager.readLastVault()).resolves.toBe("/data/files/vaults/a");
  });

  it("reopen returns the last vault when it still probes as a vault", async () => {
    const store = fakeStore({ [LAST_VAULT_KEY]: "/data/files/vaults/a" });
    const { manager, calls } = recordingManager(
      (command, args) =>
        command === "vault_probe"
          ? { exists: true, isVault: true, remoteUrl: null, noteCount: 1 }
          : args,
      { store },
    );
    await expect(manager.reopenLastVault()).resolves.toBe("/data/files/vaults/a");
    expect(calls).toContainEqual(["vault_probe", { dir: "/data/files/vaults/a" }]);
  });

  it("reopen forgets a stale entry that no longer probes as a vault", async () => {
    const store = fakeStore({ [LAST_VAULT_KEY]: "/data/files/vaults/gone" });
    const { manager } = recordingManager(
      () => ({ exists: false, isVault: false, remoteUrl: null, noteCount: null }),
      { store },
    );
    await expect(manager.reopenLastVault()).resolves.toBeNull();
    expect(store.data.has(LAST_VAULT_KEY)).toBe(false);
  });

  it("reopen with nothing stored resolves null without probing", async () => {
    const { manager, calls } = recordingManager(() => null);
    await expect(manager.reopenLastVault()).resolves.toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("credentials seam", () => {
  it("loads stored credentials per call and stores new ones", async () => {
    const store = fakeStore();
    const { manager } = recordingManager(() => null, {
      store,
      credentials: { username: "u", password: "p" },
    });
    await expect(manager.loadCredentials()).resolves.toEqual({ username: "u", password: "p" });
    await manager.storeCredentials({ username: "u2", password: "p2" });
    expect(store.data.get("md.sync.username")).toBe("u2");
    expect(store.data.get("md.sync.password")).toBe("p2");
  });
});
