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

import type { VaultIpc } from "../src/lib/ipc";
import {
  clearPendingShare,
  folderOptions,
  pendingShare,
  readSharedFileBase64,
  sanitizeNoteName,
  saveShareDraft,
  shareImageExtension,
  shareNotePath,
  stagePendingShare,
  subscribePendingShare,
  toShareDraft,
  type SaveShareDeps,
  type ShareDraft,
} from "../src/lib/shareCapture";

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

const NOW = new Date(2026, 11, 16, 10, 30, 45);

function draftOf(intent: Parameters<typeof toShareDraft>[0]): ShareDraft {
  const draft = toShareDraft(intent, NOW);
  if (!draft) throw new Error("expected a draft");
  return draft;
}

describe("share intent -> draft", () => {
  it("maps shared Markdown text with the sender title", () => {
    const draft = draftOf({ text: "# Hello\n\nbody", type: "text", meta: { title: "Hello" } });
    expect(draft.text).toBe("# Hello\n\nbody");
    expect(draft.title).toBe("Hello");
    expect(draft.images).toEqual([]);
    expect(draft.path).toBe("inbox/share-20261216-103045-hello.md");
  });

  it("maps an image share to a capturable image", () => {
    const draft = draftOf({
      type: "media",
      files: [
        {
          path: "file:///cache/IMG_0001.jpg",
          mimeType: "image/jpeg",
          fileName: "IMG_0001.jpg",
        },
      ],
    });
    expect(draft.text).toBeNull();
    expect(draft.images).toEqual([
      { uri: "file:///cache/IMG_0001.jpg", mimeType: "image/jpeg", fileName: "IMG_0001.jpg" },
    ]);
    expect(draft.path).toBe("inbox/share-20261216-103045-img-0001-jpg.md");
  });

  it("keeps a caption alongside images and drops non-image files", () => {
    const draft = draftOf({
      text: "look at this",
      files: [
        { path: "file:///cache/a.png", mimeType: "image/png", fileName: "a.png" },
        { path: "file:///cache/b.pdf", mimeType: "application/pdf", fileName: "b.pdf" },
        { path: null, mimeType: "image/png", fileName: "missing.png" },
      ],
    });
    expect(draft.text).toBe("look at this");
    expect(draft.images.map((image) => image.fileName)).toEqual(["a.png"]);
  });

  it("returns null when nothing capturable was shared", () => {
    expect(toShareDraft({ files: [{ path: "file:///x.pdf", mimeType: "application/pdf" }] })).toBe(
      null,
    );
    expect(toShareDraft({})).toBeNull();
  });

  it("derives a save_image extension from name, path or mime", () => {
    expect(
      shareImageExtension({ fileName: "photo.JPEG", uri: "file:///x", mimeType: "image/png" }),
    ).toBe("jpg");
    expect(shareImageExtension({ fileName: "", uri: "file:///cache/a.webp", mimeType: "" })).toBe(
      "webp",
    );
    expect(
      shareImageExtension({ fileName: "", uri: "file:///cache/blob", mimeType: "image/svg+xml" }),
    ).toBe("svg");
    expect(shareImageExtension({ fileName: "", uri: "file:///blob", mimeType: "" })).toBe("png");
  });
});

describe("capture targets", () => {
  it("lists root, inbox and every parent folder of the notes", () => {
    expect(folderOptions(["a.md", "notes/b.md", "notes/deep/c.md"])).toEqual([
      "",
      "inbox",
      "notes",
      "notes/deep",
    ]);
  });

  it("sanitizes note names into one safe segment", () => {
    expect(sanitizeNoteName("../evil/note.md")).toBe("note");
    expect(sanitizeNoteName("  My Note!  ")).toBe("My Note");
    expect(sanitizeNoteName("..")).toBe("share");
    expect(sanitizeNoteName("")).toBe("share");
  });

  it("joins folder and name, dropping traversal segments", () => {
    expect(shareNotePath("inbox", "note")).toBe("inbox/note.md");
    expect(shareNotePath("", "note.md")).toBe("note.md");
    expect(shareNotePath("../..", "note")).toBe("note.md");
    expect(shareNotePath("a/./b", "n")).toBe("a/b/n.md");
  });
});

