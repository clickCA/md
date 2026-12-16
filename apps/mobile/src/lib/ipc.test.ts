import { createVaultIpc, toVaultError, type VaultFfiNativeLike } from "./ipc";

// The adapter's default instance binds the real native module at
// import time; in Jest there is no native side, so substitute a stub.
jest.mock("../../modules/vault-ffi/src/VaultFfiModule", () => ({
  __esModule: true,
  default: {
    invoke: jest.fn(),
    sessionOpen: jest.fn(),
    sessionInvoke: jest.fn(),
    sessionClose: jest.fn(),
    defaultVaultDir: jest.fn(() => "/data/files/vaults/default"),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

type Listener = (params: { eventsJson: string }) => void;

function fakeNative(): VaultFfiNativeLike & {
  listeners: Listener[];
  invoke: jest.Mock<Promise<string>, [string, string]>;
  sessionInvoke: jest.Mock<Promise<string>, [string, string]>;
} {
  const listeners: Listener[] = [];
  return {
    listeners,
    invoke: jest.fn<Promise<string>, [string, string]>(async () => "null"),
    sessionOpen: jest.fn(async (root: string) => root),
    sessionInvoke: jest.fn<Promise<string>, [string, string]>(async () => "null"),
    sessionClose: jest.fn(async () => undefined),
    defaultVaultDir: () => "/data/files/vaults/default",
    addListener: (_event, listener) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    },
  };
}

describe("createVaultIpc", () => {
  it("invoke serializes args and parses the JSON result", async () => {
    const native = fakeNative();
    native.invoke.mockResolvedValue(JSON.stringify(["a.md", "b.md"]));
    const ipc = createVaultIpc(native);

    await expect(ipc.invoke<string[]>("note_list", { dir: "/v" })).resolves.toEqual([
      "a.md",
      "b.md",
    ]);
    expect(native.invoke).toHaveBeenCalledWith("note_list", JSON.stringify({ dir: "/v" }));
  });

  it("invoke defaults missing args to an empty JSON object", async () => {
    const native = fakeNative();
    const ipc = createVaultIpc(native);

    await ipc.invoke("vault_status");
    expect(native.invoke).toHaveBeenCalledWith("vault_status", "{}");
  });

  it("rejections become plain { code, message } payloads", async () => {
    const native = fakeNative();
    const failure = new Error("bad token") as Error & { code: string };
    failure.code = "auth";
    native.invoke.mockRejectedValue(failure);
    const ipc = createVaultIpc(native);

    await expect(ipc.invoke("vault_sync", { dir: "/v" })).rejects.toEqual({
      code: "auth",
      message: "bad token",
    });
  });

  it("non-JSON engine results are an internal error, payload not echoed", async () => {
    const native = fakeNative();
    native.sessionInvoke.mockResolvedValue("not json {secret}");
    const ipc = createVaultIpc(native);

    const rejection: unknown = await ipc.sessionInvoke("note_list").catch((e: unknown) => e);
    expect(rejection).toMatchObject({ code: "internal" });
    expect(JSON.stringify(rejection)).not.toContain("secret");
  });

  it("sessionOpen/sessionInvoke pass through and parse", async () => {
    const native = fakeNative();
    native.sessionInvoke.mockResolvedValue(JSON.stringify({ made: true }));
    const ipc = createVaultIpc(native);

    await expect(ipc.sessionOpen("/v")).resolves.toBe("/v");
    await expect(ipc.sessionInvoke("vault_make")).resolves.toEqual({ made: true });
    expect(native.sessionInvoke).toHaveBeenCalledWith("vault_make", "{}");
  });

  it("onVaultEvent fans a JSON batch out per event", () => {
    const native = fakeNative();
    const ipc = createVaultIpc(native);
    const seen: string[] = [];
    const subscription = ipc.onVaultEvent((event) => seen.push(event.type));

    native.listeners[0]({
      eventsJson: JSON.stringify([
        { type: "externalChanges", paths: ["a.md"] },
        { type: "noteStale", path: "b.md" },
      ]),
    });
    native.listeners[0]({ eventsJson: "not json" });
    native.listeners[0]({ eventsJson: JSON.stringify([{ noType: true }]) });

    expect(seen).toEqual(["externalChanges", "noteStale"]);
    expect(typeof subscription.remove).toBe("function");
  });
});

describe("toVaultError", () => {
  it("keeps known codes and demotes unknown ones to internal", () => {
    expect(toVaultError({ code: "stale", message: "changed" })).toEqual({
      code: "stale",
      message: "changed",
    });
    expect(toVaultError({ code: "weird", message: "?" })).toEqual({
      code: "internal",
      message: "?",
    });
  });

  it("wraps strings and empty rejections", () => {
    expect(toVaultError("boom")).toEqual({ code: "internal", message: "boom" });
    expect(toVaultError(undefined).code).toBe("internal");
  });
});
