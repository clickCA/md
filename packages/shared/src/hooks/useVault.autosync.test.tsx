import { beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { render } from "vitest-browser-react";
import type { GitState, Status } from "../types";
import { fakeHost, resetFakeHost } from "../test/fakeHost";
import { mockInvoke } from "../test/mockIpc";
import { type Vault, useVault } from "./useVault";

/** Capture the hook's API so tests can drive it without a full workspace. */
const holder: { current: Vault | null } = { current: null };

function Harness({ dir }: { dir: string }) {
  const vault = useVault(dir);
  useEffect(() => {
    holder.current = vault;
  }, [vault]);
  return null;
}

const api = () => holder.current!;

const gitState: GitState = {
  remoteUrl: "https://example.com/notes.git",
  branch: "main",
  head: null,
  remote: null,
  relation: "in-sync",
};

const status = {
  root: "/vault",
  head: null,
  remoteMain: null,
  pending: false,
  syncExcluded: false,
  conflicts: [],
  lastRun: null,
} as Status;

function syncCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "vault_sync").length;
}

function mockCore() {
  mockInvoke.mockImplementation((cmd: string) => {
    switch (cmd) {
      case "note_snapshot":
        return Promise.resolve([]);
      case "vault_status":
        return Promise.resolve(status);
      case "git_state_cmd":
        return Promise.resolve(gitState);
      case "note_write":
        return Promise.resolve(undefined);
      case "vault_sync":
        return Promise.resolve({ action: "up-to-date", conflicts: [] });
      default:
        return Promise.reject(new Error(`unexpected command in test: ${cmd}`));
    }
  });
}

async function setup() {
  mockCore();
  await render(<Harness dir="/vault" />);
  // Wait for the initial refresh to resolve into git state (auto-sync needs it).
  await vi.waitFor(() => expect(api().gitState).not.toBeNull());
}

describe("useVault auto-sync", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    resetFakeHost();
  });

  it("syncs a few seconds after a note write", async () => {
    await setup();
    vi.useFakeTimers();
    try {
      await api().writeNote("a.md", "hello");
      expect(syncCalls()).toBe(0);

      await vi.advanceTimersByTimeAsync(4_999);
      expect(syncCalls()).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(syncCalls()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays quiet while hidden and syncs when the app becomes visible", async () => {
    await setup();
    fakeHost.setVisibility("hidden");
    vi.useFakeTimers();
    try {
      await api().writeNote("a.md", "hello");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(syncCalls()).toBe(0);

      fakeHost.setVisibility("visible");
      expect(syncCalls()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not sync when auto-sync is disabled", async () => {
    await setup();
    api().setAutoSync(false);
    // Wait for the commit + ctx effect before the timer can read the old value.
    await vi.waitFor(() => expect(api().autoSync).toBe(false));
    vi.useFakeTimers();
    try {
      await api().writeNote("a.md", "hello");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(syncCalls()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
