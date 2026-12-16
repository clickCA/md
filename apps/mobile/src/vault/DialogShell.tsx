import type { ReactNode } from "react";
import { Modal, Pressable, Text, View } from "react-native";

import { useRegisterOverlay } from "../shell/OverlayStackProvider";
import { useTheme } from "../theme/ThemeProvider";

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
      {/* Web Modal: bg-background/50 backdrop + a popover card capped at
          86dvh that scrolls instead of clipping. */}
      <View className="flex-1 items-center justify-center bg-background/50 px-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss dialog"
          className="absolute inset-0"
          onPress={() => onOpenChange(false)}
        />
        <View
          className="max-h-[86%] w-full max-w-sm rounded-lg border border-border bg-popover p-4 text-popover-foreground"
          style={{
            elevation: 8,
            shadowColor: "#000000",
            shadowOpacity: 0.25,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: 12 },
          }}
        >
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
  const { theme } = useTheme();
  return (
    <View className="mt-4 flex-row justify-end gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={closeLabel}
        onPress={onClose}
        className="justify-center rounded-md px-2.5 py-2"
        style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
      >
        <Text className="font-ui text-xs text-foreground">{closeLabel}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={primaryLabel}
        disabled={primaryDisabled}
        onPress={onPrimary}
        className={`flex-row items-center gap-1 rounded-md bg-primary px-2.5 py-2 ${primaryDisabled ? "opacity-40" : ""}`}
      >
        {primaryIcon}
        <Text className="font-ui text-xs text-primary-foreground">{primaryLabel}</Text>
      </Pressable>
    </View>
  );
}
