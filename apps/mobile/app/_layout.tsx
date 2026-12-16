import "../global.css";

// #128: defining the WorkManager background-sync task must happen at
// module load in the app entry — headless launches mount no components.
import "../src/lib/backgroundSync";

import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PreferencesProvider, usePreferences } from "../src/settings/PreferencesProvider";
import { OverlayStackProvider } from "../src/shell/OverlayStackProvider";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";

/**
 * Product app shell root (#141): gesture-handler root (the drawer and
 * every future gesture surface hang off it), local preferences (#154:
 * theme choice + reader typography, read from SecureStore), the theme
 * provider (the stored light/dark override or the system scheme applied
 * synchronously per render — CSS variables plus root background, so
 * there is no flash once the preference is known), the safe-area
 * provider, and the overlay stack that owns the single hardware-back
 * listener. Edge-to-edge is the SDK 58 Android default (see
 * `app.config.ts`); surfaces compensate for the insets themselves via
 * `useSafeAreaInsets`, and the status-bar icon style follows the
 * resolved theme scheme.
 */
export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <PreferencesProvider>
        <ThemedApp />
      </PreferencesProvider>
    </GestureHandlerRootView>
  );
}

function ThemedApp() {
  const { preferences } = usePreferences();
  return (
    <ThemeProvider schemeOverride={preferences.theme === "system" ? null : preferences.theme}>
      <SafeAreaProvider>
        <OverlayStackProvider>
          <Stack screenOptions={{ headerShown: false }} />
          <ThemedStatusBar />
        </OverlayStackProvider>
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

function ThemedStatusBar() {
  const { isDark } = useTheme();
  return <StatusBar style={isDark ? "light" : "dark"} />;
}
