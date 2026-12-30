import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, View } from "react-native";

import { Button } from "./ui";

// Centred popover card over a dimmed backdrop, as in the desktop app.
export function DialogShell({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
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
            onPress={onClose}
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
  return <Text className="mb-4 font-ui-semibold text-[17px] text-heading">{children}</Text>;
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
  return (
    <View className="mt-5 flex-row justify-end gap-1.5">
      <Button label={closeLabel} variant="ghost" pressed="accent" onPress={onClose}
        className="h-10 justify-center px-3.5" textClassName="font-ui-medium text-[14px]"
        toneClass="text-muted-foreground" />
      <Button label={primaryLabel} icon={primaryIcon} disabled={primaryDisabled} onPress={onPrimary}
        className="h-10 gap-1.5 px-4" textClassName="font-ui-medium text-[14px]" />
    </View>
  );
}

export function DialogError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Text className="mb-3 rounded-lg bg-destructive-soft px-3 py-2 font-ui text-[13px] leading-5 text-destructive">
      {message}
    </Text>
  );
}
