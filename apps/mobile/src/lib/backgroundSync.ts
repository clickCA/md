/**
 * Background sync task (#128 spike) — WorkManager-backed, headless JS.
 *
 * `expo-background-task` schedules a periodic WorkManager job on
 * Android (inexact, minimum interval 15 minutes); `expo-task-manager`
 * runs this module's executor in a headless JS context when the job
 * fires. The executor calls `syncNow`, which reads credentials from
 * SecureStore per run and drives `vault_sync` through the vault-ffi
 * module — the first engine call in a cold headless context is what
 * loads `libvault_ffi.so` there, and the `[md-background-sync]`
 * logcat lines (task start → sync elapsed) are the spike evidence.
 *
 * `defineTask` runs at module load (global scope, before any
 * component mounts — required, because headless launches mount no
 * components) but is guarded: in Jest there is no native task
 * manager, and the import must stay harmless for the smoke test.
 * The guarded lazy `require`s also keep the module importable from
 * `_layout.tsx`, which is what makes the definition present in both
 * the foreground bundle and the headless bundle (same entry point).
 */
import { syncNowWithDefaults } from "./syncNow";

export const BACKGROUND_SYNC_TASK = "md-background-sync";

/** WorkManager floor is 15 minutes; the spike asks for exactly that. */
export const BACKGROUND_SYNC_MIN_INTERVAL_MINUTES = 15;

export type BackgroundSyncRunResult =
  | { ok: true; elapsedMs: number; action: string | null; hadCredentials: boolean }
  | { ok: false; elapsedMs: number; code: string; message: string };

/**
 * One background sync attempt. Never throws and never logs
 * credentials: success reports the action right or wrong are kept
 * honest (REL-10) — a failed sync is `ok: false`, not a silent pass.
 */
export async function runBackgroundSyncOnce(
  run: () => Promise<{
    elapsedMs: number;
    action: string | null;
    hadCredentials: boolean;
  }> = syncNowWithDefaults,
): Promise<BackgroundSyncRunResult> {
  const started = Date.now();
  console.log("[md-background-sync] task start (headless JS entered)");
  try {
    const outcome = await run();
    const elapsedMs = Date.now() - started;
    console.log(
      `[md-background-sync] syncNow done in ${elapsedMs}ms ` +
        `(engine ${outcome.elapsedMs}ms, action=${outcome.action ?? "?"}, ` +
        `credentials=${outcome.hadCredentials ? "from-secure-store" : "none"})`,
    );
    return {
      ok: true,
      elapsedMs,
      action: outcome.action,
      hadCredentials: outcome.hadCredentials,
    };
  } catch (error) {
    const elapsedMs = Date.now() - started;
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code: unknown }).code)
        : "internal";
    const message =
      typeof error === "object" && error !== null && "message" in error
        ? String((error as { message: unknown }).message)
        : "background sync failed";
    console.log(`[md-background-sync] syncNow FAILED in ${elapsedMs}ms [${code}] ${message}`);
    return { ok: false, elapsedMs, code, message };
  }
}

type TaskManagerModule = typeof import("expo-task-manager");
type BackgroundTaskModule = typeof import("expo-background-task");

function loadTaskManager(): TaskManagerModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-task-manager") as TaskManagerModule;
  } catch {
    return null;
  }
}

function loadBackgroundTask(): BackgroundTaskModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-background-task") as BackgroundTaskModule;
  } catch {
    return null;
  }
}

// Global-scope definition (see module docs). The executor returns the
// expo BackgroundTaskResult values (Success=1 / Failed=2) so WorkManager
// records the honest outcome.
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
    // No native task manager (Jest/web): the UI/manual path still works.
  }
}

/**
 * Register the periodic WorkManager task. Returns a human status line
 * for the dev screen; throws only on a real native-module failure.
 */
export async function registerBackgroundSync(
  minimumIntervalMinutes: number = BACKGROUND_SYNC_MIN_INTERVAL_MINUTES,
): Promise<string> {
  const BackgroundTask = loadBackgroundTask();
  if (!BackgroundTask) throw new Error("expo-background-task unavailable");
  const status = await BackgroundTask.getStatusAsync();
  if (status !== BackgroundTask.BackgroundTaskStatus.Available) {
    return `background tasks unavailable (status=${status})`;
  }
  await BackgroundTask.registerTaskAsync(BACKGROUND_SYNC_TASK, {
    minimumInterval: minimumIntervalMinutes,
  });
  return (
    `registered "${BACKGROUND_SYNC_TASK}" ` +
    `(WorkManager, inexact, every ≥${minimumIntervalMinutes} min)`
  );
}

export async function unregisterBackgroundSync(): Promise<void> {
  const BackgroundTask = loadBackgroundTask();
  if (!BackgroundTask) throw new Error("expo-background-task unavailable");
  await BackgroundTask.unregisterTaskAsync(BACKGROUND_SYNC_TASK);
}

/**
 * Debug-build testing hook (`triggerTaskWorkerForTestingAsync`):
 * fires the WorkManager worker immediately so the spike can measure
 * a headless run without waiting out Doze/interval scheduling.
 */
export async function triggerBackgroundSyncForTesting(): Promise<boolean> {
  const BackgroundTask = loadBackgroundTask();
  if (!BackgroundTask) throw new Error("expo-background-task unavailable");
  return BackgroundTask.triggerTaskWorkerForTestingAsync();
}
