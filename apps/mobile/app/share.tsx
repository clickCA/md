import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useShareIntentContext } from "expo-share-intent";
import { Check, Share2 } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { toVaultError, type VaultErrorPayload } from "../src/lib/ipc";
import {
  clearPendingShare,
  draftTarget,
  folderOptions,
  pendingShare,
  saveShareDraftDefault,
  subscribePendingShare,
  type SaveShareOptions,
  type SavedShare,
  type ShareDraft,
} from "../src/lib/shareCapture";
import { vaultManager } from "../src/lib/vaultManager";
import { useTheme } from "../src/theme/ThemeProvider";

export interface ShareScreenDeps {
  save(draft: ShareDraft, options: SaveShareOptions): Promise<SavedShare>;
  resolveVault(): Promise<string | null>;
  listNotes(dir: string): Promise<string[]>;
}

export const defaultShareScreenDeps: ShareScreenDeps = {
  save: saveShareDraftDefault,
  resolveVault: () => vaultManager.reopenLastVault(),
  listNotes: (dir) => vaultManager.listNotes(dir),
};

type CaptureStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; path: string }
  | { kind: "error"; error: VaultErrorPayload };

/**
 * Share-in capture sheet (#152): the `ACTION_SEND` payload text,
 * Markdown or images are staged in the pending store (cold start
 * included) and this sheet writes them to the vault after the user
 * picks a folder and note name. `expo-share-intent` is reset once the
 * capture is saved or cancelled.
 */
