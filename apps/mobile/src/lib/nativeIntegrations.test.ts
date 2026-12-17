/**
 * #128 spike logic tests: the native modules themselves (WorkManager,
 * Keystore, share intent) only exist on device; these cover the JS
 * seams — per-call credential reads, the honest syncNow outcome, the
 * background executor's success/failure mapping, and share naming.
 */
jest.mock("../../modules/vault-ffi/src/VaultFfiModule", () => ({
  __esModule: true,
  default: {
    invoke: jest.fn(async () => "null"),
    sessionOpen: jest.fn(async (root: string) => root),
    sessionInvoke: jest.fn(async () => "null"),
    sessionClose: jest.fn(async () => undefined),
    defaultVaultDir: jest.fn(() => "/data/files/vaults/default"),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

import { runBackgroundSyncOnce } from "./backgroundSync";
import {
  clearCredentials,
  credentialPresence,
  loadCredentials,
  saveCredentials,
  type CredentialStoreLike,
} from "./credentials";
import { syncNow } from "./syncNow";
import type { VaultIpc } from "./ipc";
import {
  extractSharedText,
  saveSharedText,
  slugifyShareTitle,
  suggestedSharePath,
} from "./shareCapture";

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

describe("credentials (SecureStore seam)", () => {
  it("round-trips a pair and reports presence without values", async () => {
    const store = fakeStore();
    await saveCredentials({ username: "u", password: "p" }, store);
    await expect(loadCredentials(store)).resolves.toEqual({ username: "u", password: "p" });
    await expect(credentialPresence(store)).resolves.toEqual({ username: true, password: true });
  });

  it("a half-saved pair loads as null (never reaches the engine)", async () => {
    const store = fakeStore({ "md.sync.username": "u" });
    await expect(loadCredentials(store)).resolves.toBeNull();
  });

  it("clear deletes both keys", async () => {
    const store = fakeStore({ "md.sync.username": "u", "md.sync.password": "p" });
    await clearCredentials(store);
    expect(store.data.size).toBe(0);
  });
});

type IpcSlice = Pick<VaultIpc, "invoke" | "defaultVaultDir">;

function recordingIpc(handler: (command: string, args?: Record<string, unknown>) => unknown): {
  ipc: IpcSlice;
  calls: [string, Record<string, unknown> | undefined][];
} {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  const ipc: IpcSlice = {
    defaultVaultDir: () => "/vault",
    invoke: async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push([command, args]);
      return handler(command, args) as T;
    },
  };
  return { ipc, calls };
}

describe("syncNow", () => {
  it("makes the vault, then syncs with credentials read for this call", async () => {
    const { ipc, calls } = recordingIpc((command) =>
      command === "vault_sync" ? { action: "pushed", conflicts: [{}, {}] } : null,
    );
    let loads = 0;
    const outcome = await syncNow({
      ipc,
      loadCredentials: async () => {
        loads += 1;
        return { username: "u", password: "secret-pw" };
      },
      now: () => 1000,
    });
    expect(calls.map(([command]) => command)).toEqual(["vault_make", "vault_sync"]);
    expect(calls[calls.length - 1]).toEqual([
      "vault_sync",
      { dir: "/vault", credentials: { username: "u", password: "secret-pw" } },
    ]);
    expect(outcome).toEqual({
      action: "pushed",
      conflictCount: 2,
      hadCredentials: true,
      elapsedMs: 0,
    });
    expect(JSON.stringify(outcome)).not.toContain("secret-pw");
    expect(loads).toBe(1);
  });

  it("omits credentials entirely when none are saved", async () => {
    const { ipc, calls } = recordingIpc((command) =>
      command === "vault_sync" ? { action: "in-sync", conflicts: [] } : null,
    );
    await syncNow({ ipc, loadCredentials: async () => null, now: () => 0 });
    expect(calls[calls.length - 1]).toEqual(["vault_sync", { dir: "/vault" }]);
    expect(JSON.stringify(calls)).not.toContain("credentials");
  });

  it("propagates engine failures as-is (no silent success)", async () => {
    const { ipc } = recordingIpc((command) => {
      if (command === "vault_sync") throw { code: "auth", message: "bad token" };
      return null;
    });
    await expect(syncNow({ ipc, loadCredentials: async () => null, now: () => 0 })).rejects.toEqual(
      { code: "auth", message: "bad token" },
    );
  });
});

describe("runBackgroundSyncOnce", () => {
  function fakeDeps(overrides: Partial<Parameters<typeof runBackgroundSyncOnce>[0]> = {}) {
    return {
      reopenLastVault: async () => "/vaults/notes",
      hasCredentials: async () => true,
      sync: async () => ({
        elapsedMs: 42,
        action: "fetched",
        conflictCount: 0,
        hadCredentials: true,
      }),
      record: jest.fn(async () => undefined),
      now: () => 0,
      ...overrides,
    };
  }

  it("reopens the last vault, syncs it and records ok with timings", async () => {
    const sync = jest.fn(async () => ({
      elapsedMs: 42,
      action: "fetched",
      conflictCount: 0,
      hadCredentials: true,
    }));
    const record = jest.fn(async () => undefined);
    const result = await runBackgroundSyncOnce(fakeDeps({ sync, record }));
    expect(sync).toHaveBeenCalledWith("/vaults/notes");
    expect(result).toMatchObject({ ok: true, outcome: { kind: "synced", action: "fetched" } });
    expect(record).toHaveBeenCalledWith({
      at: 0,
      elapsedMs: 0,
      outcome: { kind: "synced", action: "fetched" },
    });
  });

  it("skips without a vault or without credentials, recording why", async () => {
    const sync = jest.fn();
    const record = jest.fn(async () => undefined);
    const noVault = await runBackgroundSyncOnce(
      fakeDeps({ reopenLastVault: async () => null, sync, record }),
    );
    expect(noVault).toMatchObject({ ok: true, outcome: { kind: "skipped", reason: "no-vault" } });

    const noCredentials = await runBackgroundSyncOnce(
      fakeDeps({ hasCredentials: async () => false, sync, record }),
    );
    expect(noCredentials).toMatchObject({
      ok: true,
      outcome: { kind: "skipped", reason: "no-credentials" },
    });
    expect(sync).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(2);
  });

  it("maps a syncNow failure to ok:false carrying code+message (REL-10)", async () => {
    const result = await runBackgroundSyncOnce(
      fakeDeps({
        sync: async () => {
          throw { code: "auth", message: "bad token" };
        },
      }),
    );
    expect(result).toMatchObject({
      ok: false,
      outcome: { kind: "failed", code: "auth", message: "bad token" },
    });
  });
});

describe("share capture naming", () => {
  it("extracts text first, then the URL", () => {
    expect(extractSharedText({ text: "hello", webUrl: "https://x" })).toBe("hello");
    expect(extractSharedText({ text: "  ", webUrl: "https://x" })).toBe("https://x");
    expect(extractSharedText({ text: null, webUrl: null })).toBeNull();
  });

  it("slugs titles to safe words and stamps inbox paths", () => {
    expect(slugifyShareTitle("My Cool Note!", "ignored")).toBe("my-cool-note");
    expect(slugifyShareTitle(undefined, "# Heading\nbody")).toBe("heading");
    expect(slugifyShareTitle(undefined, "../evil/path")).toBe("evil-path");
    expect(suggestedSharePath("hello world", null, new Date(2026, 11, 16, 10, 30, 45))).toBe(
      "inbox/share-20261216-103045-hello-world.md",
    );
  });

  it("writes the note through note_write with dir+path+content", async () => {
    const { ipc, calls } = recordingIpc(() => null);
    const path = await saveSharedText({ ipc }, "# Hi\n\nbody", {
      now: new Date(2026, 11, 16, 10, 30, 45),
    });
    expect(path).toBe("inbox/share-20261216-103045-hi.md");
    expect(calls).toEqual([
      [
        "note_write",
        {
          dir: "/vault",
          path,
          content: "# Hi\n\nbody",
        },
      ],
    ]);
  });
});
