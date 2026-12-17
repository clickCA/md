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

import type { CredentialStoreLike } from "./credentials";
import {
  BACKGROUND_SYNC_ENABLED_KEY,
  BACKGROUND_SYNC_LAST_RUN_KEY,
  BACKGROUND_SYNC_TASK,
  describeBackgroundSyncStatus,
  readBackgroundSyncStatus,
  recordBackgroundSyncRun,
  runBackgroundSyncOnce,
  setBackgroundSyncEnabled,
  type BackgroundSyncStatus,
} from "./backgroundSync";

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

function fakeBackgroundTask(status = 2) {
  return {
    getStatusAsync: jest.fn(async () => status),
    registerTaskAsync: jest.fn(async () => undefined),
    unregisterTaskAsync: jest.fn(async () => undefined),
    triggerTaskWorkerForTestingAsync: jest.fn(async () => true),
    BackgroundTaskStatus: { Restricted: 1, Available: 2 },
    BackgroundTaskResult: { Success: 1, Failed: 2 },
  };
}

function fakeTaskManager(registered = true) {
  return {
    defineTask: jest.fn(),
    isTaskRegisteredAsync: jest.fn(async () => registered),
  };
}

const AT = 1_700_000_000_000;

describe("describeBackgroundSyncStatus", () => {
  const base: BackgroundSyncStatus = {
    enabled: true,
    registered: true,
    osStatus: "available",
    lastRun: null,
  };

  it("reports registration and 'never' before the first run", () => {
    expect(describeBackgroundSyncStatus(base, AT)).toEqual([
      "Background sync: on",
      "Registered with Android (inexact; runs at least 15 min apart, sooner is not promised)",
      "last background sync: never",
    ]);
  });

  it("maps a successful run to its action and relative time", () => {
    const lines = describeBackgroundSyncStatus(
      {
        ...base,
        lastRun: { at: AT, elapsedMs: 10, outcome: { kind: "synced", action: "pushed" } },
      },
      AT + 5 * 60 * 1000,
    );
    expect(lines[lines.length - 1]).toBe("last background sync: 5m ago — synced (pushed)");
  });

  it("keeps failures honest with their code and message", () => {
    const lines = describeBackgroundSyncStatus(
      {
        ...base,
        lastRun: {
          at: AT,
          elapsedMs: 10,
          outcome: { kind: "failed", code: "auth", message: "bad token" },
        },
      },
      AT,
    );
    expect(lines[lines.length - 1]).toBe(
      "last background sync: just now — failed [auth] bad token",
    );
  });

  it("says why a run was skipped instead of claiming a sync", () => {
    const noCredentials = describeBackgroundSyncStatus(
      {
        ...base,
        lastRun: { at: AT, elapsedMs: 0, outcome: { kind: "skipped", reason: "no-credentials" } },
      },
      AT,
    );
    expect(noCredentials[noCredentials.length - 1]).toContain("skipped — no credentials stored");
    const noVault = describeBackgroundSyncStatus(
      {
        ...base,
        lastRun: { at: AT, elapsedMs: 0, outcome: { kind: "skipped", reason: "no-vault" } },
      },
      AT,
    );
    expect(noVault[noVault.length - 1]).toContain("skipped — no vault open");
  });

  it("surfaces an OS restriction over the user's opt-in", () => {
    const lines = describeBackgroundSyncStatus(
      { ...base, osStatus: "restricted", registered: false },
      AT,
    );
    expect(lines[1]).toBe("Disabled by Android (background work restricted)");
  });

  it("reports off and unregistered when the user has not opted in", () => {
    const lines = describeBackgroundSyncStatus(
      { enabled: false, registered: false, osStatus: "available", lastRun: null },
      AT,
    );
    expect(lines.slice(0, 2)).toEqual(["Background sync: off", "Not registered with Android"]);
  });
});

describe("readBackgroundSyncStatus", () => {
  it("reads the opt-in, WorkManager registration and last run", async () => {
    const store = fakeStore({
      [BACKGROUND_SYNC_ENABLED_KEY]: "1",
      [BACKGROUND_SYNC_LAST_RUN_KEY]: JSON.stringify({
        at: AT,
        elapsedMs: 5,
        outcome: { kind: "synced", action: "in-sync" },
      }),
    });
    const status = await readBackgroundSyncStatus({
      store,
      backgroundTask: fakeBackgroundTask(),
      taskManager: fakeTaskManager(true),
    });
    expect(status).toEqual({
      enabled: true,
      registered: true,
      osStatus: "available",
      lastRun: { at: AT, elapsedMs: 5, outcome: { kind: "synced", action: "in-sync" } },
    });
  });

  it("stays unknown and unregistered without native modules (Jest/web)", async () => {
    const status = await readBackgroundSyncStatus({
      store: fakeStore(),
      backgroundTask: null,
      taskManager: null,
    });
    expect(status).toEqual({
      enabled: false,
      registered: false,
      osStatus: "unknown",
      lastRun: null,
    });
  });

  it("drops a corrupt last-run record instead of rendering garbage", async () => {
    const store = fakeStore({ [BACKGROUND_SYNC_LAST_RUN_KEY]: "{not json" });
    const status = await readBackgroundSyncStatus({
      store,
      backgroundTask: null,
      taskManager: null,
    });
    expect(status.lastRun).toBeNull();
  });
});

