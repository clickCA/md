import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import { AddIcon } from "@solar-icons/react-native/linear/add";
import { ArrowLeftIcon } from "@solar-icons/react-native/linear/arrow-left";
import { CloseIcon } from "@solar-icons/react-native/linear/close";
import { DownloadIcon } from "@solar-icons/react-native/linear/download";
import { GitBranchIcon } from "@solar-icons/react-native/linear/git-branch";
import { RefreshIcon } from "@solar-icons/react-native/linear/refresh";
import { UploadIcon } from "@solar-icons/react-native/linear/upload";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChangeStatus, RepoState } from "@md/core";

import { useTheme } from "../theme/ThemeProvider";

const STATUS_TEXT: Record<ChangeStatus, string> = {
  M: "text-modified",
  U: "text-added",
  C: "text-destructive",
};

const SECTION_LABEL =
  "font-ui-semibold text-[11px] uppercase tracking-wider text-muted-foreground";

function relationOf(
  state: RepoState | null,
  remoteUrl: string | null,
): { label: string; className: string } {
  if (!remoteUrl) return { label: "no remote", className: "text-muted-foreground" };
  const ahead = state?.ahead ?? 0;
  const behind = state?.behind ?? 0;
  if (ahead > 0 && behind > 0) return { label: "diverged", className: "text-destructive" };
  if (ahead > 0) return { label: `ahead ${ahead}`, className: "text-modified" };
  if (behind > 0) return { label: `behind ${behind}`, className: "text-modified" };
  return { label: "in-sync", className: "text-muted-foreground" };
}

export interface GitPanelProps {
  visible: boolean;
  onClose(): void;
  repoState: RepoState | null;
  remoteUrl: string | null;
  error: string | null;
  busy: boolean;
  onDismissError(): void;
  onRefresh(): void;
  onFetch(): void;
  onPull(): void;
  onCommitPush(message: string): void;
  onCheckout(branch: string): void;
  onCreateBranch(name: string): void;
  onAbort(): void;
  onOpenNote(path: string): void;
}

