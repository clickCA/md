import { useMemo, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { eventLabel, relTime, type Conflict, type Journal } from "@md/shared";
import {
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  FileDiff,
  GitCommitHorizontal,
  RefreshCw,
} from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { buildRevisionDiff } from "../history/diffRows";
import { useTheme } from "../theme/ThemeProvider";
import { CredentialsDialog } from "../vault/CredentialsDialog";
import { BackgroundSyncSection } from "./BackgroundSyncSection";
import { phaseLabel, journalOutcomeLabel, type SyncJob } from "./syncJob";
import { useSyncPanel, type SyncPanelDeps } from "./useSyncPanel";

const RELATION_LABELS: Record<string, string> = {
  "in-sync": "up to date",
  ahead: "ahead",
  behind: "behind",
  diverged: "diverged",
  "no-remote": "no remote",
};

const short = (oid: string | null | undefined) => (oid ? oid.slice(0, 7) : "—");

export function SyncPanel({
  dir,
  deps,
  onBack,
  onOpen,
}: {
  dir: string;
  deps?: SyncPanelDeps;
  onBack(): void;
  onOpen(path: string): void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const panel = useSyncPanel(dir, deps);
  const { status, gitState, job } = panel;
  const relation = gitState?.relation ?? "no-remote";
  const branch = gitState?.branch ?? "main";
  const running = job.status === "running";

  const errorLine = panel.statusError
    ? `[${panel.statusError.code}] ${panel.statusError.message}`
    : null;

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom }}
    >
      <View className="flex-row items-center gap-1 px-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          className="flex-row items-center gap-1 p-2"
        >
          <ChevronLeft color={theme.foreground} size={24} />
          <Text className="text-sm text-foreground">Back</Text>
        </Pressable>
        <Text className="flex-1 text-lg font-semibold text-foreground">Sync</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh status"
          disabled={panel.loadingStatus}
          onPress={panel.refresh}
          className="p-2"
        >
          <RefreshCw color={theme["muted-foreground"]} size={18} />
        </Pressable>
      </View>

      {errorLine ? (
        <Text className="mx-4 mt-1 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
          {errorLine}
        </Text>
      ) : null}

      <ScrollView className="mt-2 flex-1" contentContainerStyle={{ paddingBottom: 24 }}>
        <View className="mx-4 rounded-md border border-border bg-card px-3 py-2">
          <View className="flex-row items-center justify-between">
            <Text className="flex-1 font-mono text-xs text-foreground" numberOfLines={1}>
              {branch} {short(status?.head)}
            </Text>
            <Text className="ml-2 text-xs text-muted-foreground">
              {RELATION_LABELS[relation] ?? relation}
            </Text>
          </View>
          <Text className="mt-1 font-mono text-[11px] text-muted-foreground" numberOfLines={1}>
            {gitState?.remoteUrl
              ? `origin/${branch} ${short(status?.remoteMain)}`
              : "No remote yet. Add one to sync across devices."}
          </Text>
          <View className="mt-1.5 flex-row items-center justify-between">
            <Text
              className={`text-[11px] ${status?.pending ? "text-modified" : "text-muted-foreground"}`}
            >
              {status?.pending ? "Uncommitted changes" : "Working tree clean"}
            </Text>
            {status?.lastRun ? (
              <Text className="text-[11px] text-muted-foreground">
                last sync {journalOutcomeLabel(status.lastRun, running)} ·{" "}
                {relTime(status.lastRun.finishedAt ?? status.lastRun.startedAt)}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Toggle selective sync"
            accessibilityState={{ checked: status?.syncExcluded ?? false }}
            disabled={panel.togglingExcluded || !status}
            onPress={() => panel.toggleSyncExcluded(!(status?.syncExcluded ?? false))}
            className="mt-2 flex-row items-center gap-2 border-t border-border pt-2"
          >
            <View
              className={`h-4 w-7 shrink-0 justify-center rounded-full px-0.5 ${
                status?.syncExcluded ? "bg-primary" : "bg-border"
              }`}
            >
              <View
                className={`size-3 rounded-full bg-background ${
                  status?.syncExcluded ? "self-end" : "self-start"
                }`}
              />
            </View>
            <Text className="flex-1 text-[11px] text-muted-foreground">
              {status?.syncExcluded
                ? "Syncing excluded files too"
                : "Excluded files stay out of sync"}
            </Text>
          </Pressable>
        </View>

        <View className="mx-4 mt-3 flex-row items-center gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sync now"
            accessibilityState={{ disabled: running || !panel.sessionReady }}
            disabled={running || !panel.sessionReady}
            onPress={panel.syncNow}
            className={`flex-1 flex-row items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-2 ${
              running || !panel.sessionReady ? "opacity-40" : ""
            }`}
          >
            <RefreshCw color={theme["primary-foreground"]} size={14} />
            <Text className="text-sm font-medium text-primary-foreground">Sync now</Text>
          </Pressable>
          {running ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel sync"
              onPress={panel.cancel}
              className="rounded-md border border-border px-3 py-2"
            >
              <Text className="text-sm text-foreground">Cancel</Text>
            </Pressable>
          ) : null}
        </View>

        <SyncProgress job={job} />

        {panel.conflicts.length > 0 ? (
          <View className="mt-4">
            <View className="mx-4 mb-1 flex-row items-center gap-1.5">
              <AlertTriangle color={theme.destructive} size={13} />
              <Text className="text-xs font-medium text-destructive">
                {`${panel.conflicts.length} conflict${
                  panel.conflicts.length > 1 ? "s" : ""
                } — the sync kept the last writer's version; the other copy was preserved`}
              </Text>
            </View>
            {panel.diffError ? (
              <Text className="mx-4 mb-1 text-[11px] text-destructive">{panel.diffError}</Text>
            ) : null}
            {panel.conflicts.map((conflict) => (
              <ConflictCard
                key={conflict.conflictCopy}
                conflict={conflict}
                diff={
                  panel.diff?.conflict.conflictCopy === conflict.conflictCopy ? panel.diff : null
                }
                onOpen={onOpen}
                onToggleDiff={panel.toggleDiff}
              />
            ))}
          </View>
        ) : null}

        <LastRun journal={status?.lastRun ?? null} running={running} />

        <View className="mx-4 mt-4">
          <BackgroundSyncSection />
        </View>
      </ScrollView>

      <CredentialsDialog
        open={panel.authOpen}
        onOpenChange={panel.setAuthOpen}
        onSignIn={panel.onSignIn}
        purpose="sync"
      />
    </View>
  );
}

