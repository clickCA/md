import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { vaultFile } from "@/test/fixtures";
import type { VaultFile } from "@/lib/vault";
import { Inspector } from "./Inspector";

const target = vaultFile({
  path: "Target.md",
  content: "# Title\n## Section\nsome words [[Other]]\n",
});

async function renderInspector(files: VaultFile[] = [target, vaultFile({ path: "Other.md" })]) {
  const onOpen = vi.fn();
  const onJump = vi.fn();
  // The inspector is desktop-only (`hidden lg:flex`).
  await page.viewport(1280, 800);
  await render(<Inspector file={target} files={files} onOpen={onOpen} onJump={onJump} />);
  return { onOpen, onJump };
}

describe("Inspector", () => {
  it("lists the outline and jumps to a heading's line", async () => {
    const { onJump } = await renderInspector();
    await expect.element(page.getByText("Title")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Section" }));
    expect(onJump).toHaveBeenCalledWith(1);
  });

  it("shows backlinks with a snippet and opens the linking note", async () => {
    const { onOpen } = await renderInspector([
      target,
      vaultFile({ path: "Other.md", content: "see [[Target]] for context\n" }),
    ]);
    await expect.element(page.getByText("Backlinks 1")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: /for context/ }));
    expect(onOpen).toHaveBeenCalledWith("Other.md");
  });

  it("reports empty backlinks and related sections", async () => {
    await renderInspector([target]);
    await expect.element(page.getByText("Backlinks 0")).toBeInTheDocument();
    await expect.element(page.getByText("No notes link here yet.")).toBeInTheDocument();
    await expect.element(page.getByText("Related 0")).toBeInTheDocument();
    await expect.element(page.getByText("No obvious connections.")).toBeInTheDocument();
  });

  it("counts words, reading time and the path", async () => {
    await renderInspector();
    // "# Title\n## Section\nsome words [[Other]]" → 7 whitespace-separated tokens
    const words = page.getByText("7").element();
    expect(words).toBeInTheDocument();
    await expect.element(page.getByText("1 min")).toBeInTheDocument();
    await expect.element(page.getByText("Target.md")).toBeInTheDocument();
  });
});
