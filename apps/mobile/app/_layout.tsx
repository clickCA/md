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
import { useAppFonts } from "../src/theme/useAppFonts";

/**
 * Product app shell root (#141): gesture-handler root (the drawer and
 * every future gesture surface hang off it), the theme provider
 * (system light/dark applied synchronously — CSS variables plus root
 * background, so there is no flash on start), the safe-area provider,
 * and the overlay stack that owns the single hardware-back listener.
 * Edge-to-edge is the SDK 58 Android default (see `app.config.ts`);
 * surfaces compensate for the insets themselves via
 * `useSafeAreaInsets`, and the status-bar icon style follows the
 * resolved theme scheme.
 */
export default function RootLayout() {
  // Loading here (not gating the tree) keeps the first frame painted with the
  // platform fallback; text re-renders in Inter the moment the files land.
  useAppFonts();
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider>
        <SafeAreaProvider>
          <OverlayStackProvider>
            <Stack screenOptions={{ headerShown: false }} />
            <ThemedStatusBar />
          </OverlayStackProvider>
        </SafeAreaProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

function ThemedStatusBar() {
  const { isDark } = useTheme();
  return <StatusBar style={isDark ? "light" : "dark"} />;
}
