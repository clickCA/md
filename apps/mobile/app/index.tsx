import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, useColorScheme, View } from "react-native";

import { Link, useRouter } from "expo-router";
import { NotebookText } from "lucide-react-native";

import {
  registerBackgroundSync,
  runBackgroundSyncOnce,
  triggerBackgroundSyncForTesting,
} from "../src/lib/backgroundSync";
import { toVaultError, vaultIpc } from "../src/lib/ipc";
import { themeForScheme } from "../src/theme/theme";

/**
 * Engine-bridge spike dev screen (#126): proves React Native JS can
 * drive the Rust engine in `libvault_ffi.so` through the vault-ffi
 * Expo module — stateless `invoke('note_list')` round-trips, a
 * session whose events stream back to JS, and a ×20 latency measure
 * whose numbers land in the log (`make android-log`) for the ADR.
 * This screen is spike scaffolding, not product UI (#141 replaces it).
 */

const MEASURE_ROUNDS = 20;
const MAX_NOTES_SHOWN = 100;

function errorLine(error: unknown): string {
  const { code, message } = toVaultError(error);
  return `error [${code}] ${message}`;
}

export default function Index() {
  const router = useRouter();
  const theme = themeForScheme(useColorScheme());
  const [lines, setLines] = useState<string[]>(["starting…"]);
  const [notes, setNotes] = useState<string[]>([]);
  const [events, setEvents] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const dirRef = useRef<string | null>(null);

  const log = useCallback((line: string) => {
    // Logcat is the spike's measurement record — mirror every line.
    console.log(`[vault-ffi] ${line}`);
    setLines((previous) => [...previous.slice(-60), line]);
  }, []);

  const refreshNotes = useCallback(async () => {
    const dir = dirRef.current;
    if (!dir) return;
    const started = Date.now();
    const listed = await vaultIpc.invoke<string[]>("note_list", { dir });
    const elapsed = Date.now() - started;
    setNotes(listed);
    log(`note_list: ${listed.length} note(s) in ${elapsed}ms`);
  }, [log]);

  const measure = useCallback(async () => {
    const dir = dirRef.current;
    if (!dir) return;
    setBusy(true);
    try {
      const samples: number[] = [];
      for (let round = 1; round <= MEASURE_ROUNDS; round++) {
        const started = Date.now();
        await vaultIpc.invoke<string[]>("note_list", { dir });
        const elapsed = Date.now() - started;
        samples.push(elapsed);
        console.log(`[vault-ffi] measure note_list #${round} ${elapsed}ms`);
      }
      const total = samples.reduce((sum, value) => sum + value, 0);
      const summary =
        `measure ×${MEASURE_ROUNDS}: first=${samples[0]}ms min=${Math.min(...samples)}ms ` +
        `avg=${(total / samples.length).toFixed(1)}ms max=${Math.max(...samples)}ms`;
      log(summary);
      await refreshNotes();
    } catch (error) {
      log(errorLine(error));
    } finally {
      setBusy(false);
    }
  }, [log, refreshNotes]);

  const seedNotes = useCallback(async () => {
    setBusy(true);
    try {
      for (const name of ["seed-a.md", "seed-b.md"]) {
        await vaultIpc.sessionInvoke("note_write", {
          path: name,
          content: `# ${name}\n\nSeeded from the spike dev screen.\n`,
        });
      }
      log("seeded seed-a.md, seed-b.md via sessionInvoke(note_write)");
      await refreshNotes();
    } catch (error) {
      log(errorLine(error));
    } finally {
      setBusy(false);
    }
  }, [log, refreshNotes]);

  // #128 native-integrations spike controls: register the WorkManager
  // task, fire it immediately (debug builds), and run the same
  // headless entry point in-process so both paths are exercisable.
  const registerBackground = useCallback(async () => {
    setBusy(true);
    try {
      log(await registerBackgroundSync());
    } catch (error) {
      log(errorLine(error));
    } finally {
      setBusy(false);
    }
  }, [log]);

  const runBackgroundOnce = useCallback(async () => {
    setBusy(true);
    try {
      const result = await runBackgroundSyncOnce();
      log(
        result.ok
          ? `background sync once: ok action=${result.action ?? "?"} in ${result.elapsedMs}ms`
          : `background sync once: FAILED [${result.code}] ${result.message}`,
      );
    } catch (error) {
      log(errorLine(error));
    } finally {
      setBusy(false);
    }
  }, [log]);

  const triggerBackground = useCallback(async () => {
    setBusy(true);
    try {
      const fired = await triggerBackgroundSyncForTesting();
      log(`triggerTaskWorkerForTestingAsync fired=${fired} (see logcat [md-background-sync])`);
    } catch (error) {
      log(errorLine(error));
    } finally {
      setBusy(false);
    }
  }, [log]);

  useEffect(() => {
    let cancelled = false;
    let subscription: { remove(): void } | undefined;

    void (async () => {
      try {
        const dir = vaultIpc.defaultVaultDir();
        dirRef.current = dir;
        if (!cancelled) log(`vault: ${dir}`);

        const makeStarted = Date.now();
        await vaultIpc.invoke("vault_make", { dir });
        if (!cancelled) {
          log(`vault_make ${Date.now() - makeStarted}ms (first call loads the .so)`);
        }

        await vaultIpc.sessionOpen(dir);
        if (!cancelled) log("session open — events poll every 500ms");

        subscription = vaultIpc.onVaultEvent((event) => {
          if (cancelled) return;
          const rendered = JSON.stringify(event);
          console.log(`[vault-ffi] event ${rendered}`);
          setEvents((previous) => [...previous.slice(-40), rendered]);
        });

        if (!cancelled) await refreshNotes();
      } catch (error) {
        if (!cancelled) log(errorLine(error));
      }
    })();

    return () => {
      cancelled = true;
      subscription?.remove();
      void vaultIpc.sessionClose().catch(() => undefined);
    };
    // Mount-once spike initialization (refreshNotes/log are stable).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [log, refreshNotes]);

  return (
    <View className="flex-1 bg-background px-4 pt-12">
      <View className="flex-row items-center">
        <NotebookText color={theme.primary} size={28} />
        <Text className="ml-2 text-2xl font-semibold text-foreground">
          md — engine bridge spike
        </Text>
      </View>
      <Text className="mt-1 text-muted-foreground">
        invoke(&apos;note_list&apos;) over libvault_ffi.so · vault: {dirRef.current ?? "…"}
      </Text>

      <View className="mt-3">
        <SpikeButton
          label="Open shell-feel spike (#129)"
          onPress={() => router.push("/shell-spike")}
        />
        <SpikeButton
          label="Open editor-feel spike (#130)"
          onPress={() => router.push("/editor-spike")}
        />
      </View>

      <View className="mt-4 flex-row gap-2">
        <SpikeButton label="Refresh notes" disabled={busy} onPress={() => void refreshNotes()} />
        <SpikeButton
          label={`Measure ×${MEASURE_ROUNDS}`}
          disabled={busy}
          onPress={() => void measure()}
        />
        <SpikeButton label="Seed notes" disabled={busy} onPress={() => void seedNotes()} />
      </View>
      <Text className="mt-4 font-semibold text-foreground">Native integrations spike (#128)</Text>
      <View className="mt-2 flex-row flex-wrap gap-2">
        <SpikeButton
          label="Register background sync"
          disabled={busy}
          onPress={() => void registerBackground()}
        />
        <SpikeButton
          label="Trigger worker now"
          disabled={busy}
          onPress={() => void triggerBackground()}
        />
        <SpikeButton
          label="Run sync once"
          disabled={busy}
          onPress={() => void runBackgroundOnce()}
        />
      </View>
      <View className="mt-2 flex-row gap-2">
        <Link href="/credentials" className="text-primary">
          Credentials screen →
        </Link>
        <Link href="/share" className="text-primary">
          Share-in capture →
        </Link>
      </View>

      <ScrollView className="mt-4 flex-1" contentContainerStyle={{ paddingBottom: 24 }}>
        <Text className="font-semibold text-foreground">
          Notes ({notes.length}
          {notes.length > MAX_NOTES_SHOWN ? `, showing ${MAX_NOTES_SHOWN}` : ""})
        </Text>
        {notes.slice(0, MAX_NOTES_SHOWN).map((note) => (
          <Text key={note} className="text-muted-foreground">
            {note}
          </Text>
        ))}

        <Text className="mt-5 font-semibold text-foreground">Session events ({events.length})</Text>
        {events.length === 0 ? (
          <Text className="text-muted-foreground">
            none yet — edit a note on disk (adb shell run-as …) to see one
          </Text>
        ) : (
          events.map((event, index) => (
            <Text key={`${index}-${event}`} className="text-muted-foreground">
              {event}
            </Text>
          ))
        )}

        <Text className="mt-5 font-semibold text-foreground">Log</Text>
        {lines.map((line, index) => (
          <Text key={`${index}-${line}`} className="text-muted-foreground">
            {line}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}

function SpikeButton({
  label,
  disabled = false,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className={`rounded-lg bg-primary px-3 py-2 ${disabled ? "opacity-50" : ""}`}
    >
      <Text className="font-medium text-primary-foreground">{label}</Text>
    </Pressable>
  );
}
