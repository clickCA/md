import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";

import { ArrowLeftIcon } from "@solar-icons/react-native/linear/arrow-left";
import { CheckIcon } from "@solar-icons/react-native/linear/check";
import { FolderPlusIcon } from "@solar-icons/react-native/linear/folder-plus";
import { GitForkIcon } from "@solar-icons/react-native/linear/git-fork";
import { RefreshIcon } from "@solar-icons/react-native/linear/refresh";
import {
  friendlyGitHubError,
  listGitHubRepos,
  type GitHubRepo,
  type GitHubUser,
  type VaultOnboardingController,
} from "@md/core";

import { nativePathFor } from "../lib/vaultPaths";
import { useTheme } from "../theme/ThemeProvider";
import { DialogError, DialogLabel, DialogShell, DialogTitle } from "./DialogShell";
import { Button, FieldInput, IconButton, TokenHelpLink } from "./ui";

interface GitHubAccountDialogProps {
  visible: boolean;
  controller: VaultOnboardingController;
  onClose(): void;
  /** Called with the vault folder name once the repo is cloned or pushed. */
  onReady(vaultFolderName: string): void;
}

type Step = "signin" | "choose" | "repos";

/**
 * The new vault folder for every GitHub-created vault. `onReady` reports this
 * name so App.tsx remembers it on the next launch.
 */
const VAULT_FOLDER = "my-vault";

/**
 * Guided "Connect GitHub account" flow for people who don't use Git yet:
 * 1. Paste a personal access token created from the pre-filled GitHub page.
 * 2. Either create a private repository (md writes Welcome + dotfiles and
 *    pushes the first commit) or pick an existing repository to clone.
 *
 * A Google account is not a Git host, so the dialog and GitHelp both explain
 * that sync uses GitHub instead.
 */
