import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { Link, useRouter } from "expo-router";
import { Menu, NotebookText } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ShellDrawer } from "../src/shell/ShellDrawer";
import { useTheme } from "../src/theme/ThemeProvider";

/**
 * Product app shell (#141): the first real screen of the RN app.
 * A safe-area-aware header over placeholder main content, with the
 * native drawer (`ShellDrawer`) as the home for navigation. Drawer
 * content is a placeholder until the file tree lands (#144); the
 * engine-bridge (#126) and shell-feel (#129) dev screens stay
 * reachable from here and from the drawer.
 *
 * System back is handled by the root overlay stack: back with the
 * drawer open closes it (via the drawer's `useBackClose`), back with
 * nothing open leaves the app.
 */

const HEADER_ROW_HEIGHT = 52;

const DEV_LINKS = [
  { href: "/engine-spike", label: "Engine bridge spike (#126)" },
  { href: "/shell-spike", label: "Shell-feel spike (#129)" },
  { href: "/credentials", label: "Credentials screen" },
  { href: "/share", label: "Share-in capture" },
] as const;

type DevHref = (typeof DEV_LINKS)[number]["href"];

export default function AppShell() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const headerBottom = insets.top + HEADER_ROW_HEIGHT;

  const openDevScreen = (href: DevHref) => {
    setDrawerOpen(false);
    router.push(href);
  };

  return (
    <View className="flex-1 bg-background">
      {/* Header: owns the top safe-area inset; the drawer's edge strip
          starts below it so this menu button stays tappable. */}
      <View
        className="flex-row items-center border-b border-border bg-panel px-3"
        style={{ paddingTop: insets.top, height: headerBottom }}
      >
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

      <View className="flex-1 items-center justify-center px-6">
        <Text className="text-center text-xl font-semibold text-foreground">
          Your vault lands here
        </Text>
        <Text className="mt-2 text-center text-sm text-muted-foreground">
          The file tree and note list arrive in #144. Until then this shell proves the drawer,
          system back, safe areas and theme — swipe from the left edge or use the menu button.
        </Text>
        <View className="mt-6">
          <Text className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            Developer screens
          </Text>
          {DEV_LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="py-1 text-primary">
              {link.label} →
            </Link>
          ))}
        </View>
      </View>

      <ShellDrawer open={drawerOpen} onOpenChange={setDrawerOpen} edgeStripTop={headerBottom}>
        {/* Drawer placeholder (#144 replaces this with the file tree).
            A ScrollView on purpose: vertical scrolling inside the open
            drawer stays native while horizontal pulls drag the panel. */}
        <ScrollView
          className="flex-1 border-r border-border bg-sidebar"
          contentContainerStyle={{
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 16,
            paddingHorizontal: 16,
          }}
        >
          <Text className="text-lg font-semibold text-sidebar-foreground">Vault</Text>
          <Text className="mt-1 text-sm text-muted-foreground">
            File tree placeholder — the real tree lands in #144. Drag the panel, tap the scrim, or
            press system back to close.
          </Text>
          {["notes", "journal", "projects", "reading", "inbox", "archive"].map((folder) => (
            <Text
              key={folder}
              className="border-b border-sidebar-border py-3 text-base text-sidebar-foreground"
            >
              {folder}
            </Text>
          ))}
          <Text className="mb-1 mt-6 text-xs font-semibold uppercase text-muted-foreground">
            Developer screens
          </Text>
          {DEV_LINKS.map((link) => (
            <Pressable
              key={link.href}
              accessibilityRole="button"
              android_ripple={{ color: theme["sidebar-border"] }}
              style={({ pressed }) => [pressed && { opacity: 0.6 }]}
              onPress={() => openDevScreen(link.href)}
              className="py-2"
            >
              <Text className="text-base text-primary">{link.label} →</Text>
            </Pressable>
          ))}
        </ScrollView>
      </ShellDrawer>
    </View>
  );
}
