import { useEffect, useState } from "react";

import { useLocalSearchParams, useRouter } from "expo-router";

import { vaultManager } from "../src/lib/vaultManager";
import { SettingsScreen } from "../src/settings/SettingsScreen";

export default function SettingsRoute() {
  const params = useLocalSearchParams<{ dir?: string }>();
  const router = useRouter();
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

  return <SettingsScreen dir={paramDir || fallbackDir} onBack={() => router.back()} />;
}
