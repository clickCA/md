import { useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";

import type { Remotes } from "@md/shared";
import { PenLine, Plus, X } from "lucide-react-native";

import { useTheme } from "../theme/ThemeProvider";

function relationClass(relation: string): string {
  if (relation === "in-sync") return "text-muted-foreground";
  if (relation === "diverged" || relation === "unrelated") return "text-destructive";
  return "text-modified";
}

export function RemotesSection({
  remotes,
  disabled,
  onAdd,
  onRemove,
  onRename,
  onSetPrimary,
}: {
  remotes: Remotes | null;
  disabled: boolean;
  onAdd(name: string, url: string): Promise<boolean>;
  onRemove(name: string): void;
  onRename(from: string, to: string): Promise<boolean>;
  onSetPrimary(name: string): void;
}) {
  const { theme } = useTheme();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameTo, setRenameTo] = useState("");

  const add = async () => {
    if (!name.trim() || !url.trim()) return;
    if (await onAdd(name.trim(), url.trim())) {
      setName("");
      setUrl("");
      setAdding(false);
    }
  };

  const rename = async (from: string) => {
    if (!renameTo.trim()) return;
    if (await onRename(from, renameTo.trim())) setRenaming(null);
  };

  const requestRemove = (remote: string) => {
    Alert.alert("Remove remote", `Remove ${remote}? Sync stops using it.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => onRemove(remote) },
    ]);
  };

  return (
    <View className="mt-5">
      <View className="flex-row items-center justify-between px-4">
        <View className="flex-row items-center gap-1.5">
          <Text className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Remotes
          </Text>
          {remotes ? (
            <Text className="font-mono text-[11px] text-foreground">{remotes.remotes.length}</Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={adding ? "Cancel new remote" : "Add remote"}
          disabled={disabled}
          onPress={() => setAdding((a) => !a)}
          className="p-2"
        >
          {adding ? (
            <X color={theme["muted-foreground"]} size={16} />
          ) : (
            <Plus color={theme["muted-foreground"]} size={16} />
          )}
        </Pressable>
      </View>

      {adding ? (
        <View className="mt-1 gap-2 px-4">
          <TextInput
            accessibilityLabel="New remote name"
            value={name}
            onChangeText={setName}
            placeholder="name (e.g. backup)"
            placeholderTextColor={theme["muted-foreground"]}
            autoCapitalize="none"
            autoCorrect={false}
            className="h-9 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
          />
          <TextInput
            accessibilityLabel="New remote url"
            value={url}
            onChangeText={setUrl}
            onSubmitEditing={() => void add()}
            placeholder="https://…"
            placeholderTextColor={theme["muted-foreground"]}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            className="h-9 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save remote"
            disabled={disabled || !name.trim() || !url.trim()}
            onPress={() => void add()}
            className={`items-center rounded-md bg-primary py-2 ${
              disabled || !name.trim() || !url.trim() ? "opacity-40" : ""
            }`}
          >
            <Text className="text-xs font-medium text-primary-foreground">Add remote</Text>
          </Pressable>
        </View>
      ) : null}

      {remotes ? (
        <View className="mt-1 px-2">
          {remotes.remotes.length === 0 ? (
            <Text className="px-2 py-1 text-xs text-muted-foreground">
              No remotes yet. Add one to sync across devices.
            </Text>
          ) : null}
          {remotes.remotes.map((remote) =>
            renaming === remote.name ? (
              <View key={remote.name} className="flex-row items-center gap-2 px-2 py-1">
                <TextInput
                  accessibilityLabel={`Rename remote ${remote.name}`}
                  value={renameTo}
                  onChangeText={setRenameTo}
                  onSubmitEditing={() => void rename(remote.name)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholderTextColor={theme["muted-foreground"]}
                  className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Save remote name"
                  disabled={disabled || !renameTo.trim()}
                  onPress={() => void rename(remote.name)}
                  className={`rounded-md bg-primary px-3 py-2 ${
                    disabled || !renameTo.trim() ? "opacity-40" : ""
                  }`}
                >
                  <Text className="text-xs font-medium text-primary-foreground">Save</Text>
                </Pressable>
              </View>
            ) : (
              <View
                key={remote.name}
                className="flex-row items-center gap-2 rounded-md px-2 py-1.5"
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    remote.primary
                      ? `Primary remote ${remote.name}`
                      : `Make ${remote.name} the primary remote`
                  }
                  accessibilityState={{
                    disabled: disabled || remote.primary,
                    selected: remote.primary,
                  }}
                  disabled={disabled || remote.primary}
                  onPress={() => onSetPrimary(remote.name)}
                  className="p-1"
                >
                  <Text
                    className={`font-mono text-sm ${
                      remote.primary ? "text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {remote.primary ? "★" : "☆"}
                  </Text>
                </Pressable>
                <View className="min-w-0 flex-1">
                  <Text className="text-xs text-foreground" numberOfLines={1}>
                    {remote.name}
                    <Text className={`font-mono text-[10px] ${relationClass(remote.relation)}`}>
                      {" "}
                      {remote.relation}
                    </Text>
                  </Text>
                  <Text className="font-mono text-[10px] text-muted-foreground" numberOfLines={1}>
                    {remote.url}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Rename ${remote.name}`}
                  disabled={disabled}
                  onPress={() => {
                    setRenaming(remote.name);
                    setRenameTo(remote.name);
                  }}
                  className="p-2"
                >
                  <PenLine color={theme["muted-foreground"]} size={14} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${remote.name}`}
                  disabled={disabled}
                  onPress={() => requestRemove(remote.name)}
                  className="p-2"
                >
                  <X color={theme.destructive} size={14} />
                </Pressable>
              </View>
            ),
          )}
        </View>
      ) : (
        <Text className="mt-1 px-4 text-xs text-muted-foreground">Loading…</Text>
      )}
    </View>
  );
}