/** Full-screen "Source control" panel in the same shape as the desktop git panel. */
export function GitPanel({
  visible,
  onClose,
  repoState,
  remoteUrl,
  error,
  busy,
  onDismissError,
  onRefresh,
  onFetch,
  onPull,
  onCommitPush,
  onCheckout,
  onCreateBranch,
  onAbort,
  onOpenNote,
}: GitPanelProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [creating, setCreating] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [commitMsg, setCommitMsg] = useState("");

  const changes = repoState?.changes ?? [];
  const branch = repoState?.branch ?? "main";
  const branches = Array.from(
    new Set([...(repoState?.branch ? [repoState.branch] : []), ...(repoState?.branches ?? [])]),
  );
  const relation = relationOf(repoState, remoteUrl);

  const submitBranch = () => {
    const trimmed = branchName.trim();
    if (!trimmed || busy) return;
    onCreateBranch(trimmed);
    setBranchName("");
    setCreating(false);
  };

  const requestSwitch = (target: string) => {
    if (busy || target === repoState?.branch) return;
    if (changes.length === 0) {
      onCheckout(target);
      return;
    }
    Alert.alert(
      "Uncommitted changes",
      `Switching to ${target} will stash your uncommitted changes. Switch anyway?`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Switch", style: "destructive", onPress: () => onCheckout(target) },
      ],
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
        <View className="h-12 flex-row items-center gap-1 border-b border-border pl-1 pr-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={onClose}
            className="h-11 flex-row items-center gap-0.5 rounded-full pr-3"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <ArrowLeftIcon color={theme.foreground} size={20} />
            <Text className="font-ui text-[15px] text-foreground">Back</Text>
          </Pressable>
          <Text className="flex-1 font-ui-semibold text-[17px] text-heading" numberOfLines={1}>
            Source control
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh git state"
            disabled={busy}
            onPress={onRefresh}
            className={`h-11 w-11 items-center justify-center rounded-full ${busy ? "opacity-40" : ""}`}
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={theme["muted-foreground"]} />
            ) : (
              <RefreshIcon color={theme.foreground} size={20} />
            )}
          </Pressable>
        </View>

        <ScrollView
          className="flex-1"
          contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Branch / remote / worktree summary */}
          <View className="mx-4 mt-4 rounded-xl border border-border bg-card p-4">
            <View className="flex-row items-center justify-between gap-2">
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <GitBranchIcon color={theme.primary} size={17} />
                <Text className="font-code-medium text-[15px] text-foreground" numberOfLines={1}>
                  {branch}
                </Text>
              </View>
              <Text className={`font-code text-[12px] ${relation.className}`}>
                {relation.label}
              </Text>
            </View>
            <Text
              className="mt-1.5 font-code text-[12px] text-muted-foreground"
              numberOfLines={1}
            >
              {remoteUrl ?? "No remote yet. Attach one to sync across devices."}
            </Text>
            <Text
              className={`mt-2 font-ui-medium text-[12px] ${
                changes.length > 0 ? "text-modified" : "text-muted-foreground"
              }`}
            >
              {changes.length > 0
                ? `${changes.length} uncommitted change${changes.length === 1 ? "" : "s"}`
                : "Working tree clean"}
            </Text>
          </View>

          {error ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss error"
              onPress={onDismissError}
              className="mx-4 mt-3 rounded-xl bg-destructive-soft px-3 py-2.5"
            >
              <Text className="font-ui text-[13px] leading-5 text-destructive">{error}</Text>
            </Pressable>
          ) : null}

          {/* Branches */}
          <View className="mt-6">
            <View className="flex-row items-center justify-between pl-4 pr-2">
              <View className="flex-row items-center gap-2">
                <Text className={SECTION_LABEL}>Branches</Text>
                <Text className="font-code text-[12px] text-muted-foreground">{branch}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={creating ? "Cancel new branch" : "New branch"}
                disabled={busy}
                onPress={() => setCreating((value) => !value)}
                className="h-9 w-9 items-center justify-center rounded-full"
                style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
              >
                {creating ? (
                  <CloseIcon color={theme["muted-foreground"]} size={18} />
                ) : (
                  <AddIcon color={theme["muted-foreground"]} size={18} />
                )}
              </Pressable>
            </View>

            {creating ? (
              <View className="mt-1 flex-row items-center gap-2 px-4">
                <TextInput
                  accessibilityLabel="New branch name"
                  value={branchName}
                  onChangeText={setBranchName}
                  onSubmitEditing={submitBranch}
                  placeholder="new-branch-name"
                  placeholderTextColor={theme["muted-foreground"]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-0 font-code text-[13px] text-foreground"
                  style={{ includeFontPadding: false }}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Create branch"
                  disabled={busy || !branchName.trim()}
                  onPress={submitBranch}
                  className={`h-10 items-center justify-center rounded-lg bg-primary px-4 ${busy || !branchName.trim() ? "opacity-40" : ""}`}
                >
                  <Text className="font-ui-medium text-[13px] text-primary-foreground">Create</Text>
                </Pressable>
              </View>
            ) : null}

            <View className="mt-1 px-2">
              {branches.map((name) => {
                const isCurrent = name === branch;
                return (
                  <Pressable
                    key={name}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isCurrent ? `Current branch ${name}` : `Switch to branch ${name}`
                    }
                    accessibilityState={{ disabled: busy || isCurrent, selected: isCurrent }}
                    disabled={busy || isCurrent}
                    onPress={() => requestSwitch(name)}
                    className="h-10 flex-row items-center gap-2.5 rounded-lg px-2.5"
                    style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
                  >
                    <View
                      className={`size-1.5 rounded-full ${isCurrent ? "bg-primary" : "bg-transparent"}`}
                    />
                    <Text
                      className={`flex-1 font-code text-[13px] ${
                        isCurrent
                          ? "font-code-medium text-foreground"
                          : "text-muted-foreground"
                      }`}
                      numberOfLines={1}
                    >
                      {name}
                    </Text>
                    {isCurrent ? (
                      <Text className="font-ui text-[11px] text-muted-foreground">current</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Fetch / pull */}
          <View className="mx-4 mt-5 flex-row gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fetch"
              disabled={busy}
              onPress={onFetch}
              className={`h-11 flex-1 flex-row items-center justify-center gap-2 rounded-lg border border-border bg-card ${busy ? "opacity-40" : ""}`}
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              <RefreshIcon color={theme.foreground} size={16} />
              <Text className="font-ui-medium text-[14px] text-foreground">Fetch</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Pull (${repoState?.behind ?? 0})`}
              disabled={busy}
              onPress={onPull}
              className={`h-11 flex-1 flex-row items-center justify-center gap-2 rounded-lg border border-border bg-card ${busy ? "opacity-40" : ""}`}
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              <DownloadIcon color={theme.foreground} size={16} />
              <Text className="font-ui-medium text-[14px] text-foreground">
                Pull ({repoState?.behind ?? 0})
              </Text>
            </Pressable>
          </View>

          {/* Commit & push */}
          <View className="mx-4 mt-6 gap-2">
            <Text className={SECTION_LABEL}>Commit</Text>
            <TextInput
              accessibilityLabel="Commit message"
              value={commitMsg}
              onChangeText={setCommitMsg}
              placeholder="Note update summary..."
              placeholderTextColor={theme["muted-foreground"]}
              className="h-11 rounded-lg border border-input bg-background px-3 py-0 font-ui text-[14px] text-foreground"
              style={{ includeFontPadding: false }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Commit and push ${changes.length} changes`}
              disabled={busy || repoState?.hasConflicts}
              onPress={() => onCommitPush(commitMsg.trim() || "Mobile note update")}
              className={`mt-1 h-12 flex-row items-center justify-center gap-2 rounded-lg bg-primary ${
                busy || repoState?.hasConflicts ? "opacity-40" : ""
              }`}
            >
              <UploadIcon color={theme["primary-foreground"]} size={17} />
              <Text className="font-ui-semibold text-[15px] text-primary-foreground">
                Commit &amp; Push ({changes.length})
              </Text>
            </Pressable>
            {repoState?.hasConflicts ? (
              <Text className="font-ui text-[12px] text-modified">
                Resolve conflicted notes before pushing.
              </Text>
            ) : null}
          </View>

          {/* Changed notes */}
          <View className="mt-6">
            <Text className={`px-4 ${SECTION_LABEL}`}>Changed notes</Text>
            <View className="mx-4 mt-2 overflow-hidden rounded-xl border border-border bg-card">
              {changes.length === 0 ? (
                <Text className="py-5 text-center font-ui text-[13px] text-muted-foreground">
                  Working tree clean
                </Text>
              ) : (
                changes.map((change, index) => (
                  <Pressable
                    key={change.path}
                    accessibilityRole="button"
                    accessibilityLabel={`Open changed note ${change.path}`}
                    onPress={() => onOpenNote(change.path)}
                    className={`flex-row items-center justify-between gap-3 px-3 py-2.5 ${
                      index > 0 ? "border-t border-border" : ""
                    }`}
                    style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
                  >
                    <Text
                      className="min-w-0 flex-1 font-code text-[12px] text-foreground"
                      numberOfLines={1}
                    >
                      {change.path}
                    </Text>
                    <Text className={`font-code-medium text-[12px] ${STATUS_TEXT[change.status]}`}>
                      {change.status}
                    </Text>
                  </Pressable>
                ))
              )}
            </View>
          </View>

          {repoState?.hasConflicts ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Abort rebase or merge"
              disabled={busy}
              onPress={onAbort}
              className="mx-4 mt-4 h-11 items-center justify-center rounded-lg border border-destructive-line bg-destructive-soft"
            >
              <Text className="font-ui-medium text-[13px] text-destructive">
                Abort rebase / merge
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}
