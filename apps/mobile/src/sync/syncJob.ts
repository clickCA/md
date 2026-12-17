import type { SyncResult } from "@md/shared";

/**
 * One sync run's lifecycle as the panel tracks it. `id` is assigned per
 * run so late progress or results from a superseded/cancelled run are
 * ignored instead of claiming the wrong outcome.
 */
export type SyncJob =
  | { status: "idle" }
  | { status: "running"; id: number; phase: string; startedAt: number }
  | { status: "succeeded"; id: number; result: SyncResult; finishedAt: number }
  | { status: "failed"; id: number; code: string; message: string; finishedAt: number }
  | { status: "cancelled"; id: number };

export type SyncJobAction =
  | { type: "start"; id: number; at: number }
  | { type: "progress"; id: number; phase: string }
  | { type: "success"; id: number; result: SyncResult; at: number }
  | { type: "failure"; id: number; code: string; message: string; at: number }
  | { type: "cancel"; id: number };

export const initialSyncJob: SyncJob = { status: "idle" };

export function isSyncRunning(job: SyncJob): boolean {
  return job.status === "running";
}

export function syncJobReducer(job: SyncJob, action: SyncJobAction): SyncJob {
  switch (action.type) {
    case "start":
      return { status: "running", id: action.id, phase: "queued", startedAt: action.at };
    case "progress":
      return job.status === "running" && job.id === action.id
        ? { ...job, phase: action.phase }
        : job;
    case "success":
      // Success is only ever accepted from the matching in-flight run, so a
      // late result can never overwrite a cancel or a newer run.
      return job.status === "running" && job.id === action.id
        ? { status: "succeeded", id: job.id, result: action.result, finishedAt: action.at }
        : job;
    case "failure":
      return job.status === "running" && job.id === action.id
        ? {
            status: "failed",
            id: job.id,
            code: action.code,
            message: action.message,
            finishedAt: action.at,
          }
        : job;
    case "cancel":
      return job.status === "running" && job.id === action.id
        ? { status: "cancelled", id: job.id }
        : job;
  }
}

/**
 * Display outcome of the last journal row. A row with no outcome never
 * finished: it is "running" only while this process has a live run,
 * otherwise the process that wrote it died mid-sync.
 */
export function journalOutcomeLabel(
  journal: { outcome: string | null; finishedAt: string | null },
  running: boolean,
): string {
  if (journal.outcome) return journal.outcome;
  return running ? "running" : "interrupted";
}

const PHASE_LABELS: Record<string, string> = {
  queued: "Starting…",
  committing: "Committing edits…",
  fetching: "Fetching remote…",
  merging: "Merging…",
  pushing: "Pushing…",
  idle: "Finishing…",
};

export function phaseLabel(phase: string): string {
  return PHASE_LABELS[phase] ?? (phase ? `${phase}…` : "Syncing…");
}
