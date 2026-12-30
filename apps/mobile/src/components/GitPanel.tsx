import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import { AddIcon } from "@solar-icons/react-native/linear/add";
import { AltArrowRightIcon } from "@solar-icons/react-native/linear/alt-arrow-right";
import { ArrowLeftIcon } from "@solar-icons/react-native/linear/arrow-left";
import { CheckIcon } from "@solar-icons/react-native/linear/check";
import { CloseIcon } from "@solar-icons/react-native/linear/close";
import { DownloadIcon } from "@solar-icons/react-native/linear/download";
import { FolderPlusIcon } from "@solar-icons/react-native/linear/folder-plus";
import { GitBranchIcon } from "@solar-icons/react-native/linear/git-branch";
import { LinkCircleIcon } from "@solar-icons/react-native/linear/link-circle";
import { RefreshIcon } from "@solar-icons/react-native/linear/refresh";
import { SquareTopUpIcon } from "@solar-icons/react-native/linear/square-top-up";
import { UploadIcon } from "@solar-icons/react-native/linear/upload";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  createGitHubRepo,
  friendlyGitError,
  friendlyGitHubError,
  GitHubApiError,
  GITHUB_URLS,
  sanitizeRepoName,
  type ChangeStatus,
  type RepoState,
} from "@md/core";

import { useTheme } from "../theme/ThemeProvider";
import { DiffViewer, type GitDiffData } from "./DiffViewer";
import { GitHelp } from "./GitHelp";

const STATUS_TEXT: Record<ChangeStatus, string> = {
  M: "text-modified",
  U: "text-added",
  C: "text-destructive",
};

const SECTION_LABEL =
  "font-ui-semibold text-[11px] uppercase tracking-wider text-muted-foreground";
