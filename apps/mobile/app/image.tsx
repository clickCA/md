import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, Text, View } from "react-native";

import { useLocalSearchParams, useRouter } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { defaultNoteReaderDeps, resolveVaultImage } from "../src/reader/useNoteReader";
import { useTheme } from "../src/theme/ThemeProvider";

// Stub viewer until #151 adds pinch/zoom.
export default function ImageRoute() {
  const params = useLocalSearchParams<{ src: string; dir?: string; alt?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const src = typeof params.src === "string" ? params.src : "";
  const dir = typeof params.dir === "string" ? params.dir : "";
  const alt = typeof params.alt === "string" ? params.alt : "";
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!src) return;
    resolveVaultImage(defaultNoteReaderDeps, dir, src)
      .then((resolved) => {
        if (!cancelled) setUri(resolved);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [dir, src]);

  const label = alt.trim() || src.split("/").pop() || src;
  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }}
    >
      <View className="flex-row items-center gap-1 px-3 py-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          className="p-2"
          style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
        >
          <ChevronLeft color={theme.foreground} size={24} />
        </Pressable>
        <Text className="min-w-0 flex-1 text-sm font-medium text-foreground" numberOfLines={1}>
          {label}
        </Text>
      </View>
      {uri ? (
        <Image
          source={{ uri }}
          accessibilityLabel={label}
          style={{ flex: 1, width: "100%" }}
          resizeMode="contain"
        />
      ) : failed ? (
        <Text className="px-6 py-8 text-sm text-destructive">Image failed to load.</Text>
      ) : (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={theme.primary} />
        </View>
      )}
    </View>
  );
}
