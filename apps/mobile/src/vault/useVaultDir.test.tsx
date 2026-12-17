jest.mock("../lib/vaultManager", () => ({
  vaultManager: { reopenLastVault: jest.fn() },
}));

import React, { useEffect } from "react";
import TestRenderer from "react-test-renderer";

import { vaultManager } from "../lib/vaultManager";
import { useVaultDir, type VaultDirPhase } from "./useVaultDir";

const reopen = vaultManager.reopenLastVault as jest.Mock;

function Harness({
  paramDir,
  resultRef,
}: {
  paramDir: string;
  resultRef: { current: { dir: string; phase: VaultDirPhase } | null };
}) {
  const resolved = useVaultDir(paramDir);
  useEffect(() => {
    resultRef.current = resolved;
  });
  return null;
}

async function mount(paramDir: string) {
  const resultRef: { current: { dir: string; phase: VaultDirPhase } | null } = { current: null };
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(<Harness paramDir={paramDir} resultRef={resultRef} />);
  });
  return { tree, result: resultRef as { current: { dir: string; phase: VaultDirPhase } } };
}

beforeEach(() => {
  reopen.mockReset();
});

describe("useVaultDir", () => {
  it("uses the route param without probing", async () => {
    const { result } = await mount("/vaults/a");
    expect(result.current).toEqual({ dir: "/vaults/a", phase: "ready" });
    expect(reopen).not.toHaveBeenCalled();
  });

  it("falls back to the last vault after a relaunch", async () => {
    reopen.mockResolvedValue("/vaults/last");
    const { result } = await mount("");
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ dir: "/vaults/last", phase: "ready" });
  });

  it("reports none instead of loading forever when the stored vault is stale", async () => {
    reopen.mockResolvedValue(null);
    const { result } = await mount("");
    expect(result.current).toEqual({ dir: "", phase: "none" });
  });

  it("treats a failed probe as no vault", async () => {
    reopen.mockRejectedValue({ code: "io", message: "sandbox gone" });
    const { result } = await mount("");
    expect(result.current).toEqual({ dir: "", phase: "none" });
  });
});
