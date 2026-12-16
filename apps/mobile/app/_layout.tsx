import "../global.css";

// #128: defining the WorkManager background-sync task must happen at
// module load in the app entry — headless launches mount no components.
import "../src/lib/backgroundSync";

import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { vars } from "nativewind";
import { useColorScheme, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { themeVars } from "../src/theme/theme";

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={[{ flex: 1 }, vars(themeVars(scheme))]}>
        <SafeAreaProvider>
          <Stack screenOptions={{ headerShown: false }} />
          <StatusBar style={scheme === "dark" ? "light" : "dark"} />
        </SafeAreaProvider>
      </View>
    </GestureHandlerRootView>
  );
}