describe("saveShareDraft", () => {
  function saveDeps(handler: (command: string, args?: Record<string, unknown>) => unknown): {
    deps: SaveShareDeps;
    calls: [string, Record<string, unknown> | undefined][];
  } {
    const { ipc, calls } = recordingIpc(handler);
    return {
      deps: { ipc, readFileBase64: async () => "aGVsbG8=" },
      calls,
    };
  }

  it("writes text shares as one note in the chosen folder", async () => {
    const { deps, calls } = saveDeps(() => null);
    const saved = await saveShareDraft(deps, draftOf({ text: "hello world" }), {
      folder: "notes",
      name: "greeting",
    });
    expect(saved).toEqual({ path: "notes/greeting.md", images: [] });
    expect(calls).toEqual([
      [
        "note_write",
        {
          dir: "/vault",
          path: "notes/greeting.md",
          content: "hello world",
        },
      ],
    ]);
  });

  it("stores images first, then links them from the note", async () => {
    const { deps, calls } = saveDeps((command) =>
      command === "save_image" ? "assets/paste-1.png" : null,
    );
    const draft = draftOf({
      text: "caption",
      files: [{ path: "file:///cache/a.png", mimeType: "image/png", fileName: "a.png" }],
    });
    const saved = await saveShareDraft(deps, draft, { folder: "inbox", name: "shot" });
    expect(saved).toEqual({ path: "inbox/shot.md", images: ["assets/paste-1.png"] });
    expect(calls.map(([command]) => command)).toEqual(["save_image", "note_write"]);
    expect(calls[0][1]).toEqual({ dir: "/vault", data: "aGVsbG8=", ext: "png" });
    expect(calls[1][1]).toMatchObject({
      dir: "/vault",
      path: "inbox/shot.md",
      content: "caption\n\n![a.png](<assets/paste-1.png>)",
    });
  });

  it("propagates engine failures without writing the note", async () => {
    const { deps, calls } = saveDeps((command) => {
      if (command === "save_image") throw { code: "io", message: "disk full" };
      return null;
    });
    const draft = draftOf({
      files: [{ path: "file:///cache/a.png", mimeType: "image/png", fileName: "a.png" }],
    });
    await expect(saveShareDraft(deps, draft)).rejects.toEqual({
      code: "io",
      message: "disk full",
    });
    expect(calls.map(([command]) => command)).toEqual(["save_image"]);
  });
});

describe("shared file bytes", () => {
  it("fetches a bare path as file:// and strips the data-url prefix", async () => {
    const originalFetch = globalThis.fetch;
    const originalReader = globalThis.FileReader;
    const fetchMock = jest.fn(async () => ({ blob: async () => ({}) }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    class FakeReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(): void {
        this.result = "data:image/png;base64,aGVsbG8=";
        this.onload?.();
      }
    }
    globalThis.FileReader = FakeReader as unknown as typeof FileReader;
    try {
      await expect(readSharedFileBase64("/cache/a.png")).resolves.toBe("aGVsbG8=");
      expect(fetchMock).toHaveBeenCalledWith("file:///cache/a.png");
      await expect(readSharedFileBase64("content://media/1")).resolves.toBe("aGVsbG8=");
      expect(fetchMock).toHaveBeenLastCalledWith("content://media/1");
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.FileReader = originalReader;
    }
  });
});

describe("pending share store (cold start)", () => {
  afterEach(() => clearPendingShare());

  it("holds a staged draft until the capture sheet takes it", () => {
    const draft = draftOf({ text: "arrived before UI" });
    expect(pendingShare()).toBeNull();
    expect(stagePendingShare(draft)).toBe(true);
    expect(pendingShare()?.draft).toBe(draft);
    clearPendingShare();
    expect(pendingShare()).toBeNull();
  });

  it("ignores re-delivery of the same intent (rotation) but accepts a new one", () => {
    const listener = jest.fn();
    const unsubscribe = subscribePendingShare(listener);
    const draft = draftOf({ text: "one" });

    expect(stagePendingShare(draft)).toBe(true);
    expect(stagePendingShare({ ...draft })).toBe(false);
    expect(stagePendingShare(draftOf({ text: "two" }))).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    clearPendingShare();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
