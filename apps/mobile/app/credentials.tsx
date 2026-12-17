import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, useColorScheme, View } from "react-native";

import { KeyRound } from "lucide-react-native";
import { useRouter } from "expo-router";

import { clearCredentials, credentialPresence, saveCredentials } from "../src/lib/credentials";
import { toVaultError } from "../src/lib/ipc";
import { syncNowWithDefaults } from "../src/lib/syncNow";
import { themeForScheme } from "../src/theme/theme";

/**
 * Credentials spike screen (#128): saves a username/password pair
 * into SecureStore (Keystore) and runs one sync with them. Status
 * lines report presence only (`saved`/`missing`) — values are never
 * rendered, logged, or prefilled back into the inputs.
 */
export default function CredentialsScreen() {
  const theme = themeForScheme(useColorScheme());
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [presence, setPresence] = useState<{ username: boolean; password: boolean }>({
    username: false,
    password: false,
  });
  const [lines, setLines] = useState<string[]>(["checking secure store…"]);
  const [busy, setBusy] = useState(false);

  const log = useCallback((line: string) => {
    console.log(`[md-credentials] ${line}`);
    setLines((previous) => [...previous.slice(-30), line]);
  }, []);

  const refreshPresence = useCallback(async () => {
    const next = await credentialPresence();
    setPresence(next);
    return next;
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const next = await refreshPresence();
        log(
          `secure store: username=${next.username ? "saved" : "missing"} ` +
            `password=${next.password ? "saved" : "missing"}`,
        );
      } catch (error) {
        log(`secure store unavailable [${toVaultError(error).code}]`);
      }
    })();
  }, [log, refreshPresence]);

  const save = useCallback(async () => {
    setBusy(true);
    try {
      await saveCredentials({ username: username.trim(), password });
      setPassword("");
      const next = await refreshPresence();
      log(
        `saved to secure store: username=${next.username ? "saved" : "missing"} ` +
          `password=${next.password ? "saved" : "missing"}`,
      );
    } catch (error) {
      const { code, message } = toVaultError(error);
      log(`save failed [${code}] ${message}`);
    } finally {
      setBusy(false);
    }
  }, [log, password, refreshPresence, username]);

  const saveAndSync = useCallback(async () => {
    setBusy(true);
    try {
      await saveCredentials({ username: username.trim(), password });
      setPassword("");
      log("saved to secure store — running one sync with them…");
      const outcome = await syncNowWithDefaults();
      log(
        `sync done: action=${outcome.action ?? "?"} conflicts=${outcome.conflictCount} ` +
          `in ${outcome.elapsedMs}ms (credentials read per call, not logged)`,
      );
      await refreshPresence();
    } catch (error) {
      const { code, message } = toVaultError(error);
      log(`sync failed [${code}] ${message}`);
    } finally {
      setBusy(false);
    }
  }, [log, password, refreshPresence, username]);

  const clear = useCallback(async () => {
    setBusy(true);
    try {
      await clearCredentials();
      setUsername("");
      setPassword("");
      await refreshPresence();
      log("cleared secure store");
    } catch (error) {
      const { code, message } = toVaultError(error);
      log(`clear failed [${code}] ${message}`);
    } finally {
      setBusy(false);
    }
  }, [log, refreshPresence]);

  return (
    <ScrollView className="flex-1 bg-background px-4 pt-12">
      <View className="flex-row items-center">
        <KeyRound color={theme.primary} size={28} />
        <Text className="ml-2 font-ui-semibold text-lg text-foreground">
          Sync credentials (#128 spike)
        </Text>
      </View>
      <Text className="mt-1 font-ui text-sm text-muted-foreground">
        Stored only in SecureStore (Keystore); read per sync, never logged, never written by the
        engine to the vault.
      </Text>
      <Text className="mt-2 font-ui text-sm text-muted-foreground">
        username: {presence.username ? "saved" : "missing"} · password:{" "}
        {presence.password ? "saved" : "missing"}
      </Text>

      <Text className="mt-5 font-ui-semibold text-sm text-foreground">Username</Text>
      <TextInput
        value={username}
        onChangeText={setUsername}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="git username"
        placeholderTextColor={theme["muted-foreground"]}
        accessibilityLabel="Username"
        className="mt-1 rounded-md border border-input bg-muted px-2 py-2 font-ui text-sm text-foreground"
      />
      <Text className="mt-4 font-ui-semibold text-sm text-foreground">Password</Text>
      <TextInput
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="password / token"
        placeholderTextColor={theme["muted-foreground"]}
        accessibilityLabel="Password"
        className="mt-1 rounded-md border border-input bg-muted px-2 py-2 font-ui text-sm text-foreground"
      />

      <View className="mt-5 flex-row flex-wrap gap-2">
        <SpikeButton label="Save" disabled={busy} onPress={() => void save()} />
        <SpikeButton label="Save & sync now" disabled={busy} onPress={() => void saveAndSync()} />
        <SpikeButton label="Clear" disabled={busy} onPress={() => void clear()} />
        <SpikeButton label="Back" disabled={busy} onPress={() => router.back()} />
      </View>

      <Text className="mt-5 font-ui-semibold text-sm text-foreground">Log</Text>
      {lines.map((line, index) => (
        <Text key={`${index}-${line}`} className="font-code text-xs text-muted-foreground">
          {line}
        </Text>
      ))}
    </ScrollView>
  );
}

function SpikeButton({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className={`h-10 flex-row items-center rounded-md bg-primary px-3 ${disabled ? "opacity-40" : ""}`}
    >
      <Text className="font-ui-medium text-sm text-primary-foreground">{label}</Text>
    </Pressable>
  );
}
