# ADR: Mobile background sync is opportunistic and reports honestly

Date: 2026-12-16
Status: accepted
Scope: apps/mobile (Expo host), background sync UI

## Context

Reliable background sync was a headline reason for the Expo mobile host, but
Android still owns the schedule: `expo-background-task` registers a WorkManager
job with an *inexact* minimum interval, and Doze, battery saver, app-standby and
background-data restrictions can delay it for hours or skip it entirely. The
product requirement (REL-10) is that md never claims a sync that did not
happen. #153 adds the periodic task, an opt-in toggle, and a status surface.

## Decision

1. **Opt-in, off by default.** The toggle persists in SecureStore
   (`md.backgroundSync.enabled`). Turning it on registers the WorkManager task
   with `minimumInterval: 15` (the platform floor); turning it off unregisters
   it. The user's choice and the OS's current permission are tracked
   separately, so the UI can say "on, but disabled by Android".
2. **The task reopens the last vault.** The executor reads the persisted last
   vault (`md.lastVault`) and probes it before syncing; no vault means no sync.
   It never assumes the default vault directory is the open one.
3. **No credentials, no sync.** Credentials are read from SecureStore per run
   (never cached or logged). Without a saved pair the run is recorded as
   `skipped — no credentials stored` instead of attempting a sync the engine
   cannot authenticate.
4. **Every attempt is recorded.** `md.backgroundSync.lastRun` stores the time,
   duration and outcome (`synced (action)`, `failed [code] message`, or a skip
   reason). The panel renders `last background sync: <time> — <outcome>` plus
   whether the task is registered and whether Android currently restricts
   background work.
5. **No reliability promises.** Help text states that Android may delay or skip
   the job, and the status only reflects runs that actually happened. A failed
   run returns `BackgroundTaskResult.Failed` so WorkManager can retry with its
   own backoff; a skip returns success because retrying changes nothing.

## Consequences

- The panel is useful for diagnosis but can never show a fresher sync than the
  OS actually ran; "stale" is an honest state.
- Users with no saved credentials see a skip reason, not a silent no-op.
- Exact-timing guarantees would require a foreground service (a permanent
  notification) or push; both are out of scope.

## Out of scope (deliberate)

iOS `BGTaskScheduler` identifiers and `UIBackgroundModes` configuration
(TODO, P2), foreground-service sync, and push-triggered sync.
