import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import VaultSetupDialog from "./VaultSetupDialog";

/** Base UI's focus guard intercepts real clicks in the test page. */
function press(name: string | RegExp) {
  page
    .getByRole("button", { name })
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

async function renderDialog(overrides: { busy?: boolean; remote?: string } = {}) {
  const onRemoteChange = vi.fn();
  const onCreate = vi.fn();
  const onOpenChange = vi.fn();
  await render(
    <VaultSetupDialog
      open
      onOpenChange={onOpenChange}
      dir="/home/user/Notes"
      remote={overrides.remote ?? ""}
      onRemoteChange={onRemoteChange}
      onCreate={onCreate}
      busy={overrides.busy ?? false}
    />,
  );
  return { onRemoteChange, onCreate, onOpenChange };
}

describe("VaultSetupDialog", () => {
  it("shows the folder being converted and accepts an optional remote", async () => {
    const { onRemoteChange } = await renderDialog();
    await expect.element(page.getByText("/home/user/Notes")).toBeInTheDocument();

    await userEvent.fill(
      page.getByPlaceholder("https://github.com/you/notes.git"),
      "https://example.com/notes.git",
    );
    expect(onRemoteChange).toHaveBeenCalledWith("https://example.com/notes.git");
  });

  it("creates the vault and cancels without creating", async () => {
    const { onCreate, onOpenChange } = await renderDialog();
    press("Create vault");
    expect(onCreate).toHaveBeenCalledTimes(1);

    press("Cancel");
    expect(onOpenChange.mock.calls[0][0]).toBe(false);
  });

  it("disables creation while busy", async () => {
    await renderDialog({ busy: true });
    expect(page.getByRole("button", { name: "Create vault" }).element()).toBeDisabled();
  });
});
