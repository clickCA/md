import { Pressable, ScrollView, Text, View } from "react-native";

import { useRouter } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BackgroundSyncSection } from "../src/sync/BackgroundSyncSection";
import { useTheme } from "../src/theme/ThemeProvider";

export default function BackgroundSyncRoute() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom }}
    >
      <View className="flex-row items-center gap-1 px-3">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          className="flex-row items-center gap-1 p-2"
        >
          <ChevronLeft color={theme.foreground} size={24} />
          <Text className="text-sm text-foreground">Back</Text>
        </Pressable>
        <Text className="flex-1 text-lg font-semibold text-foreground">Background sync</Text>
      </View>

      <ScrollView className="mt-2 flex-1" contentContainerStyle={{ paddingBottom: 24 }}>
        <View className="mx-4">
          <BackgroundSyncSection />
        </View>
      </ScrollView>
    </View>
  );
}
