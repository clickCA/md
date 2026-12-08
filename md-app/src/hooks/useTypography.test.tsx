import { beforeEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { page } from "vitest/browser";
import { DEFAULT_TYPOGRAPHY, TYPOGRAPHY_KEY } from "@/lib/typography";
import { useTypography } from "./useTypography";

/* The hook is the single source of truth for typography: it seeds React
   state from localStorage and keeps the document root + storage in sync. */

function Probe() {
  const [typography, setTypography] = useTypography();
  return (
    <div>
      <p data-testid="size">{typography.editor.size}</p>
      <button
        type="button"
        onClick={() =>
          setTypography((t) => ({ ...t, editor: { ...t.editor, size: t.editor.size + 1 } }))
        }
      >
        bump
      </button>
    </div>
  );
}

const size = () => page.getByTestId("size");
const rootSize = () => document.documentElement.style.getPropertyValue("--editor-font-size");

beforeEach(() => {
  localStorage.clear();
  document.documentElement.style.cssText = "";
});

describe("useTypography", () => {
  it("starts from persisted settings and re-applies them to the document root", async () => {
    const persisted = {
      ...DEFAULT_TYPOGRAPHY,
      editor: { ...DEFAULT_TYPOGRAPHY.editor, size: 19 },
    };
    localStorage.setItem(TYPOGRAPHY_KEY, JSON.stringify(persisted));

    await render(<Probe />);

    await expect.element(size()).toHaveTextContent("19");
    expect(rootSize()).toBe("19px");
  });

  it("persists changes and updates the document root", async () => {
    await render(<Probe />);
    const initial = Number(size().element().textContent);

    await page.getByRole("button", { name: "bump" }).click();

    await expect.element(size()).toHaveTextContent(String(initial + 1));
    const saved = JSON.parse(localStorage.getItem(TYPOGRAPHY_KEY) ?? "null");
    expect(saved.editor.size).toBe(initial + 1);
    expect(rootSize()).toBe(`${initial + 1}px`);
  });

  it("falls back to defaults when storage is garbage", async () => {
    localStorage.setItem(TYPOGRAPHY_KEY, "{not json");
    await render(<Probe />);
    await expect.element(size()).toHaveTextContent(String(DEFAULT_TYPOGRAPHY.editor.size));
  });
});