export function GitHubAccountDialog({
  visible,
  controller,
  onClose,
  onReady,
}: GitHubAccountDialogProps) {
  const { theme } = useTheme();

  const [step, setStep] = useState<Step>("signin");
  const [token, setToken] = useState("");
  const [accountToken, setAccountToken] = useState("");
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [reposLoading, setReposLoading] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [repoName, setRepoName] = useState("md-notes");
  const [busy, setBusy] = useState<"connect" | "create" | "clone" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setStep("signin");
    setToken("");
    setAccountToken("");
    setUser(null);
    setRepos(null);
    setReposLoading(false);
    setSelectedRepo(null);
    setRepoName("md-notes");
    setBusy(null);
    setError(null);
  };

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const signInWithToken = async () => {
    if (!token.trim() || busy) return;
    setError(null);
    setBusy("connect");
    try {
      const nextUser = await controller.connectGitHubAccount(token);
      setUser(nextUser);
      setAccountToken(token.trim());
      setToken("");
      setStep("choose");
    } catch (err) {
      setError(friendlyGitHubError(err));
    } finally {
      setBusy(null);
    }
  };

  const loadRepos = async () => {
    if (!accountToken) return;
    setStep("repos");
    setError(null);
    setRepos(null);
    setSelectedRepo(null);
    setReposLoading(true);
    try {
      setRepos(await listGitHubRepos(accountToken));
    } catch (err) {
      setError(friendlyGitHubError(err));
      setRepos([]);
    } finally {
      setReposLoading(false);
    }
  };

  const createVault = async (kind: "create" | "clone", run: () => Promise<unknown>) => {
    setError(null);
    setBusy(kind);
    try {
      await run();
      reset();
      onReady(VAULT_FOLDER);
    } catch (err) {
      setError(friendlyGitHubError(err));
      setBusy(null);
    }
  };

  const createNewVault = async () => {
    if (!accountToken || !repoName.trim() || busy) return;
    await createVault("create", () =>
      controller.createGitHubVault(accountToken, repoName, nativePathFor(VAULT_FOLDER)),
    );
  };

  const cloneExisting = async () => {
    const repo = repos?.find((entry) => entry.fullName === selectedRepo);
    if (!repo || !accountToken || busy) return;
    await createVault("clone", () =>
      controller.cloneRepository(repo.cloneUrl, nativePathFor(VAULT_FOLDER), accountToken),
    );
  };

  return (
    <DialogShell open={visible} onClose={close}>
      {step === "signin" ? (
        <View>
          <DialogTitle>Connect GitHub</DialogTitle>
          <DialogError message={error} />
          <Text className="mb-3 font-ui text-[13px] leading-5 text-muted-foreground">
            Paste a GitHub access token once and md creates a private repository for your notes —
            or opens one you already have. No Git commands needed.
          </Text>

          <DialogLabel>GitHub access token</DialogLabel>
          <FieldInput label="GitHub access token" placeholder="ghp_… or github_pat_…"
            value={token} onChangeText={setToken} secureTextEntry />
          <TokenHelpLink label="Open GitHub to create a token"
            accessibilityLabel="Open GitHub to create a token" className="-mt-1 mb-3 h-8 flex-row items-center gap-1.5 self-start" />
          <Text className="mb-3 font-ui text-[11.5px] leading-4 text-muted-foreground">
            On GitHub tap “Generate new token (classic)”, keep the{" "}
            <Text className="font-code text-[11px]">repo</Text> scope ticked, copy the token and
            paste it here. It is stored only in this device’s secure keystore — never in your
            notes.
          </Text>

          <View className="flex-row gap-2">
            <Button label="Cancel" accessibilityLabel="Cancel GitHub connection" variant="ghost"
              pressed="accent" disabled={busy !== null} disabledOpacity="" onPress={close}
              className="h-11 flex-1 justify-center px-3" textClassName="font-ui-medium text-[14px]"
              toneClass="text-muted-foreground" />
            <Button label="Connect GitHub" busy={busy === "connect"} busyLabel="Checking…"
              disabled={busy !== null || !token.trim()} onPress={() => void signInWithToken()}
              className="h-11 flex-1 justify-center gap-2 px-3" textClassName="font-ui-medium text-[14px]" />
          </View>

          <Text className="mt-4 font-ui text-[11px] leading-4 text-muted-foreground">
            Git sync needs a Git host such as GitHub — a Google account can’t store Git
            repositories. GitHub accounts are free.
          </Text>
        </View>
      ) : step === "choose" && user ? (
        <View>
          <View className="mb-4 flex-row items-center justify-between gap-2">
            <Text
              className="min-w-0 flex-1 font-ui-semibold text-[17px] text-heading"
              numberOfLines={1}
            >
              Connected as @{user.login}
            </Text>
            <Button label="Change account" accessibilityLabel="Use a different account"
              variant="ghost" pressed="accent" disabled={busy !== null} disabledOpacity="" onPress={reset}
              className="h-8 justify-center px-2" textClassName="font-ui-medium text-[12px]"
              toneClass="text-primary" />
          </View>
          <DialogError message={error} />
          <Text className="mb-3 font-ui text-[13px] leading-5 text-muted-foreground">
            Your GitHub account is connected and the token is saved on this device. What would
            you like to do?
          </Text>

          <View className="rounded-xl border border-border bg-card p-3.5">
            <Text className="font-ui-semibold text-[13px] text-heading">
              Create a new private repository
            </Text>
            <Text className="mt-1 font-ui text-[12px] leading-4 text-muted-foreground">
              md creates a private repository on @{user.login}, adds a Welcome note and pushes
              it — all in one step.
            </Text>
            <View className="mt-3">
              <DialogLabel>repository name</DialogLabel>
            </View>
            <FieldInput label="New repository name" placeholder="md-notes" value={repoName}
              onChangeText={setRepoName}
              className="h-10 w-full rounded-lg border border-input bg-background px-3 py-2 font-code text-[14px] text-foreground" />
            <Button label="Create repository & start writing"
              accessibilityLabel="Create repository and start writing"
              icon={<FolderPlusIcon color={theme["action-foreground"]} size={16} />}
              busy={busy === "create"} busyLabel="Creating repository…"
              disabled={busy !== null || !repoName.trim()} onPress={() => void createNewVault()}
              className="mt-3 h-10 justify-center gap-2 px-3" textClassName="font-ui-medium text-[13px]" />
          </View>

          <View className="mt-3 rounded-xl border border-border bg-card p-3.5">
            <Text className="font-ui-semibold text-[13px] text-heading">
              Use an existing repository
            </Text>
            <Text className="mt-1 font-ui text-[12px] leading-4 text-muted-foreground">
              Clone one of your GitHub repositories into md as a vault.
            </Text>
            <Button label="Choose a repository…" accessibilityLabel="Choose an existing repository"
              variant="outline" pressed="accent" icon={<GitForkIcon color={theme.foreground} size={15} />}
              disabled={busy !== null} disabledOpacity="" onPress={() => void loadRepos()}
              className="mt-3 h-10 justify-center gap-2 px-3" textClassName="font-ui-medium text-[13px]" />
          </View>

          <Button label="Not now" variant="ghost" disabled={busy !== null} disabledOpacity="" onPress={close}
            className="mt-2 h-10 justify-center" textClassName="font-ui-medium text-[13px]"
            toneClass="text-muted-foreground" />
        </View>
      ) : step === "repos" ? (
        <View>
          <View className="mb-1 flex-row items-center justify-between">
            <Button label="Back" accessibilityLabel="Back to GitHub options" variant="ghost"
              icon={<ArrowLeftIcon color={theme.foreground} size={17} />}
              onPress={() => {
                if (busy) return;
                setStep("choose");
                setError(null);
              }}
              className="h-9 justify-start gap-1 pr-2" textClassName="font-ui-medium text-[13px]" />
            <IconButton label="Refresh repositories" disabled={reposLoading || busy !== null}
              onPress={() => void loadRepos()} pressedBg="none"
              className="h-9 w-9 items-center justify-center rounded-lg">
              <RefreshIcon color={theme.foreground} size={17} />
            </IconButton>
          </View>
          <DialogTitle>Choose a repository</DialogTitle>
          <DialogError message={error} />

          {reposLoading ? (
            <View className="items-center gap-2 py-6">
              <ActivityIndicator size="small" color={theme.primary} />
              <Text className="font-ui text-[12px] text-muted-foreground">
                Loading repositories from GitHub…
              </Text>
            </View>
          ) : repos && repos.length === 0 ? (
            <Text className="py-2 font-ui text-[13px] leading-5 text-muted-foreground">
              No repositories with push access were found on @{user?.login}. Go back and create
              a new private repository instead.
            </Text>
          ) : (
            <ScrollView
              style={{ maxHeight: 270 }}
              className="rounded-xl border border-border bg-card"
              keyboardShouldPersistTaps="handled"
            >
              {(repos ?? []).map((repo) => {
                const selected = selectedRepo === repo.fullName;
                return (
                  <Pressable key={repo.fullName} accessibilityRole="radio"
                    accessibilityLabel={`${repo.fullName}${repo.private ? " private" : " public"}`}
                    accessibilityState={{ selected, checked: selected }}
                    onPress={() => setSelectedRepo(repo.fullName)}
                    className={`flex-row items-center gap-2.5 border-b border-border px-3 py-2.5 ${
                      selected ? "bg-primary-soft" : ""
                    }`}>
                    <View
                      className={`h-5 w-5 items-center justify-center rounded-full border ${
                        selected ? "border-primary bg-primary" : "border-input"
                      }`}
                    >
                      {selected ? <CheckIcon color={theme["primary-foreground"]} size={13} /> : null}
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text className="font-ui-medium text-[13px] text-foreground" numberOfLines={1}>
                        {repo.name}
                      </Text>
                      <Text className="font-code text-[11px] text-muted-foreground" numberOfLines={1}>
                        {repo.owner} · {repo.private ? "Private" : "Public"}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          <View className="mt-4 flex-row justify-end gap-2">
            <Button label="Cancel" accessibilityLabel="Cancel repository choice" variant="ghost"
              pressed="accent" disabled={busy !== null} disabledOpacity="" onPress={close}
              className="h-10 justify-center px-3.5" textClassName="font-ui-medium text-[13px]"
              toneClass="text-muted-foreground" />
            <Button label="Clone & open vault" accessibilityLabel="Clone selected repository"
              icon={<GitForkIcon color={theme["action-foreground"]} size={15} />}
              busy={busy === "clone"} busyLabel="Cloning…"
              disabled={!selectedRepo || busy !== null || reposLoading} onPress={() => void cloneExisting()}
              className="h-10 gap-2 px-4" textClassName="font-ui-medium text-[13px]" />
          </View>
        </View>
      ) : null}
    </DialogShell>
  );
}
