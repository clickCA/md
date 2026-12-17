/**
 * Background sync task (#153) — WorkManager-backed, headless JS.
 *
 * `expo-background-task` schedules a periodic WorkManager job on
 * Android (inexact, minimum interval 15 minutes); `expo-task-manager`
 * runs this module's executor in a headless JS context when the job
 * fires. The executor reopens the last vault, reads credentials from
 * SecureStore per run and drives `vault_sync` through the vault-ffi
 * module. Every attempt is recorded so the app can report what the OS
 * actually did (never more).
 *
 * `defineTask` runs at module load (global scope, before any
 * component mounts — required, because headless launches mount no
 * components) but is guarded: in Jest there is no native task
 * manager, and the import must stay harmless for tests.
 */
import { relTime } from "@md/shared";

import { loadCredentials, type CredentialStoreLike } from "./credentials";
import { syncNowWithDefaults, type SyncNowOutcome } from "./syncNow";

export const BACKGROUND_SYNC_TASK = "md-background-sync";

/** WorkManager floor is 15 minutes; the OS may run the task later than that. */
export const BACKGROUND_SYNC_MIN_INTERVAL_MINUTES = 15;

export const BACKGROUND_SYNC_ENABLED_KEY = "md.backgroundSync.enabled";
export const BACKGROUND_SYNC_LAST_RUN_KEY = "md.backgroundSync.lastRun";

export type BackgroundSyncOutcome =
  | { kind: "synced"; action: string | null }
  | { kind: "failed"; code: string; message: string }
  | { kind: "skipped"; reason: "no-vault" | "no-credentials" };

export interface BackgroundSyncLastRun {
  at: number;
  elapsedMs: number;
  outcome: BackgroundSyncOutcome;
}

export type BackgroundSyncOsStatus = "available" | "restricted" | "unavailable" | "unknown";

export interface BackgroundSyncStatus {
  /** The user's opt-in, independent of what the OS currently allows. */
  enabled: boolean;
  registered: boolean;
  osStatus: BackgroundSyncOsStatus;
  lastRun: BackgroundSyncLastRun | null;
}

export interface BackgroundSyncRunResult {
  /** Whether WorkManager should treat the run as success (skips are). */
  ok: boolean;
  elapsedMs: number;
  outcome: BackgroundSyncOutcome;
}

export interface BackgroundSyncDeps {
  reopenLastVault(): Promise<string | null>;
  hasCredentials(): Promise<boolean>;
  sync(vaultDir: string): Promise<SyncNowOutcome>;
  record(run: BackgroundSyncLastRun): Promise<void>;
  now(): number;
}

interface BackgroundTaskLike {
  getStatusAsync(): Promise<number>;
  registerTaskAsync(taskName: string, options?: { minimumInterval?: number }): Promise<void>;
  unregisterTaskAsync(taskName: string): Promise<void>;
  triggerTaskWorkerForTestingAsync?(): Promise<boolean>;
  BackgroundTaskStatus: Record<string, number>;
  BackgroundTaskResult: Record<string, number>;
}

interface TaskManagerLike {
  defineTask(taskName: string, executor: () => Promise<number>): void;
  isTaskRegisteredAsync(taskName: string): Promise<boolean>;
}

function loadTaskManager(): TaskManagerLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-task-manager") as TaskManagerLike;
  } catch {
    return null;
  }
}

function loadBackgroundTask(): BackgroundTaskLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-background-task") as BackgroundTaskLike;
  } catch {
    return null;
  }
}

function defaultStore(): CredentialStoreLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SecureStore = require("expo-secure-store") as typeof import("expo-secure-store");
  return SecureStore;
}

function errorParts(error: unknown): { code: string; message: string } {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code: unknown }).code)
      : "internal";
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message)
      : "background sync failed";
  return { code, message };
}

function defaultDeps(): BackgroundSyncDeps {
  return {
    async reopenLastVault() {
      // Lazy: keeps this module importable in Jest without native modules.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { vaultManager } = require("./vaultManager") as typeof import("./vaultManager");
      return vaultManager.reopenLastVault();
    },
    async hasCredentials() {
      return (await loadCredentials()) !== null;
    },
    sync: (vaultDir) => syncNowWithDefaults({ vaultDir }),
    record: (run) => recordBackgroundSyncRun(run),
    now: () => Date.now(),
  };
}

/**
 * One background sync attempt. Never throws and never logs
 * credentials: a failed sync stays `ok: false` (REL-10), and a run the
 * task cannot do (no vault, no credentials) is recorded as a skip
 * instead of a silent success.
 */
