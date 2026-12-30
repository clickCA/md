import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { Directory, Paths } from "expo-file-system";
import { ArrowLeftIcon } from "@solar-icons/react-native/linear/arrow-left";
import { CheckIcon } from "@solar-icons/react-native/linear/check";
import { CloseIcon } from "@solar-icons/react-native/linear/close";
import { CopyIcon } from "@solar-icons/react-native/linear/copy";
import { FolderPlusIcon } from "@solar-icons/react-native/linear/folder-plus";
import { GitForkIcon } from "@solar-icons/react-native/linear/git-fork";
import { RefreshIcon } from "@solar-icons/react-native/linear/refresh";
import { SquareTopUpIcon } from "@solar-icons/react-native/linear/square-top-up";
import {
  friendlyGitHubError,
  GITHUB_URLS,
  isGithubOAuthConfigured,
  listGitHubRepos,
  type DeviceCodeResponse,
  type GitHubRepo,
  type GitHubUser,
  type VaultOnboardingController,
} from "@md/core";

import { useTheme } from "../theme/ThemeProvider";
import {
  dialogInputClass,
  DialogError,
  DialogLabel,
  DialogShell,
  DialogTitle,
} from "./DialogShell";

interface GitHubAccountDialogProps {
  visible: boolean;
  controller: VaultOnboardingController;
  githubClientId: string;
  onClose(): void;
  /** Called with the vault folder name once the repo is cloned or pushed. */
  onReady(vaultFolderName: string): void;
}

type Step = "signin" | "device" | "choose" | "repos";

/**
 * The new vault folder for every GitHub-created vault. App.tsx reopens
 * `my-vault` on the next launch, so keeping the folder name fixed makes
 * GitHub vaults reopen automatically without asking the user about folders.
 */
const VAULT_FOLDER = "my-vault";

