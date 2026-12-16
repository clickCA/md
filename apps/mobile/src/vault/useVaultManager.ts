import { useCallback, useEffect, useRef, useState } from "react";

import { isAuthError, type Creds, type VaultInfo } from "@md/shared";

import { toVaultError, type VaultErrorPayload } from "../lib/ipc";
import { vaultManager, type VaultManager } from "../lib/vaultManager";

/**
 * Vault-manager state machine (#143) — the RN mirror of the mobile
 * branch in `@md/ui`'s `App.tsx`:
 *
 * - Boot ("probing"): load `vaults_home` + `vault_list`, then reopen
 *   the last vault when it still probes as one; otherwise land on
 *   the welcome screen.
 * - Create: `vault_make` under the sandboxed home (name sanitised
 *   by the manager), then adopt.
 * - Clone: one attempt with the credentials stored in SecureStore
 *   (read per call); a typed `auth` failure opens the credentials
 *   prompt instead of surfacing — submitting saves the pair to
 *   SecureStore and retries with it. Every other failure surfaces
 *   as its distinct `{code, message}` payload.
 * - Adopt (open / switch / create / clone): persist as the last
 *   vault, point the shared `useVault(dir)` at it, and refresh the
 *   vault list + note list for the workspace placeholder.
 *
 * The manager is injectable so screen tests can drive the whole
 * flow against a mocked IPC.
 */
export type VaultManagerPhase = "probing" | "landing" | "vault";

export interface PendingClone {
  url: string;
  name: string;
}

export interface UseVaultManager {
  phase: VaultManagerPhase;
  /** Active vault dir (`""` until one is adopted). */
  dir: string;
  vaultsHome: string;
  vaults: VaultInfo[];
  /** Note paths of the active vault (workspace placeholder list). */
  notes: string[];
  busy: boolean;
  /** Typed engine failure, distinct per code — never credentials. */
  error: VaultErrorPayload | null;
  setError(error: VaultErrorPayload | null): void;
  addOpen: boolean;
  addMode: "create" | "clone";
  /** Remount key for the add-vault dialog: fresh form per open. */
  addSeq: number;
  openAdd(mode: "create" | "clone"): void;
  setAddOpen(open: boolean): void;
  listOpen: boolean;
  setListOpen(open: boolean): void;
  cloneAuthOpen: boolean;
  setCloneAuthOpen(open: boolean): void;
  createVault(name: string, remote: string): void;
  cloneVault(url: string, name: string): void;
  /** Credentials-dialog submit for the clone prompt. */
  submitCloneCredentials(credentials: Creds): void;
  /** Persist a credential pair (sync prompt included) without retrying. */
  saveCredentials(credentials: Creds): void;
  openVault(dir: string): void;
  reloadVaults(): void;
}

