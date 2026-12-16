import { Pressable, ScrollView, Text } from "react-native";

import { FolderPlus, GitFork } from "lucide-react-native";
import type { VaultInfo } from "@md/shared";

import { DialogActions, DialogShell } from "./DialogShell";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vaults: VaultInfo[];
  busy: boolean;
  onOpen: (dir: string) => void;
  onAdd: () => void;
}

/**
 * Vault picker (#143) — the RN mirror of `@md/ui`'s
 * `VaultsDialog.tsx`: the sandboxed vaults that exist on this
 * device, tap to open/switch, plus the add entry point.
 */
export function VaultsDialog({ open, onOpenChange, vaults, busy, onOpen, onAdd }: Props) {
  const empty = vaults.length === 0;
  return (
    <DialogShell open={open} onOpenChange={onOpenChange} overlayId="vaults-dialog">
      <Text className="mb-3 text-sm font-semibold text-foreground">Vaults</Text>

      {empty ? (
        <Text className="mb-4 text-xs text-muted-foreground">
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
            >
              <Text className="text-sm font-medium text-foreground" numberOfLines={1}>
                {v.name}
              </Text>
              <Text className="text-[11px] text-muted-foreground" numberOfLines={1}>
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
          empty ? <FolderPlus color="#ffffff" size={14} /> : <GitFork color="#ffffff" size={14} />
        }
        onPrimary={onAdd}
        onClose={() => onOpenChange(false)}
        closeLabel="Close"
      />
    </DialogShell>
  );
}