function SyncProgress({ job }: { job: SyncJob }) {
  const { theme } = useTheme();

  if (job.status === "running") {
    return (
      <View className="mx-4 mt-2 flex-row items-center gap-2">
        <ActivityIndicator color={theme.primary} size="small" />
        <Text className="text-xs text-muted-foreground">{phaseLabel(job.phase)}</Text>
      </View>
    );
  }

  if (job.status === "succeeded") {
    return (
      <View className="mx-4 mt-2 rounded-md border border-border bg-card px-3 py-2">
        <Text className="text-xs font-medium text-added">Sync finished</Text>
        <Text className="mt-0.5 text-[11px] text-muted-foreground">
          {job.result.action} · {short(job.result.head)} → {short(job.result.remote)}
        </Text>
        {job.result.conflicts.length > 0 ? (
          <Text className="mt-0.5 text-[11px] text-modified">
            {job.result.conflicts.length} conflict cop
            {job.result.conflicts.length === 1 ? "y" : "ies"} preserved
          </Text>
        ) : null}
      </View>
    );
  }

  if (job.status === "failed") {
    return (
      <View className="mx-4 mt-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2">
        <Text className="text-xs font-medium text-destructive">{`Sync failed [${job.code}]`}</Text>
        <Text className="mt-0.5 text-[11px] text-destructive">{job.message}</Text>
        {job.code === "auth" ? (
          <Text className="mt-0.5 text-[11px] text-muted-foreground">
            The remote rejected the saved credentials.
          </Text>
        ) : null}
      </View>
    );
  }

  if (job.status === "cancelled") {
    return (
      <Text className="mx-4 mt-2 text-[11px] text-muted-foreground">
        Cancelled following this run. The engine cycle may still finish; the status above is
        reloaded when it settles.
      </Text>
    );
  }

  return null;
}

