import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { Download, FolderPlus } from "lucide-react-native";
import { remoteName } from "@md/shared";

import { DialogActions, DialogShell } from "./DialogShell";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "clone";
  busy: boolean;
  onCreate: (name: string, remote: string) => void;
  onClone: (url: string, name: string) => void;
}

const inputClass =
  "mb-3 w-full rounded-md border border-input bg-muted px-2 py-1.5 text-sm text-foreground";

/**
 * Vault-manager entry (#143) — the RN mirror of `@md/ui`'s
 * `AddVaultDialog.tsx`: create a fresh vault under the sandboxed
 * home, or clone one from a git URL (name optional — the engine
 * derives it from the URL). The parent remounts this dialog (via
 * `key`) every time it opens so the form always starts fresh.
 */
export function AddVaultDialog({ open, onOpenChange, mode, busy, onCreate, onClone }: Props) {
  const [tab, setTab] = useState(mode);
  const [name, setName] = useState("");
  const [remote, setRemote] = useState("");
  const [url, setUrl] = useState("");

  const derived = remoteName(url);
  const canSubmit = !busy && (tab === "create" ? name.trim().length > 0 : url.trim().length > 0);

  const submit = () => {
    if (!canSubmit) return;
    if (tab === "create") onCreate(name.trim(), remote.trim());
    else onClone(url.trim(), name.trim()); // empty name → engine derives from URL
  };

  const tabBtn = (which: "create" | "clone", label: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => setTab(which)}
      className={`flex-1 rounded-md px-2 py-1.5 ${tab === which ? "bg-primary" : ""}`}
    >
      <Text
        className={`text-center text-xs font-medium ${tab === which ? "text-primary-foreground" : "text-muted-foreground"}`}
      >
        {label}
      </Text>
    </Pressable>
  );

  return (
    <DialogShell open={open} onOpenChange={onOpenChange} overlayId="add-vault-dialog">
      <Text className="mb-3 text-sm font-semibold text-foreground">Add vault</Text>

      <View className="mb-4 flex-row gap-1 rounded-md border border-border bg-muted/50 p-1">
        {tabBtn("create", "Create")}
        {tabBtn("clone", "Clone from URL")}
      </View>

      {tab === "create" ? (
        <>
          <Text className="mb-1 text-xs text-muted-foreground">vault name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="My notes"
            placeholderTextColor="#888888"
            accessibilityLabel="Vault name"
            autoCapitalize="none"
            autoCorrect={false}
            className={inputClass}
          />
          <Text className="mb-1 text-xs text-muted-foreground">
            git remote (optional — add one later in settings)
          </Text>
          <TextInput
            value={remote}
            onChangeText={setRemote}
            placeholder="https://github.com/you/notes.git"
            placeholderTextColor="#888888"
            accessibilityLabel="Git remote (optional)"
            autoCapitalize="none"
            autoCorrect={false}
            className={inputClass}
          />
        </>
      ) : (
        <>
          <Text className="mb-1 text-xs text-muted-foreground">git URL</Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="https://github.com/you/notes.git"
            placeholderTextColor="#888888"
            accessibilityLabel="Git URL"
            autoCapitalize="none"
            autoCorrect={false}
            className={inputClass}
          />
          <Text className="mb-1 text-xs text-muted-foreground">vault name (optional)</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={derived || "owner-repo"}
            placeholderTextColor="#888888"
            accessibilityLabel="Vault name (optional)"
            autoCapitalize="none"
            autoCorrect={false}
            className={inputClass}
          />
        </>
      )}

      <DialogActions
        primaryLabel={tab === "create" ? "Create vault" : "Clone vault"}
        primaryIcon={
          tab === "create" ? (
            <FolderPlus color="#ffffff" size={14} />
          ) : (
            <Download color="#ffffff" size={14} />
          )
        }
        primaryDisabled={!canSubmit}
        onPrimary={submit}
        onClose={() => onOpenChange(false)}
      />
    </DialogShell>
  );
}