export async function runBackgroundSyncOnce(
  overrides: Partial<BackgroundSyncDeps> = {},
): Promise<BackgroundSyncRunResult> {
  const deps = { ...defaultDeps(), ...overrides };
  const started = deps.now();
  console.log("[md-background-sync] task start (headless JS entered)");

  let outcome: BackgroundSyncOutcome;
  try {
    const vaultDir = await deps.reopenLastVault();
    if (!vaultDir) {
      outcome = { kind: "skipped", reason: "no-vault" };
    } else if (!(await deps.hasCredentials())) {
      outcome = { kind: "skipped", reason: "no-credentials" };
    } else {
      const synced = await deps.sync(vaultDir);
      outcome = { kind: "synced", action: synced.action };
    }
  } catch (error) {
    outcome = { kind: "failed", ...errorParts(error) };
  }

  const elapsedMs = deps.now() - started;
  await deps.record({ at: deps.now(), elapsedMs, outcome }).catch(() => undefined);
  console.log(`[md-background-sync] ${elapsedMs}ms ${backgroundSyncOutcomeLabel(outcome)}`);

  return { ok: outcome.kind !== "failed", elapsedMs, outcome };
}

// Global-scope definition (see module docs). The executor returns the
// expo BackgroundTaskResult values so WorkManager records the honest
// outcome.
const taskManager = loadTaskManager();
if (taskManager) {
  try {
    const BackgroundTask = loadBackgroundTask();
    taskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
      const result = await runBackgroundSyncOnce();
      if (!result.ok) return BackgroundTask?.BackgroundTaskResult.Failed ?? 2;
      return BackgroundTask?.BackgroundTaskResult.Success ?? 1;
    });
  } catch {
    // No native task manager (Jest/web): the foreground path still works.
  }
}

export function backgroundSyncOutcomeLabel(outcome: BackgroundSyncOutcome): string {
  switch (outcome.kind) {
    case "synced":
      return outcome.action ? `synced (${outcome.action})` : "synced";
    case "failed":
      return `failed [${outcome.code}] ${outcome.message}`;
    case "skipped":
      return outcome.reason === "no-vault"
        ? "skipped — no vault open"
        : "skipped — no credentials stored";
  }
}

/** Honest status lines; never claims a sync the task did not run. */
export function describeBackgroundSyncStatus(
  status: BackgroundSyncStatus,
  now: number = Date.now(),
): string[] {
  const lines = [`Background sync: ${status.enabled ? "on" : "off"}`];
  if (status.osStatus === "available") {
    lines.push(
      status.registered
        ? "Registered with Android (inexact; runs at least 15 min apart, sooner is not promised)"
        : "Not registered with Android",
    );
  } else if (status.osStatus === "unknown") {
    lines.push(
      status.registered ? "Registered with Android" : "Android status unavailable on this build",
    );
  } else {
    lines.push(`Disabled by Android (background work ${status.osStatus})`);
  }
  lines.push(
    status.lastRun
      ? `last background sync: ${relTime(String(Math.floor(status.lastRun.at / 1000)), now)} — ${backgroundSyncOutcomeLabel(status.lastRun.outcome)}`
      : "last background sync: never",
  );
  return lines;
}

function parseLastRun(raw: string | null): BackgroundSyncLastRun | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<BackgroundSyncLastRun>;
    const outcome = value.outcome as Partial<BackgroundSyncOutcome> | undefined;
    if (typeof value.at !== "number" || !outcome || typeof outcome.kind !== "string") return null;
    return {
      at: value.at,
      elapsedMs: typeof value.elapsedMs === "number" ? value.elapsedMs : 0,
      outcome: outcome as BackgroundSyncOutcome,
    };
  } catch {
    return null;
  }
}

async function readEnabled(store: CredentialStoreLike): Promise<boolean> {
  return (await store.getItemAsync(BACKGROUND_SYNC_ENABLED_KEY)) === "1";
}

async function writeEnabled(store: CredentialStoreLike, enabled: boolean): Promise<void> {
  if (enabled) await store.setItemAsync(BACKGROUND_SYNC_ENABLED_KEY, "1");
  else await store.deleteItemAsync(BACKGROUND_SYNC_ENABLED_KEY);
}

export async function recordBackgroundSyncRun(
  run: BackgroundSyncLastRun,
  store: CredentialStoreLike = defaultStore(),
): Promise<void> {
  await store.setItemAsync(BACKGROUND_SYNC_LAST_RUN_KEY, JSON.stringify(run));
}

