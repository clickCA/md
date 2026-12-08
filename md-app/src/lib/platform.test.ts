import { afterEach, describe, expect, it, vi } from "vitest";
import { isAndroid, isMobile, persistLastVault, readLastVault } from "./platform";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("platform", () => {
  it("detects desktop in the Chromium test browser", () => {
    expect(isMobile).toBe(false);
    expect(isAndroid).toBe(false);
  });

  it("never persists the mobile-only last-vault key on desktop", () => {
    persistLastVault("/vaults/notes");
    expect(localStorage.getItem("md.lastVault")).toBeNull();
    expect(readLastVault()).toBeNull();
  });

  it("reads the last vault back when it is present (mobile boot path)", () => {
    localStorage.setItem("md.lastVault", "/vaults/notes");
    expect(readLastVault()).toBe("/vaults/notes");
  });

  it("survives storage failures (private mode)", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readLastVault()).toBeNull();
  });
});
