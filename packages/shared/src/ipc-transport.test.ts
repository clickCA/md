import { describe, expect, it, vi } from "vitest";
import {
  Channel,
  createIpc,
  getIpc,
  invoke,
  registerInvoke,
  type InvokeArgs,
  type IpcChannel,
  type InvokeFn,
} from "./ipc";

/** A test fake only ever resolves the one result type its test asserts on. */
const asInvoke = (fn: unknown): InvokeFn => fn as InvokeFn;

/** Minimal transport-side channel fake, shaped like the web shim's. */
class FakeChannel<T> implements IpcChannel<T> {
  onmessage: ((message: T) => void) | null = null;

  constructor(onmessage?: (message: T) => void) {
    this.onmessage = onmessage ?? null;
  }

  send(message: T): void {
    this.onmessage?.(message);
  }

  toJSON(): string {
    return "__CHANNEL__:fake";
  }

  __TAURI_TO_IPC_KEY__(): string {
    return "__CHANNEL__:fake";
  }
}

// NOTE: the unregistered-transport assertions run first in this file,
// before any registerInvoke() below installs the singleton.
describe("unregistered singleton", () => {
  it("rejects invoke with a typed internal error", async () => {
    await expect(invoke("vault_list")).rejects.toMatchObject({
      code: "internal",
      message: expect.stringContaining("no IPC transport registered"),
    });
  });

  it("throws from getIpc", () => {
    expect(() => getIpc()).toThrow(/no IPC transport registered/);
  });

  it("falls back to a local channel without a transport", () => {
    const seen: string[] = [];
    const channel = new Channel<string>((m) => seen.push(m));
    channel.send?.("hello");
    expect(seen).toEqual(["hello"]);
    expect(channel.toJSON?.()).toBe("__CHANNEL__");
  });
});

describe("createIpc", () => {
  it("dispatches through the injected invoke", async () => {
    const fake = vi.fn(asInvoke(async (command: string, args?: InvokeArgs) => ({ command, args })));
    const ipc = createIpc(asInvoke(fake));
    await expect(ipc.invoke("note_read", { dir: "/v", path: "a.md" })).resolves.toEqual({
      command: "note_read",
      args: { dir: "/v", path: "a.md" },
    });
    expect(fake).toHaveBeenCalledWith("note_read", { dir: "/v", path: "a.md" });
  });

  it("resolves the default vault dir and falls back on failure", async () => {
    const ok = createIpc(asInvoke(async () => "/home/user/vault"));
    await expect(ok.resolveDefaultDir()).resolves.toBe("/home/user/vault");

    const down = createIpc(
      asInvoke(async () => {
        throw { code: "internal", message: "boom" };
      }),
    );
    await expect(down.resolveDefaultDir()).resolves.toBe("/tmp/md-vault");
    await expect(down.resolveDefaultDir("/elsewhere")).resolves.toBe("/elsewhere");

    const empty = createIpc(asInvoke(async () => ""));
    await expect(empty.resolveDefaultDir()).resolves.toBe("/tmp/md-vault");
  });

  it("wraps read_file_bytes / save_image with the documented arg shapes", async () => {
    const fake = vi.fn(asInvoke(async () => "QUJD"));
    const ipc = createIpc(asInvoke(fake));
    await ipc.readFileBytes("/v", "assets/a.png");
    expect(fake).toHaveBeenCalledWith("read_file_bytes", { dir: "/v", path: "assets/a.png" });
    await ipc.saveImageBytes("/v", "QUJD", "png");
    expect(fake).toHaveBeenCalledWith("save_image", { dir: "/v", data: "QUJD", ext: "png" });
  });

  it("runAiText streams stdout chunks and posts the documented args", async () => {
    let sentChannel: IpcChannel<unknown> | undefined;
    const fake = vi.fn(
      asInvoke(async (_command: string, args?: InvokeArgs) => {
        sentChannel = args?.onEvent as IpcChannel<unknown>;
        return { status: "done", text: "out", durationMs: 3 };
      }),
    );
    const ipc = createIpc({ invoke: asInvoke(fake), Channel: FakeChannel });
    const chunks: string[] = [];
    const result = await ipc.runAiText({
      dir: "/v",
      provider: "opencode",
      instruction: "rewrite",
      context: "selection",
      onChunk: (t) => chunks.push(t),
    });
    expect(result).toEqual({ status: "done", text: "out", durationMs: 3 });

    const [command, args] = fake.mock.calls[0];
    expect(command).toBe("ai_text");
    expect(args).toMatchObject({
      dir: "/v",
      provider: "opencode",
      instruction: "rewrite",
      options: { context: "selection" },
    });

    // Transport-side delivery reaches onChunk for stdout only.
    sentChannel?.send?.({ kind: "output", stream: "stderr", text: "noise" });
    sentChannel?.onmessage?.({ kind: "output", stream: "stdout", text: "partial" });
    expect(chunks).toEqual(["partial"]);
  });

  it("stopAi posts ai_stop and swallows failures", async () => {
    const fake = vi.fn(
      asInvoke(async () => {
        throw new Error("not running");
      }),
    );
    await expect(createIpc(asInvoke(fake)).stopAi()).resolves.toBeUndefined();
    expect(fake).toHaveBeenCalledWith("ai_stop");
  });

  it("Channel serializes through the transport channel", () => {
    const ipc = createIpc({
      invoke: asInvoke(async () => null),
      Channel: FakeChannel,
    });
    const channel = new ipc.Channel<string>();
    expect(channel.toJSON?.()).toBe("__CHANNEL__:fake");
    expect(channel["__TAURI_TO_IPC_KEY__"]?.()).toBe("__CHANNEL__:fake");
  });
});

describe("registerInvoke / singleton invoke / Channel", () => {
  it("routes the exported invoke and Channel through the registered transport", async () => {
    const fake = vi.fn(asInvoke(async (command: string) => `ran:${command}`));
    const ipc = registerInvoke(asInvoke(fake), FakeChannel);
    expect(getIpc()).toBe(ipc);

    await expect(invoke<string>("vault_list", { dir: "/v" })).resolves.toBe("ran:vault_list");
    expect(fake).toHaveBeenCalledWith("vault_list", { dir: "/v" });

    const seen: string[] = [];
    const channel = new Channel<string>();
    channel.onmessage = (m) => seen.push(m);
    channel.send?.("streamed");
    expect(seen).toEqual(["streamed"]);
    expect(channel.toJSON?.()).toBe("__CHANNEL__:fake");
  });
});
