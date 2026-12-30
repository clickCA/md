import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, Text, View } from "react-native";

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
import { UploadIcon } from "@solar-icons/react-native/linear/upload";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  createGitHubRepo,
  friendlyGitError,
  friendlyGitHubError,
  GitHubApiError,
  redactRemoteUrl,
  sanitizeRepoName,
  validateRemoteUrl,
  type ChangeStatus,
  type RepoState,
} from "@md/core";

import { useTheme } from "../theme/ThemeProvider";
import { DiffViewer, type GitDiffData } from "./DiffViewer";
import { GitHelp } from "./GitHelp";
import { Button, FieldInput, IconButton, panelInputClass, TokenHelpLink } from "./ui";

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
    setDiffData(null);
    setDiffLoading(false);
    setDiffError(null);
    setRemoteOpen(false);
    setRemoteUrlInput("");
    setRemoteToken("");
    setPushNow(true);
    setRemoteError(null);
    setRemoteBusy(false);
    setNewRepoName("md-notes");
    setCreatingRepo(false);
    setCreatedRepo(null);
    setCreating(false);
    setBranchName("");
    setCommitMsg("");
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
    setRemoteUrlInput(redactRemoteUrl(remoteUrl));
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
        repoUrl = validateRemoteUrl(repo.cloneUrl, { token: rawToken });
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
    const rawUrl = remoteUrlInput.trim();
    if (!rawUrl) {
      setRemoteError("Enter the repository HTTPS URL first.");
      return;
    }
    const rawToken = remoteToken.trim();
    let url: string;
    try {
      url = validateRemoteUrl(rawUrl, { token: rawToken });
    } catch (err) {
      setRemoteError(err instanceof Error ? err.message : String(err));
      return;
    }
    setRemoteError(null);
    setRemoteBusy(true);
    try {
      await onConnectRemote(url, rawToken, pushNow && !remoteUrl);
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
        <DiffViewer path={view.path} status={view.status} data={diffData} loading={diffLoading}
          error={diffError} onBack={backToList} onOpenNote={() => onOpenNote(view.path)}
          onRetry={() => void openDiff(view.path, view.status)} />
      ) : (
        <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
          <View className="h-12 flex-row items-center border-b border-border pl-1 pr-2">
            <Button label="Back" variant="ghost" pressed="accent" pill onPress={onClose}
              icon={<ArrowLeftIcon color={theme.foreground} size={20} />}
              className="h-11 gap-0.5 pr-3" textClassName="font-ui text-[15px]" />
            <Text className="flex-1 font-ui-semibold text-[17px] text-heading" numberOfLines={1}>
              Source control
            </Text>
            <IconButton label="Refresh git state" disabled={busy} onPress={onRefresh}
              className={`h-11 w-11 items-center justify-center rounded-full ${busy ? "opacity-40" : ""}`}
            >
              {busy ? (
                <ActivityIndicator size="small" color={theme["muted-foreground"]} />
              ) : (
                <RefreshIcon color={theme.foreground} size={20} />
              )}
            </IconButton>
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
              <Text className="mt-1.5 font-code text-[12px] text-muted-foreground" numberOfLines={2}>
                {remoteUrl
                  ? redactRemoteUrl(remoteUrl)
                  : "No remote yet. Connect a GitHub repository to sync across devices."}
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
                  <Button label="Connect GitHub remote" onPress={openRemoteForm} pressed="dim"
                    icon={<LinkCircleIcon color={theme["action-foreground"]} size={16} />}
                    className="h-10 flex-1 justify-center gap-2 px-3" textClassName="font-ui-medium text-[13px]" />
                ) : (
                  <Button label="Change remote" accessibilityLabel="Change remote URL" variant="outline"
                    pressed="accent" icon={<LinkCircleIcon color={theme.foreground} size={14} />}
                    onPress={openRemoteForm} className="h-9 gap-1.5 px-3" textClassName="font-ui-medium text-[12px]" />
                )}
              </View>
            </View>

            {error ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Dismiss error" onPress={onDismissError}
                className="mx-4 mt-3 rounded-xl bg-destructive-soft px-3 py-2.5">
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

                <Text className="mb-1 mt-3 font-ui-medium text-[12px] text-muted-foreground">repository HTTPS URL</Text>
                <FieldInput label="Remote URL" value={remoteUrlInput} onChangeText={setRemoteUrlInput}
                  placeholder="https://github.com/you/notes.git" keyboardType="url"
                  className={panelInputClass} style={{ includeFontPadding: false }} />

                <Text className="mb-1 mt-3 font-ui-medium text-[12px] text-muted-foreground">
                  access token {remoteUrl ? "(leave blank to keep the saved token)" : "(needed to push, and for private repos)"}
                </Text>
                <FieldInput label="GitHub access token" value={remoteToken} onChangeText={setRemoteToken}
                  placeholder="ghp_… or github_pat_…" secureTextEntry
                  className={panelInputClass} style={{ includeFontPadding: false }} />

                <TokenHelpLink className="mb-1 mt-2 h-8 flex-row items-center gap-1.5 self-start" />

                {!remoteUrl ? (
                  <View className="mt-1 rounded-lg border border-border bg-background p-3">
                    <Text className="font-ui-medium text-[12px] text-foreground">No repository on GitHub yet?</Text>
                    <Text className="mt-0.5 font-ui text-[11.5px] leading-4 text-muted-foreground">
                      Paste a token above and md creates a private repository on your account, then
                      pushes this vault to it.
                    </Text>
                    <View className="mt-2 flex-row items-center gap-2">
                      <FieldInput label="New repository name" value={newRepoName} onChangeText={setNewRepoName}
                        placeholder="md-notes" editable={!remoteBusy}
                        className="h-9 flex-1 rounded-lg border border-input bg-card px-2.5 py-0 font-code text-[13px] text-foreground"
                        style={{ includeFontPadding: false }} />
                      <Button label="Create & push" accessibilityLabel="Create private repository and push"
                        icon={<FolderPlusIcon color={theme["action-foreground"]} size={14} />} busy={creatingRepo}
                        busyLabel="Working…" disabled={remoteBusy || !newRepoName.trim()} disabledOpacity="opacity-50"
                        onPress={() => void createRepoAndPush()} className="h-9 gap-1.5 px-3"
                        textClassName="font-ui-medium text-[12px]" />
                    </View>
                    {createdRepo ? (
                      <Text className="mt-2 font-ui text-[11.5px] leading-4 text-added">Created {createdRepo} on GitHub.</Text>
                    ) : null}
                  </View>
                ) : null}

                {!remoteUrl ? (
                  <Pressable accessibilityRole="checkbox" accessibilityLabel="Commit and push my notes now"
                    accessibilityState={{ checked: pushNow }} onPress={() => setPushNow((value) => !value)}
                    className="mt-3 flex-row items-center gap-2.5 py-1">
                    <View
                      className={`h-5 w-5 items-center justify-center rounded ${
                        pushNow ? "bg-action" : "border border-input bg-background"
                      }`}
                    >
                      {pushNow ? <CheckIcon color={theme["action-foreground"]} size={14} /> : null}
                    </View>
                    <Text className="flex-1 font-ui text-[13px] leading-5 text-foreground">Commit & push my notes now</Text>
                  </Pressable>
                ) : null}

                {remoteError ? (
                  <Text className="mt-3 rounded-lg bg-destructive-soft px-3 py-2 font-ui text-[12.5px] leading-5 text-destructive">
                    {remoteError}
                  </Text>
                ) : null}

                <View className="mt-3 flex-row justify-end gap-2">
                  <Button label="Cancel" accessibilityLabel="Cancel remote setup" variant="ghost"
                    pressed="accent" disabled={remoteBusy} disabledOpacity="" onPress={closeRemoteForm}
                    className="h-10 justify-center px-4" textClassName="font-ui-medium text-[13px]"
                    toneClass="text-muted-foreground" />
                  <Button label={remoteUrl || !pushNow ? "Save remote" : "Connect & push"}
                    accessibilityLabel={remoteUrl ? "Save remote" : pushNow ? "Connect and push" : "Save remote"}
                    icon={<UploadIcon color={theme["action-foreground"]} size={15} />} busy={remoteBusy}
                    busyLabel="Working…" disabled={remoteBusy} disabledOpacity="opacity-50"
                    onPress={() => void submitRemote()} className="h-10 gap-1.5 px-4"
                    textClassName="font-ui-medium text-[13px]" />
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
                <IconButton label={creating ? "Cancel new branch" : "New branch"}
                  disabled={busy} onPress={() => setCreating((value) => !value)}
                  className="h-9 w-9 items-center justify-center rounded-full">
                  {creating ? (
                    <CloseIcon color={theme["muted-foreground"]} size={18} />
                  ) : (
                    <AddIcon color={theme["muted-foreground"]} size={18} />
                  )}
                </IconButton>
              </View>

              {creating ? (
                <View className="mt-1 flex-row items-center gap-2 px-4">
                  <FieldInput label="New branch name" value={branchName} onChangeText={setBranchName}
                    onSubmitEditing={submitBranch} placeholder="new-branch-name"
                    className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-0 font-code text-[13px] text-foreground"
                    style={{ includeFontPadding: false }} />
                  <Button label="Create" accessibilityLabel="Create branch"
                    disabled={busy || !branchName.trim()} onPress={submitBranch}
                    className="h-10 justify-center px-4" textClassName="font-ui-medium text-[13px]" />
                </View>
              ) : null}

              <View className="mt-1 px-2">
                {branches.map((name) => {
                  const isCurrent = name === branch;
                  return (
                    <Pressable key={name} accessibilityRole="button" disabled={busy || isCurrent}
                      accessibilityLabel={isCurrent ? `Current branch ${name}` : `Switch to branch ${name}`}
                      accessibilityState={{ disabled: busy || isCurrent, selected: isCurrent }}
                      onPress={() => requestSwitch(name)}
                      className="h-10 flex-row items-center gap-2.5 rounded-lg px-2.5"
                      style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}>
                      <View className={`size-1.5 rounded-full ${isCurrent ? "bg-action" : "bg-transparent"}`} />
                      <Text
                        className={`flex-1 font-code text-[13px] ${
                          isCurrent ? "font-code-medium text-foreground" : "text-muted-foreground"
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
              <Button label="Fetch" variant="card" pressed="accent" disabled={busy} onPress={onFetch}
                icon={<RefreshIcon color={theme.foreground} size={16} />}
                className="h-11 flex-1 justify-center gap-2" textClassName="font-ui-medium text-[14px]" />
              <Button label={`Pull (${repoState?.behind ?? 0})`} variant="card" pressed="accent"
                disabled={busy} onPress={onPull} icon={<DownloadIcon color={theme.foreground} size={16} />}
                className="h-11 flex-1 justify-center gap-2" textClassName="font-ui-medium text-[14px]" />
            </View>

            {/* Commit & push */}
            <View className="mx-4 mt-6 gap-2">
              <Text className={SECTION_LABEL}>Commit</Text>
              <FieldInput label="Commit message" value={commitMsg} onChangeText={setCommitMsg}
                placeholder="Note update summary..." autoCapitalize="sentences" autoCorrect
                className={panelInputClass} style={{ includeFontPadding: false }} />
              <Button label={`Commit & Push (${changes.length})`}
                accessibilityLabel={`Commit and push ${changes.length} changes`}
                icon={<UploadIcon color={theme["action-foreground"]} size={17} />}
                disabled={busy || repoState?.hasConflicts}
                onPress={() => onCommitPush(commitMsg.trim() || "Mobile note update")}
                className="mt-1 h-12 justify-center gap-2" textClassName="font-ui-semibold text-[15px]" />
              {repoState?.hasConflicts ? (
                <Text className="font-ui text-[12px] text-modified">Resolve conflicted notes before pushing.</Text>
              ) : null}
            </View>

            {/* Changed notes */}
            <View className="mt-6">
              <View className="flex-row items-center justify-between px-4">
                <Text className={SECTION_LABEL}>Changed notes</Text>
                <Text className="font-ui text-[11px] text-muted-foreground">tap to view diff</Text>
              </View>
              <View className="mx-4 mt-2 overflow-hidden rounded-xl border border-border bg-card">
                {changes.length === 0 ? (
                  <Text className="py-5 text-center font-ui text-[13px] text-muted-foreground">Working tree clean</Text>
                ) : (
                  changes.map((change, index) => (
                    <Pressable key={change.path} accessibilityRole="button"
                      accessibilityLabel={`View changes in ${change.path}`}
                      onPress={() => void openDiff(change.path, change.status)}
                      className={`flex-row items-center justify-between gap-3 px-3 py-2.5 ${
                        index > 0 ? "border-t border-border" : ""
                      }`}
                      style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}>
                      <Text className="min-w-0 flex-1 font-code text-[12px] text-foreground" numberOfLines={1}>
                        {change.path}
                      </Text>
                      <Text className={`font-code-medium text-[12px] ${STATUS_TEXT[change.status]}`}>
                        {change.status}
                      </Text>
                      <AltArrowRightIcon color={theme["muted-foreground"]} size={14} />
                    </Pressable>
                  ))
                )}
              </View>
            </View>

            {repoState?.hasConflicts ? (
              <Button label="Abort rebase / merge" accessibilityLabel="Abort rebase or merge"
                variant="ghost" disabled={busy} disabledOpacity="" onPress={onAbort}
                className="mx-4 mt-4 h-11 justify-center border border-destructive-line bg-destructive-soft"
                textClassName="font-ui-medium text-[13px]" toneClass="text-destructive" />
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
