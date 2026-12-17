import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import {
  describeBackgroundSyncStatus,
  readBackgroundSyncStatus,
  setBackgroundSyncEnabled,
  type BackgroundSyncStatus,
} from "../lib/backgroundSync";

export interface BackgroundSyncSectionDeps {
  readStatus(): Promise<BackgroundSyncStatus>;
  setEnabled(enabled: boolean): Promise<string>;
  now?(): number;
}

const defaultDeps: BackgroundSyncSectionDeps = {
  readStatus: () => readBackgroundSyncStatus(),
  setEnabled: (enabled) => setBackgroundSyncEnabled(enabled),
};

interface BackgroundSyncView {
  status: BackgroundSyncStatus;
  lines: string[];
}

export function BackgroundSyncSection({
  deps = defaultDeps,
}: {
  deps?: BackgroundSyncSectionDeps;
}) {
  const [view, setView] = useState<BackgroundSyncView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const status = await deps.readStatus();
        if (cancelled) return;
        setView({
          status,
          lines: describeBackgroundSyncStatus(status, deps.now?.() ?? Date.now()),
        });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deps]);

  const toggle = useCallback(async () => {
    if (!view || busy) return;
    setBusy(true);
    try {
      await deps.setEnabled(!view.status.enabled);
      const status = await deps.readStatus();
      setView({
        status,
        lines: describeBackgroundSyncStatus(status, deps.now?.() ?? Date.now()),
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [busy, deps, view]);

  return (
    <View className="rounded-md border border-border bg-card px-3 py-3">
      <View className="flex-row items-center justify-between">
        <Text className="font-semibold text-foreground">Background sync</Text>
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="Background sync"
          accessibilityState={{ checked: view?.status.enabled ?? false }}
          disabled={!view || busy}
          onPress={() => void toggle()}
          className={`rounded-full border border-border px-3 py-1 ${
            view?.status.enabled ? "bg-primary" : "bg-background"
          } ${!view || busy ? "opacity-50" : ""}`}
        >
          <Text
            className={`text-sm font-medium ${
              view?.status.enabled ? "text-primary-foreground" : "text-foreground"
            }`}
          >
            {view?.status.enabled ? "On" : "Off"}
          </Text>
        </Pressable>
      </View>

      {(view?.lines ?? ["Background sync: loading…"]).map((line) => (
        <Text key={line} className="mt-1 text-sm text-muted-foreground">
          {line}
        </Text>
      ))}

      <Text className="mt-2 text-[11px] text-muted-foreground">
        Android decides when background work runs: Doze, battery saver and background-data limits
        can delay it for hours or skip it entirely. The status above only reports runs that actually
        happened; md never claims a sync the OS did not run.
      </Text>

      {error ? <Text className="mt-1 text-xs text-destructive">{error}</Text> : null}
    </View>
  );
}
