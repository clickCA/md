import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";

import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { Directory, Paths } from "expo-file-system";
import { CheckIcon } from "@solar-icons/react-native/linear/check";
import { CloseIcon } from "@solar-icons/react-native/linear/close";
import { CopyIcon } from "@solar-icons/react-native/linear/copy";
import { FolderPlusIcon } from "@solar-icons/react-native/linear/folder-plus";
import { GitForkIcon } from "@solar-icons/react-native/linear/git-fork";
import { Notebook2Icon } from "@solar-icons/react-native/linear/notebook-2";
import { SquareTopUpIcon } from "@solar-icons/react-native/linear/square-top-up";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { DeviceCodeResponse, VaultOnboardingController } from "@md/core";

import { useTheme } from "../theme/ThemeProvider";
import {
  DialogActions,
  dialogInputClass,
  DialogError,
  DialogLabel,
  DialogShell,
  DialogTitle,
} from "./DialogShell";

interface MobileVaultOnboardingProps {
  controller: VaultOnboardingController;
  /** Called with the vault folder name once it exists on disk. */
  onReady: (vaultFolderName: string) => void;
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

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export function MobileVaultOnboarding({ controller, onReady }: MobileVaultOnboardingProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();

  const [dialog, setDialog] = useState<"create" | "clone" | null>(null);
  const [vaultName, setVaultName] = useState("my-vault");
  const [repoUrl, setRepoUrl] = useState("");
  const [cloneName, setCloneName] = useState("");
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
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const startClone = async () => {
    if (!repoUrl.trim()) {
      setError("Enter your GitHub repository HTTPS URL first.");
      return;
    }
    setError(null);
    setBusy(true);

    try {
      const codeRes = await controller.requestDeviceCode();
      setDeviceCode(codeRes);
      setBusy(false);

      const folder = sanitizeFolder(cloneName.trim() || nameFromUrl(repoUrl) || "my-vault");
      const abort = new AbortController();
      pollAbort.current = abort;
      await controller.waitAndCloneGitHubRepo(
        codeRes.device_code,
        codeRes.interval,
        repoUrl,
        nativePathFor(folder),
        { signal: abort.signal },
      );
      onReady(folder);
    } catch (err) {
      setBusy(false);
      setDeviceCode(null);
      if (err instanceof Error && err.name === "AbortError") return;
      setError(errorMessage(err));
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

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
    >
      <View className="flex-1 items-center justify-center px-6 pb-16">
        {/* Brand block, same anatomy as the groundwork sidebar brand. */}
        <View className="flex-row items-center gap-3">
          <View className="h-11 w-11 items-center justify-center rounded-[11px] bg-primary">
            <Notebook2Icon color={theme["primary-foreground"]} size={23} />
          </View>
          <View>
            <Text className="font-code-bold text-[24px] tracking-tight text-heading">md</Text>
            <Text className="mt-0.5 font-ui text-[11px] text-muted-foreground">
              Local-first vault
            </Text>
          </View>
        </View>
        <Text className="mt-5 max-w-[280px] text-center font-ui text-[14px] leading-6 text-muted-foreground">
          A local-first markdown vault — plain files on disk, git-backed sync underneath.
        </Text>

        <View className="mt-8 w-full max-w-[300px] gap-2.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create new vault"
            disabled={busy}
            onPress={() => {
              setError(null);
              setDialog("create");
            }}
            className={`h-12 flex-row items-center justify-center gap-2 rounded-lg bg-primary px-4 ${busy ? "opacity-40" : ""}`}
          >
            <FolderPlusIcon color={theme["primary-foreground"]} size={18} />
            <Text className="font-ui-semibold text-[15px] text-primary-foreground">
              Create new vault
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clone from URL"
            disabled={busy}
            onPress={() => {
              setError(null);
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
        <DialogActions
          primaryLabel="Create vault"
          primaryIcon={<FolderPlusIcon color={theme["primary-foreground"]} size={15} />}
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
              primaryLabel="Generate GitHub code"
              primaryIcon={<GitForkIcon color={theme["primary-foreground"]} size={15} />}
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
              className="h-11 flex-row items-center justify-center gap-1.5 rounded-lg bg-primary"
            >
              <Text className="font-ui-medium text-[14px] text-primary-foreground">
                Open GitHub verification
              </Text>
              <SquareTopUpIcon color={theme["primary-foreground"]} size={15} />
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
