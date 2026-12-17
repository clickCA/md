jest.mock("../modules/vault-ffi/src/VaultFfiModule", () => ({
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

import React, { useEffect } from "react";
import { AppState } from "react-native";
import TestRenderer from "react-test-renderer";

import { useNoteEditor, type NoteEditorDeps } from "../src/editor/useNoteEditor";

type Api = ReturnType<typeof useNoteEditor>;

function Harness({
  path = "notes/a.md",
  dirParam = "/vault",
  deps,
  apiRef,
}: {
  path?: string;
  dirParam?: string;
  deps: NoteEditorDeps;
  apiRef: { current: Api | null };
}) {
  const editor = useNoteEditor({ path, dirParam, deps });
  useEffect(() => {
    apiRef.current = editor;
  });
  return null;
}

async function mountEditor(vault: FakeVault) {
  const apiRef: { current: Api | null } = { current: null };
  const api = new Proxy({} as Api, {
    get: (_target, prop) => (apiRef.current as unknown as Record<PropertyKey, unknown>)[prop],
  });
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(<Harness deps={vault.deps} apiRef={apiRef} />);
  });
  return { tree, api };
}

async function advance(ms: number): Promise<void> {
  await TestRenderer.act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

interface AppStateControl {
  listeners: Set<(state: string) => void>;
  emit(state: string): void;
}

/** Captures the editor's AppState subscription so a test can drive it. */
function mockAppState(): AppStateControl {
  const listeners = new Set<(state: string) => void>();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((
    _event: string,
    listener: (state: string) => void,
  ) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as unknown as typeof AppState.addEventListener);
  return {
    listeners,
    emit(state) {
      for (const listener of [...listeners]) listener(state);
    },
  };
}

interface WriteCall {
  path: string;
  content: string;
  base?: string;
  settle(): void;
  fail(error: unknown): void;
}

interface FakeVault {
  files: Map<string, string>;
  writes: WriteCall[];
  readNote: jest.Mock;
  writeNote: jest.Mock;
  deps: NoteEditorDeps;
}

/**
 * In-memory vault with the engine's write contract: a write lands the whole
 * document at once (never a prefix), only when its promise settles. Gated
 * writes stay in flight until the test settles them, which is how a test
 * holds a write open across a simulated process kill.
 */
function fakeVault(
  initial: Record<string, string> = { "notes/a.md": "v1\n" },
  { gated = false }: { gated?: boolean } = {},
): FakeVault {
  const files = new Map(Object.entries(initial));
  const writes: WriteCall[] = [];
  const readNote = jest.fn(async (_dir: string, path: string) => files.get(path) ?? "");
  const writeNote = jest.fn((_dir: string, path: string, content: string, base?: string) => {
    if (!gated) {
      writes.push({
        path,
        content,
        base,
        settle: () => {
          files.set(path, content);
        },
        fail: () => undefined,
      });
      return Promise.resolve().then(() => {
        files.set(path, content);
      });
    }
    return new Promise<void>((resolve, reject) => {
      writes.push({
        path,
        content,
        base,
        settle: () => {
          files.set(path, content);
          resolve();
        },
        fail: reject,
      });
    });
  });
  return {
    files,
    writes,
    readNote,
    writeNote,
    deps: { resolveDir: async () => "/vault", readNote, writeNote },
  };
}

/** Force-stop: no further JS runs and the native callbacks never resume. */
function killProcess(appState: AppStateControl): void {
  jest.clearAllTimers();
  appState.listeners.clear();
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("editor lifecycle vs abrupt termination (#157)", () => {
  it("flushes on inactive and background, never on active", async () => {
    const appState = mockAppState();
    const vault = fakeVault();
    const { api } = await mountEditor(vault);

    TestRenderer.act(() => api.onChange("draft-1"));
    TestRenderer.act(() => appState.emit("active"));
    await advance(0);
    expect(vault.writes).toHaveLength(0);

    TestRenderer.act(() => api.onChange("draft-2"));
    TestRenderer.act(() => appState.emit("inactive"));
    await advance(0);
    expect(vault.writes.map((w) => w.content)).toEqual(["draft-2"]);

    TestRenderer.act(() => api.onChange("draft-3"));
    TestRenderer.act(() => appState.emit("background"));
    await advance(0);
    expect(vault.writes.map((w) => w.content)).toEqual(["draft-2", "draft-3"]);
    expect(vault.files.get("notes/a.md")).toBe("draft-3");
  });

  it("a force-stop inside the 700 ms autosave window keeps the old complete note", async () => {
    const appState = mockAppState();
    const vault = fakeVault();
    const { api } = await mountEditor(vault);

    TestRenderer.act(() => api.onChange("half-written"));
    await advance(300);
    killProcess(appState);

    expect(vault.writes).toHaveLength(0);
    expect(vault.files.get("notes/a.md")).toBe("v1\n");
  });

  it("backgrounding inside the window lands the new complete note", async () => {
    const appState = mockAppState();
    const vault = fakeVault();
    const { api } = await mountEditor(vault);

    TestRenderer.act(() => api.onChange("half-written"));
    await advance(300);
    TestRenderer.act(() => appState.emit("background"));
    await advance(0);

    expect(vault.files.get("notes/a.md")).toBe("half-written");
  });

  it("a force-stop during an in-flight write leaves old-complete, never partial", async () => {
    const appState = mockAppState();
    const vault = fakeVault(undefined, { gated: true });
    const { api } = await mountEditor(vault);

    TestRenderer.act(() => api.onChange("v2\n"));
    await advance(700);
    expect(vault.writes).toHaveLength(1);
    // One call with the whole document: the engine never sees a prefix.
    expect(vault.writes[0]).toMatchObject({ content: "v2\n", base: "v1\n" });
    expect(vault.files.get("notes/a.md")).toBe("v1\n");

    killProcess(appState);
    expect(vault.files.get("notes/a.md")).toBe("v1\n");

    // The write itself is all-or-nothing: settling it lands the new complete
    // note, it can never expose an intermediate file.
    await TestRenderer.act(async () => {
      vault.writes[0].settle();
    });
    expect(vault.files.get("notes/a.md")).toBe("v2\n");
  });

  it("a background flush during an in-flight write serializes behind it", async () => {
    const appState = mockAppState();
    const vault = fakeVault(undefined, { gated: true });
    const { api } = await mountEditor(vault);

    TestRenderer.act(() => api.onChange("v2\n"));
    await advance(700);
    TestRenderer.act(() => api.onChange("v3\n"));
    TestRenderer.act(() => appState.emit("background"));
    await advance(0);
    expect(vault.writes).toHaveLength(1);

    await TestRenderer.act(async () => {
      vault.writes[0].settle();
    });
    expect(vault.writes).toHaveLength(2);
    // The second write bases on what the first one actually landed.
    expect(vault.writes[1]).toMatchObject({ content: "v3\n", base: "v2\n" });

    await TestRenderer.act(async () => {
      vault.writes[1].settle();
    });
    expect(vault.files.get("notes/a.md")).toBe("v3\n");
  });

  it("a stale refusal blocks the background flush instead of clobbering disk", async () => {
    const appState = mockAppState();
    const vault = fakeVault();
    vault.writeNote.mockRejectedValueOnce({ code: "stale", message: "note changed on disk" });
    const { api } = await mountEditor(vault);

    TestRenderer.act(() => api.onChange("mine\n"));
    await advance(700);
    expect(api.saveState.status).toBe("stale");

    TestRenderer.act(() => api.onChange("mine, still typing\n"));
    TestRenderer.act(() => appState.emit("background"));
    await advance(0);

    expect(vault.writeNote).toHaveBeenCalledTimes(1);
    expect(vault.files.get("notes/a.md")).toBe("v1\n");
  });

  it("a failed write keeps the old base for the retry", async () => {
    const vault = fakeVault();
    vault.writeNote.mockRejectedValueOnce({ code: "io", message: "disk full" });
    const { api } = await mountEditor(vault);

    TestRenderer.act(() => api.onChange("v2\n"));
    await advance(700);
    expect(api.saveState).toEqual({ status: "error", error: "[io] disk full" });

    TestRenderer.act(() => api.retry());
    await advance(0);
    expect(vault.writeNote).toHaveBeenCalledTimes(2);
    expect(vault.writeNote.mock.calls[1]).toEqual(["/vault", "notes/a.md", "v2\n", "v1\n"]);
    expect(vault.files.get("notes/a.md")).toBe("v2\n");
  });

  it("relaunch after process death reads the disk with no stale state", async () => {
    const appState = mockAppState();
    const vault = fakeVault();
    const first = await mountEditor(vault);

    TestRenderer.act(() => first.api.onChange("half-written"));
    await advance(300);
    killProcess(appState);

    const relaunched = fakeVault(Object.fromEntries(vault.files));
    const second = await mountEditor(relaunched);
    expect(second.api.doc).toBe("v1\n");
    expect(second.api.saveState.status).toBe("idle");

    TestRenderer.act(() => second.api.onChange("fresh\n"));
    await advance(700);
    expect(relaunched.writes[0]).toMatchObject({ content: "fresh\n", base: "v1\n" });
    expect(relaunched.files.get("notes/a.md")).toBe("fresh\n");
  });
});
