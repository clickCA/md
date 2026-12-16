import { Pressable, Text, View } from "react-native";

import { FolderPlus, GitFork, List, NotebookText } from "lucide-react-native";

interface Props {
  busy: boolean;
  /** App-sandboxed vaults home container, shown in the footer. */
  vaultsHome: string;
  /** Existing sandboxed vaults (opts the picker button in). */
  vaultCount: number;
  onCreateRequested: () => void;
  onCloneRequested: () => void;
  onListVaults: () => void;
}

/**
 * First-launch screen (#143) — the RN mirror of `@md/ui`'s
 * `Welcome.tsx` mobile branch: the app is sandboxed, so instead of
 * a folder picker it is a vault manager — create, clone, or pick
 * from the vaults already on this device.
 */
export function Welcome({
  busy,
  vaultsHome,
  vaultCount,
  onCreateRequested,
  onCloneRequested,
  onListVaults,
}: Props) {
  return (
    <View className="flex-1 items-center justify-center px-6">
      <View className="items-center">
        <View className="mb-4 flex-row items-center gap-2.5">
          <View className="grid h-9 w-9 place-items-center rounded-md bg-primary">
            <NotebookText color="#ffffff" size={20} />
          </View>
          <Text className="text-lg font-bold text-heading">md</Text>
        </View>
        <Text className="max-w-xs text-center text-sm leading-relaxed text-muted-foreground">
          A local-first markdown vault — plain files on disk, git-backed sync underneath.
        </Text>

        <View className="mt-6 w-56 gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create new vault"
            disabled={busy}
            onPress={onCreateRequested}
            className={`flex-row items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 ${busy ? "opacity-40" : ""}`}
          >
            <FolderPlus color="#ffffff" size={16} />
            <Text className="text-sm font-semibold text-primary-foreground">Create new vault</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clone from URL"
            disabled={busy}
            onPress={onCloneRequested}
            className={`flex-row items-center justify-center gap-2 rounded-md border border-border bg-card px-4 py-2 ${busy ? "opacity-40" : ""}`}
          >
            <GitFork color="#888888" size={16} />
            <Text className="text-sm font-medium text-foreground">Clone from URL…</Text>
          </Pressable>
          {vaultCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Vaults (${vaultCount})`}
              disabled={busy}
              onPress={onListVaults}
              className={`flex-row items-center justify-center gap-2 rounded-md border border-border bg-card px-4 py-2 ${busy ? "opacity-40" : ""}`}
            >
              <List color="#888888" size={16} />
              <Text className="text-sm font-medium text-foreground">Vaults ({vaultCount})</Text>
            </Pressable>
          ) : null}
        </View>

        <Text className="mt-4 text-center text-xs text-muted-foreground">
          vaults are saved on this device in{" "}
          <Text className="text-foreground/80">{vaultsHome || "app storage"}</Text>
        </Text>
      </View>
    </View>
  );
}
