import { useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";

import type { Branches } from "@md/shared";
import { GitBranch, Plus, X } from "lucide-react-native";

import { useTheme } from "../theme/ThemeProvider";

export function BranchesSection({
  branches,
  dirty,
  disabled,
  onSwitch,
  onCreate,
}: {
  branches: Branches | null;
  dirty: boolean;
  disabled: boolean;
  onSwitch(name: string): void;
  onCreate(name: string): Promise<boolean>;
}) {
  const { theme } = useTheme();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const current = branches?.current ?? "";

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await onCreate(trimmed)) {
      setName("");
      setCreating(false);
    }
  };

  const requestSwitch = (branch: string) => {
    if (!dirty) {
      onSwitch(branch);
      return;
    }
    Alert.alert(
      "Uncommitted changes",
      `Switching to ${branch} is refused while the working tree has uncommitted changes. Switch anyway?`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Switch", style: "destructive", onPress: () => onSwitch(branch) },
      ],
    );
  };

  return (
    <View className="mt-4">
      <View className="flex-row items-center justify-between px-4">
        <View className="flex-row items-center gap-1.5">
          <GitBranch color={theme["muted-foreground"]} size={14} />
          <Text className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Branches
          </Text>
          {current ? (
            <Text className="font-mono text-[11px] text-foreground">{current}</Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={creating ? "Cancel new branch" : "New branch"}
          disabled={disabled}
          onPress={() => setCreating((c) => !c)}
          className="p-2"
        >
          {creating ? (
            <X color={theme["muted-foreground"]} size={16} />
          ) : (
            <Plus color={theme["muted-foreground"]} size={16} />
          )}
        </Pressable>
      </View>

      {creating ? (
        <View className="mt-1 flex-row items-center gap-2 px-4">
          <TextInput
            accessibilityLabel="New branch name"
            value={name}
            onChangeText={setName}
            onSubmitEditing={() => void create()}
            placeholder="new-branch-name"
            placeholderTextColor={theme["muted-foreground"]}
            autoCapitalize="none"
            autoCorrect={false}
            className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create branch"
            disabled={disabled || !name.trim()}
            onPress={() => void create()}
            className={`rounded-md bg-primary px-3 py-2 ${disabled || !name.trim() ? "opacity-40" : ""}`}
          >
            <Text className="text-xs font-medium text-primary-foreground">Create</Text>
          </Pressable>
        </View>
      ) : null}

      {branches ? (
        <View className="mt-1 px-2">
          {branches.branches.map((branch) => {
            const isCurrent = branch === current;
            return (
              <Pressable
                key={branch}
                accessibilityRole="button"
                accessibilityLabel={
                  isCurrent ? `Current branch ${branch}` : `Switch to branch ${branch}`
                }
                accessibilityState={{ disabled: disabled || isCurrent, selected: isCurrent }}
                disabled={disabled || isCurrent}
                onPress={() => requestSwitch(branch)}
                className={`flex-row items-center gap-2 rounded-md px-2 py-2 ${
                  isCurrent ? "" : "active:bg-accent"
                }`}
              >
                <View
                  className={`size-1.5 rounded-full ${isCurrent ? "bg-primary" : "bg-transparent"}`}
                />
                <Text
                  className={`flex-1 font-mono text-xs ${
                    isCurrent ? "font-medium text-foreground" : "text-muted-foreground"
                  }`}
                  numberOfLines={1}
                >
                  {branch}
                </Text>
                {isCurrent ? (
                  <Text className="font-mono text-[10px] text-muted-foreground">current</Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Text className="mt-1 px-4 text-xs text-muted-foreground">Loading…</Text>
      )}
    </View>
  );
}
