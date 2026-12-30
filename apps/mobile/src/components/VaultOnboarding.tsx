import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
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
import { CheckIcon } from "@solar-icons/react-native/linear/check";
import { CloseIcon } from "@solar-icons/react-native/linear/close";
import { CopyIcon } from "@solar-icons/react-native/linear/copy";
import { FolderPlusIcon } from "@solar-icons/react-native/linear/folder-plus";
import { GitForkIcon } from "@solar-icons/react-native/linear/git-fork";
import { SquareTopUpIcon } from "@solar-icons/react-native/linear/square-top-up";
import { UserCircleIcon } from "@solar-icons/react-native/linear/user-circle";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  friendlyGitError,
  GITHUB_URLS,
  isGithubOAuthConfigured,
  type DeviceCodeResponse,
  type VaultOnboardingController,
} from "@md/core";

import { useTheme } from "../theme/ThemeProvider";
import {
  DialogActions,
  dialogInputClass,
  DialogError,
  DialogLabel,
  DialogShell,
  DialogTitle,
} from "./DialogShell";
import { GitHubAccountDialog } from "./GitHubAccountDialog";
import { GitHelp } from "./GitHelp";

interface MobileVaultOnboardingProps {
  controller: VaultOnboardingController;
  githubClientId: string;
  /** Called with the vault folder name once it exists on disk. */
  onReady(vaultFolderName: string): void;
}

const sanitizeFolder = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-") || "my-vault";

const nameFromUrl = (url: string): string =>
  (url.trim().replace(/\/+$/, "").split("/").pop() ?? "").replace(/\.git$/i, "");

