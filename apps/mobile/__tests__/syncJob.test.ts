import type { SyncResult } from "@md/shared";

import {
  initialSyncJob,
  isSyncRunning,
  journalOutcomeLabel,
  phaseLabel,
  syncJobReducer,
  type SyncJob,
} from "../src/sync/syncJob";

const RESULT: SyncResult = {
  action: "pushed",
  head: "aaaaaaaaaaaa",
  remote: "aaaaaaaaaaaa",
  conflicts: [],
};

function running(id = 1): SyncJob {
  return syncJobReducer(initialSyncJob, { type: "start", id, at: 100 });
}

describe("syncJobReducer", () => {
  it("starts a run in the queued phase", () => {
    const job = running();
    expect(job).toEqual({ status: "running", id: 1, phase: "queued", startedAt: 100 });
    expect(isSyncRunning(job)).toBe(true);
  });

  it("progress only updates the matching in-flight run", () => {
    const job = syncJobReducer(running(), { type: "progress", id: 1, phase: "fetching" });
    expect(job).toMatchObject({ status: "running", phase: "fetching" });
    expect(syncJobReducer(job, { type: "progress", id: 2, phase: "merging" })).toBe(job);
  });

  it("succeeds only from the matching in-flight run", () => {
    const job = syncJobReducer(running(), { type: "success", id: 1, result: RESULT, at: 200 });
    expect(job).toEqual({ status: "succeeded", id: 1, result: RESULT, finishedAt: 200 });
    expect(isSyncRunning(job)).toBe(false);
    // A second result cannot overwrite the settled outcome.
    expect(syncJobReducer(job, { type: "success", id: 1, result: RESULT, at: 201 })).toBe(job);
  });

  it("fails with the typed code and message", () => {
    const job = syncJobReducer(running(), {
      type: "failure",
      id: 1,
      code: "auth",
      message: "authentication required",
      at: 300,
    });
    expect(job).toEqual({
      status: "failed",
      id: 1,
      code: "auth",
      message: "authentication required",
      finishedAt: 300,
    });
  });

  it("cancel wins over a late result from the same run", () => {
    const cancelled = syncJobReducer(running(), { type: "cancel", id: 1 });
    expect(cancelled).toEqual({ status: "cancelled", id: 1 });
    expect(syncJobReducer(cancelled, { type: "progress", id: 1, phase: "pushing" })).toBe(
      cancelled,
    );
    expect(syncJobReducer(cancelled, { type: "success", id: 1, result: RESULT, at: 400 })).toBe(
      cancelled,
    );
    expect(
      syncJobReducer(cancelled, {
        type: "failure",
        id: 1,
        code: "io",
        message: "disk full",
        at: 401,
      }),
    ).toBe(cancelled);
  });

  it("a new run supersedes the previous one", () => {
    const first = running(1);
    const second = syncJobReducer(first, { type: "start", id: 2, at: 500 });
    expect(second).toMatchObject({ status: "running", id: 2 });
    expect(syncJobReducer(second, { type: "success", id: 1, result: RESULT, at: 501 })).toBe(
      second,
    );
  });

  it("labels phases for the progress line", () => {
    expect(phaseLabel("fetching")).toBe("Fetching remote…");
    expect(phaseLabel("custom")).toBe("custom…");
    expect(phaseLabel("")).toBe("Syncing…");
  });

  it("reads an unfinished journal row as interrupted after process death", () => {
    const unfinished = { outcome: null, finishedAt: null };
    expect(journalOutcomeLabel(unfinished, false)).toBe("interrupted");
    expect(journalOutcomeLabel(unfinished, true)).toBe("running");
    expect(journalOutcomeLabel({ outcome: "ok", finishedAt: "1" }, false)).toBe("ok");
  });
});
