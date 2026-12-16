import { Pressable, ScrollView, Text, View } from "react-native";

import { ChevronLeft, GitBranch, RefreshCw } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "../theme/ThemeProvider";
import { BranchesSection } from "./BranchesSection";
import { RemotesSection } from "./RemotesSection";
import { useGitPanel, type GitPanelDeps } from "./useGitPanel";

function relationClass(relation: string | undefined): string {
  if (!relation || relation === "in-sync") return "text-muted-foreground";
  if (relation === "diverged" || relation === "unrelated") return "text-destructive";
  return "text-modified";
}

export function GitPanelScreen({
  dir,
  deps,
  onBack,
}: {
  dir: string;
  deps?: GitPanelDeps;
  onBack(): void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const git = useGitPanel(dir, deps);
  const short = git.state?.head ? git.state.head.slice(0, 7) : "—";
  const errorLine = git.error ? `[${git.error.code}] ${git.error.message}` : null;

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top + 8 }}>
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
          Source control
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh git state"
          disabled={git.busy}
          onPress={git.refresh}
          className={`p-2 ${git.busy ? "opacity-40" : ""}`}
        >
          <RefreshCw color={theme["muted-foreground"]} size={18} />
        </Pressable>
      </View>

      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="mx-4 mt-2 rounded-md border border-border bg-card px-3 py-2">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
              <GitBranch color={theme.primary} size={14} />
              <Text className="font-mono text-sm text-foreground" numberOfLines={1}>
                {git.state?.branch ?? "…"}
              </Text>
              <Text className="font-mono text-xs text-muted-foreground">{short}</Text>
            </View>
            <Text className={`font-mono text-xs ${relationClass(git.state?.relation)}`}>
              {git.state?.relation ?? "…"}
            </Text>
          </View>
          {git.state?.remoteUrl ? (
            <Text className="mt-1 font-mono text-[11px] text-muted-foreground" numberOfLines={1}>
              {git.state.remoteUrl}
            </Text>
          ) : null}
          {git.dirty ? (
            <Text className="mt-1 text-[11px] text-modified">
              Uncommitted changes — switching branches is refused until the tree is clean.
            </Text>
          ) : null}
        </View>

        {errorLine ? (
          <Text className="mx-4 mt-3 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
            {errorLine}
          </Text>
        ) : null}

        <BranchesSection
          branches={git.branches}
          dirty={git.dirty}
          disabled={git.busy}
          onSwitch={(name) => void git.switchBranch(name)}
          onCreate={git.createBranch}
        />

        <RemotesSection
          remotes={git.remotes}
          disabled={git.busy}
          onAdd={git.addRemote}
          onRemove={(name) => void git.removeRemote(name)}
          onRename={git.renameRemote}
          onSetPrimary={(name) => void git.setPrimaryRemote(name)}
        />

        {git.loading ? (
          <Text className="mt-4 px-4 text-xs text-muted-foreground">Loading…</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}
