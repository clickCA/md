import { Pressable, ScrollView, Text } from "react-native";

import { FolderPlus, GitFork } from "lucide-react-native";
import type { VaultInfo } from "@md/shared";

import { useTheme } from "../theme/ThemeProvider";
import { DialogActions, DialogShell } from "./DialogShell";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vaults: VaultInfo[];
  busy: boolean;
  onOpen: (dir: string) => void;
  onAdd: () => void;
}

export function VaultsDialog({ open, onOpenChange, vaults, busy, onOpen, onAdd }: Props) {
  const { theme } = useTheme();
  const empty = vaults.length === 0;
  return (
    <DialogShell open={open} onOpenChange={onOpenChange} overlayId="vaults-dialog">
      <Text className="mb-3 font-ui-semibold text-sm text-foreground">Vaults</Text>

      {empty ? (
        <Text className="mb-4 font-ui text-xs text-muted-foreground">
          No vaults on this device yet — create one or clone from a git URL.
        </Text>
      ) : (
        <ScrollView className="mb-4 max-h-72">
          {vaults.map((v) => (
            <Pressable
              key={v.dir}
              accessibilityRole="button"
              accessibilityLabel={`Open vault ${v.name}`}
              disabled={busy}
              onPress={() => onOpen(v.dir)}
              className={`mb-1 rounded-md border border-border bg-muted/40 px-2.5 py-2 ${busy ? "opacity-40" : ""}`}
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              <Text className="font-ui-medium text-sm text-foreground" numberOfLines={1}>
                {v.name}
              </Text>
              <Text className="font-ui text-[11px] text-muted-foreground" numberOfLines={1}>
                {v.remoteUrl ?? "local vault"}
                {v.noteCount != null ? ` · ${v.noteCount} notes` : ""}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      <DialogActions
        primaryLabel={empty ? "Create a vault" : "Add…"}
        primaryIcon={
          empty ? (
            <FolderPlus color={theme["primary-foreground"]} size={14} />
          ) : (
            <GitFork color={theme["primary-foreground"]} size={14} />
          )
        }
        onPrimary={onAdd}
        onClose={() => onOpenChange(false)}
        closeLabel="Close"
      />
    </DialogShell>
  );
}