export function useVaultManager(manager: VaultManager = vaultManager): UseVaultManager {
  const [phase, setPhase] = useState<VaultManagerPhase>("probing");
  const [dir, setDir] = useState("");
  const [vaultsHome, setVaultsHome] = useState("");
  const [vaults, setVaults] = useState<VaultInfo[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<VaultErrorPayload | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<"create" | "clone">("create");
  const [addSeq, setAddSeq] = useState(0);
  const [listOpen, setListOpen] = useState(false);
  const [cloneAuthOpen, setCloneAuthOpen] = useState(false);
  const pendingCloneRef = useRef<PendingClone | null>(null);

  const reloadVaults = useCallback(async () => {
    try {
      setVaults(await manager.listVaults(vaultsHome || undefined));
    } catch {
      /* non-fatal: the previous list (or empty) stands until next boot */
    }
  }, [manager, vaultsHome]);

  /** Enter the vault phase at `d`, remembering it for the next launch. */
  const adopt = useCallback(
    async (d: string) => {
      await manager.rememberVault(d).catch(() => undefined);
      setDir(d);
      setPhase("vault");
      setError(null);
      try {
        setNotes(await manager.listNotes(d));
      } catch {
        setNotes([]);
      }
    },
    [manager],
  );

  // Boot once: home + list, then reopen the last vault if it probes.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let home = "";
      try {
        home = await manager.vaultsHome();
        if (!cancelled) setVaultsHome(home);
        const list = await manager.listVaults(home).catch(() => [] as VaultInfo[]);
        if (!cancelled) setVaults(list);
      } catch (e) {
        if (!cancelled) setError(toVaultError(e));
      }
      const last = await manager.reopenLastVault().catch(() => null);
      if (cancelled) return;
      if (last) {
        await adopt(last);
      } else {
        setPhase("landing");
      }
    })();
    return () => {
      cancelled = true;
    };
    // Mount-once boot (adopt is stable per manager identity).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manager]);

  const openAdd = useCallback((mode: "create" | "clone") => {
    setAddMode(mode);
    setAddSeq((seq) => seq + 1);
    setAddOpen(true);
  }, []);

  /**
   * One clone attempt. An `auth` failure parks the request and
   * opens the credentials prompt; anything else surfaces typed.
   * Credentials are passed per call and never stored in state.
   */
  const attemptClone = useCallback(
    async (url: string, name: string, credentials: Creds | null) => {
      setBusy(true);
      setError(null);
      try {
        const info = await manager.cloneVault(url, name, credentials);
        pendingCloneRef.current = null;
        setAddOpen(false);
        await adopt(info.dir);
        void reloadVaults();
      } catch (e) {
        if (isAuthError(e)) {
          pendingCloneRef.current = { url, name };
          setCloneAuthOpen(true);
        } else {
          setError(toVaultError(e));
        }
      } finally {
        setBusy(false);
      }
    },
    [manager, adopt, reloadVaults],
  );

  const createVault = useCallback(
    (name: string, remote: string) => {
      void (async () => {
        setBusy(true);
        setError(null);
        try {
          const created = await manager.createVault(name, remote);
          setAddOpen(false);
          await adopt(created.dir);
          void reloadVaults();
        } catch (e) {
          setError(toVaultError(e));
        } finally {
          setBusy(false);
        }
      })();
    },
    [manager, adopt, reloadVaults],
  );

  const cloneVault = useCallback(
    (url: string, name: string) => {
      setAddOpen(false);
      void (async () => {
        const credentials = await manager.loadCredentials().catch(() => null);
        await attemptClone(url, name, credentials);
      })();
    },
    [manager, attemptClone],
  );

  const submitCloneCredentials = useCallback(
    (credentials: Creds) => {
      setCloneAuthOpen(false);
      const pending = pendingCloneRef.current;
      void (async () => {
        // Persist for future per-call reads (SecureStore only; the
        // engine never sees the store), then retry this clone with
        // the pair passed straight into the call arguments.
        await manager.storeCredentials(credentials).catch(() => undefined);
        if (!pending) return;
        await attemptClone(pending.url, pending.name, credentials);
      })();
    },
    [manager, attemptClone],
  );

  const saveCredentials = useCallback(
    (credentials: Creds) => {
      void manager.storeCredentials(credentials).catch(() => undefined);
    },
    [manager],
  );

  const openVault = useCallback(
    (d: string) => {
      setListOpen(false);
      void adopt(d);
    },
    [adopt],
  );

  return {
    phase,
    dir,
    vaultsHome,
    vaults,
    notes,
    busy,
    error,
    setError,
    addOpen,
    addMode,
    addSeq,
    openAdd,
    setAddOpen,
    listOpen,
    setListOpen,
    cloneAuthOpen,
    setCloneAuthOpen,
    createVault,
    cloneVault,
    submitCloneCredentials,
    saveCredentials,
    openVault,
    reloadVaults: useCallback(() => void reloadVaults(), [reloadVaults]),
  };
}
