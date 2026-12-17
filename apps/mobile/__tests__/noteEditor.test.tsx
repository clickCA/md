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
import { Alert, AppState, TextInput } from "react-native";
import TestRenderer from "react-test-renderer";

import { Editor } from "../src/editor/Editor";
import { initialSaveState, saveStateReducer } from "../src/editor/saveState";
import { useNoteEditor, type NoteEditorDeps } from "../src/editor/useNoteEditor";
import { ThemeProvider } from "../src/theme/ThemeProvider";

type Api = ReturnType<typeof useNoteEditor>;

function Harness({
  path = "notes/a.md",
  dirParam = "/vault",
  isNew,
  deps,
  apiRef,
}: {
  path?: string;
  dirParam?: string;
  isNew?: boolean;
  deps: NoteEditorDeps;
  apiRef: { current: Api | null };
}) {
  const editor = useNoteEditor({ path, dirParam, isNew, deps });
  useEffect(() => {
    apiRef.current = editor;
  });
  return null;
}

function makeDeps(overrides: Partial<NoteEditorDeps> = {}): {
  deps: NoteEditorDeps;
  readNote: jest.Mock;
  writeNote: jest.Mock;
} {
  const readNote = jest.fn(async () => "v1\n");
  const writeNote = jest.fn(async () => undefined);
  const deps: NoteEditorDeps = {
    resolveDir: jest.fn(async () => "/vault"),
    readNote,
    writeNote,
    ...overrides,
  };
  return { deps, readNote, writeNote };
}

async function mount(
  overrides: Partial<NoteEditorDeps> = {},
  props: { isNew?: boolean; path?: string } = {},
) {
  const { deps, readNote, writeNote } = makeDeps(overrides);
  const apiRef: { current: Api | null } = { current: null };
  // Forward every access to the latest render's handle, so assertions after
  // an act() see the new state instead of the mount-time snapshot.
  const api = new Proxy({} as Api, {
    get: (_target, prop) => (apiRef.current as unknown as Record<PropertyKey, unknown>)[prop],
  });
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(<Harness {...props} deps={deps} apiRef={apiRef} />);
  });
  return { tree, api, readNote, writeNote, deps };
}