async function readOsStatus(
  BackgroundTask: BackgroundTaskLike | null,
): Promise<BackgroundSyncOsStatus> {
  if (!BackgroundTask) return "unknown";
  try {
    const status = await BackgroundTask.getStatusAsync();
    const values = BackgroundTask.BackgroundTaskStatus;
    if (status === values.Available) return "available";
    if (status === values.Restricted) return "restricted";
    if (values.Unavailable !== undefined && status === values.Unavailable) return "unavailable";
    return "unknown";
  } catch {
    return "unknown";
  }
}

export interface BackgroundSyncStatusDeps {
  store?: CredentialStoreLike;
  backgroundTask?: BackgroundTaskLike | null;
  taskManager?: TaskManagerLike | null;
}

export async function readBackgroundSyncStatus(
  deps: BackgroundSyncStatusDeps = {},
): Promise<BackgroundSyncStatus> {
  const store = deps.store ?? defaultStore();
  const BackgroundTask =
    deps.backgroundTask === undefined ? loadBackgroundTask() : deps.backgroundTask;
  const TaskManager = deps.taskManager === undefined ? loadTaskManager() : deps.taskManager;

  const [enabled, lastRunRaw, osStatus] = await Promise.all([
    readEnabled(store),
    store.getItemAsync(BACKGROUND_SYNC_LAST_RUN_KEY),
    readOsStatus(BackgroundTask),
  ]);
  let registered = false;
  if (TaskManager) {
    registered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK).catch(() => false);
  }
  return { enabled, registered, osStatus, lastRun: parseLastRun(lastRunRaw) };
}

export interface BackgroundSyncControlDeps {
  store?: CredentialStoreLike;
  backgroundTask?: BackgroundTaskLike | null;
}

/**
 * Register the periodic WorkManager task and persist the opt-in. The
 * registration is attempted even when Android currently restricts
 * background work, so the status can show the restriction honestly.
 */
export async function registerBackgroundSync(
  minimumIntervalMinutes: number = BACKGROUND_SYNC_MIN_INTERVAL_MINUTES,
  deps: BackgroundSyncControlDeps = {},
): Promise<string> {
  const store = deps.store ?? defaultStore();
  const BackgroundTask =
    deps.backgroundTask === undefined ? loadBackgroundTask() : deps.backgroundTask;
  if (!BackgroundTask) throw new Error("expo-background-task unavailable");
  const osStatus = await readOsStatus(BackgroundTask);
  await BackgroundTask.registerTaskAsync(BACKGROUND_SYNC_TASK, {
    minimumInterval: minimumIntervalMinutes,
  });
  await writeEnabled(store, true);
  const line =
    `registered "${BACKGROUND_SYNC_TASK}" ` +
    `(WorkManager, inexact, every ≥${minimumIntervalMinutes} min)`;
  return osStatus === "available" ? line : `${line} but Android reports ${osStatus}`;
}

export async function unregisterBackgroundSync(
  deps: BackgroundSyncControlDeps = {},
): Promise<void> {
  const store = deps.store ?? defaultStore();
  const BackgroundTask =
    deps.backgroundTask === undefined ? loadBackgroundTask() : deps.backgroundTask;
  if (!BackgroundTask) throw new Error("expo-background-task unavailable");
  await BackgroundTask.unregisterTaskAsync(BACKGROUND_SYNC_TASK);
  await writeEnabled(store, false);
}

/** The opt-in toggle: on registers the task, off unregisters it. */
export async function setBackgroundSyncEnabled(
  enabled: boolean,
  deps: BackgroundSyncControlDeps = {},
): Promise<string> {
  if (enabled) return registerBackgroundSync(BACKGROUND_SYNC_MIN_INTERVAL_MINUTES, deps);
  await unregisterBackgroundSync(deps);
  return "background sync off";
}

/**
 * Debug-build testing hook (`triggerTaskWorkerForTestingAsync`):
 * fires the WorkManager worker immediately instead of waiting out
 * Doze/interval scheduling.
 */
export async function triggerBackgroundSyncForTesting(): Promise<boolean> {
  const BackgroundTask = loadBackgroundTask();
  if (!BackgroundTask?.triggerTaskWorkerForTestingAsync) {
    throw new Error("expo-background-task unavailable");
  }
  return BackgroundTask.triggerTaskWorkerForTestingAsync();
}
