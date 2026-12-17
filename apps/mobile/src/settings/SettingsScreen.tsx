import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { ChevronLeft, Moon, RotateCcw, Sun, Type, Vault } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "../theme/ThemeProvider";
import { usePreferences } from "./PreferencesProvider";
import {
  CODE_SIZE_LIMITS,
  READER_SIZE_LIMITS,
  THEME_PREFERENCES,
  type ThemePreference,
} from "./preferences";
import { useVaultSettings } from "./useVaultSettings";

const THEME_LABELS: Record<ThemePreference, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="mb-4 rounded-lg border border-border bg-card p-3">
      <View className="mb-2 flex-row items-center gap-2">
        {icon}
        <Text className="text-sm font-semibold text-foreground">{title}</Text>
      </View>
      {children}
    </View>
  );
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  const { theme } = useTheme();
  return (
    <View className="mb-2 flex-row items-center justify-between gap-3">
      <Text className="min-w-0 flex-1 text-xs text-muted-foreground">{label}</Text>
      <View className="flex-row items-center rounded-md border border-border">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label.toLowerCase()}`}
          disabled={value <= min}
          onPress={() => onChange(value - 1)}
          className={`px-2 py-1 ${value <= min ? "opacity-40" : ""}`}
          style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
        >
          <Text className="text-sm text-foreground">−</Text>
        </Pressable>
        <Text className="w-8 text-center font-mono text-xs text-foreground">{value}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label.toLowerCase()}`}
          disabled={value >= max}
          onPress={() => onChange(value + 1)}
          className={`px-2 py-1 ${value >= max ? "opacity-40" : ""}`}
          style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
        >
          <Text className="text-sm text-foreground">+</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Settings screen (#154): appearance (system/light/dark applied through
 * the existing `ThemeProvider` override), reading typography (persisted
 * locally and applied to the reader immediately), and vault settings
 * (path, remote, and the selective-sync toggle over
 * `vault_set_sync_excluded`).
 */
export function SettingsScreen({ dir, onBack }: { dir: string; onBack(): void }) {
  const { theme, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { preferences, setTheme, setReaderSize, setCodeSize, resetTypography } = usePreferences();
  const vault = useVaultSettings(dir);

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="flex-row items-center border-b border-border bg-panel px-3 py-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          className="flex-row items-center p-2"
          style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
        >
          <ChevronLeft color={theme.foreground} size={24} />
        </Pressable>
        <Text className="ml-1 text-base font-semibold text-foreground">Settings</Text>
      </View>

      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: insets.bottom + 32,
        }}
      >
        <Section title="Appearance" icon={<Sun color={theme.primary} size={16} />}>
          <Text className="mb-2 text-xs text-muted-foreground">
            Follow the system theme or force one. Applies immediately.
          </Text>
          <View className="flex-row gap-2">
            {THEME_PREFERENCES.map((preference) => {
              const selected = preferences.theme === preference;
              return (
                <Pressable
                  key={preference}
                  accessibilityRole="radio"
                  accessibilityLabel={`Theme: ${THEME_LABELS[preference]}`}
                  accessibilityState={{ selected }}
                  onPress={() => setTheme(preference)}
                  className={`flex-1 items-center rounded-md border px-2 py-2 ${
                    selected ? "border-primary bg-primary/15" : "border-border bg-background"
                  }`}
                >
                  <Text
                    className={`text-xs ${
                      selected ? "font-semibold text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {THEME_LABELS[preference]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text className="mt-2 text-[11px] text-muted-foreground">
            {`Resolved now: ${scheme === "dark" ? "dark" : "light"}`}
          </Text>
        </Section>

        <Section title="Reading" icon={<Type color={theme.primary} size={16} />}>
          <Stepper
            label="Text size"
            value={preferences.reader.size}
            min={READER_SIZE_LIMITS.min}
            max={READER_SIZE_LIMITS.max}
            onChange={setReaderSize}
          />
          <Stepper
            label="Code size"
            value={preferences.reader.codeSize}
            min={CODE_SIZE_LIMITS.min}
            max={CODE_SIZE_LIMITS.max}
            onChange={setCodeSize}
          />
          <Text
            className="mt-1 rounded-md border border-border bg-background px-3 py-2 text-foreground"
            style={{ fontSize: preferences.reader.size, lineHeight: preferences.reader.size * 1.5 }}
          >
            A quiet, comfortable measure makes long notes easier to read.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reset typography"
            onPress={resetTypography}
            className="mt-2 flex-row items-center gap-1 self-start px-1 py-1"
          >
            <RotateCcw color={theme["muted-foreground"]} size={12} />
            <Text className="text-xs text-muted-foreground">Reset to defaults</Text>
          </Pressable>
        </Section>

        <Section title="Vault" icon={<Vault color={theme.primary} size={16} />}>
          {dir ? (
            <>
              <Text className="text-xs text-muted-foreground">Folder</Text>
              <Text className="mb-2 font-mono text-[11px] text-foreground" numberOfLines={2}>
                {dir}
              </Text>
              <Text className="text-xs text-muted-foreground">Remote</Text>
              <Text className="mb-2 font-mono text-[11px] text-foreground" numberOfLines={1}>
                {vault.git?.remoteUrl ?? "No remote (local-only vault)"}
              </Text>
              <Text className="mb-3 text-xs text-muted-foreground">
                {vault.git?.branch ? `Branch: ${vault.git.branch}` : "Branch: unknown"}
                {vault.status?.pending ? " · uncommitted changes" : ""}
              </Text>

              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="Sync excluded files"
                accessibilityState={{ checked: vault.status?.syncExcluded ?? false }}
                disabled={vault.busy || vault.loading || !vault.status}
                onPress={() => void vault.setSyncExcluded(!(vault.status?.syncExcluded ?? false))}
                className="flex-row items-center gap-2 rounded-md border border-border px-2 py-2"
              >
                <View
                  className={`h-4 w-7 justify-center rounded-full px-0.5 ${
                    vault.status?.syncExcluded ? "bg-primary" : "bg-border"
                  }`}
                >
                  <View
                    className={`size-3 rounded-full bg-background ${
                      vault.status?.syncExcluded ? "self-end" : "self-start"
                    }`}
                  />
                </View>
                <Text className="min-w-0 flex-1 text-xs text-foreground">
                  {vault.status?.syncExcluded
                    ? "Syncing excluded files too"
                    : "Excluded files stay out of sync"}
                </Text>
              </Pressable>
              <Text className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                {".quireignore at the vault root decides which paths are excluded. With this off " +
                  "they are skipped by commits, pushes and merges on this device; turning it on " +
                  "runs a full sync. Nothing is lost either way."}
              </Text>
              {vault.error ? (
                <View className="mt-2 flex-row items-center gap-2">
                  <Text className="min-w-0 flex-1 text-xs text-destructive">
                    {`[${vault.error.code}] ${vault.error.message}`}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Retry vault settings"
                    onPress={vault.reload}
                    className="rounded-md border border-border px-2 py-1"
                  >
                    <Text className="text-xs text-foreground">Retry</Text>
                  </Pressable>
                </View>
              ) : null}
            </>
          ) : (
            <Text className="text-xs text-muted-foreground">
              Open a vault to edit its settings.
            </Text>
          )}
        </Section>

        {scheme === "dark" ? (
          <View className="flex-row items-center justify-center gap-2 py-2">
            <Moon color={theme["muted-foreground"]} size={12} />
            <Text className="text-[11px] text-muted-foreground">
              Dark theme is active. Preferences are stored on this device.
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
