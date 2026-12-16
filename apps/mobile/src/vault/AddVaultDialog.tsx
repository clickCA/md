import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { Download, FolderPlus } from "lucide-react-native";
import { remoteName } from "@md/shared";

import { useTheme } from "../theme/ThemeProvider";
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
  "mb-3 w-full rounded-md border border-input bg-muted px-2 py-2 font-ui text-sm text-foreground";

export function AddVaultDialog({ open, onOpenChange, mode, busy, onCreate, onClone }: Props) {
  const { theme } = useTheme();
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
      style={({ pressed }) => [pressed && tab !== which && { backgroundColor: theme.accent }]}
    >
      <Text
        className={`text-center font-ui text-xs ${
          tab === which ? "text-primary-foreground" : "text-muted-foreground"
        }`}
      >
        {label}
      </Text>
    </Pressable>
  );

  return (
    <DialogShell open={open} onOpenChange={onOpenChange} overlayId="add-vault-dialog">
      <Text className="mb-3 font-ui-semibold text-sm text-foreground">Add vault</Text>

      <View className="mb-4 flex-row gap-1 rounded-md border border-border bg-muted/50 p-1">
        {tabBtn("create", "Create")}
        {tabBtn("clone", "Clone from URL")}
      </View>

      {tab === "create" ? (
        <>
          <Text className="mb-1 font-ui text-xs text-muted-foreground">vault name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="My notes"
            placeholderTextColor={theme["muted-foreground"]}
            accessibilityLabel="Vault name"
            autoCapitalize="none"
            autoCorrect={false}
            className={inputClass}
          />
          <Text className="mb-1 font-ui text-xs text-muted-foreground">
            git remote (optional — add one later in settings)
          </Text>
          <TextInput
            value={remote}
            onChangeText={setRemote}
            placeholder="https://github.com/you/notes.git"
            placeholderTextColor={theme["muted-foreground"]}
            accessibilityLabel="Git remote (optional)"
            autoCapitalize="none"
            autoCorrect={false}
            className={inputClass}
          />
        </>
      ) : (
        <>
          <Text className="mb-1 font-ui text-xs text-muted-foreground">git URL</Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="https://github.com/you/notes.git"
            placeholderTextColor={theme["muted-foreground"]}
            accessibilityLabel="Git URL"
            autoCapitalize="none"
            autoCorrect={false}
            className={inputClass}
          />
          <Text className="mb-1 font-ui text-xs text-muted-foreground">vault name (optional)</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={derived || "owner-repo"}
            placeholderTextColor={theme["muted-foreground"]}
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
            <FolderPlus color={theme["primary-foreground"]} size={14} />
          ) : (
            <Download color={theme["primary-foreground"]} size={14} />
          )
        }
        primaryDisabled={!canSubmit}
        onPrimary={submit}
        onClose={() => onOpenChange(false)}
      />
    </DialogShell>
  );
}
