import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { FlashList } from "@shopify/flash-list";
import { relTime, type CommitInfo, type HistoryEntry } from "@md/shared";
import { ChevronLeft, GitCommitHorizontal, RotateCcw } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "../theme/ThemeProvider";
import { RevisionDiff } from "./RevisionDiff";
import { useHistory, type HistoryDeps } from "./useHistory";

export function HistoryScreen({
  dir,
  path,
  deps,
  onBack,
}: {
  dir: string;
  path?: string | null;
  deps?: HistoryDeps;
  onBack(): void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const history = useHistory(dir, path ?? null, deps);
  const [confirmSnapshot, setConfirmSnapshot] = useState<string | null>(null);

  const errorLine = history.error ? `[${history.error.code}] ${history.error.message}` : null;

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }}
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
        <Text className="flex-1 text-lg font-semibold text-foreground" numberOfLines={1}>
          History
        </Text>
      </View>
      <Text className="px-4 text-xs text-muted-foreground" numberOfLines={1}>
        {history.scope === "note" ? (path ?? "") : "Entire vault"}
      </Text>

      <View className="mt-2 flex-row gap-2 px-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Note history scope"
          accessibilityState={{ selected: history.scope === "note" }}
          disabled={!path}
          onPress={() => history.setScope("note")}
          className={`rounded-md border border-border px-3 py-1.5 ${
            history.scope === "note" ? "bg-accent" : "bg-card"
          } ${!path ? "opacity-40" : ""}`}
        >
          <Text className="text-sm text-foreground">Note</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Vault history scope"
          accessibilityState={{ selected: history.scope === "vault" }}
          onPress={() => history.setScope("vault")}
          className={`rounded-md border border-border px-3 py-1.5 ${
            history.scope === "vault" ? "bg-accent" : "bg-card"
          }`}
        >
          <Text className="text-sm text-foreground">Vault</Text>
        </Pressable>
      </View>

      {errorLine ? (
        <Text className="mx-4 mt-3 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
          {errorLine}
        </Text>
      ) : null}
      {history.notice ? (
        <Text className="mx-4 mt-3 bg-added/10 px-2 py-1.5 text-xs text-added">
          {history.notice}
        </Text>
      ) : null}

      {history.selected ? (
        <RevisionDiff
          entry={history.selected}
          revisionContent={history.revisionContent}
          currentContent={history.currentContent}
          loading={history.revisionLoading}
          restoring={history.restoring}
          onRestore={history.restoreSelected}
          onClose={history.closeRevision}
        />
      ) : history.scope === "note" ? (
        <FlashList
          data={history.entries}
          keyExtractor={(e) => `${e.oid}-${e.path}-${e.change}`}
          renderItem={({ item: e }) => (
            <EntryRow entry={e} onPress={() => history.openRevision(e)} />
          )}
          onRefresh={history.refresh}
          refreshing={history.loading}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingTop: 8 }}
          ListEmptyComponent={
            <Text className="px-4 py-6 text-center text-sm text-muted-foreground">
              {history.loading ? "Loading…" : "No committed history yet."}
            </Text>
          }
        />
      ) : (
        <View className="flex-1">
          {confirmSnapshot ? (
            <Text className="mx-4 mt-3 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
              Restoring a vault snapshot writes every note at that revision back. Sync first —
              unsaved edits block the restore.
            </Text>
          ) : null}
          <FlashList
            data={history.commits}
            keyExtractor={(c) => c.oid}
            extraData={confirmSnapshot}
            renderItem={({ item: c }: { item: CommitInfo }) => (
              <CommitRow
                commit={c}
                armed={confirmSnapshot === c.oid}
                disabled={history.restoring}
                onPress={() => {
                  if (confirmSnapshot !== c.oid) {
                    setConfirmSnapshot(c.oid);
                    return;
                  }
                  void (async () => {
                    await history.restoreSnapshot(c.oid);
                    setConfirmSnapshot(null);
                  })();
                }}
              />
            )}
            onRefresh={history.refresh}
            refreshing={history.loading}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingTop: 8 }}
            ListEmptyComponent={
              <Text className="px-4 py-6 text-center text-sm text-muted-foreground">
                {history.loading ? "Loading…" : "No committed history yet."}
              </Text>
            }
          />
        </View>
      )}
    </View>
  );
}

function EntryRow({ entry, onPress }: { entry: HistoryEntry; onPress(): void }) {
  const letter = entry.change === "added" ? "A" : entry.change === "deleted" ? "D" : "M";
  const colorClass =
    entry.change === "deleted"
      ? "text-destructive"
      : entry.change === "added"
        ? "text-added"
        : "text-modified";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View revision ${entry.message}`}
      onPress={onPress}
      className="flex-row items-center gap-2 px-4 py-2.5"
    >
      <Text className={`w-4 shrink-0 text-center text-xs font-medium ${colorClass}`}>{letter}</Text>
      <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>
        {entry.message}
      </Text>
      <Text className="shrink-0 text-xs text-muted-foreground">{relTime(String(entry.time))}</Text>
      <Text className="w-16 shrink-0 text-right text-xs text-muted-foreground">
        {entry.oid.slice(0, 7)}
      </Text>
    </Pressable>
  );
}

function CommitRow({
  commit,
  armed,
  disabled,
  onPress,
}: {
  commit: CommitInfo;
  armed: boolean;
  disabled: boolean;
  onPress(): void;
}) {
  const { theme } = useTheme();
  const label = armed
    ? `Really restore snapshot ${commit.oid.slice(0, 7)}?`
    : `Restore snapshot ${commit.oid.slice(0, 7)}`;
  return (
    <View className="flex-row items-center gap-2 px-4 py-2.5">
      <GitCommitHorizontal color={theme["muted-foreground"]} size={16} />
      <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>
        {commit.message}
      </Text>
      {armed ? (
        <Text className="shrink-0 text-xs font-medium text-destructive">Really restore?</Text>
      ) : null}
      <Text className="shrink-0 text-xs text-muted-foreground">{relTime(String(commit.time))}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        className={`shrink-0 rounded-md p-2 ${armed ? "bg-destructive" : "border border-border"}`}
      >
        <RotateCcw
          color={armed ? theme["destructive-foreground"] : theme["muted-foreground"]}
          size={16}
        />
      </Pressable>
    </View>
  );
}
