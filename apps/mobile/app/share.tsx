import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, useColorScheme, View } from "react-native";

import { Share2 } from "lucide-react-native";
import { useRouter } from "expo-router";
import { useShareIntent } from "expo-share-intent";

import { toVaultError } from "../src/lib/ipc";
import {
  extractSharedText,
  saveSharedTextDefault,
  suggestedSharePath,
} from "../src/lib/shareCapture";
import { themeForScheme } from "../src/theme/theme";

/**
 * Share-in capture sheet (#128 spike): `ACTION_SEND` text/plain or
 * text/markdown arrives via `expo-share-intent` (`useShareIntent`
 * reads the native module the config plugin wired into
 * MainActivity). Saving writes a Markdown note through `note_write`.
 * The manual text field exists so the same save path is exercisable
 * without a sender app (and on the emulator via adb input).
 */
export default function ShareScreen() {
  const theme = themeForScheme(useColorScheme());
  const router = useRouter();
  const { hasShareIntent, shareIntent, resetShareIntent, error } = useShareIntent();
  const [manualText, setManualText] = useState("");
  const [path, setPath] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const sharedText = useMemo(
    () => (hasShareIntent ? extractSharedText(shareIntent) : null),
    [hasShareIntent, shareIntent],
  );
  const title = shareIntent.meta?.title ?? null;
  const effectiveText = sharedText ?? manualText;

  const log = useCallback((line: string) => {
    console.log(`[md-share] ${line}`);
    setLines((previous) => [...previous.slice(-30), line]);
  }, []);

  useEffect(() => {
    if (hasShareIntent && sharedText) {
      log(`received share intent (${shareIntent.type ?? "text"}, ${sharedText.length} chars)`);
      setPath((current) => current || suggestedSharePath(sharedText, title));
    }
    // Log once per arrival; sharedText/title are the arrival payload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasShareIntent]);

  const save = useCallback(async () => {
    const text = effectiveText.trim();
    if (!text) {
      log("nothing to save yet — share text to md or type some above");
      return;
    }
    setBusy(true);
    try {
      const written = await saveSharedTextDefault(text, {
        title: sharedText ? title : null,
        path: path.trim() || undefined,
      });
      log(`saved note: ${written}`);
      if (sharedText) resetShareIntent();
    } catch (saveError) {
      const { code, message } = toVaultError(saveError);
      log(`save failed [${code}] ${message}`);
    } finally {
      setBusy(false);
    }
  }, [effectiveText, log, path, resetShareIntent, sharedText, title]);

  return (
    <ScrollView className="flex-1 bg-background px-4 pt-12">
      <View className="flex-row items-center">
        <Share2 color={theme.primary} size={28} />
        <Text className="ml-2 font-ui-semibold text-lg text-foreground">
          Share-in capture (#128 spike)
        </Text>
      </View>
      <Text className="mt-1 font-ui text-sm text-muted-foreground">
        {hasShareIntent
          ? (error ?? "shared text received — review, then save as a note")
          : "No share intent yet. From another app: Share → md (text/plain or text/markdown)."}
      </Text>

      {sharedText ? (
        <>
          <Text className="mt-5 font-ui-semibold text-sm text-foreground">Shared text</Text>
          <Text className="mt-1 font-ui text-sm text-foreground">{sharedText}</Text>
        </>
      ) : (
        <>
          <Text className="mt-5 font-ui-semibold text-sm text-foreground">Text to capture</Text>
          <TextInput
            value={manualText}
            onChangeText={setManualText}
            multiline
            accessibilityLabel="Text to capture"
            placeholder="Type or paste markdown to save as a note"
            placeholderTextColor={theme["muted-foreground"]}
            className="mt-1 min-h-24 rounded-md border border-input bg-muted px-2 py-2 font-ui text-sm text-foreground"
          />
        </>
      )}

      <Text className="mt-4 font-ui-semibold text-sm text-foreground">Vault path</Text>
      <TextInput
        value={path}
        onChangeText={setPath}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Vault path"
        placeholder="inbox/share-….md"
        placeholderTextColor={theme["muted-foreground"]}
        className="mt-1 rounded-md border border-input bg-muted px-2 py-2 font-ui text-sm text-foreground"
      />

      <View className="mt-5 flex-row flex-wrap gap-2">
        <SpikeButton label="Save note" disabled={busy} onPress={() => void save()} />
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