const nativePathFor = (folder: string): string =>
  new Directory(Paths.document, folder).uri.replace(/^file:\/\//, "");

/**
 * Guided "Connect GitHub account" flow for people who don't use Git yet:
 * 1. Sign in — GitHub device flow when an OAuth client id is configured, or
 *    paste a personal access token created from the pre-filled GitHub page.
 * 2. Either create a private repository (md writes Welcome + dotfiles and
 *    pushes the first commit) or pick an existing repository to clone.
 *
 * A Google account is not a Git host, so the dialog and GitHelp both explain
 * that sync uses GitHub instead.
 */
export function GitHubAccountDialog({
  visible,
  controller,
  githubClientId,
  onClose,
  onReady,
}: GitHubAccountDialogProps) {
  const { theme } = useTheme();
  const oauthEnabled = isGithubOAuthConfigured(githubClientId);

  const [step, setStep] = useState<Step>("signin");
  const [token, setToken] = useState("");
  const [accountToken, setAccountToken] = useState("");
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [deviceCode, setDeviceCode] = useState<DeviceCodeResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [reposLoading, setReposLoading] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [repoName, setRepoName] = useState("md-notes");
  const [busy, setBusy] = useState<"connect" | "create" | "clone" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollAbort = useRef<AbortController | null>(null);

  useEffect(() => () => pollAbort.current?.abort(), []);

  const reset = () => {
    pollAbort.current?.abort();
    pollAbort.current = null;
    setStep("signin");
    setToken("");
    setAccountToken("");
    setUser(null);
    setDeviceCode(null);
    setCopied(false);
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

  const signInWithDevice = async () => {
    if (busy) return;
    setError(null);
    setBusy("connect");
    try {
      const codeRes = await controller.requestDeviceCode();
      setDeviceCode(codeRes);
      setStep("device");
      setBusy(null);

      const abort = new AbortController();
      pollAbort.current = abort;
      const result = await controller.waitForGitHubAccount(
        codeRes.device_code,
        codeRes.interval,
        { signal: abort.signal },
      );
      pollAbort.current = null;
      if (abort.signal.aborted) return;
      setUser(result.user);
      setAccountToken(result.token);
      setDeviceCode(null);
      setStep("choose");
    } catch (err) {
      pollAbort.current = null;
      setBusy(null);
      setDeviceCode(null);
      if (err instanceof Error && err.name === "AbortError") return;
      setStep("signin");
      setError(friendlyGitHubError(err));
    }
  };

  const copyCode = async () => {
    if (!deviceCode) return;
    await Clipboard.setStringAsync(deviceCode.user_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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

  const createNewVault = async () => {
    if (!accountToken || !repoName.trim() || busy) return;
    setError(null);
    setBusy("create");
    try {
      await controller.createGitHubVault(
        accountToken,
        repoName,
        nativePathFor(VAULT_FOLDER),
      );
      reset();
      onReady(VAULT_FOLDER);
    } catch (err) {
      setError(friendlyGitHubError(err));
      setBusy(null);
    }
  };

  const cloneExisting = async () => {
    const repo = repos?.find((entry) => entry.fullName === selectedRepo);
    if (!repo || !accountToken || busy) return;
    setError(null);
    setBusy("clone");
    try {
      await controller.cloneRepository(repo.cloneUrl, nativePathFor(VAULT_FOLDER), accountToken);
      reset();
      onReady(VAULT_FOLDER);
    } catch (err) {
      setError(friendlyGitHubError(err));
      setBusy(null);
    }
  };

  const openTokenPage = () => {
    void Linking.openURL(GITHUB_URLS.newToken).catch(() => undefined);
  };

  return (
    <DialogShell
      open={visible}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {step === "signin" ? (
        <View>
          <DialogTitle>Connect GitHub</DialogTitle>
          <DialogError message={error} />
          <Text className="mb-3 font-ui text-[13px] leading-5 text-muted-foreground">
            Sign in once and md creates a private repository for your notes — or opens one you
            already have. No Git commands needed.
          </Text>

          {oauthEnabled ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Continue with GitHub"
                disabled={busy !== null}
                onPress={() => void signInWithDevice()}
                className={`h-11 flex-row items-center justify-center gap-2 rounded-lg bg-action ${busy ? "opacity-50" : ""}`}
              >
                {busy === "connect" ? (
                  <ActivityIndicator size="small" color={theme["action-foreground"]} />
                ) : (
                  <GitForkIcon color={theme["action-foreground"]} size={17} />
                )}
                <Text className="font-ui-medium text-[14px] text-action-foreground">
                  Continue with GitHub
                </Text>
              </Pressable>
              <View className="my-4 flex-row items-center gap-3">
                <View className="h-px flex-1 bg-border" />
                <Text className="font-ui text-[11px] uppercase tracking-wider text-muted-foreground">
                  or use a token
                </Text>
                <View className="h-px flex-1 bg-border" />
              </View>
            </>
          ) : null}

          <DialogLabel>GitHub access token</DialogLabel>
          <TextInput
            value={token}
            onChangeText={setToken}
            placeholder="ghp_… or github_pat_…"
            placeholderTextColor={theme["muted-foreground"]}
            accessibilityLabel="GitHub access token"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            className={dialogInputClass}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open GitHub to create a token"
            onPress={openTokenPage}
            className="-mt-1 mb-3 h-8 flex-row items-center gap-1.5 self-start"
          >
            <Text
              className="font-ui-medium text-[12px] text-primary"
              style={{ textDecorationLine: "underline" }}
            >
              Open GitHub to create a token
            </Text>
            <SquareTopUpIcon color={theme.primary} size={13} />
          </Pressable>
          <Text className="mb-3 font-ui text-[11.5px] leading-4 text-muted-foreground">
            On GitHub tap “Generate new token (classic)”, keep the{" "}
            <Text className="font-code text-[11px]">repo</Text> scope ticked, copy the token and
            paste it here. It is stored only in this device’s secure keystore — never in your
            notes.
          </Text>

          <View className="flex-row gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel GitHub connection"
              disabled={busy !== null}
              onPress={close}
              className="h-11 flex-1 items-center justify-center rounded-lg px-3"
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              <Text className="font-ui-medium text-[14px] text-muted-foreground">Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Connect GitHub"
              disabled={busy !== null || !token.trim()}
              onPress={() => void signInWithToken()}
              className={`h-11 flex-1 flex-row items-center justify-center gap-2 rounded-lg bg-action px-3 ${
                busy !== null || !token.trim() ? "opacity-40" : ""
              }`}
            >
              {busy === "connect" ? (
                <ActivityIndicator size="small" color={theme["action-foreground"]} />
              ) : null}
              <Text className="font-ui-medium text-[14px] text-action-foreground">
                {busy === "connect" ? "Checking…" : "Connect GitHub"}
              </Text>
            </Pressable>
          </View>

          <Text className="mt-4 font-ui text-[11px] leading-4 text-muted-foreground">
            Git sync needs a Git host such as GitHub — a Google account can’t store Git
            repositories. GitHub accounts are free.
          </Text>
        </View>
      ) : step === "device" && deviceCode ? (
        <View>
          <View className="mb-4 flex-row items-center justify-between">
            <Text className="font-ui-semibold text-[17px] text-heading">Connect GitHub</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel GitHub sign-in"
              onPress={close}
              className="h-8 w-8 items-center justify-center rounded-full"
            >
              <CloseIcon color={theme["muted-foreground"]} size={18} />
            </Pressable>
          </View>
          <View className="gap-3">
            <Text className="text-center font-ui text-[13px] leading-5 text-muted-foreground">
              Copy this one-time code and enter it on GitHub to authorize this device:
            </Text>
            <View className="flex-row items-center justify-center gap-3 rounded-lg border border-border bg-muted px-4 py-3">
              <Text
                accessibilityLabel={`Device code ${deviceCode.user_code}`}
                className="font-code-bold text-[22px] tracking-widest text-foreground"
              >
                {deviceCode.user_code}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Copy code"
                onPress={() => void copyCode()}
                className="h-9 w-9 items-center justify-center rounded-lg border border-border bg-background"
              >
                {copied ? (
                  <CheckIcon color={theme.added} size={16} />
                ) : (
                  <CopyIcon color={theme["muted-foreground"]} size={16} />
                )}
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open GitHub verification"
              onPress={() => void WebBrowser.openBrowserAsync(deviceCode.verification_uri)}
              className="h-11 flex-row items-center justify-center gap-1.5 rounded-lg bg-action"
            >
              <Text className="font-ui-medium text-[14px] text-action-foreground">
                Open GitHub verification
              </Text>
              <SquareTopUpIcon color={theme["action-foreground"]} size={15} />
            </Pressable>
            <View className="flex-row items-center justify-center gap-2">
              <ActivityIndicator size="small" color={theme["muted-foreground"]} />
              <Text className="font-ui text-[12px] text-muted-foreground">
                Waiting for approval…
              </Text>
            </View>
          </View>
        </View>
      ) : step === "choose" && user ? (
        <View>
          <View className="mb-4 flex-row items-center justify-between gap-2">
            <Text className="min-w-0 flex-1 font-ui-semibold text-[17px] text-heading" numberOfLines={1}>
              Connected as @{user.login}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Use a different account"
              disabled={busy !== null}
              onPress={reset}
              className="h-8 items-center justify-center rounded-lg px-2"
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              <Text className="font-ui-medium text-[12px] text-primary">Change account</Text>
            </Pressable>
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
            <TextInput
              value={repoName}
              onChangeText={setRepoName}
              accessibilityLabel="New repository name"
              placeholder="md-notes"
              placeholderTextColor={theme["muted-foreground"]}
              autoCapitalize="none"
              autoCorrect={false}
              className="h-10 w-full rounded-lg border border-input bg-background px-3 py-2 font-code text-[14px] text-foreground"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create repository and start writing"
              disabled={busy !== null || !repoName.trim()}
              onPress={() => void createNewVault()}
              className={`mt-3 h-10 flex-row items-center justify-center gap-2 rounded-lg bg-action px-3 ${
                busy !== null || !repoName.trim() ? "opacity-40" : ""
              }`}
            >
              {busy === "create" ? (
                <ActivityIndicator size="small" color={theme["action-foreground"]} />
              ) : (
                <FolderPlusIcon color={theme["action-foreground"]} size={16} />
              )}
              <Text className="font-ui-medium text-[13px] text-action-foreground">
                {busy === "create" ? "Creating repository…" : "Create repository & start writing"}
              </Text>
            </Pressable>
          </View>

          <View className="mt-3 rounded-xl border border-border bg-card p-3.5">
            <Text className="font-ui-semibold text-[13px] text-heading">
              Use an existing repository
            </Text>
            <Text className="mt-1 font-ui text-[12px] leading-4 text-muted-foreground">
              Clone one of your GitHub repositories into md as a vault.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose an existing repository"
              disabled={busy !== null}
              onPress={() => void loadRepos()}
              className="mt-3 h-10 flex-row items-center justify-center gap-2 rounded-lg border border-border bg-background px-3"
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              <GitForkIcon color={theme.foreground} size={15} />
              <Text className="font-ui-medium text-[13px] text-foreground">
                Choose a repository…
              </Text>
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Not now"
            disabled={busy !== null}
            onPress={close}
            className="mt-2 h-10 items-center justify-center"
          >
            <Text className="font-ui-medium text-[13px] text-muted-foreground">Not now</Text>
          </Pressable>
        </View>
      ) : step === "repos" ? (
        <View>
          <View className="mb-1 flex-row items-center justify-between">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to GitHub options"
              onPress={() => {
                if (busy) return;
                setStep("choose");
                setError(null);
              }}
              className="h-9 flex-row items-center gap-1 rounded-lg pr-2"
            >
              <ArrowLeftIcon color={theme.foreground} size={17} />
              <Text className="font-ui-medium text-[13px] text-foreground">Back</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh repositories"
              disabled={reposLoading || busy !== null}
              onPress={() => void loadRepos()}
              className="h-9 w-9 items-center justify-center rounded-lg"
            >
              <RefreshIcon color={theme.foreground} size={17} />
            </Pressable>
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
                  <Pressable
                    key={repo.fullName}
                    accessibilityRole="radio"
                    accessibilityLabel={`${repo.fullName}${repo.private ? " private" : " public"}`}
                    accessibilityState={{ selected, checked: selected }}
                    onPress={() => setSelectedRepo(repo.fullName)}
                    className={`flex-row items-center gap-2.5 border-b border-border px-3 py-2.5 ${
                      selected ? "bg-primary-soft" : ""
                    }`}
                  >
                    <View
                      className={`h-5 w-5 items-center justify-center rounded-full border ${
                        selected ? "border-primary bg-primary" : "border-input"
                      }`}
                    >
                      {selected ? (
                        <CheckIcon color={theme["primary-foreground"]} size={13} />
                      ) : null}
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text
                        className="font-ui-medium text-[13px] text-foreground"
                        numberOfLines={1}
                      >
                        {repo.name}
                      </Text>
                      <Text
                        className="font-code text-[11px] text-muted-foreground"
                        numberOfLines={1}
                      >
                        {repo.owner} · {repo.private ? "Private" : "Public"}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          <View className="mt-4 flex-row justify-end gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel repository choice"
              disabled={busy !== null}
              onPress={close}
              className="h-10 items-center justify-center rounded-lg px-3.5"
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              <Text className="font-ui-medium text-[13px] text-muted-foreground">Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clone selected repository"
              disabled={!selectedRepo || busy !== null || reposLoading}
              onPress={() => void cloneExisting()}
              className={`h-10 flex-row items-center gap-2 rounded-lg bg-action px-4 ${
                !selectedRepo || busy !== null || reposLoading ? "opacity-40" : ""
              }`}
            >
              {busy === "clone" ? (
                <ActivityIndicator size="small" color={theme["action-foreground"]} />
              ) : (
                <GitForkIcon color={theme["action-foreground"]} size={15} />
              )}
              <Text className="font-ui-medium text-[13px] text-action-foreground">
                {busy === "clone" ? "Cloning…" : "Clone & open vault"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </DialogShell>
  );
}
