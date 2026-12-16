import type { ReactNode } from "react";
import { Modal, Pressable, Text, View } from "react-native";

import { useRegisterOverlay } from "../shell/OverlayStackProvider";

// Overlay registration makes system back close topmost-first.
export function DialogShell({
  open,
  onOpenChange,
  overlayId,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  overlayId: string;
  children: ReactNode;
}) {
  useRegisterOverlay(overlayId, open, () => onOpenChange(false));

  if (!open) return null;

  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={() => onOpenChange(false)}
    >
      <View className="flex-1 items-center justify-center bg-black/50 px-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss dialog"
          className="absolute inset-0"
          onPress={() => onOpenChange(false)}
        />
        <View className="w-full max-w-sm rounded-xl border border-border bg-popover p-4">
          {children}
        </View>
      </View>
    </Modal>
  );
}

export function DialogActions({
  primaryLabel,
  primaryIcon,
  primaryDisabled = false,
  onPrimary,
  onClose,
  closeLabel = "Cancel",
}: {
  primaryLabel: string;
  primaryIcon?: ReactNode;
  primaryDisabled?: boolean;
  onPrimary: () => void;
  onClose: () => void;
  closeLabel?: string;
}) {
  return (
    <View className="mt-4 flex-row justify-end gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={closeLabel}
        onPress={onClose}
        className="rounded-md px-2.5 py-1"
      >
        <Text className="text-xs text-foreground">{closeLabel}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={primaryLabel}
        disabled={primaryDisabled}
        onPress={onPrimary}
        className={`flex-row items-center gap-1 rounded-md bg-primary px-2.5 py-1 ${primaryDisabled ? "opacity-40" : ""}`}
      >
        {primaryIcon}
        <Text className="text-xs font-medium text-primary-foreground">{primaryLabel}</Text>
      </Pressable>
    </View>
  );
}
