import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
  ShieldAlert,
  Upload,
} from "lucide-react";
import type { Branches, CommitInfo, HistoryEntry, Journal, Remotes } from "@md/shared";
import { type VaultFile, eventLabel, relTime } from "@md/shared";
import { cn } from "@/lib/utils";
import { PanelHeader } from "./PanelHeader";
import { BranchesSection } from "./gitpanel/BranchesSection";
import { ChangeGroup } from "./gitpanel/ChangeGroup";
import { HistorySection } from "./gitpanel/HistorySection";
import { IconButton } from "./gitpanel/IconButton";
import { RemotesSection } from "./gitpanel/RemotesSection";

export type GitPanelProps = {
  name: string;
  isRepo: boolean;
  hasRemote: boolean;
  relation: string;
  /** Branch HEAD points at; commits and pushes follow it. */
  branch: string;
  head: string | null;
  remoteHead: string | null;
  changes: VaultFile[];
  sync: "idle" | "pulling" | "pushing" | "syncing";
  /** Selective sync: excluded files stay out of commits/pushes. */
  syncExcluded: boolean;
  onToggleSyncExcluded: (on: boolean) => void;
  lastRun: Journal | null;
  lastSyncError: string | null;
  /** Note open in the editor; the note-scoped history follows it. */
  activePath: string | null;
  loadNoteHistory: (path: string) => Promise<HistoryEntry[]>;
  loadVaultHistory: () => Promise<CommitInfo[]>;
  /** Open a revision read-only in the main area. */
  onShowRevision: (entry: HistoryEntry) => void;
  /** Vault-level snapshot restore (two-step confirm in the panel). */
  onRestoreSnapshot: (oid: string) => void;
  loadBranches: () => Promise<Branches>;
  onSwitchBranch: (name: string) => void;
  onCreateBranch: (name: string) => Promise<void>;
  onOpen: (path: string) => void;
  /** Open the note's uncommitted changes in the diff viewer. */
  onShowDiff: (path: string) => void;
  /** Note currently shown in the diff viewer; its row is highlighted. */
  diffPath?: string | null;
  onSync: () => void;
  onGitAction: (action: string) => void;
  onInit: () => void;
  loadRemotes: () => Promise<Remotes>;
  onRemoteAdd: (name: string, url: string) => Promise<void>;
  onRemoteRemove: (name: string) => void;
  onRemoteRename: (from: string, to: string) => Promise<void>;
  onRemoteSetPrimary: (name: string) => void;
  /** Fetch + merge from a remote; the result lands on the primary. */
  onSyncFrom: (name: string) => void;
};

const short = (oid: string | null) => (oid ? oid.slice(0, 7) : "—");

