import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, View } from "react-native";

import { useTheme } from "../theme/ThemeProvider";

// Centred popover card over a dimmed backdrop, as in the desktop app.
export function DialogShell({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  if (!open) return null;

  return (
    <Modal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={() => onOpenChange(false)}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{ flex: 1 }}
      >
        <View
          className="flex-1 items-center justify-center px-4"
          style={{ backgroundColor: "rgba(0,0,0,0.45)" }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss dialog"
            className="absolute inset-0"
            onPress={() => onOpenChange(false)}
          />
          <View
            className="max-h-[86%] w-full max-w-sm rounded-xl border border-border bg-popover p-5"
            style={{
              elevation: 12,
              shadowColor: "#000000",
              shadowOpacity: 0.25,
              shadowRadius: 24,
              shadowOffset: { width: 0, height: 12 },
            }}
          >
            {children}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function DialogTitle({ children }: { children: ReactNode }) {
  return (
    <Text className="mb-4 font-ui-semibold text-[17px] text-heading">{children}</Text>
  );
}

export function DialogLabel({ children }: { children: ReactNode }) {
  return (
    <Text className="mb-1.5 font-ui-medium text-[12px] text-muted-foreground">{children}</Text>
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
    <View className="mt-5 flex-row justify-end gap-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={closeLabel}
        onPress={onClose}
        className="h-10 justify-center rounded-lg px-3.5"
        style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
      >
        <Text className="font-ui-medium text-[14px] text-muted-foreground">{closeLabel}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={primaryLabel}
        disabled={primaryDisabled}
        onPress={onPrimary}
        className={`h-10 flex-row items-center gap-1.5 rounded-lg bg-primary px-4 ${primaryDisabled ? "opacity-40" : ""}`}
      >
        {primaryIcon}
        <Text className="font-ui-medium text-[14px] text-primary-foreground">{primaryLabel}</Text>
      </Pressable>
    </View>
  );
}

export const dialogInputClass =
  "mb-3 h-11 w-full rounded-lg border border-input bg-background px-3 py-2 font-ui text-[15px] text-foreground";

export function DialogError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Text className="mb-3 rounded-lg bg-destructive-soft px-3 py-2 font-ui text-[13px] leading-5 text-destructive">
      {message}
    </Text>
  );
}