const nativePathFor = (folder: string): string =>
  new Directory(Paths.document, folder).uri.replace(/^file:\/\//, "");

const URL_PATTERN = /^(https?:\/\/|ssh:\/\/|git@|git:\/\/|file:\/\/)/i;

export function MobileVaultOnboarding({
  controller,
  githubClientId,
  onReady,
}: MobileVaultOnboardingProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const oauthEnabled = isGithubOAuthConfigured(githubClientId);

  const [dialog, setDialog] = useState<"create" | "clone" | "github" | null>(null);
  const [vaultName, setVaultName] = useState("my-vault");
  const [repoUrl, setRepoUrl] = useState("");
  const [cloneName, setCloneName] = useState("");
  const [authMode, setAuthMode] = useState<"token" | "github">("token");
  const [token, setToken] = useState("");
  const [deviceCode, setDeviceCode] = useState<DeviceCodeResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pollAbort = useRef<AbortController | null>(null);

  useEffect(() => () => pollAbort.current?.abort(), []);

  const closeDialog = () => {
    pollAbort.current?.abort();
    pollAbort.current = null;
    setDialog(null);
    setDeviceCode(null);
    setError(null);
    setBusy(false);
    setCopied(false);
    setToken("");
    setAuthMode("token");
  };

  const createLocal = async () => {
    if (!vaultName.trim() || busy) return;
    setError(null);
    setBusy(true);
    try {
      const folder = sanitizeFolder(vaultName);
      await controller.createLocalVault(nativePathFor(folder));
      onReady(folder);
    } catch (err) {
      setError(friendlyGitError(err, "clone"));
      setBusy(false);
    }
  };

  const startClone = async () => {
    const url = repoUrl.trim();
    if (!url) {
      setError("Enter your GitHub repository HTTPS URL first.");
      return;
    }
    if (!URL_PATTERN.test(url)) {
      setError(
        "That doesn’t look like a repository URL. Copy the HTTPS URL from GitHub, like https://github.com/you/notes.git.",
      );
      return;
    }

    setError(null);
    setBusy(true);
    const folder = sanitizeFolder(cloneName.trim() || nameFromUrl(url) || "my-vault");

    try {
      if (authMode === "github" && oauthEnabled) {
        const codeRes = await controller.requestDeviceCode();
        setDeviceCode(codeRes);
        setBusy(false);

        const abort = new AbortController();
        pollAbort.current = abort;
        await controller.waitAndCloneGitHubRepo(
          codeRes.device_code,
          codeRes.interval,
          url,
          nativePathFor(folder),
          { signal: abort.signal },
        );
        onReady(folder);
      } else {
        await controller.cloneRepository(url, nativePathFor(folder), token);
        onReady(folder);
      }
    } catch (err) {
      setBusy(false);
      setDeviceCode(null);
      if (err instanceof Error && err.name === "AbortError") return;
      setError(friendlyGitError(err, "clone"));
    } finally {
      pollAbort.current = null;
    }
  };

  const copyCode = async () => {
    if (!deviceCode) return;
    await Clipboard.setStringAsync(deviceCode.user_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const derivedName = sanitizeFolder(nameFromUrl(repoUrl));
  const folderHint = sanitizeFolder(cloneName.trim() || derivedName);
  const useGithubLogin = authMode === "github" && oauthEnabled;

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 24,
          paddingTop: 24,
          paddingBottom: insets.bottom + 32,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Brand block: the md app icon gets its own space as a hero above the
            wordmark, so its detail never competes with the buttons below. */}
        <View className="w-full max-w-[340px] items-center">
          <View
            className="h-[84px] w-[84px] overflow-hidden rounded-[22px] border border-border"
            style={{
              elevation: 6,
              shadowColor: "#000000",
              shadowOpacity: 0.18,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 8 },
            }}
          >
            <Image
              source={require("../../assets/icon.png")}
              style={{ width: 84, height: 84 }}
              accessibilityIgnoresInvertColors
            />
          </View>
          <Text className="mt-4 font-code-bold text-[26px] tracking-tight text-heading">md</Text>
          <Text className="mt-0.5 font-ui text-[12px] text-muted-foreground">
            Local-first vault
          </Text>
          <Text className="mt-4 max-w-[290px] text-center font-ui text-[14px] leading-6 text-muted-foreground">
            A local-first markdown vault — plain files on disk, git-backed sync underneath.
          </Text>

          <View className="mt-7 w-full max-w-[300px] gap-2.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create new vault"
              disabled={busy}
              onPress={() => {
                setError(null);
                setDialog("create");
              }}
              className={`h-12 flex-row items-center justify-center gap-2 rounded-lg bg-action px-4 ${busy ? "opacity-40" : ""}`}
            >
              <FolderPlusIcon color={theme["action-foreground"]} size={18} />
              <Text className="font-ui-semibold text-[15px] text-action-foreground">
                Create new vault
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Connect GitHub account"
              disabled={busy}
              onPress={() => {
                setError(null);
                setDialog("github");
              }}
              className={`h-12 flex-row items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 ${busy ? "opacity-40" : ""}`}
            >
              <UserCircleIcon color={theme.primary} size={18} />
              <Text className="font-ui-medium text-[15px] text-foreground">
                Connect GitHub account
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clone from URL"
              disabled={busy}
              onPress={() => {
                setError(null);
                setAuthMode("token");
                setDialog("clone");
              }}
              className={`h-12 flex-row items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 ${busy ? "opacity-40" : ""}`}
            >
              <GitForkIcon color={theme.foreground} size={18} />
              <Text className="font-ui-medium text-[15px] text-foreground">
                Clone from URL…
              </Text>
            </Pressable>
          </View>

          <Text className="mt-6 text-center font-code text-[11px] text-muted-foreground">
            vaults are stored on this device
          </Text>
        </View>

        <View className="mt-7 w-full max-w-[340px]">
          <GitHelp mode="clone" label="New to Git or GitHub? Set up syncing" />
        </View>
      </ScrollView>

      <GitHubAccountDialog
        visible={dialog === "github"}
        controller={controller}
        githubClientId={githubClientId}
        onClose={() => setDialog(null)}
        onReady={onReady}
      />

      <DialogShell
        open={dialog === "create"}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        <DialogTitle>Add vault</DialogTitle>
        <DialogError message={error} />
        <DialogLabel>vault name</DialogLabel>
        <TextInput
          value={vaultName}
          onChangeText={setVaultName}
          onSubmitEditing={() => void createLocal()}
          placeholder="My notes"
          placeholderTextColor={theme["muted-foreground"]}
          accessibilityLabel="Vault name"
          autoCapitalize="none"
          autoCorrect={false}
          className={dialogInputClass}
        />
        <Text className="mb-1 font-ui text-[12px] leading-5 text-muted-foreground">
          A local Git repository is created in this folder on your device. You can push it
          to GitHub later from Source control.
        </Text>
        <DialogActions
          primaryLabel="Create vault"
          primaryIcon={<FolderPlusIcon color={theme["action-foreground"]} size={15} />}
          primaryDisabled={busy || !vaultName.trim()}
          onPrimary={() => void createLocal()}
          onClose={closeDialog}
        />
      </DialogShell>

      <DialogShell
        open={dialog === "clone"}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        <View className="mb-4 flex-row items-center justify-between">
          <Text className="font-ui-semibold text-[17px] text-heading">Clone from URL</Text>
          {deviceCode ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel clone"
              onPress={closeDialog}
              className="h-8 w-8 items-center justify-center rounded-full"
            >
              <CloseIcon color={theme["muted-foreground"]} size={18} />
            </Pressable>
          ) : null}
        </View>
        <DialogError message={error} />

        {!deviceCode ? (
          <>
            <DialogLabel>git URL</DialogLabel>
            <TextInput
              value={repoUrl}
              onChangeText={setRepoUrl}
              placeholder="https://github.com/you/notes.git"
              placeholderTextColor={theme["muted-foreground"]}
              accessibilityLabel="Git URL"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              className={dialogInputClass}
            />

            {oauthEnabled ? (
              <View className="mb-3 flex-row rounded-lg bg-secondary p-1">
                {(
                  [
                    { mode: "token" as const, label: "Access token" },
                    { mode: "github" as const, label: "GitHub login" },
                  ]
                ).map((option) => {
                  const active = authMode === option.mode;
                  return (
                    <Pressable
                      key={option.mode}
                      accessibilityRole="button"
                      accessibilityLabel={`Use ${option.label}`}
                      accessibilityState={{ selected: active }}
                      onPress={() => setAuthMode(option.mode)}
                      className={`h-9 flex-1 items-center justify-center rounded-md ${
                        active ? "bg-card" : ""
                      }`}
                    >
                      <Text
                        className={`font-ui-medium text-[13px] ${
                          active ? "text-heading" : "text-muted-foreground"
                        }`}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {useGithubLogin ? (
              <Text className="mb-1 font-ui text-[12px] leading-5 text-muted-foreground">
                md will show a one-time code to enter on GitHub, then clone the repository.
              </Text>
            ) : (
              <>
                <DialogLabel>access token</DialogLabel>
                <TextInput
                  value={token}
                  onChangeText={setToken}
                  placeholder="ghp_… or github_pat_…"
                  placeholderTextColor={theme["muted-foreground"]}
                  accessibilityLabel="Access token"
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  className={dialogInputClass}
                />
                <Text className="font-ui text-[12px] leading-5 text-muted-foreground">
                  Optional for public repositories. Private repositories need a token with{" "}
                  <Text className="font-code text-[11px]">repo</Text> access.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Create a GitHub token"
                  onPress={() => void Linking.openURL(GITHUB_URLS.newToken).catch(() => undefined)}
                  className="mb-1 h-8 flex-row items-center gap-1.5 self-start"
                >
                  <Text
                    className="font-ui-medium text-[12px] text-primary"
                    style={{ textDecorationLine: "underline" }}
                  >
                    Create a token on GitHub
                  </Text>
                  <SquareTopUpIcon color={theme.primary} size={13} />
                </Pressable>
              </>
            )}

            <DialogLabel>vault name (optional)</DialogLabel>
            <TextInput
              value={cloneName}
              onChangeText={setCloneName}
              placeholder={derivedName || "owner-repo"}
              placeholderTextColor={theme["muted-foreground"]}
              accessibilityLabel="Vault name (optional)"
              autoCapitalize="none"
              autoCorrect={false}
              className={dialogInputClass}
            />
            <Text className="mb-1 font-code text-[11px] text-muted-foreground" numberOfLines={1}>
              saved on this device as {folderHint}
            </Text>
            <DialogActions
              primaryLabel={useGithubLogin ? "Generate GitHub code" : "Clone repository"}
              primaryIcon={
                useGithubLogin ? (
                  <GitForkIcon color={theme["action-foreground"]} size={15} />
                ) : undefined
              }
              primaryDisabled={busy || !repoUrl.trim()}
              onPrimary={() => void startClone()}
              onClose={closeDialog}
            />
          </>
        ) : (
          <View className="gap-3">
            <Text className="text-center font-ui text-[13px] leading-5 text-muted-foreground">
              Copy this one-time code and enter it on GitHub to authorize your device:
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
                Waiting for approval, then cloning…
              </Text>
            </View>
          </View>
        )}
      </DialogShell>
    </View>
  );
}
