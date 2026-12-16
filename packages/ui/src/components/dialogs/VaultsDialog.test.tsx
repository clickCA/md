import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page } from "vitest/browser";
import type { VaultInfo } from "@md/shared";
import VaultsDialog from "./VaultsDialog";

const vaults: VaultInfo[] = [
  {
    name: "Notes",
    dir: "/data/vaults/notes",
    remoteUrl: "https://example.com/notes.git",
    noteCount: 12,
  },
  { name: "Journal", dir: "/data/vaults/journal", remoteUrl: null, noteCount: null },
];

async function renderDialog(list: VaultInfo[] = [], busy = false) {
  const onOpen = vi.fn();
  const onAdd = vi.fn();
  const onOpenChange = vi.fn();
  await render(
    <VaultsDialog
      open
      onOpenChange={onOpenChange}
      vaults={list}
      busy={busy}
      onOpen={onOpen}
      onAdd={onAdd}
    />,
  );
  return { onOpen, onAdd, onOpenChange };
}

/** Base UI's focus guard intercepts real clicks in the test page; dispatch
 *  the click event directly, as the typography dialog suite does. */
function press(name: string | RegExp) {
  page
    .getByRole("button", { name })
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

describe("VaultsDialog", () => {
  it("invites creating the first vault when the device has none", async () => {
    const { onAdd } = await renderDialog();
    await expect.element(page.getByText(/No vaults on this device yet/)).toBeInTheDocument();
    press(/Create a vault/);
    expect(onAdd).toHaveBeenCalled();
  });

  it("lists vaults with remote and note count, and opens one", async () => {
    const { onOpen } = await renderDialog(vaults);
    await expect.element(page.getByText("Notes")).toBeInTheDocument();
    await expect
      .element(page.getByText(/https:\/\/example.com\/notes.git · 12 notes/))
      .toBeInTheDocument();
    await expect.element(page.getByText("local vault")).toBeInTheDocument();

    press(/Journal/);
    expect(onOpen).toHaveBeenCalledWith("/data/vaults/journal");
  });

  it("disables vault rows while busy and offers Add…", async () => {
    const { onOpen } = await renderDialog(vaults, true);
    const row = page.getByRole("button", { name: /Notes/ });
    expect(row.element()).toBeDisabled();
    expect(page.getByRole("button", { name: /Add…/ }).elements().length).toBe(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("closes from the Close button", async () => {
    const { onOpenChange } = await renderDialog();
    press("Close");
    expect(onOpenChange.mock.calls[0][0]).toBe(false);
  });
});