describe("setBackgroundSyncEnabled", () => {
  it("registers the 15-minute task and persists the opt-in", async () => {
    const store = fakeStore();
    const backgroundTask = fakeBackgroundTask();
    const line = await setBackgroundSyncEnabled(true, { store, backgroundTask });
    expect(backgroundTask.registerTaskAsync).toHaveBeenCalledWith(BACKGROUND_SYNC_TASK, {
      minimumInterval: 15,
    });
    expect(store.data.get(BACKGROUND_SYNC_ENABLED_KEY)).toBe("1");
    expect(line).toContain("registered");
  });

  it("still registers under an OS restriction and says so", async () => {
    const store = fakeStore();
    const backgroundTask = fakeBackgroundTask(1);
    const line = await setBackgroundSyncEnabled(true, { store, backgroundTask });
    expect(backgroundTask.registerTaskAsync).toHaveBeenCalled();
    expect(store.data.get(BACKGROUND_SYNC_ENABLED_KEY)).toBe("1");
    expect(line).toContain("Android reports restricted");
  });

  it("unregisters and clears the opt-in when turned off", async () => {
    const store = fakeStore({ [BACKGROUND_SYNC_ENABLED_KEY]: "1" });
    const backgroundTask = fakeBackgroundTask();
    await setBackgroundSyncEnabled(false, { store, backgroundTask });
    expect(backgroundTask.unregisterTaskAsync).toHaveBeenCalledWith(BACKGROUND_SYNC_TASK);
    expect(store.data.has(BACKGROUND_SYNC_ENABLED_KEY)).toBe(false);
  });
});

describe("recordBackgroundSyncRun", () => {
  it("persists the run for the status panel", async () => {
    const store = fakeStore();
    await recordBackgroundSyncRun(
      { at: AT, elapsedMs: 5, outcome: { kind: "failed", code: "auth", message: "denied" } },
      store,
    );
    expect(JSON.parse(store.data.get(BACKGROUND_SYNC_LAST_RUN_KEY) ?? "null")).toEqual({
      at: AT,
      elapsedMs: 5,
      outcome: { kind: "failed", code: "auth", message: "denied" },
    });
  });
});

describe("runBackgroundSyncOnce", () => {
  const syncOutcome = {
    action: "pushed",
    conflictCount: 0,
    hadCredentials: true,
    elapsedMs: 4,
  };

  it("syncs the reopened vault and records the outcome", async () => {
    const record = jest.fn(async () => undefined);
    const result = await runBackgroundSyncOnce({
      reopenLastVault: async () => "/v",
      hasCredentials: async () => true,
      sync: async () => syncOutcome,
      record,
      now: () => AT,
    });
    expect(result).toEqual({
      ok: true,
      elapsedMs: 0,
      outcome: { kind: "synced", action: "pushed" },
    });
    expect(record).toHaveBeenCalledWith({
      at: AT,
      elapsedMs: 0,
      outcome: { kind: "synced", action: "pushed" },
    });
  });

  it("records a typed failure and tells WorkManager it failed", async () => {
    const record = jest.fn(async () => undefined);
    const result = await runBackgroundSyncOnce({
      reopenLastVault: async () => "/v",
      hasCredentials: async () => true,
      sync: async () => {
        throw { code: "auth", message: "denied" };
      },
      record,
      now: () => AT,
    });
    expect(result.ok).toBe(false);
    expect(result.outcome).toEqual({ kind: "failed", code: "auth", message: "denied" });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: { kind: "failed", code: "auth", message: "denied" } }),
    );
  });

  it("records a skip instead of a silent success when it cannot run", async () => {
    const record = jest.fn(async () => undefined);
    const noVault = await runBackgroundSyncOnce({
      reopenLastVault: async () => null,
      record,
      now: () => AT,
    });
    expect(noVault).toMatchObject({ ok: true, outcome: { kind: "skipped", reason: "no-vault" } });

    const noCredentials = await runBackgroundSyncOnce({
      reopenLastVault: async () => "/v",
      hasCredentials: async () => false,
      record,
      now: () => AT,
    });
    expect(noCredentials).toMatchObject({
      ok: true,
      outcome: { kind: "skipped", reason: "no-credentials" },
    });
  });

  it("a failed record never turns the run itself into a failure", async () => {
    const result = await runBackgroundSyncOnce({
      reopenLastVault: async () => "/v",
      hasCredentials: async () => true,
      sync: async () => syncOutcome,
      record: async () => {
        throw new Error("store unavailable");
      },
      now: () => AT,
    });
    expect(result.ok).toBe(true);
  });
});
