import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { Link } from "expo-router";
import { Menu, NotebookText } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppDrawer } from "../src/shell/AppDrawer";
import { useTheme } from "../src/theme/ThemeProvider";

/**
 * Product home = the app shell (#141): safe-area-aware header with the
 * drawer button, a placeholder main surface, and the native drawer
 * (edge pull from the left 28px, rubber-band drag, velocity snap,
 * system back closes it via the overlay stack). The drawer content and
 * the note list itself are placeholders until the vault manager (#143)
 * and file tree (#144) land; the engine-bridge spike lives on at
 * `/dev` for now.
 */
export default function Index() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      {/* Header — its row height (~56px incl. padding) is what the
          drawer's edge-pull strip starts below (AppDrawer). */}
      <View className="flex-row items-center border-b border-border bg-panel px-3 pb-2 pt-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open drawer"
          android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
          style={({ pressed }) => [
            { borderRadius: 24 },
            pressed && { backgroundColor: theme.accent },
          ]}
          onPress={() => setDrawerOpen(true)}
          className="p-2"
        >
          <Menu color={theme.foreground} size={24} />
        </Pressable>
        <NotebookText color={theme.primary} size={22} style={{ marginLeft: 8 }} />
        <Text className="ml-2 flex-1 text-lg font-semibold text-foreground" numberOfLines={1}>
          md
        </Text>
      </View>

      {/* Placeholder main surface — file tree / note list is #144. */}
      <View
        className="flex-1 items-center justify-center px-6"
        style={{ paddingBottom: insets.bottom }}
      >
        <NotebookText color={theme["muted-foreground"]} size={40} />
        <Text className="mt-3 text-center text-base font-medium text-foreground">
          No vault open yet
        </Text>
        <Text className="mt-1 text-center text-sm text-muted-foreground">
          Your notes will appear here once a vault is open. Pull from the left edge or tap the menu
          to open the drawer.
        </Text>
      </View>

      {/* Drawer (placeholder content until #143/#144). The ScrollView
          scrolls natively — the panel pan fails on vertical pulls. */}
      <AppDrawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <ScrollView
          className="flex-1 bg-sidebar"
          contentContainerStyle={{
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 16,
            paddingHorizontal: 16,
          }}
        >
          <Text className="text-lg font-semibold text-sidebar-foreground">Vault</Text>
          <Text className="mt-1 text-sm text-muted-foreground">
            File tree coming in #144 — this drawer is the shell it will live in.
          </Text>
          <Text className="mt-3 text-sm text-muted-foreground">
            Drag the panel, tap the scrim, or press system back to close.
          </Text>
          <Link href="/dev" className="mt-6 text-primary">
            Engine bridge dev screen →
          </Link>
        </ScrollView>
      </AppDrawer>
    </View>
  );
}
