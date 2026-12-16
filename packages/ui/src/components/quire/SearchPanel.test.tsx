import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import type { SearchHit } from "@md/shared";
import { SearchPanel } from "./SearchPanel";

const hits: SearchHit[] = [
  {
    path: "meeting.md",
    matches: [{ line: 3, snippet: "the quarterly budget review" }],
  },
  {
    path: "deep/plan.md",
    matches: [{ line: 1, snippet: "budget for next year" }],
  },
];

async function renderPanel(search = vi.fn().mockResolvedValue(hits)) {
  const onOpen = vi.fn();
  await render(<SearchPanel onOpen={onOpen} search={search} />);
  return { search, onOpen };
}

describe("SearchPanel", () => {
  it("shows the idle hint before a query", async () => {
    const { search } = await renderPanel();
    await expect.element(page.getByText(/Full-text search runs locally/)).toBeInTheDocument();
    expect(search).not.toHaveBeenCalled();
  });

  it("debounces input, runs the search and renders hits", async () => {
    const { search } = await renderPanel();
    await userEvent.fill(page.getByPlaceholder("Search vault"), "budget");

    await expect.element(page.getByRole("button", { name: "meeting" })).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "plan" })).toBeInTheDocument();
    expect(search).toHaveBeenCalledWith("budget");
    // The matching term is highlighted in the snippet.
    expect(page.getByText("budget").elements().length).toBeGreaterThan(0);
  });

  it("reports no matches instead of stale results", async () => {
    const search = vi.fn().mockResolvedValueOnce(hits).mockResolvedValueOnce([]);
    await renderPanel(search);

    await userEvent.fill(page.getByPlaceholder("Search vault"), "budget");
    await expect.element(page.getByRole("button", { name: "meeting" })).toBeInTheDocument();

    await userEvent.fill(page.getByPlaceholder("Search vault"), "zebra");
    await expect.element(page.getByText("No matches.")).toBeInTheDocument();
    expect(page.getByRole("button", { name: "meeting" }).elements().length).toBe(0);
  });

  it("hides previous hits while a new query is in flight", async () => {
    const search = vi
      .fn()
      .mockResolvedValueOnce(hits)
      .mockImplementation(() => new Promise<SearchHit[]>(() => {}));
    await renderPanel(search);

    await userEvent.fill(page.getByPlaceholder("Search vault"), "budget");
    await expect.element(page.getByRole("button", { name: "meeting" })).toBeInTheDocument();

    await userEvent.fill(page.getByPlaceholder("Search vault"), "zebra");
    await expect.element(page.getByRole("button", { name: "meeting" })).not.toBeInTheDocument();
  });

  it("opens a note from the file row and from a matching line", async () => {
    const { onOpen } = await renderPanel();
    await userEvent.fill(page.getByPlaceholder("Search vault"), "budget");

    await userEvent.click(page.getByRole("button", { name: "meeting" }));
    expect(onOpen).toHaveBeenLastCalledWith("meeting.md");

    await userEvent.click(page.getByText("the quarterly budget review"));
    expect(onOpen).toHaveBeenLastCalledWith("meeting.md");
  });

  it("clears results when the query is emptied", async () => {
    await renderPanel();
    const input = page.getByPlaceholder("Search vault");
    await userEvent.fill(input, "budget");
    await expect.element(page.getByRole("button", { name: "meeting" })).toBeInTheDocument();

    await userEvent.fill(input, "");
    await expect.element(page.getByRole("button", { name: "meeting" })).not.toBeInTheDocument();
  });
});
