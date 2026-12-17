import { Text, View } from "react-native";

import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { HistoryScreen } from "../src/history/HistoryScreen";
import { registerMobileSharedHosts } from "../src/lib/sharedHost";
import { useVaultDir } from "../src/vault/useVaultDir";

registerMobileSharedHosts();

export default function HistoryRoute() {
  const params = useLocalSearchParams<{ path?: string; dir?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const paramDir = typeof params.dir === "string" ? params.dir : "";
  const { dir, phase } = useVaultDir(paramDir);

  const path = typeof params.path === "string" && params.path ? params.path : null;

  if (!dir) {
    return (
      <View
        className="flex-1 bg-background px-4"
        style={{ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }}
      >
        <Text className="text-sm text-muted-foreground">
          {phase === "probing" ? "Loading vault…" : "No vault is open."}
        </Text>
      </View>
    );
  }

  return <HistoryScreen dir={dir} path={path} onBack={() => router.back()} />;
}
