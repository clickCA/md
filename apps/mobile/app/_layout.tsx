import "../global.css";

// #128: defining the WorkManager background-sync task must happen at
// module load in the app entry — headless launches mount no components.
import "../src/lib/backgroundSync";

import { useEffect, useRef } from "react";

import { Stack, usePathname, useRouter } from "expo-router";
import { ShareIntentProvider, useShareIntentContext } from "expo-share-intent";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { shareSignature, stagePendingShare, toShareDraft } from "../src/lib/shareCapture";
import { PreferencesProvider, usePreferences } from "../src/settings/PreferencesProvider";
import { OverlayStackProvider } from "../src/shell/OverlayStackProvider";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";
import { useAppFonts } from "../src/theme/useAppFonts";

/**
 * Product app shell root: gesture-handler root (the drawer and every
 * gesture surface hang off it), local preferences (#154: theme choice +
 * reader typography, read from SecureStore), the theme provider (the
 * stored light/dark override or the system scheme applied synchronously
 * per render — CSS variables plus root background, so there is no flash
 * once the preference is known), the safe-area provider, the share-intent
 * provider (#152: inbound shares route to the capture sheet), and the
 * overlay stack that owns the single hardware-back listener.
 * Edge-to-edge is the SDK 58 Android default (see `app.config.ts`);
 * surfaces compensate for the insets themselves via `useSafeAreaInsets`,
 * and the status-bar icon style follows the resolved theme scheme.
 */
export default function RootLayout() {
  // Loading here (not gating the tree) keeps the first frame painted with the
  // platform fallback; text re-renders in Inter the moment the files land.
  useAppFonts();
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
        <ShareIntentProvider>
          <OverlayStackProvider>
            <Stack screenOptions={{ headerShown: false }} />
            <ShareIntentBridge />
            <ThemedStatusBar />
          </OverlayStackProvider>
        </ShareIntentProvider>
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

/**
 * Routes a received share into the capture sheet: the draft is staged
 * in the pending store first, so the sheet still sees it when the
 * intent lands before the UI is ready (cold start) or when the hook
 * resets it on background.
 */
function ShareIntentBridge() {
  const { hasShareIntent, shareIntent } = useShareIntentContext();
  const router = useRouter();
  const pathname = usePathname();
  const routed = useRef<string | null>(null);

  useEffect(() => {
    if (!hasShareIntent) {
      routed.current = null;
      return;
    }
    const draft = toShareDraft(shareIntent);
    if (!draft) return;
    stagePendingShare(draft);
    const signature = shareSignature(draft);
    if (routed.current === signature) return;
    routed.current = signature;
    if (pathname !== "/share") router.push("/share");
  }, [hasShareIntent, shareIntent, pathname, router]);

  return null;
}

function ThemedStatusBar() {
  const { isDark } = useTheme();
  return <StatusBar style={isDark ? "light" : "dark"} />;
}
