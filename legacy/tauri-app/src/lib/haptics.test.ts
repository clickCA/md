import { beforeEach, describe, expect, it, vi } from "vitest";

const impactFeedback = vi.fn(async () => ({ status: "ok", data: null }));
const selectionFeedback = vi.fn(async () => ({ status: "ok", data: null }));

vi.mock("@tauri-apps/plugin-haptics", () => ({ impactFeedback, selectionFeedback }));
// Mobile so the wrapper actually loads the plugin.
vi.mock("./platform", () => ({ isMobile: true }));

import { impact, selection } from "./haptics";

describe("haptics", () => {
  beforeEach(() => {
    impactFeedback.mockClear();
    selectionFeedback.mockClear();
  });

  it("forwards impact styles and selection ticks to the plugin", async () => {
    await impact();
    await impact("medium");
    await selection();

    expect(impactFeedback.mock.calls).toEqual([["light"], ["medium"]]);
    expect(selectionFeedback).toHaveBeenCalledOnce();
  });

  it("swallows a failing plugin instead of breaking the interaction", async () => {
    impactFeedback.mockRejectedValueOnce(new Error("no motor"));
    await expect(impact()).resolves.toBeUndefined();
  });
});
