import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";

import { ArrowLeftIcon } from "@solar-icons/react-native/linear/arrow-left";
import { CheckIcon } from "@solar-icons/react-native/linear/check";
import { PaletteIcon } from "@solar-icons/react-native/linear/palette";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ACCENTS, accentById, type AccentId } from "../theme/accents";
import { useTheme } from "../theme/ThemeProvider";
import { launcherIconVariantsSupported } from "../../modules/native-app-icon";

/**
 * Settings screen. Holds the Theme color picker: picking an accent recolours
 * the app immediately and, on Android, switches the launcher icon to the
 * matching variant (same palette from src/theme/accents.json). The choice is
 * saved by onAccentChange.
 */
export function SettingsPanel({
  visible,
  onClose,
  onAccentChange,
}: {
  visible: boolean;
  onClose(): void;
  /** Applies + saves the accent and returns whether the launcher icon switched. */
  onAccentChange: (accent: AccentId) => Promise<boolean>;
}) {
  const { theme, accent, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  // The latest tap wins; the hint only reports the launcher-icon outcome
  // where runtime icon switching exists (Android).
  const accentRequestRef = useRef(0);
  const [iconSyncFailed, setIconSyncFailed] = useState(false);
  const activeAccent = accentById(accent);

  useEffect(() => {
    if (visible) setIconSyncFailed(false);
  }, [visible]);

  const selectAccent = useCallback(
    async (next: AccentId) => {
      if (next === accent) return;
      const request = ++accentRequestRef.current;
      setIconSyncFailed(false);
      const iconUpdated = await onAccentChange(next);
      if (accentRequestRef.current !== request) return;
      setIconSyncFailed(launcherIconVariantsSupported && !iconUpdated);
    },
    [accent, onAccentChange],
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
        <View className="h-12 flex-row items-center border-b border-border pl-1 pr-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={onClose}
            className="h-11 flex-row items-center gap-0.5 rounded-full pr-3"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <ArrowLeftIcon color={theme.foreground} size={20} />
            <Text className="font-ui text-[15px] text-foreground">Back</Text>
          </Pressable>
          <Text className="flex-1 font-ui-semibold text-[17px] text-heading">Settings</Text>
        </View>

        <ScrollView
          className="flex-1"
          contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}
        >
          <View className="mx-4 mt-4 rounded-xl border border-border bg-card p-4">
            <View className="flex-row items-center gap-2.5">
              <View className="h-9 w-9 items-center justify-center rounded-[10px] bg-primary-soft">
                <PaletteIcon color={theme.primary} size={19} />
              </View>
              <View className="min-w-0 flex-1">
                <Text className="font-ui-semibold text-[15px] text-heading">Theme color</Text>
                <Text
                  accessibilityLabel={`Current theme color ${activeAccent.label}`}
                  className="mt-0.5 font-ui text-[12px] text-muted-foreground"
                >
                  Current: {activeAccent.label}
                </Text>
              </View>
            </View>
            <Text className="mt-3 font-ui text-[12.5px] leading-5 text-muted-foreground">
              Pick an accent. Links, tags, selections and highlights recolour instantly, and on
              Android your home-screen icon changes to match. Buttons stay black and white.
            </Text>

            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Theme color"
              className="mt-4 flex-row flex-wrap"
            >
              {ACCENTS.map((entry) => {
                const selected = entry.id === accent;
                const swatch = isDark ? entry.darkPrimary : entry.lightPrimary;
                return (
                  <Pressable
                    key={entry.id}
                    accessibilityRole="radio"
                    accessibilityLabel={`${entry.label} theme color`}
                    accessibilityState={{ selected, checked: selected }}
                    onPress={() => void selectAccent(entry.id)}
                    className="mb-2 w-1/4 items-center gap-1.5 py-1.5"
                  >
                    <View
                      className="size-[48px] items-center justify-center rounded-full border-2"
                      style={{ borderColor: selected ? swatch : "transparent" }}
                    >
                      <View
                        className="size-[34px] items-center justify-center rounded-full"
                        style={{ backgroundColor: swatch }}
                      >
                        {selected ? (
                          <CheckIcon color={isDark ? "#101828" : "#ffffff"} size={18} />
                        ) : null}
                      </View>
                    </View>
                    <Text
                      className={
                        selected
                          ? "font-ui-semibold text-[12px] text-heading"
                          : "font-ui text-[12px] text-muted-foreground"
                      }
                    >
                      {entry.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text
              className={`mt-1 font-ui text-[11.5px] leading-4 ${
                iconSyncFailed ? "text-modified" : "text-muted-foreground"
              }`}
            >
              {iconSyncFailed
                ? "Theme saved, but the launcher icon didn't update. Pick it again to retry."
                : "Orange is the default. On Android the launcher icon follows this colour — the home screen refreshes, so reopen md if it closes."}
            </Text>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
