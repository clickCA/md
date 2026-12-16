import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page } from "vitest/browser";
import { invoke } from "@tauri-apps/api/core";
import type { Status } from "@md/shared";
import { useVault } from "./useVault";

/* Guarded saves (REL-7): a save whose base no longer matches the disk is
   refused with the typed `stale` code, the buffer stays, and the user picks
   keep-mine (overwrite, sent without base) or adopt-disk (reload). */

const status: Status = {
  root: "/v",
  head: null,
  remoteMain: null,
  pending: false,
  syncExcluded: false,
  conflicts: [],
  lastRun: null,
};

function Probe({ dir }: { dir: string }) {
  const v = useVault(dir);
  return (
    <div>
      <p data-testid="content">{v.activeFile?.content ?? ""}</p>
      <p data-testid="stale">{[...v.staleNotes].join(",")}</p>
      <p data-testid="error">{v.error ?? ""}</p>
      <button type="button" onClick={() => v.open("a.md")}>
        open
      </button>
      <button
        type="button"
        onClick={() => {
          v.setContent("a.md", "my edit");
          void v.writeNote("a.md", "my edit");
        }}
      >
        edit and save
      </button>
      <button type="button" onClick={() => void v.resolveStale("a.md", true, "my edit")}>
        keep mine
      </button>
      <button type="button" onClick={() => void v.resolveStale("a.md", false)}>
        adopt disk
      </button>
    </div>
  );
}

let disk: string;

function mockCore() {
  disk = "disk v1\n";
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    const a = (args ?? {}) as { path?: string; content?: string; base?: string };
    switch (cmd) {
      case "note_snapshot":
        return [{ path: "a.md", content: disk, committed: disk }];
      case "vault_status":
        return status;
      case "git_state_cmd":
        return null;
      case "note_write": {
        if (a.base !== undefined && a.base !== disk) {
          // Typed wire shape of AppError::Stale.
          throw { code: "stale", message: "note changed on disk since it was loaded: a.md" };
        }
        disk = a.content ?? "";
        return undefined;
      }
      default:
        return undefined;
    }
  });
}

const content = () => page.getByTestId("content");
const stale = () => page.getByTestId("stale");
const error = () => page.getByTestId("error");

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  mockCore();
});

describe("useVault guarded saves", () => {
  it("refuses a stale save: buffer stays, conflict is surfaced, no global error", async () => {
    await render(<Probe dir="/v" />);
    await page.getByRole("button", { name: "open" }).click();
    await expect.element(content()).toHaveTextContent("disk v1");
    // The disk moves underneath the editor before the save lands.
    disk = "external edit\n";
    await page.getByRole("button", { name: "edit and save" }).click();

    await expect.element(stale()).toHaveTextContent("a.md");
    await expect.element(content()).toHaveTextContent("my edit"); // buffer kept
    await expect.element(error()).toHaveTextContent(""); // not a global error
    const call = vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "note_write")
      .at(-1)?.[1] as { base?: string };
    expect(call.base).toBe("disk v1\n"); // guarded with the last-seen disk content
    expect(disk).toBe("external edit\n"); // the refused write did not clobber
  });

  it("keep mine overwrites deliberately (no base) and clears the conflict", async () => {
    await render(<Probe dir="/v" />);
    await page.getByRole("button", { name: "open" }).click();
    await expect.element(content()).toHaveTextContent("disk v1");
    disk = "external edit\n";
    await page.getByRole("button", { name: "edit and save" }).click();
    await expect.element(stale()).toHaveTextContent("a.md");

    await page.getByRole("button", { name: "keep mine" }).click();

    await expect.element(stale()).toHaveTextContent("");
    const call = vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "note_write")
      .at(-1)?.[1] as { base?: string; content?: string };
    expect(call.base).toBeUndefined(); // explicit user overwrite
    expect(call.content).toBe("my edit");
    expect(disk).toBe("my edit");
  });

  it("adopt disk reloads the external version and clears the buffer", async () => {
    await render(<Probe dir="/v" />);
    await page.getByRole("button", { name: "open" }).click();
    await expect.element(content()).toHaveTextContent("disk v1");
    disk = "external edit\n";
    await page.getByRole("button", { name: "edit and save" }).click();
    await expect.element(stale()).toHaveTextContent("a.md");

    await page.getByRole("button", { name: "adopt disk" }).click();

    await expect.element(content()).toHaveTextContent("external edit");
    await expect.element(stale()).toHaveTextContent("");
  });
});