function ConflictCard({
  conflict,
  diff,
  onOpen,
  onToggleDiff,
}: {
  conflict: Conflict;
  diff: { winner: string; copy: string } | null;
  onOpen(path: string): void;
  onToggleDiff(conflict: Conflict): void;
}) {
  const { theme } = useTheme();
  const built = useMemo(() => (diff ? buildRevisionDiff(diff.winner, diff.copy) : null), [diff]);

  return (
    <View className="mx-4 mb-2 rounded-md border border-border bg-popover px-3 py-2">
      <Text className="font-mono text-[11px] text-foreground" numberOfLines={1}>
        {conflict.path}
      </Text>
      <View className="mt-0.5 flex-row items-center gap-1">
        <ArrowRight color={theme["muted-foreground"]} size={11} />
        <Text className="flex-1 font-mono text-[11px] text-muted-foreground" numberOfLines={1}>
          {conflict.conflictCopy}
        </Text>
        <Text className="text-[10px] text-muted-foreground">{`winner: ${conflict.winner}`}</Text>
      </View>
      <View className="mt-1.5 flex-row flex-wrap gap-1.5">
        <CardButton
          label={`Open note ${conflict.path}`}
          text="open note"
          onPress={() => onOpen(conflict.path)}
        />
        <CardButton
          label={`Open conflict copy ${conflict.conflictCopy}`}
          text="open copy"
          onPress={() => onOpen(conflict.conflictCopy)}
        />
        <CardButton
          label={`View diff ${conflict.path}`}
          icon={<FileDiff color={theme.foreground} size={11} />}
          text={built ? "hide diff" : "view diff"}
          onPress={() => onToggleDiff(conflict)}
        />
      </View>
      {built ? (
        <View className="mt-2 rounded-md border border-border bg-background">
          <View className="flex-row items-center justify-between border-b border-border px-2 py-1">
            <Text className="text-[10px] text-muted-foreground">
              <Text className="text-destructive">−</Text> kept winner
              <Text className="px-1">·</Text>
              <Text className="text-added">+</Text> conflict copy
            </Text>
            <Text className="font-mono text-[10px] text-muted-foreground">
              +{built.additions} −{built.deletions}
            </Text>
          </View>
          {built.rows.length === 0 ? (
            <Text className="px-2 py-1 text-[11px] text-muted-foreground">
              The two versions have identical text.
            </Text>
          ) : (
            built.rows.map((row) =>
              row.kind === "hunk" ? (
                <Text
                  key={row.key}
                  className="bg-panel px-2 py-0.5 text-[10px] text-muted-foreground"
                >
                  {row.text}
                </Text>
              ) : (
                <Text
                  key={row.key}
                  className={`px-2 text-[11px] leading-5 ${
                    row.type === "add"
                      ? "bg-added/10 text-foreground"
                      : row.type === "del"
                        ? "bg-destructive/10 text-foreground"
                        : "text-foreground"
                  }`}
                  style={{ fontFamily: "monospace" }}
                >
                  {row.sign}
                  {row.text || " "}
                </Text>
              ),
            )
          )}
        </View>
      ) : null}
    </View>
  );
}

function CardButton({
  label,
  icon,
  text,
  onPress,
}: {
  label: string;
  icon?: ReactNode;
  text?: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="flex-row items-center gap-1 rounded-md border border-border px-2 py-0.5"
    >
      {icon}
      {text ? <Text className="text-[11px] text-foreground">{text}</Text> : null}
    </Pressable>
  );
}

function LastRun({ journal, running }: { journal: Journal | null; running: boolean }) {
  const { theme } = useTheme();
  if (!journal) return null;
  const label = journalOutcomeLabel(journal, running);
  const outcomeClass =
    journal.outcome === "error"
      ? "text-destructive"
      : journal.outcome === "conflicts" || (!journal.outcome && label === "interrupted")
        ? "text-modified"
        : "text-muted-foreground";

  return (
    <View className="mx-4 mt-4">
      <View className="flex-row items-center justify-between">
        <Text className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Recent sync
        </Text>
        <Text className={`font-mono text-[11px] ${outcomeClass}`}>
          {label} · {relTime(journal.finishedAt ?? journal.startedAt)}
        </Text>
      </View>
      {journal.events.map(([state, at], index) => (
        <View key={`${index}-${state}-${at}`} className="flex-row items-center gap-2 py-1">
          <GitCommitHorizontal
            color={index === journal.events.length - 1 ? theme.primary : theme["muted-foreground"]}
            size={12}
          />
          <Text className="flex-1 text-[13px] text-foreground">{eventLabel(state)}</Text>
          <Text className="font-mono text-[10px] text-muted-foreground">{relTime(at)}</Text>
        </View>
      ))}
    </View>
  );
}
