import { useEffect, useState } from "react";

import { vaultManager } from "../lib/vaultManager";

export type VaultDirPhase = "probing" | "ready" | "none";

/**
 * Resolve the vault a route works against: the explicit `dir` param, or the
 * last opened vault after a process relaunch (task restore, deep link). The
 * stored path can be stale, so `reopenLastVault` probes it and forgets it
 * when it is no longer a vault — the caller sees an honest "none" instead
 * of an endless loading state.
 */
export function useVaultDir(paramDir: string): { dir: string; phase: VaultDirPhase } {
  const [fallback, setFallback] = useState<{ dir: string } | null>(null);

  useEffect(() => {
    if (paramDir) return;
    let cancelled = false;
    void (async () => {
      const reopened = await vaultManager.reopenLastVault().catch(() => null);
      if (!cancelled) setFallback({ dir: reopened ?? "" });
    })();
    return () => {
      cancelled = true;
    };
  }, [paramDir]);

  const dir = paramDir || fallback?.dir || "";
  const phase: VaultDirPhase = dir ? "ready" : fallback ? "none" : "probing";
  return { dir, phase };
}
