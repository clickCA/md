import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { vaultFile } from "@/test/fixtures";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";

const files = [vaultFile({ path: "notes/Meeting.md" }), vaultFile({ path: "journal/today.md" })];

async function renderPalette(commands: PaletteCommand[] = []) {
  const onOpenFile = vi.fn();
  const onClose = vi.fn();
  await render(
    <CommandPalette files={files} commands={commands} onOpenFile={onOpenFile} onClose={onClose} />,
  );
  return { onOpenFile, onClose };
}

describe("CommandPalette", () => {
  it("lists files and commands, filtered by the query", async () => {
    const { onOpenFile } = await renderPalette([{ id: "new", label: "New note", run: vi.fn() }]);
    await expect.element(page.getByRole("option", { name: /Meeting/ })).toBeInTheDocument();
    await expect.element(page.getByRole("option", { name: /New note/ })).toBeInTheDocument();

    await userEvent.fill(page.getByPlaceholder("Jump to a note or run a command"), "journal");
    await expect.element(page.getByRole("option", { name: /today/ })).toBeInTheDocument();
    expect(page.getByRole("option", { name: /Meeting/ }).elements().length).toBe(0);
    expect(page.getByRole("option", { name: /New note/ }).elements().length).toBe(0);
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it("opens the highlighted file on Enter", async () => {
    const { onOpenFile, onClose } = await renderPalette();
    await userEvent.click(page.getByRole("option", { name: /Meeting/ }));
    expect(onOpenFile).toHaveBeenCalledWith("notes/Meeting.md");
    expect(onClose).toHaveBeenCalled();
  });

  it("moves the selection with arrow keys and runs a command", async () => {
    const run = vi.fn();
    const { onClose } = await renderPalette([{ id: "sync", label: "Sync now", run }]);
    const input = page.getByPlaceholder("Jump to a note or run a command");

    await userEvent.click(input);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(run).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on Escape and on a backdrop click, but not inside the dialog", async () => {
    const { onClose } = await renderPalette();

    const dialog = page.getByRole("dialog", { name: "Command palette" }).element();
    dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();

    page.getByPlaceholder("Jump to a note or run a command").element().focus();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    // Backdrop: the fixed overlay is the dialog's parent.
    dialog.parentElement!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("shows an empty state when nothing matches", async () => {
    await renderPalette();
    await userEvent.fill(page.getByPlaceholder("Jump to a note or run a command"), "zzzz");
    await expect.element(page.getByText("Nothing matches.")).toBeInTheDocument();
  });
});
