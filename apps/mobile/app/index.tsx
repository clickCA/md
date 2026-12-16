import { NotebookText } from "lucide-react-native";
import { Text, useColorScheme, View } from "react-native";

import { themeForScheme } from "../src/theme/theme";

export default function Index() {
  const theme = themeForScheme(useColorScheme());
  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      <NotebookText color={theme.primary} size={40} />
      <Text className="mt-4 text-4xl font-semibold text-foreground">md</Text>
      <Text className="mt-2 text-center text-muted-foreground">
        Expo dev-client scaffold. The vault arrives in later issues.
      </Text>
    </View>
  );
}
