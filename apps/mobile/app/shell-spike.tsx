import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, Text, useColorScheme, View } from "react-native";

import { FlashList } from "@shopify/flash-list";
import { Menu, Moon, NotebookText, Sun, X } from "lucide-react-native";
import { vars } from "nativewind";

import { generateBenchRows, type BenchRow } from "../src/shell/bench";
import { ShellDrawer } from "../src/shell/ShellDrawer";
import { themeForScheme, themeVars, type ColorScheme } from "../src/theme/theme";

/**
 * Dev-only shell-feel spike route (#129) — not product UI (#141 replaces
 * this). Prototypes, with fake data only (no engine/vault on the path):
 * the native drawer (edge pull, rubber-band, velocity snap), system back
 * closing overlay → drawer → screen, a 2,000-row FlashList, light/dark
 * NativeWind theme and native press states. Measurements from this screen
 * are recorded in docs/adr/2026-12-15-expo-mobile-tauri-desktop.md.
 */

const ROW_COUNT = 2000;

type SchemeOverride = "system" | ColorScheme;

const Row = memo(function Row({
  row,
  onPress,
}: {
  row: BenchRow;
  onPress: (row: BenchRow) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={row.title}
      android_ripple={{ color: "#808080", borderless: false }}
      style={({ pressed }) => [pressed && { opacity: 0.55 }]}
      onPress={() => onPress(row)}
      className="border-b border-border bg-background px-4 py-3"
    >
      <View className="flex-row items-baseline justify-between">
        <Text className="flex-1 text-base font-medium text-foreground" numberOfLines={1}>
          {row.title}
        </Text>
        <Text className="ml-2 text-xs text-muted-foreground">{row.updatedLabel}</Text>
      </View>
      <Text className="mt-0.5 text-sm text-muted-foreground" numberOfLines={1}>
        {row.folder} · {row.excerpt}
      </Text>
    </Pressable>
  );
});

export default function ShellSpike() {
  const systemScheme = useColorScheme();
  const [override, setOverride] = useState<SchemeOverride>("system");
  const scheme: ColorScheme | null = override === "system" ? systemScheme : override;
  const theme = themeForScheme(scheme);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selected, setSelected] = useState<BenchRow | null>(null);
  const [firstListMs, setFirstListMs] = useState<number | null>(null);
  const listLoadLoggedRef = useRef(false);

  // Keep the back handler reading current state without re-subscribing.
  const stateRef = useRef({ drawerOpen, selected });
  useEffect(() => {
    stateRef.current = { drawerOpen, selected };
  });

  const rows = useMemo(() => generateBenchRows(ROW_COUNT), []);

  useEffect(() => {
    console.log(
      `[shell-spike] jsMount performance.now=${performance.now().toFixed(1)}ms rows=${rows.length}`,
    );
  }, [rows.length]);

  // System back: topmost overlay first, then the drawer, then let the
  // router pop this dev route back to the engine-bridge screen.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      const { drawerOpen: isDrawerOpen, selected: selectedRow } = stateRef.current;
      if (selectedRow) {
        setSelected(null);
        return true;
      }
      if (isDrawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, []);

  const onListLoad = useCallback(() => {
    if (listLoadLoggedRef.current) return;
    listLoadLoggedRef.current = true;
    const ms = performance.now();
    setFirstListMs(Math.round(ms));
    console.log(`[shell-spike] firstListRender performance.now=${ms.toFixed(1)}ms`);
  }, []);

  const cycleScheme = useCallback(() => {
    setOverride((previous) =>
      previous === "system" ? "light" : previous === "light" ? "dark" : "system",
    );
  }, []);

  return (
    <View style={[{ flex: 1 }, vars(themeVars(scheme))]} className="bg-background">
      {/* Header (below it the 28px edge strip takes left-edge pulls). */}
      <View className="flex-row items-center border-b border-border bg-panel px-3 pb-2 pt-12">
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
          Shell-feel spike
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cycle colour scheme"
          android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
          style={({ pressed }) => [
            { borderRadius: 24 },
            pressed && { backgroundColor: theme.accent },
          ]}
          onPress={cycleScheme}
          className="p-2"
        >
          {scheme === "dark" ? (
            <Sun color={theme.foreground} size={22} />
          ) : (
            <Moon color={theme.foreground} size={22} />
          )}
        </Pressable>
      </View>

      <Text className="border-b border-border bg-background px-4 py-1.5 text-xs text-muted-foreground">
        {rows.length.toLocaleString()} rows · scheme {override} ({scheme ?? "light"}) · first list
        render {firstListMs === null ? "…" : `${firstListMs}ms`}
      </Text>

      <View style={{ flex: 1 }}>
        <FlashList
          data={rows}
          keyExtractor={(row) => row.id}
          onLoad={onListLoad}
          renderItem={({ item }) => <Row row={item} onPress={setSelected} />}
        />
      </View>

      {/* Drawer (fake vault folders) */}
      <ShellDrawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <View className="flex-1 border-r border-border bg-sidebar px-4 pb-4 pt-12">
          <Text className="text-lg font-semibold text-sidebar-foreground">Vault</Text>
          <Text className="mt-1 text-xs text-muted-foreground">
            edge pull ← 28px · drag panel to close · back closes too
          </Text>
          {["notes", "journal", "projects", "reading", "inbox", "archive"].map((folder) => (
            <Pressable
              key={folder}
              accessibilityRole="button"
              android_ripple={{ color: theme["sidebar-border"] }}
              style={({ pressed }) => [pressed && { opacity: 0.6 }]}
              onPress={() => setDrawerOpen(false)}
              className="rounded-md py-2.5"
            >
              <Text className="text-base text-sidebar-foreground">{folder}</Text>
            </Pressable>
          ))}
          <Text className="mt-4 text-xs text-muted-foreground">
            System back closes the topmost overlay, then this drawer.
          </Text>
        </View>
      </ShellDrawer>

      {/* Topmost overlay demo: row tap opens it; back closes it first. */}
      {selected ? (
        <View style={{ position: "absolute", inset: 0 }} pointerEvents="box-none">
          <Pressable
            style={{ flex: 1, backgroundColor: "#00000066" }}
            accessibilityRole="button"
            accessibilityLabel="Close overlay"
            onPress={() => setSelected(null)}
          />
          <View className="border-t border-border bg-popover px-4 pb-8 pt-3">
            <View className="flex-row items-center">
              <Text
                className="flex-1 text-base font-semibold text-popover-foreground"
                numberOfLines={1}
              >
                {selected.title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close overlay"
                android_ripple={{ color: theme.border, borderless: true, radius: 20 }}
                style={({ pressed }) => [
                  { borderRadius: 20 },
                  pressed && { backgroundColor: theme.accent },
                ]}
                onPress={() => setSelected(null)}
                className="p-1.5"
              >
                <X color={theme.foreground} size={20} />
              </Pressable>
            </View>
            <Text className="mt-1 text-sm text-muted-foreground">{selected.excerpt}</Text>
            <Text className="mt-1 text-xs text-muted-foreground">
              {selected.folder} · updated {selected.updatedLabel} · {selected.sizeKb} KB · back
              closes this overlay first
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
