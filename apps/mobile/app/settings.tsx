import { Text, View } from "react-native";

import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SettingsScreen } from "../src/settings/SettingsScreen";
import { useVaultDir } from "../src/vault/useVaultDir";

export default function SettingsRoute() {
  const params = useLocalSearchParams<{ dir?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const paramDir = typeof params.dir === "string" ? params.dir : "";
  const { dir, phase } = useVaultDir(paramDir);

  if (!dir && phase === "probing") {
    return (
      <View
        className="flex-1 bg-background px-4"
        style={{ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }}
      >
        <Text className="text-sm text-muted-foreground">Loading vault…</Text>
      </View>
    );
  }

  // App-wide preferences (theme, typography) still work with no vault open.
  return <SettingsScreen dir={dir} onBack={() => router.back()} />;
}