async function advance(ms: number): Promise<void> {
  await TestRenderer.act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("save-state reducer", () => {
  it("tracks edit → saving → saved and back to dirty", () => {
    let state = saveStateReducer(initialSaveState, { type: "edit" });
    expect(state).toEqual({ status: "dirty", error: null });
    state = saveStateReducer(state, { type: "saveStarted" });
    expect(state.status).toBe("saving");
    state = saveStateReducer(state, { type: "saveSucceeded" });
    expect(state.status).toBe("saved");
    state = saveStateReducer(state, { type: "edit" });
    expect(state.status).toBe("dirty");
  });

  it("keeps a stale refusal visible while the user keeps typing", () => {
    const stale = saveStateReducer(initialSaveState, { type: "stale" });
    expect(stale.status).toBe("stale");
    expect(saveStateReducer(stale, { type: "edit" })).toBe(stale);
  });

  it("records a failure message and clears it on the next save", () => {
    const failed = saveStateReducer(initialSaveState, {
      type: "saveFailed",
      error: "[io] disk full",
    });
    expect(failed).toEqual({ status: "error", error: "[io] disk full" });
    expect(saveStateReducer(failed, { type: "saveStarted" })).toEqual({
      status: "saving",
      error: null,
    });
  });
});

describe("useNoteEditor", () => {
  it("debounces note_write for 700 ms and sends the loaded disk content as base", async () => {
    const { api, writeNote } = await mount();

    TestRenderer.act(() => api.onChange("v2\n"));
    await advance(699);
    expect(writeNote).not.toHaveBeenCalled();

    await advance(1);
    expect(writeNote).toHaveBeenCalledTimes(1);
    expect(writeNote).toHaveBeenCalledWith("/vault", "notes/a.md", "v2\n", "v1\n");
  });

  it("flushes the pending buffer on demand (blur/back)", async () => {
    const { api, writeNote } = await mount();

    TestRenderer.act(() => api.onChange("draft"));
    TestRenderer.act(() => api.flush());
    await advance(0);

    expect(writeNote).toHaveBeenCalledTimes(1);
    expect(writeNote).toHaveBeenCalledWith("/vault", "notes/a.md", "draft", "v1\n");
  });

  it("uses the last written content as base for the next save", async () => {
    const { api, writeNote } = await mount();

    TestRenderer.act(() => api.onChange("v2\n"));
    await advance(700);
    TestRenderer.act(() => api.onChange("v3\n"));
    await advance(700);

    expect(writeNote).toHaveBeenNthCalledWith(1, "/vault", "notes/a.md", "v2\n", "v1\n");
    expect(writeNote).toHaveBeenNthCalledWith(2, "/vault", "notes/a.md", "v3\n", "v2\n");
  });

  it("surfaces a save error and retries the same buffer", async () => {
    const writeNote = jest
      .fn()
      .mockRejectedValueOnce({ code: "io", message: "disk full" })
      .mockResolvedValueOnce(undefined);
    const { api } = await mount({ writeNote });

    TestRenderer.act(() => api.onChange("v2\n"));
    await advance(700);
    expect(api.saveState).toEqual({ status: "error", error: "[io] disk full" });

    TestRenderer.act(() => api.retry());
    await advance(0);
    expect(writeNote).toHaveBeenCalledTimes(2);
    expect(api.saveState.status).toBe("saved");
  });

  it("blocks writes on stale until the user overwrites, then resumes guarded saves", async () => {
    const writeNote = jest
      .fn()
      .mockRejectedValueOnce({ code: "stale", message: "note changed" })
      .mockResolvedValue(undefined);
    const { api } = await mount({ writeNote });

    TestRenderer.act(() => api.onChange("mine\n"));
    await advance(700);
    expect(api.saveState.status).toBe("stale");

    // Typing and the debounce must not hammer the engine with refused saves.
    TestRenderer.act(() => api.onChange("mine, edited\n"));
    await advance(700);
    expect(writeNote).toHaveBeenCalledTimes(1);

    TestRenderer.act(() => api.overwrite());
    await advance(0);
    expect(writeNote).toHaveBeenLastCalledWith("/vault", "notes/a.md", "mine, edited\n");
    expect(api.saveState.status).toBe("saved");

    TestRenderer.act(() => api.onChange("after\n"));
    await advance(700);
    expect(writeNote).toHaveBeenLastCalledWith("/vault", "notes/a.md", "after\n", "mine, edited\n");
  });

  it("reload adopts the disk version and remounts the editor document", async () => {
    const readNote = jest
      .fn(async () => "v1\n")
      .mockResolvedValueOnce("v1\n")
      .mockResolvedValueOnce("disk\n");
    const writeNote = jest.fn().mockRejectedValueOnce({ code: "stale", message: "changed" });
    const { api } = await mount({ readNote, writeNote });

    TestRenderer.act(() => api.onChange("mine\n"));
    await advance(700);
    expect(api.saveState.status).toBe("stale");
    const keyBefore = api.docKey;

    TestRenderer.act(() => api.reload());
    await advance(0);
    expect(api.doc).toBe("disk\n");
    expect(api.docKey).toBe(keyBefore + 1);
    expect(api.saveState.status).toBe("idle");
  });

  it("flushes the pending buffer when the app leaves the foreground", async () => {
    let background: ((state: string) => void) | null = null;
    jest.spyOn(AppState, "addEventListener").mockImplementation(((
      _event: string,
      listener: (state: string) => void,
    ) => {
      background = listener;
      return { remove: jest.fn() };
    }) as unknown as typeof AppState.addEventListener);
    const { api, writeNote } = await mount();

    TestRenderer.act(() => api.onChange("half-written"));
    TestRenderer.act(() => background?.("background"));
    await advance(0);

    expect(writeNote).toHaveBeenCalledTimes(1);
    expect(writeNote).toHaveBeenCalledWith("/vault", "notes/a.md", "half-written", "v1\n");
  });

  it("unmounting lands the pending autosave instead of dropping it", async () => {
    const { tree, api, writeNote } = await mount();

    TestRenderer.act(() => api.onChange("draft"));
    await TestRenderer.act(async () => {
      tree.unmount();
    });

    expect(writeNote).toHaveBeenCalledTimes(1);
    expect(writeNote).toHaveBeenCalledWith("/vault", "notes/a.md", "draft", "v1\n");
  });

  it("save guard flushes before leaving", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const { api, writeNote } = await mount();
    const leave = jest.fn();

    TestRenderer.act(() => api.onChange("draft"));
    TestRenderer.act(() => api.confirmLeave(leave));
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await TestRenderer.act(async () => {
      buttons.find((b) => b.text === "Save")?.onPress?.();
    });

    expect(writeNote).toHaveBeenCalledWith("/vault", "notes/a.md", "draft", "v1\n");
    expect(leave).toHaveBeenCalled();
  });

  it("discard guard drops the buffer and leaves without writing", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const { tree, api, writeNote } = await mount();
    const leave = jest.fn();

    TestRenderer.act(() => api.onChange("draft"));
    TestRenderer.act(() => api.confirmLeave(leave));
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    TestRenderer.act(() => buttons.find((b) => b.text === "Discard")?.onPress?.());

    expect(leave).toHaveBeenCalled();
    TestRenderer.act(() => tree.unmount());
    expect(writeNote).not.toHaveBeenCalled();
  });

  it("new notes skip the read and the first save has no base", async () => {
    const { api, readNote, writeNote } = await mount({}, { isNew: true, path: "Untitled.md" });

    expect(readNote).not.toHaveBeenCalled();
    TestRenderer.act(() => api.onChange("# hello\n"));
    await advance(700);

    expect(writeNote).toHaveBeenCalledWith("/vault", "Untitled.md", "# hello\n");
  });
});

describe("Editor", () => {
  it("keeps the field uncontrolled and forwards text, selection and blur", () => {
    const onChange = jest.fn();
    const onSave = jest.fn();
    const onSelectionChange = jest.fn();
    let tree!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        <ThemeProvider>
          <Editor
            value="abc"
            onChange={onChange}
            onSave={onSave}
            onSelectionChange={onSelectionChange}
          />
        </ThemeProvider>,
      );
    });
    const input = tree.root.findByType(TextInput);
    expect(input.props.defaultValue).toBe("abc");
    expect(input.props.value).toBeUndefined();

    TestRenderer.act(() =>
      input.props.onSelectionChange({ nativeEvent: { selection: { start: 1, end: 3 } } }),
    );
    TestRenderer.act(() => input.props.onChangeText("abcd"));
    expect(onChange).toHaveBeenCalledWith("abcd", { start: 1, end: 3 });
    expect(onSelectionChange).toHaveBeenCalledWith({ start: 1, end: 3 });

    TestRenderer.act(() => input.props.onBlur());
    expect(onSave).toHaveBeenCalledWith("abc");
  });
});
