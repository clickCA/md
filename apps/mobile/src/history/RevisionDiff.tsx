import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { relTime, type HistoryEntry } from "@md/shared";
import { ChevronLeft, RotateCcw } from "lucide-react-native";

import { useTheme } from "../theme/ThemeProvider";
import { buildRevisionDiff, type DiffDisplayRow } from "./diffRows";

export function RevisionDiff({
  entry,
  revisionContent,
  currentContent,
  loading,
  restoring,
  onRestore,
  onClose,
}: {
  entry: HistoryEntry;
  revisionContent: string | null;
  currentContent: string | null;
  loading: boolean;
  restoring: boolean;
  onRestore(): Promise<boolean>;
  onClose(): void;
}) {
  const { theme } = useTheme();
  const [confirm, setConfirm] = useState(false);
  const diff = useMemo(
    () =>
      revisionContent !== null && currentContent !== null
        ? buildRevisionDiff(revisionContent, currentContent)
        : null,
    [revisionContent, currentContent],
  );
  const deleted = entry.change === "deleted";

  return (
    <View className="flex-1">
      <View className="flex-row items-center gap-2 px-3 py-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to history"
          onPress={onClose}
          className="flex-row items-center gap-1 p-1"
        >
          <ChevronLeft color={theme.foreground} size={20} />
          <Text className="text-sm text-foreground">History</Text>
        </Pressable>
        <Text className="flex-1 text-right text-xs text-muted-foreground" numberOfLines={1}>
          {entry.author} · {relTime(String(entry.time))}
        </Text>
      </View>
      <Text className="px-4 text-sm font-medium text-foreground" numberOfLines={2}>
        {entry.message || entry.path}
      </Text>
      <View className="mt-1 flex-row items-center gap-2 px-4">
        <Text
          className={`rounded-sm px-1.5 py-0.5 text-[10px] font-medium uppercase ${
            deleted
              ? "bg-destructive/15 text-destructive"
              : entry.change === "added"
                ? "bg-added/15 text-added"
                : "bg-modified/15 text-modified"
          }`}
        >
          {entry.change}
        </Text>
        <Text className="text-xs text-muted-foreground">{entry.oid.slice(0, 7)}</Text>
        {diff && (diff.additions > 0 || diff.deletions > 0) ? (
          <Text className="text-xs">
            <Text className="text-added">+{diff.additions}</Text>{" "}
            <Text className="text-destructive">-{diff.deletions}</Text>
          </Text>
        ) : null}
      </View>
      {deleted ? (
        <Text className="mx-4 mt-2 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
          This revision deleted the note — restoring recreates it with its previous content.
        </Text>
      ) : null}

      {loading || !diff ? (
        <Text className="px-4 py-6 text-sm text-muted-foreground" accessibilityRole="text">
          Loading revision…
        </Text>
      ) : diff.rows.length === 0 ? (
        <Text className="px-4 py-6 text-sm text-muted-foreground">
          No differences from the current note.
        </Text>
      ) : (
        <ScrollView className="mt-2 flex-1" contentContainerStyle={{ paddingBottom: 16 }}>
          {diff.rows.map((row) =>
            row.kind === "hunk" ? (
              <Text key={row.key} className="bg-panel px-3 py-1 text-[11px] text-muted-foreground">
                {row.text}
              </Text>
            ) : (
              <DiffLineRow key={row.key} row={row} />
            ),
          )}
        </ScrollView>
      )}

      <View className="border-t border-border px-4 py-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={confirm ? "Really restore?" : "Restore"}
          disabled={restoring || loading}
          onPress={() => {
            if (!confirm) {
              setConfirm(true);
              return;
            }
            void (async () => {
              const ok = await onRestore();
              if (!ok) setConfirm(false);
            })();
          }}
          className={`flex-row items-center justify-center gap-2 rounded-md px-3 py-2.5 ${
            confirm ? "bg-destructive" : "border border-border bg-card"
          } ${restoring || loading ? "opacity-50" : ""}`}
        >
          <RotateCcw
            color={confirm ? theme["destructive-foreground"] : theme.foreground}
            size={16}
          />
          <Text
            className={`text-sm font-medium ${
              confirm ? "text-destructive-foreground" : "text-foreground"
            }`}
          >
            {restoring ? "Restoring…" : confirm ? "Really restore?" : "Restore"}
          </Text>
        </Pressable>
        {confirm ? (
          <Text className="mt-2 text-center text-xs text-muted-foreground">
            This writes the revision back as a normal change.
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function DiffLineRow({ row }: { row: Extract<DiffDisplayRow, { kind: "line" }> }) {
  const added = row.type === "add";
  const removed = row.type === "del";
  return (
    <View className={`flex-row px-1 ${added ? "bg-added/10" : removed ? "bg-destructive/10" : ""}`}>
      <Text className="w-8 shrink-0 text-right text-[11px] leading-5 text-muted-foreground">
        {row.oldNo ?? ""}
      </Text>
      <Text className="w-8 shrink-0 text-right text-[11px] leading-5 text-muted-foreground">
        {row.newNo ?? ""}
      </Text>
      <Text
        className={`w-4 shrink-0 text-center text-[11px] leading-5 ${
          added ? "text-added" : removed ? "text-destructive" : "text-muted-foreground"
        }`}
        aria-hidden
      >
        {row.sign}
      </Text>
      <Text
        className="flex-1 pr-2 text-[12px] leading-5 text-foreground"
        style={{ fontFamily: "monospace" }}
      >
        {row.text || " "}
      </Text>
    </View>
  );
}
