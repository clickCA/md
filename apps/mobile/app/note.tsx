import { Pressable, Text, View } from "react-native";

import { useLocalSearchParams, useRouter } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "../src/theme/ThemeProvider";

// Placeholder route until the reader lands (#145).
export default function NotePlaceholder() {
  const { path, dir } = useLocalSearchParams<{ path: string; dir?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const shown = typeof path === "string" ? path : "";

  return (
    <View
      className="flex-1 bg-background px-4"
      style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        onPress={() => router.back()}
        className="flex-row items-center gap-1 self-start p-2"
      >
        <ChevronLeft color={theme.foreground} size={24} />
        <Text className="text-sm text-foreground">Back</Text>
      </Pressable>
      <Text className="mt-4 text-lg font-semibold text-foreground" numberOfLines={2}>
        {shown}
      </Text>
      <Text className="mt-2 text-sm text-muted-foreground">Note preview is not available yet.</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="View history"
        onPress={() =>
          router.push({
            pathname: "/history",
            params: {
              path: shown,
              ...(typeof dir === "string" && dir ? { dir } : {}),
            },
          })
        }
        className="mt-4 self-start rounded-md border border-border bg-card px-3 py-2"
      >
        <Text className="text-sm font-medium text-foreground">History</Text>
      </Pressable>
    </View>
  );
}
