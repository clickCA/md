import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import VaultSettingsDialog from "./VaultSettingsDialog";

/** Base UI's focus guard intercepts real clicks in the test page. */
function press(name: string | RegExp) {
  page
    .getByRole("button", { name })
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

async function renderDialog(overrides: { busy?: boolean; autoSync?: boolean } = {}) {
  const callbacks = {
    onRemoteChange: vi.fn(),
    onChooseFolder: vi.fn(),
    onSave: vi.fn(),
    onAutoSyncChange: vi.fn(),
    onOpenChange: vi.fn(),
  };
  await render(
    <VaultSettingsDialog
      open
      onOpenChange={callbacks.onOpenChange}
      dir="/home/user/Notes"
      remote=""
      onRemoteChange={callbacks.onRemoteChange}
      onChooseFolder={callbacks.onChooseFolder}
      onSave={callbacks.onSave}
      busy={overrides.busy ?? false}
      autoSync={overrides.autoSync ?? true}
      onAutoSyncChange={callbacks.onAutoSyncChange}
    />,
  );
  return callbacks;
}

describe("VaultSettingsDialog", () => {
  it("shows the read-only folder and delegates the folder picker", async () => {
    const { onChooseFolder } = await renderDialog();
    const folder = document.querySelector("input[readonly]") as HTMLInputElement;
    expect(folder.value).toBe("/home/user/Notes");
    press("Choose…");
    expect(onChooseFolder).toHaveBeenCalled();
  });

  it("edits the remote and saves", async () => {
    const { onRemoteChange, onSave } = await renderDialog();
    await userEvent.fill(
      page.getByPlaceholder("https://github.com/you/notes.git"),
      "https://example.com/vault.git",
    );
    expect(onRemoteChange).toHaveBeenCalledWith("https://example.com/vault.git");
    press("Save");
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("toggles auto-sync", async () => {
    const { onAutoSyncChange } = await renderDialog({ autoSync: true });
    const checkbox = page.getByRole("checkbox").element() as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    checkbox.click();
    expect(onAutoSyncChange).toHaveBeenCalledWith(false);
  });

  it("disables saving while busy and cancels cleanly", async () => {
    const { onOpenChange } = await renderDialog({ busy: true });
    expect(page.getByRole("button", { name: "Save" }).element()).toBeDisabled();
    press("Cancel");
    expect(onOpenChange.mock.calls[0][0]).toBe(false);
  });
});