export function GitPanel({
  name,
  isRepo,
  hasRemote,
  relation,
  branch,
  head,
  remoteHead,
  changes,
  sync,
  syncExcluded,
  onToggleSyncExcluded,
  lastRun,
  lastSyncError,
  activePath,
  loadNoteHistory,
  loadVaultHistory,
  onShowRevision,
  onRestoreSnapshot,
  loadBranches,
  onSwitchBranch,
  onCreateBranch,
  onOpen,
  onShowDiff,
  diffPath,
  onSync,
  onGitAction,
  onInit,
  loadRemotes,
  onRemoteAdd,
  onRemoteRemove,
  onRemoteRename,
  onRemoteSetPrimary,
  onSyncFrom,
}: GitPanelProps) {
  const [confirmForce, setConfirmForce] = useState(false);
  const busy = sync !== "idle";

  if (!isRepo) {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader title="Source control" />
        <div className="flex flex-col gap-3 px-3 pt-2">
          <div className="flex size-9 items-center justify-center rounded-md bg-accent">
            <GitBranch className="size-4 text-primary" aria-hidden />
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-[13px] font-medium">Not a git repository</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Initialize git in <span className="font-mono text-foreground">{name}/</span> to
              version your notes and sync them across devices.
            </p>
          </div>
          <button
            type="button"
            onClick={onInit}
            disabled={busy}
            className="flex h-8 items-center justify-center gap-1.5 rounded-md bg-primary text-[13px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <GitBranch className="size-3.5" aria-hidden />
            Initialize repository
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Source control">
        <IconButton label="Sync now" onClick={onSync} disabled={busy || !hasRemote}>
          <RefreshCw className={cn("size-3.5", busy && "animate-spin")} aria-hidden />
        </IconButton>
      </PanelHeader>

      <div className="flex flex-col gap-2 px-3 pb-3">
        <div className="flex flex-col gap-1 rounded-md border border-border bg-background px-2 py-1.5 font-mono text-[11px] text-muted-foreground">
          <div className="flex items-center justify-between">
            <span className="truncate" title={head ?? ""}>
              <GitBranch className="mr-1 inline size-3" aria-hidden />
              <span className="text-foreground">{branch}</span> {short(head)}
            </span>
            <span className="flex items-center gap-1" title={`relation: ${relation}`}>
              {relation === "ahead" && <ArrowUp className="size-3" aria-hidden />}
              {relation === "behind" && <ArrowDown className="size-3" aria-hidden />}
              <span className="text-foreground">{relation}</span>
            </span>
          </div>
          {hasRemote && (
            <div className="truncate">
              origin/{branch} {short(remoteHead)}
            </div>
          )}
        </div>

        <BranchesSection
          key={branch}
          branch={branch}
          loadBranches={loadBranches}
          onSwitchBranch={onSwitchBranch}
          onCreateBranch={onCreateBranch}
          disabled={busy}
        />

        {hasRemote ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onGitAction("take-remote")}
              disabled={busy}
              className="flex h-7 items-center justify-center gap-1.5 rounded-md border border-border text-xs text-foreground hover:bg-accent disabled:opacity-50"
              title="take the remote state verbatim"
            >
              <ArrowDown className="size-3.5" aria-hidden />
              Pull
            </button>
            <button
              type="button"
              onClick={() => onGitAction("push")}
              disabled={busy}
              className="flex h-7 items-center justify-center gap-1.5 rounded-md border border-border text-xs text-foreground hover:bg-accent disabled:opacity-50"
              title="commit pending changes and push"
            >
              <ArrowUp className="size-3.5" aria-hidden />
              Push
            </button>
          </div>
        ) : (
          <p className="rounded-md border border-dashed border-border px-2 py-1.5 text-[11px] text-muted-foreground">
            No remote yet. Add one in vault settings to sync across devices.
          </p>
        )}

        <RemotesSection
          key={head ?? "none"}
          loadRemotes={loadRemotes}
          onRemoteAdd={onRemoteAdd}
          onRemoteRemove={onRemoteRemove}
          onRemoteRename={onRemoteRename}
          onRemoteSetPrimary={onRemoteSetPrimary}
          onSyncFrom={onSyncFrom}
          disabled={busy}
        />

        <button
          type="button"
          onClick={() => onToggleSyncExcluded(!syncExcluded)}
          disabled={busy}
          role="switch"
          aria-checked={syncExcluded}
          title="Sync the files excluded via .quireignore too (full sync; nothing is lost toggling either way)"
          className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <span
            className={cn(
              "flex h-3 w-5 shrink-0 items-center rounded-full px-0.5 transition-colors",
              syncExcluded ? "bg-primary" : "bg-border",
            )}
            aria-hidden
          >
            <span
              className={cn(
                "size-2 rounded-full bg-background transition-transform",
                syncExcluded && "translate-x-2",
              )}
            />
          </span>
          <span className="min-w-0 truncate">
            {syncExcluded ? "Syncing excluded files too" : "Excluded files stay out of sync"}
          </span>
        </button>

        <button
          type="button"
          onClick={onSync}
          disabled={busy || !hasRemote}
          className="flex h-7 items-center justify-center gap-1.5 rounded-md bg-primary text-[13px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Upload className="size-3.5" aria-hidden />
          Sync now
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pb-4">
        <ChangeGroup
          title="Changes"
          files={changes}
          onOpen={onOpen}
          onShowDiff={onShowDiff}
          diffPath={diffPath}
          headerAction={
            changes.length > 0 && (
              <span className="font-mono text-[11px] text-muted-foreground">{changes.length}</span>
            )
          }
        />

        {/* Keyed on the active note so switching notes resets the scoped
            history instead of showing a stale note's revisions. */}
        <HistorySection
          key={activePath ?? "none"}
          activePath={activePath}
          loadNoteHistory={loadNoteHistory}
          loadVaultHistory={loadVaultHistory}
          onShowRevision={onShowRevision}
          onRestoreSnapshot={onRestoreSnapshot}
          disabled={busy}
        />

        <section className="mt-3 px-1.5">
          {lastSyncError && (
            <div
              className="mb-2 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-[11px] leading-snug text-destructive"
              role="status"
              title={lastSyncError}
            >
              background sync failed —{" "}
              {lastSyncError.length > 90 ? `${lastSyncError.slice(0, 90)}…` : lastSyncError}
            </div>
          )}
          <div className="flex h-6 items-center justify-between px-2">
            <h3 className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              Recent sync
            </h3>
            {lastRun && (
              <span
                className={cn(
                  "font-mono text-[11px]",
                  lastRun.outcome === "error"
                    ? "text-destructive"
                    : lastRun.outcome === "conflicts"
                      ? "text-modified"
                      : "text-muted-foreground",
                )}
              >
                {relTime(lastRun.finishedAt ?? lastRun.startedAt)}
              </span>
            )}
          </div>
          {lastRun && lastRun.events.length > 0 ? (
            <ol className="relative">
              {lastRun.events.map(([at, state], i) => (
                <li
                  key={`${i}-${state}-${at}`}
                  className="relative flex gap-2.5 rounded-md px-2 py-1.5 hover:bg-sidebar-accent"
                >
                  <span className="relative flex w-3 shrink-0 justify-center pt-1">
                    {i < lastRun.events.length - 1 && (
                      <span className="absolute top-3 -bottom-3 w-px bg-border" aria-hidden />
                    )}
                    <GitCommitHorizontal
                      className={cn(
                        "relative size-3",
                        i === lastRun.events.length - 1 ? "text-primary" : "text-muted-foreground",
                      )}
                      aria-hidden
                    />
                  </span>
                  <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                    <span className="truncate text-[13px] leading-5">{eventLabel(state)}</span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {relTime(at)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="px-2 py-1 text-xs text-muted-foreground">No sync runs yet.</p>
          )}

          <button
            type="button"
            onClick={() => {
              if (!confirmForce) {
                setConfirmForce(true);
                return;
              }
              setConfirmForce(false);
              onGitAction("force-publish");
            }}
            disabled={busy || !hasRemote}
            className={cn(
              "mt-3 flex h-7 w-full items-center justify-center gap-1.5 rounded-md text-[11px] disabled:opacity-40",
              confirmForce
                ? "bg-destructive text-destructive-foreground"
                : "border border-border text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
            title="overwrite the remote with local history"
          >
            <ShieldAlert className="size-3.5" aria-hidden />
            {confirmForce ? "Really overwrite remote?" : "Force publish"}
          </button>
        </section>
      </div>
    </div>
  );
}
