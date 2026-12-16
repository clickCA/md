import { Pressable, Text, View } from "react-native";

import { FolderPlus, GitFork, List, NotebookText } from "lucide-react-native";

import { useTheme } from "../theme/ThemeProvider";

interface Props {
  busy: boolean;
  vaultsHome: string;
  vaultCount: number;
  onCreateRequested: () => void;
  onCloneRequested: () => void;
  onListVaults: () => void;
}

export function Welcome({
  busy,
  vaultsHome,
  vaultCount,
  onCreateRequested,
  onCloneRequested,
  onListVaults,
}: Props) {
  const { theme } = useTheme();
  return (
    <View className="flex-1 items-center justify-center px-6 pb-16">
      <View className="items-center">
        <View className="mb-4 flex-row items-center gap-2.5">
          <View className="h-9 w-9 items-center justify-center rounded-md bg-primary">
            <NotebookText color={theme["primary-foreground"]} size={20} />
          </View>
          <Text className="font-code text-lg font-bold tracking-tight text-heading">md</Text>
        </View>
        <Text className="max-w-xs text-center font-ui text-sm leading-relaxed text-muted-foreground">
          A local-first markdown vault — plain files on disk, git-backed sync underneath.
        </Text>

        <View className="mt-6 w-56 gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create new vault"
            disabled={busy}
            onPress={onCreateRequested}
            className={`h-11 flex-row items-center justify-center gap-2 rounded-md bg-primary px-4 ${busy ? "opacity-40" : ""}`}
          >
            <FolderPlus color={theme["primary-foreground"]} size={16} />
            <Text className="font-ui-semibold text-sm text-primary-foreground">
              Create new vault
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clone from URL"
            disabled={busy}
            onPress={onCloneRequested}
            className={`h-11 flex-row items-center justify-center gap-2 rounded-md border border-border bg-card px-4 ${busy ? "opacity-40" : ""}`}
          >
            <GitFork color={theme.foreground} size={16} />
            <Text className="font-ui-medium text-sm text-foreground">Clone from URL…</Text>
          </Pressable>
          {vaultCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Vaults (${vaultCount})`}
              disabled={busy}
              onPress={onListVaults}
              className={`h-11 flex-row items-center justify-center gap-2 rounded-md border border-border bg-card px-4 ${busy ? "opacity-40" : ""}`}
            >
              <List color={theme.foreground} size={16} />
              <Text className="font-ui-medium text-sm text-foreground">Vaults ({vaultCount})</Text>
            </Pressable>
          ) : null}
        </View>

        <Text className="mt-4 text-center font-code text-xs text-muted-foreground">
          vaults are saved on this device in{" "}
          <Text className="text-foreground/80">{vaultsHome || "app storage"}</Text>
        </Text>
      </View>
    </View>
  );
}
