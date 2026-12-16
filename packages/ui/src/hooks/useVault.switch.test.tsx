import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page } from "vitest/browser";
import { invoke } from "@tauri-apps/api/core";
import type { Status } from "@md/shared";
import { useVault } from "./useVault";

/* BUG-12: switching vaults while the previous vault's snapshot is still
   in flight must not let the late response overwrite the new vault. */

function Probe({ dir }: { dir: string }) {
  const v = useVault(dir);
  return (
    <div>
      <p data-testid="dir">{dir}</p>
      <p data-testid="files">{v.files.map((f) => f.path).join(",")}</p>
    </div>
  );
}

const files = () => page.getByTestId("files");

beforeEach(() => {
  vi.mocked(invoke).mockReset();
});

describe("useVault vault-switch race", () => {
  it("drops a late snapshot from the previous vault", async () => {
    let resolveA: ((v: unknown) => void) | null = null;
    const deferredA = new Promise((res) => {
      resolveA = res;
    });

    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      const a = (args ?? {}) as { dir?: string };
      switch (cmd) {
        case "note_snapshot":
          if (a.dir === "/A") return deferredA;
          return [{ path: "b.md", content: "vault B\n", committed: null }];
        case "vault_status":
          return {
            root: a.dir ?? "",
            head: null,
            remoteMain: null,
            pending: false,
            syncExcluded: false,
            conflicts: [],
            lastRun: null,
          } satisfies Status;
        case "git_state_cmd":
          return null;
        default:
          return undefined;
      }
    });

    const screen = await render(<Probe dir="/A" />);
    await screen.rerender(<Probe dir="/B" />);
    await expect.element(files()).toHaveTextContent("b.md");

    // A's snapshot finally lands — must be dropped as stale.
    resolveA!([{ path: "a.md", content: "vault A\n", committed: null }]);
    // Give any (buggy) late application a chance to run.
    await new Promise((r) => setTimeout(r, 50));
    await expect.element(files()).toHaveTextContent("b.md");
  });
});
