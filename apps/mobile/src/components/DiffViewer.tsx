import { useMemo } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { ArrowLeftIcon } from "@solar-icons/react-native/linear/arrow-left";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { diffLines, type ChangeStatus } from "@md/core";

import { useTheme } from "../theme/ThemeProvider";

export interface GitDiffData {
  /** File content at HEAD, or null when the file is not committed yet. */
  oldText: string | null;
  /** Current working-tree content ('' when the file was deleted). */
  newText: string;
  /** True when the note no longer exists on disk. */
  deleted: boolean;
}

export interface DiffViewerProps {
  path: string;
  status: ChangeStatus;
  data: GitDiffData | null;
  loading: boolean;
  error: string | null;
  onBack(): void;
  onOpenNote(): void;
  onRetry(): void;
}

const STATUS_LABEL: Record<ChangeStatus, string> = {
  M: "Modified",
  U: "New",
  C: "Conflict",
};

const STATUS_BADGE: Record<ChangeStatus, string> = {
  M: "border-modified-line bg-modified-soft text-modified",
  U: "border-added-line bg-added-soft text-added",
  C: "border-destructive-line bg-destructive-soft text-destructive",
};

function describe(status: ChangeStatus, data: GitDiffData): string {
  if (data.deleted) return "Deleted note — compared with the last commit.";
  if (data.oldText === null) return "New note — not in the last commit yet.";
  if (status === "C") return "Conflicted — working file compared with the last commit.";
  return "Working file compared with the last commit.";
}

/** Full-screen line-by-line review of one changed note. */
export function DiffViewer({
  path,
  status,
  data,
  loading,
  error,
  onBack,
  onOpenNote,
  onRetry,
}: DiffViewerProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const diff = useMemo(
    () => (data ? diffLines(data.oldText ?? "", data.newText) : null),
    [data]
  );
  // A deleted note still has Git status "M" (modified), so prefer the loaded
  // state for the badge to match the "Deleted note" description and red rows.
  const badgeLabel = data?.deleted ? "Deleted" : STATUS_LABEL[status];
  const badgeClass = data?.deleted
    ? "border-destructive-line bg-destructive-soft text-destructive"
    : STATUS_BADGE[status];

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="h-12 flex-row items-center border-b border-border pl-1 pr-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to changed notes"
          onPress={onBack}
          className="h-11 flex-row items-center gap-0.5 rounded-full pl-1 pr-3"
        >
          <ArrowLeftIcon color={theme.foreground} size={20} />
          <Text className="font-ui text-[15px] text-foreground">Changes</Text>
        </Pressable>
        <Text
          className="flex-1 text-center font-ui-semibold text-[16px] text-heading"
          numberOfLines={1}
        >
          Diff
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open note"
          onPress={onOpenNote}
          className="h-10 items-center justify-center rounded-full px-2.5"
        >
          <Text className="font-ui-medium text-[13px] text-primary">Open note</Text>
        </Pressable>
      </View>

      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}
      >
        <View className="mx-4 mt-3 rounded-xl border border-border bg-card p-3">
          <View className="flex-row items-center gap-2">
            <Text
              className="min-w-0 flex-1 font-code-medium text-[12px] text-foreground"
              numberOfLines={2}
            >
              {path}
            </Text>
            <View className={`rounded-full border px-2 py-0.5 ${badgeClass}`}>
              <Text className="font-ui-semibold text-[10px]">{badgeLabel}</Text>
            </View>
          </View>
          {data ? (
            <Text className="mt-1.5 font-ui text-[12px] leading-5 text-muted-foreground">
              {describe(status, data)}
            </Text>
          ) : null}
          {diff && (diff.additions > 0 || diff.deletions > 0) ? (
            <View className="mt-2 flex-row items-center gap-3">
              <Text className="font-code-medium text-[12px] text-added">
                +{diff.additions} added
              </Text>
              <Text className="font-code-medium text-[12px] text-destructive">
                −{diff.deletions} removed
              </Text>
            </View>
          ) : null}
        </View>

        {loading ? (
          <View className="items-center gap-2 py-12">
            <ActivityIndicator size="small" color={theme.primary} />
            <Text className="font-ui text-[13px] text-muted-foreground">Loading changes…</Text>
          </View>
        ) : error ? (
          <View className="mx-4 mt-4 rounded-xl border border-destructive-line bg-destructive-soft p-4">
            <Text className="font-ui text-[13px] leading-5 text-destructive">{error}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading diff"
              onPress={onRetry}
              className="mt-3 h-9 items-center justify-center self-start rounded-lg border border-border bg-card px-4"
            >
              <Text className="font-ui-medium text-[13px] text-foreground">Try again</Text>
            </Pressable>
          </View>
        ) : diff && diff.lines.length === 0 ? (
          <View className="items-center px-6 py-12">
            <Text className="text-center font-ui text-[13px] leading-5 text-muted-foreground">
              No line changes since the last commit.
            </Text>
          </View>
        ) : diff ? (
          <View className="mt-3 overflow-hidden border-y border-border bg-background">
            {diff.lines.map((line, index) =>
              line.kind === "gap" ? (
                <View
                  key={`gap-${index}`}
                  className="h-7 items-center justify-center border-y border-border/60 bg-muted"
                >
                  <Text className="font-ui text-[11px] text-muted-foreground">
                    ⋯ {line.text} unchanged line{line.text === "1" ? "" : "s"}
                  </Text>
                </View>
              ) : (
                <View
                  key={`${line.kind}-${line.oldLine ?? "x"}-${line.newLine ?? "x"}-${index}`}
                  className={`flex-row items-start py-[1px] ${
                    line.kind === "add"
                      ? "bg-added-soft"
                      : line.kind === "remove"
                        ? "bg-destructive-soft"
                        : ""
                  }`}
                >
                  <Text className="w-9 pr-1.5 text-right font-code text-[10px] leading-[18px] text-muted-foreground">
                    {line.oldLine ?? ""}
                  </Text>
                  <Text className="w-9 pr-1.5 text-right font-code text-[10px] leading-[18px] text-muted-foreground">
                    {line.newLine ?? ""}
                  </Text>
                  <Text
                    className={`w-5 text-center font-code-medium text-[12px] leading-[18px] ${
                      line.kind === "add"
                        ? "text-added"
                        : line.kind === "remove"
                          ? "text-destructive"
                          : "text-muted-foreground"
                    }`}
                  >
                    {line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " "}
                  </Text>
                  <Text
                    selectable
                    className="min-w-0 flex-1 pr-3 font-code text-[12px] leading-[18px] text-foreground"
                  >
                    {line.text || " "}
                  </Text>
                </View>
              )
            )}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
