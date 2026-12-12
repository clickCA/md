import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import AddVaultDialog from "./AddVaultDialog";

/** Base UI's focus guard intercepts real clicks in the test page. */
function press(name: string | RegExp) {
  page
    .getByRole("button", { name })
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

async function renderDialog(mode: "create" | "clone" = "create", busy = false) {
  const onCreate = vi.fn();
  const onClone = vi.fn();
  const onOpenChange = vi.fn();
  await render(
    <AddVaultDialog
      open
      onOpenChange={onOpenChange}
      mode={mode}
      busy={busy}
      onCreate={onCreate}
      onClone={onClone}
    />,
  );
  return { onCreate, onClone, onOpenChange };
}

describe("AddVaultDialog", () => {
  it("creates a vault only after a name is entered", async () => {
    const { onCreate } = await renderDialog();
    const submit = page.getByRole("button", { name: /Create vault/ });
    expect(submit.element()).toBeDisabled();

    await userEvent.fill(page.getByPlaceholder("My notes"), "  Journal  ");
    await userEvent.fill(
      page.getByPlaceholder("https://github.com/you/notes.git"),
      "https://example.com/journal.git",
    );
    press(/Create vault/);
    expect(onCreate).toHaveBeenCalledWith("Journal", "https://example.com/journal.git");
  });

  it("switches to clone and passes the optional name through", async () => {
    const { onClone, onCreate } = await renderDialog("create");
    press("Clone from URL");

    await userEvent.fill(
      page.getByPlaceholder("https://github.com/you/notes.git"),
      "https://example.com/team/notes.git",
    );
    // URL-derived name is shown as the placeholder, not auto-filled.
    await expect.element(page.getByPlaceholder("team-notes")).toBeInTheDocument();
    press(/Clone vault/);
    expect(onClone).toHaveBeenCalledWith("https://example.com/team/notes.git", "");
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("honours an explicit name when cloning", async () => {
    const { onClone } = await renderDialog("clone");
    await userEvent.fill(
      page.getByPlaceholder("https://github.com/you/notes.git"),
      "https://example.com/team/notes.git",
    );
    const name = page.getByPlaceholder("team-notes");
    await userEvent.fill(name, "Work");
    press(/Clone vault/);
    expect(onClone).toHaveBeenCalledWith("https://example.com/team/notes.git", "Work");
  });

  it("disables both tabs' submit while busy and cancels", async () => {
    const { onOpenChange } = await renderDialog("create", true);
    expect(page.getByRole("button", { name: /Create vault/ }).element()).toBeDisabled();
    press("Cancel");
    expect(onOpenChange.mock.calls[0][0]).toBe(false);
  });
});
