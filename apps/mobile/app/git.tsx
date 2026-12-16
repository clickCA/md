import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GitPanelScreen } from "../src/git/GitPanelScreen";
import { vaultManager } from "../src/lib/vaultManager";

export default function GitRoute() {
  const params = useLocalSearchParams<{ dir?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const paramDir = typeof params.dir === "string" ? params.dir : "";
  const [fallbackDir, setFallbackDir] = useState("");

  useEffect(() => {
    if (paramDir) return;
    let cancelled = false;
    void (async () => {
      const reopened = await vaultManager.reopenLastVault().catch(() => null);
      if (!cancelled && reopened) setFallbackDir(reopened);
    })();
    return () => {
      cancelled = true;
    };
  }, [paramDir]);
  const dir = paramDir || fallbackDir;

  if (!dir) {
    return (
      <View
        className="flex-1 bg-background px-4"
        style={{ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }}
      >
        <Text className="text-sm text-muted-foreground">Loading vault…</Text>
      </View>
    );
  }

  return <GitPanelScreen dir={dir} onBack={() => router.back()} />;
}