const INPUT =
  "h-11 rounded-lg border border-input bg-background px-3 py-0 font-ui text-[14px] text-foreground";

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
  /** Loads HEAD + working content for the diff viewer. */
  onLoadDiff(path: string, status: ChangeStatus): Promise<GitDiffData>;
  /** Saves token (when given), attaches/updates origin and optionally pushes. */
  onConnectRemote(remoteUrl: string, token: string, pushNow: boolean): Promise<void>;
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
  onLoadDiff,
  onConnectRemote,
}: GitPanelProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [creating, setCreating] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [commitMsg, setCommitMsg] = useState("");

  const [view, setView] = useState<
    { kind: "list" } | { kind: "diff"; path: string; status: ChangeStatus }
  >({ kind: "list" });
  const [diffData, setDiffData] = useState<GitDiffData | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const diffRequest = useRef(0);

  const [remoteOpen, setRemoteOpen] = useState(false);
  const [remoteUrlInput, setRemoteUrlInput] = useState("");
  const [remoteToken, setRemoteToken] = useState("");
  const [pushNow, setPushNow] = useState(true);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [newRepoName, setNewRepoName] = useState("md-notes");
  const [creatingRepo, setCreatingRepo] = useState(false);
  const [createdRepo, setCreatedRepo] = useState<string | null>(null);

  useEffect(() => {
    if (visible) return;
    diffRequest.current += 1;
    setView({ kind: "list" });
    setRemoteOpen(false);
    setRemoteError(null);
    setRemoteBusy(false);
    setRemoteToken("");
    setNewRepoName("md-notes");
    setCreatingRepo(false);
    setCreatedRepo(null);
    setCreating(false);
    setBranchName("");
  }, [visible]);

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

  const openDiff = async (path: string, status: ChangeStatus) => {
    const request = ++diffRequest.current;
    setView({ kind: "diff", path, status });
    setDiffData(null);
    setDiffError(null);
    setDiffLoading(true);
    try {
      const data = await onLoadDiff(path, status);
      if (diffRequest.current === request) setDiffData(data);
    } catch (err) {
      if (diffRequest.current === request) {
        setDiffError(friendlyGitError(err, "generic"));
      }
    } finally {
      if (diffRequest.current === request) setDiffLoading(false);
    }
  };

  const backToList = () => {
    diffRequest.current += 1;
    setView({ kind: "list" });
    setDiffLoading(false);
    setDiffError(null);
  };

  const openRemoteForm = () => {
    setRemoteUrlInput(remoteUrl ?? "");
    setRemoteToken("");
    setRemoteError(null);
    setPushNow(true);
    setNewRepoName("md-notes");
    setCreatingRepo(false);
    setCreatedRepo(null);
    setRemoteOpen(true);
  };

  const closeRemoteForm = () => {
    if (remoteBusy) return;
    setRemoteOpen(false);
    setRemoteError(null);
    setRemoteToken("");
    setCreatedRepo(null);
  };

  // One-tap GitHub start for local vaults: create a private repo on the
  // signed-in account with the pasted token, then run the normal connect +
  // first push flow against its URL.
  const createRepoAndPush = async () => {
    const rawToken = remoteToken.trim();
    if (!rawToken) {
      setRemoteError("Paste your GitHub access token first — md uses it to create the repository.");
      return;
    }
    if (remoteBusy) return;
    setRemoteError(null);
    setCreatedRepo(null);
    setRemoteBusy(true);
    setCreatingRepo(true);
    try {
      let repoUrl: string;
      try {
        const repo = await createGitHubRepo(rawToken, {
          name: sanitizeRepoName(newRepoName),
          private: true,
        });
        repoUrl = repo.cloneUrl;
        setCreatedRepo(repo.fullName);
        setRemoteUrlInput(repoUrl);
      } catch (err) {
        setRemoteError(friendlyGitHubError(err));
        return;
      }
      await onConnectRemote(repoUrl, rawToken, pushNow && !remoteUrl);
      setRemoteOpen(false);
      setRemoteToken("");
      setCreatedRepo(null);
    } catch (err) {
      setRemoteError(
        err instanceof GitHubApiError
          ? friendlyGitHubError(err)
          : friendlyGitError(err, "connect"),
      );
    } finally {
      setRemoteBusy(false);
      setCreatingRepo(false);
    }
  };

  const submitRemote = async () => {
    const url = remoteUrlInput.trim();
    if (!url) {
      setRemoteError("Enter the repository HTTPS URL first.");
      return;
    }
    if (!/^(https?:\/\/|ssh:\/\/|git@|git:\/\/|file:\/\/)/i.test(url)) {
      setRemoteError(
        "That doesn’t look like a repository URL. Copy the HTTPS URL from GitHub, like https://github.com/you/notes.git.",
      );
      return;
    }
    setRemoteError(null);
    setRemoteBusy(true);
    try {
      await onConnectRemote(url, remoteToken.trim(), pushNow && !remoteUrl);
      setRemoteOpen(false);
      setRemoteToken("");
    } catch (err) {
      setRemoteError(friendlyGitError(err, "connect"));
    } finally {
      setRemoteBusy(false);
    }
  };

  const handleRequestClose = () => {
    if (view.kind === "diff") {
      backToList();
      return;
    }
    if (remoteOpen) {
      closeRemoteForm();
      return;
    }
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleRequestClose}>
      {view.kind === "diff" ? (
        <DiffViewer
          path={view.path}
          status={view.status}
          data={diffData}
          loading={diffLoading}
          error={diffError}
          onBack={backToList}
          onOpenNote={() => onOpenNote(view.path)}
          onRetry={() => void openDiff(view.path, view.status)}
        />
      ) : (
        <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
          <View className="h-12 flex-row items-center border-b border-border pl-1 pr-2">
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
                numberOfLines={2}
              >
                {remoteUrl ?? "No remote yet. Connect a GitHub repository to sync across devices."}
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
              <View className="mt-3 flex-row items-center">
                {!remoteUrl ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Connect GitHub remote"
                    onPress={openRemoteForm}
                    className="h-10 flex-1 flex-row items-center justify-center gap-2 rounded-lg bg-action px-3"
                    style={({ pressed }) => [pressed && { opacity: 0.85 }]}
                  >
                    <LinkCircleIcon color={theme["action-foreground"]} size={16} />
                    <Text className="font-ui-medium text-[13px] text-action-foreground">
                      Connect GitHub remote
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Change remote URL"
                    onPress={openRemoteForm}
                    className="h-9 flex-row items-center gap-1.5 rounded-lg border border-border bg-background px-3"
                    style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
                  >
                    <LinkCircleIcon color={theme.foreground} size={14} />
                    <Text className="font-ui-medium text-[12px] text-foreground">Change remote</Text>
                  </Pressable>
                )}
              </View>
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

            {remoteOpen ? (
              <View className="mx-4 mt-3 rounded-xl border border-primary-line bg-card p-4">
                <Text className="font-ui-semibold text-[14px] text-heading">
                  {remoteUrl ? "Change remote repository" : "Connect a GitHub remote"}
                </Text>
                <Text className="mt-1 font-ui text-[12px] leading-5 text-muted-foreground">
                  {remoteUrl
                    ? "Point origin at a different repository. Your notes stay on this device."
                    : "Link this local vault to an empty GitHub repository and push your notes to it."}
                </Text>

                <Text className="mb-1 mt-3 font-ui-medium text-[12px] text-muted-foreground">
                  repository HTTPS URL
                </Text>
                <TextInput
                  accessibilityLabel="Remote URL"
                  value={remoteUrlInput}
                  onChangeText={setRemoteUrlInput}
                  placeholder="https://github.com/you/notes.git"
                  placeholderTextColor={theme["muted-foreground"]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  className={INPUT}
                  style={{ includeFontPadding: false }}
                />

                <Text className="mb-1 mt-3 font-ui-medium text-[12px] text-muted-foreground">
                  access token {remoteUrl ? "(leave blank to keep the saved token)" : "(needed to push, and for private repos)"}
                </Text>
                <TextInput
                  accessibilityLabel="GitHub access token"
                  value={remoteToken}
                  onChangeText={setRemoteToken}
                  placeholder="ghp_… or github_pat_…"
                  placeholderTextColor={theme["muted-foreground"]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  className={INPUT}
                  style={{ includeFontPadding: false }}
                />

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Create a GitHub token"
                  onPress={() => void Linking.openURL(GITHUB_URLS.newToken).catch(() => undefined)}
                  className="mb-1 mt-2 h-8 flex-row items-center gap-1.5 self-start"
                >
                  <Text
                    className="font-ui-medium text-[12px] text-primary"
                    style={{ textDecorationLine: "underline" }}
                  >
                    Create a token on GitHub
                  </Text>
                  <SquareTopUpIcon color={theme.primary} size={13} />
                </Pressable>

                {!remoteUrl ? (
                  <View className="mt-1 rounded-lg border border-border bg-background p-3">
                    <Text className="font-ui-medium text-[12px] text-foreground">
                      No repository on GitHub yet?
                    </Text>
                    <Text className="mt-0.5 font-ui text-[11.5px] leading-4 text-muted-foreground">
                      Paste a token above and md creates a private repository on your account, then
                      pushes this vault to it.
                    </Text>
                    <View className="mt-2 flex-row items-center gap-2">
                      <TextInput
                        accessibilityLabel="New repository name"
                        value={newRepoName}
                        onChangeText={setNewRepoName}
                        placeholder="md-notes"
                        placeholderTextColor={theme["muted-foreground"]}
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!remoteBusy}
                        className="h-9 flex-1 rounded-lg border border-input bg-card px-2.5 py-0 font-code text-[13px] text-foreground"
                        style={{ includeFontPadding: false }}
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Create private repository and push"
                        disabled={remoteBusy || !newRepoName.trim()}
                        onPress={() => void createRepoAndPush()}
                        className={`h-9 flex-row items-center gap-1.5 rounded-lg bg-action px-3 ${
                          remoteBusy || !newRepoName.trim() ? "opacity-50" : ""
                        }`}
                      >
                        {creatingRepo ? (
                          <ActivityIndicator size="small" color={theme["action-foreground"]} />
                        ) : (
                          <FolderPlusIcon color={theme["action-foreground"]} size={14} />
                        )}
                        <Text className="font-ui-medium text-[12px] text-action-foreground">
                          {creatingRepo ? "Working…" : "Create & push"}
                        </Text>
                      </Pressable>
                    </View>
                    {createdRepo ? (
                      <Text className="mt-2 font-ui text-[11.5px] leading-4 text-added">
                        Created {createdRepo} on GitHub.
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                {!remoteUrl ? (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityLabel="Commit and push my notes now"
                    accessibilityState={{ checked: pushNow }}
                    onPress={() => setPushNow((value) => !value)}
                    className="mt-3 flex-row items-center gap-2.5 py-1"
                  >
                    <View
                      className={`h-5 w-5 items-center justify-center rounded ${
                        pushNow ? "bg-action" : "border border-input bg-background"
                      }`}
                    >
                      {pushNow ? (
                        <CheckIcon color={theme["action-foreground"]} size={14} />
                      ) : null}
                    </View>
                    <Text className="flex-1 font-ui text-[13px] leading-5 text-foreground">
                      Commit & push my notes now
                    </Text>
                  </Pressable>
                ) : null}

                {remoteError ? (
                  <Text className="mt-3 rounded-lg bg-destructive-soft px-3 py-2 font-ui text-[12.5px] leading-5 text-destructive">
                    {remoteError}
                  </Text>
                ) : null}

                <View className="mt-3 flex-row justify-end gap-2">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Cancel remote setup"
                    disabled={remoteBusy}
                    onPress={closeRemoteForm}
                    className="h-10 items-center justify-center rounded-lg px-4"
                    style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
                  >
                    <Text className="font-ui-medium text-[13px] text-muted-foreground">Cancel</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      remoteUrl ? "Save remote" : pushNow ? "Connect and push" : "Save remote"
                    }
                    disabled={remoteBusy}
                    onPress={() => void submitRemote()}
                    className={`h-10 flex-row items-center gap-1.5 rounded-lg bg-action px-4 ${
                      remoteBusy ? "opacity-50" : ""
                    }`}
                  >
                    {remoteBusy ? (
                      <ActivityIndicator size="small" color={theme["action-foreground"]} />
                    ) : (
                      <UploadIcon color={theme["action-foreground"]} size={15} />
                    )}
                    <Text className="font-ui-medium text-[13px] text-action-foreground">
                      {remoteBusy
                        ? "Working…"
                        : remoteUrl
                          ? "Save remote"
                          : pushNow
                            ? "Connect & push"
                            : "Save remote"}
                    </Text>
                  </Pressable>
                </View>

                <View className="mt-4">
                  <GitHelp mode="connect" label="How do I create a repo or token?" />
                </View>
              </View>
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
                    className={`h-10 items-center justify-center rounded-lg bg-action px-4 ${
                      busy || !branchName.trim() ? "opacity-40" : ""
                    }`}
                  >
                    <Text className="font-ui-medium text-[13px] text-action-foreground">Create</Text>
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
                        className={`size-1.5 rounded-full ${isCurrent ? "bg-action" : "bg-transparent"}`}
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
                className={`mt-1 h-12 flex-row items-center justify-center gap-2 rounded-lg bg-action ${
                  busy || repoState?.hasConflicts ? "opacity-40" : ""
                }`}
              >
                <UploadIcon color={theme["action-foreground"]} size={17} />
                <Text className="font-ui-semibold text-[15px] text-action-foreground">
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
              <View className="flex-row items-center justify-between px-4">
                <Text className={SECTION_LABEL}>Changed notes</Text>
                <Text className="font-ui text-[11px] text-muted-foreground">
                  tap to view diff
                </Text>
              </View>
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
                      accessibilityLabel={`View changes in ${change.path}`}
                      onPress={() => void openDiff(change.path, change.status)}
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
                      <Text
                        className={`font-code-medium text-[12px] ${STATUS_TEXT[change.status]}`}
                      >
                        {change.status}
                      </Text>
                      <AltArrowRightIcon color={theme["muted-foreground"]} size={14} />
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

            <View className="mx-4 mt-6">
              <GitHelp mode="connect" label="How syncing works & GitHub setup" />
            </View>
          </ScrollView>
        </View>
      )}
    </Modal>
  );
}
