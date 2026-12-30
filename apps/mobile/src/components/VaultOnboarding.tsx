import { useState } from "react";
import { Image, ScrollView, Text, View } from "react-native";

import { FolderPlusIcon } from "@solar-icons/react-native/linear/folder-plus";
import { GitForkIcon } from "@solar-icons/react-native/linear/git-fork";
import { UserCircleIcon } from "@solar-icons/react-native/linear/user-circle";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  friendlyGitError,
  validateRemoteUrl,
  type VaultOnboardingController,
} from "@md/core";

import { nativePathFor } from "../lib/vaultPaths";
import { useTheme } from "../theme/ThemeProvider";
import {
  DialogActions,
  DialogError,
  DialogLabel,
  DialogShell,
  DialogTitle,
} from "./DialogShell";
import { GitHubAccountDialog } from "./GitHubAccountDialog";
import { GitHelp } from "./GitHelp";
import { Button, FieldInput, TokenHelpLink } from "./ui";

interface MobileVaultOnboardingProps {
  controller: VaultOnboardingController;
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

export function MobileVaultOnboarding({
  controller,
  onReady,
}: MobileVaultOnboardingProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();

  const [dialog, setDialog] = useState<"create" | "clone" | "github" | null>(null);
  const [vaultName, setVaultName] = useState("my-vault");
  const [repoUrl, setRepoUrl] = useState("");
  const [cloneName, setCloneName] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const closeDialog = () => {
    setDialog(null);
    setError(null);
    setBusy(false);
    setToken("");
  };

  const openDialog = (next: "create" | "clone" | "github") => {
    setError(null);
    setDialog(next);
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
    const raw = repoUrl.trim();
    if (!raw) {
      setError("Enter your GitHub repository HTTPS URL first.");
      return;
    }
    let url: string;
    try {
      url = validateRemoteUrl(raw, { token });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    setError(null);
    setBusy(true);
    const folder = sanitizeFolder(cloneName.trim() || nameFromUrl(url) || "my-vault");
    try {
      await controller.cloneRepository(url, nativePathFor(folder), token);
      onReady(folder);
    } catch (err) {
      setBusy(false);
      setError(friendlyGitError(err, "clone"));
    }
  };

  const derivedName = sanitizeFolder(nameFromUrl(repoUrl));
  const folderHint = sanitizeFolder(cloneName.trim() || derivedName);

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
            <Button label="Create new vault" disabled={busy} onPress={() => openDialog("create")}
              icon={<FolderPlusIcon color={theme["action-foreground"]} size={18} />}
              className="h-12 justify-center gap-2 px-4" textClassName="font-ui-semibold text-[15px]" />
            <Button label="Connect GitHub account" variant="card" disabled={busy}
              onPress={() => openDialog("github")} icon={<UserCircleIcon color={theme.primary} size={18} />}
              className="h-12 justify-center gap-2 px-4" textClassName="font-ui-medium text-[15px]" />
            <Button label="Clone from URL…" variant="card" disabled={busy}
              onPress={() => openDialog("clone")} icon={<GitForkIcon color={theme.foreground} size={18} />}
              className="h-12 justify-center gap-2 px-4" textClassName="font-ui-medium text-[15px]" />
          </View>

          <Text className="mt-6 text-center font-code text-[11px] text-muted-foreground">
            vaults are stored on this device
          </Text>
        </View>

        <View className="mt-7 w-full max-w-[340px]">
          <GitHelp mode="clone" label="New to Git or GitHub? Set up syncing" />
        </View>
      </ScrollView>

      <GitHubAccountDialog visible={dialog === "github"} controller={controller}
        onClose={() => setDialog(null)} onReady={onReady} />

      <DialogShell open={dialog === "create"} onClose={closeDialog}>
        <DialogTitle>Add vault</DialogTitle>
        <DialogError message={error} />
        <DialogLabel>vault name</DialogLabel>
        <FieldInput label="Vault name" placeholder="My notes" value={vaultName}
          onChangeText={setVaultName} onSubmitEditing={() => void createLocal()} />
        <Text className="mb-1 font-ui text-[12px] leading-5 text-muted-foreground">
          A local Git repository is created in this folder on your device. You can push it
          to GitHub later from Source control.
        </Text>
        <DialogActions primaryLabel="Create vault"
          primaryIcon={<FolderPlusIcon color={theme["action-foreground"]} size={15} />}
          primaryDisabled={busy || !vaultName.trim()} onPrimary={() => void createLocal()}
          onClose={closeDialog} />
      </DialogShell>

      <DialogShell open={dialog === "clone"} onClose={closeDialog}>
        <DialogTitle>Clone from URL</DialogTitle>
        <DialogError message={error} />

        <DialogLabel>git URL</DialogLabel>
        <FieldInput label="Git URL" placeholder="https://github.com/you/notes.git" value={repoUrl}
          onChangeText={setRepoUrl} keyboardType="url" />

        <DialogLabel>access token</DialogLabel>
        <FieldInput label="Access token" placeholder="ghp_… or github_pat_…" value={token}
          onChangeText={setToken} secureTextEntry />
        <Text className="font-ui text-[12px] leading-5 text-muted-foreground">
          Optional for public repositories. Private repositories need a token with{" "}
          <Text className="font-code text-[11px]">repo</Text> access.
        </Text>
        <TokenHelpLink />

        <DialogLabel>vault name (optional)</DialogLabel>
        <FieldInput label="Vault name (optional)" placeholder={derivedName || "owner-repo"}
          value={cloneName} onChangeText={setCloneName} />
        <Text className="mb-1 font-code text-[11px] text-muted-foreground" numberOfLines={1}>
          saved on this device as {folderHint}
        </Text>
        <DialogActions primaryLabel="Clone repository" primaryDisabled={busy || !repoUrl.trim()}
          onPrimary={() => void startClone()} onClose={closeDialog} />
      </DialogShell>
    </View>
  );
}
