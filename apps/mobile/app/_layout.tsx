import "../global.css";

// #128: defining the WorkManager background-sync task must happen at
// module load in the app entry — headless launches mount no components.
import "../src/lib/backgroundSync";

import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { OverlayStackProvider } from "../src/shell/OverlayStackProvider";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";

/** Status-bar icons follow the active scheme (legible edge-to-edge). */
function ThemedStatusBar() {
  const { statusBarStyle } = useTheme();
  return <StatusBar style={statusBarStyle} />;
}

/**
 * Root layout (#141 product shell): gesture-handler root, safe-area
 * provider, system theme (applied before children paint, so no
 * light/dark flash), the overlay stack that owns system back, then
 * the expo-router stack. Pushed routes (dev spikes, credentials,
 * share capture) inherit all of it.
 */
export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <OverlayStackProvider>
            <Stack screenOptions={{ headerShown: false }} />
            <ThemedStatusBar />
          </OverlayStackProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