export function ShareScreen({ deps = defaultShareScreenDeps }: { deps?: ShareScreenDeps }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { resetShareIntent, error: intentError } = useShareIntentContext();
  const pending = useSyncExternalStore(subscribePendingShare, pendingShare, pendingShare);
  const draft = pending?.draft ?? null;

  const [dir, setDir] = useState("");
  const [vaultResolved, setVaultResolved] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [folder, setFolder] = useState("");
  const [name, setName] = useState("");
  const [status, setStatus] = useState<CaptureStatus>({ kind: "idle" });
  const handledSignature = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const last = await deps.resolveVault().catch(() => null);
      if (cancelled) return;
      setVaultResolved(true);
      if (!last) return;
      setDir(last);
      const listed = await deps.listNotes(last).catch(() => [] as string[]);
      if (!cancelled) setNotes(listed);
    })();
    return () => {
      cancelled = true;
    };
  }, [deps]);

  useEffect(() => {
    if (!pending || pending.signature === handledSignature.current) return;
    handledSignature.current = pending.signature;
    const target = draftTarget(pending.draft);
    setFolder(target.folder);
    setName(target.name);
    setStatus({ kind: "idle" });
  }, [pending]);

  const folders = folderOptions(notes);

  const finish = useCallback(() => {
    resetShareIntent();
    clearPendingShare();
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [resetShareIntent, router]);

  const save = useCallback(async () => {
    if (!draft) return;
    setStatus({ kind: "saving" });
    try {
      const saved = await deps.save(draft, { dir: dir || undefined, folder, name });
      setStatus({ kind: "saved", path: saved.path });
      resetShareIntent();
      clearPendingShare();
    } catch (error) {
      setStatus({ kind: "error", error: toVaultError(error) });
    }
  }, [deps, dir, draft, folder, name, resetShareIntent]);

  const openSaved = useCallback(() => {
    if (status.kind !== "saved") return;
    router.replace({ pathname: "/note", params: { path: status.path, dir } });
  }, [dir, router, status]);

  const padding = { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 };

  if (status.kind === "saved") {
    return (
      <View className="flex-1 justify-center bg-background px-6" style={padding}>
        <View className="items-center">
          <Check color={theme.primary} size={40} />
          <Text className="mt-3 text-xl font-semibold text-foreground">Saved</Text>
          <Text className="mt-1 text-center text-muted-foreground">{status.path}</Text>
        </View>
        <View className="mt-8 flex-row justify-center gap-3">
          <CaptureButton label="Open note" onPress={openSaved} />
          <CaptureButton label="Done" variant="secondary" onPress={finish} />
        </View>
      </View>
    );
  }

  if (!draft) {
    return (
      <View className="flex-1 justify-center bg-background px-6" style={padding}>
        <View className="items-center">
          <Share2 color={theme["muted-foreground"]} size={40} />
          <Text className="mt-3 text-xl font-semibold text-foreground">Nothing shared</Text>
          <Text className="mt-1 text-center text-muted-foreground">
            Share text, Markdown or an image from another app and choose md.
          </Text>
        </View>
        <View className="mt-8 flex-row justify-center">
          <CaptureButton label="Back" variant="secondary" onPress={finish} />
        </View>
      </View>
    );
  }

  const busy = status.kind === "saving";
  const canSave = vaultResolved && dir !== "" && name.trim() !== "" && !busy;

  return (
    <ScrollView className="flex-1 bg-background px-4" contentContainerStyle={padding}>
      <View className="flex-row items-center">
        <Share2 color={theme.primary} size={26} />
        <Text className="ml-2 text-2xl font-semibold text-foreground">Share to md</Text>
      </View>
      <Text className="mt-1 text-muted-foreground">
        {intentError ?? "Review the shared content, then save it to your vault."}
      </Text>

      <View className="mt-4 rounded-xl border border-border bg-muted/40 p-3">
        {draft.text ? (
          <Text className="text-foreground" numberOfLines={8}>
            {draft.text}
          </Text>
        ) : null}
        {draft.images.length > 0 ? (
          <ScrollView horizontal className="mt-2" showsHorizontalScrollIndicator={false}>
            {draft.images.map((image) => (
              <Image
                key={image.uri}
                source={{ uri: image.uri }}
                accessibilityLabel={image.fileName}
                contentFit="cover"
                className="mr-2 h-24 w-24 rounded-lg"
              />
            ))}
          </ScrollView>
        ) : null}
      </View>

      <Text className="mt-5 font-semibold text-foreground">Folder</Text>
      <ScrollView horizontal className="mt-1" showsHorizontalScrollIndicator={false}>
        {folders.map((option) => (
          <Pressable
            key={option || "root"}
            accessibilityRole="button"
            accessibilityLabel={`Folder ${option || "vault root"}`}
            onPress={() => setFolder(option)}
            className={`mr-2 rounded-full border px-3 py-1 ${
              folder === option ? "border-primary bg-primary" : "border-border bg-background"
            }`}
          >
            <Text
              className={`text-xs ${
                folder === option ? "text-primary-foreground" : "text-foreground"
              }`}
            >
              {option || "Vault root"}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      <Text className="mt-4 font-semibold text-foreground">Folder path</Text>
      <TextInput
        value={folder}
        onChangeText={setFolder}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Folder path"
        placeholder="inbox"
        className="mt-1 rounded-lg border border-border bg-background px-3 py-2 text-foreground"
      />

      <Text className="mt-4 font-semibold text-foreground">Note name</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Note name"
        placeholder="share-…"
        className="mt-1 rounded-lg border border-border bg-background px-3 py-2 text-foreground"
      />
      <Text className="mt-1 text-xs text-muted-foreground">
        Saved as {(folder.trim() ? `${folder.trim()}/` : "") + `${name.trim() || "…"}.md`}
      </Text>

      {vaultResolved && dir === "" ? (
        <Text className="mt-4 text-xs text-muted-foreground">
          No vault on this device yet — open md and create one first.
        </Text>
      ) : null}

      {status.kind === "error" ? (
        <Text className="mt-4 text-xs text-destructive">
          {`[${status.error.code}] ${status.error.message}`}
        </Text>
      ) : null}

      <View className="mt-6 flex-row items-center gap-3">
        <CaptureButton label="Save" disabled={!canSave} onPress={() => void save()} />
        <CaptureButton label="Cancel" variant="secondary" disabled={busy} onPress={finish} />
        {busy ? <ActivityIndicator color={theme.primary} /> : null}
      </View>
    </ScrollView>
  );
}

function CaptureButton({
  label,
  onPress,
  disabled = false,
  variant = "primary",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary";
}) {
  const primary = variant === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      className={`rounded-lg px-4 py-2 ${primary ? "bg-primary" : "border border-border bg-background"} ${disabled ? "opacity-40" : ""}`}
    >
      <Text className={`font-medium ${primary ? "text-primary-foreground" : "text-foreground"}`}>
        {label}
      </Text>
    </Pressable>
  );
}

export default function ShareRoute() {
  return <ShareScreen />;
}
