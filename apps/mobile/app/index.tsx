import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { Link } from "expo-router";
import { Menu, NotebookText } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useVault } from "@md/shared";

import { registerMobileSharedHosts } from "../src/lib/sharedHost";
import { AppDrawer } from "../src/shell/AppDrawer";
import { useTheme } from "../src/theme/ThemeProvider";
import { AddVaultDialog } from "../src/vault/AddVaultDialog";
import { CredentialsDialog } from "../src/vault/CredentialsDialog";
import { useVaultManager } from "../src/vault/useVaultManager";
import { VaultsDialog } from "../src/vault/VaultsDialog";
import { Welcome } from "../src/vault/Welcome";

// Shared-hooks transport + host capabilities (#143): installed once,
// before any screen mounts `useVault` from `@md/shared`.
registerMobileSharedHosts();

const MAX_NOTES_SHOWN = 50;

/**
 * Product home (#141 shell + #143 vault manager): boot probes for
 * the last vault and either reopens it or lands on the welcome
 * screen (create / clone / pick from the sandboxed vaults home).
 * An adopted vault enters the workspace placeholder — vault name,
 * its notes, and the drawer — with the shared `useVault` hook
 * driving engine state; the FlashList file tree is #144.
 */
export default function Index() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const mgr = useVaultManager();
  const vault = useVault(mgr.dir);
  const vaultName = vault.name || mgr.dir.split("/").filter(Boolean).pop() || mgr.dir;

  const errorLine = mgr.error ? `[${mgr.error.code}] ${mgr.error.message}` : vault.error;

  const dialogs = (
    <>
      <AddVaultDialog
        key={`add-${mgr.addMode}-${mgr.addSeq}`}
        open={mgr.addOpen}
        onOpenChange={mgr.setAddOpen}
        mode={mgr.addMode}
        busy={mgr.busy}
        onCreate={mgr.createVault}
        onClone={mgr.cloneVault}
      />
      <VaultsDialog
        open={mgr.listOpen}
        onOpenChange={mgr.setListOpen}
        vaults={mgr.vaults}
        busy={mgr.busy}
        onOpen={mgr.openVault}
        onAdd={() => {
          mgr.setListOpen(false);
          mgr.openAdd("create");
        }}
      />
      <CredentialsDialog
        open={mgr.cloneAuthOpen}
        onOpenChange={mgr.setCloneAuthOpen}
        onSignIn={mgr.submitCloneCredentials}
        purpose="clone"
      />
      <CredentialsDialog
        open={vault.authOpen}
        onOpenChange={vault.setAuthOpen}
        onSignIn={(credentials) => {
          // Persist for per-call reads (SecureStore), then let the
          // shared hook retry its sync with the pair in memory.
          mgr.saveCredentials(credentials);
          vault.onSignIn(credentials);
        }}
        purpose="sync"
      />
    </>
  );

  if (mgr.phase === "probing") {
    return (
      <View
        className="flex-1 items-center justify-center bg-background"
        style={{ paddingTop: insets.top }}
      >
        <NotebookText color={theme.primary} size={36} />
        {dialogs}
      </View>
    );
  }

  if (mgr.phase === "landing") {
    return (
      <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
        {errorLine ? (
          <Text className="bg-destructive/10 px-4 py-1.5 text-xs text-destructive">
            {errorLine}
          </Text>
        ) : null}
        <Welcome
          busy={mgr.busy}
          vaultsHome={mgr.vaultsHome}
          vaultCount={mgr.vaults.length}
          onCreateRequested={() => mgr.openAdd("create")}
          onCloneRequested={() => mgr.openAdd("clone")}
          onListVaults={() => mgr.setListOpen(true)}
        />
        {dialogs}
      </View>
    );
  }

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
          {vaultName || "md"}
        </Text>
      </View>

      {errorLine ? (
        <Text className="bg-destructive/10 px-4 py-1.5 text-xs text-destructive">{errorLine}</Text>
      ) : null}

      {/* Workspace placeholder (#144 replaces this with the file
          tree): the adopted vault's name and notes, proving the
          create/clone/switch/reopen flows landed in a real vault. */}
      <ScrollView
        className="flex-1 px-6"
        contentContainerStyle={{ paddingTop: 24, paddingBottom: insets.bottom + 24 }}
      >
        <Text className="text-xl font-semibold text-foreground">{vaultName}</Text>
        <Text className="mt-1 text-sm text-muted-foreground">
          {mgr.notes.length} note{mgr.notes.length === 1 ? "" : "s"} in this vault
        </Text>
        <Text className="mt-1 text-xs text-muted-foreground" numberOfLines={1}>
          {mgr.dir}
        </Text>
        {mgr.notes.slice(0, MAX_NOTES_SHOWN).map((note) => (
          <Text key={note} className="mt-2 text-sm text-foreground">
            {note}
          </Text>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Switch vault"
          onPress={() => mgr.setListOpen(true)}
          className="mt-6 rounded-md border border-border bg-card px-3 py-2"
        >
          <Text className="text-center text-sm font-medium text-foreground">Switch vault…</Text>
        </Pressable>
      </ScrollView>

      {/* Drawer: vault switcher on top of the #141 shell (file tree
          content is #144). The ScrollView scrolls natively — the
          panel pan fails on vertical pulls. */}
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
          <Text className="mt-1 text-sm text-muted-foreground" numberOfLines={1}>
            {vaultName}
          </Text>
          <Text className="mt-1 text-xs text-muted-foreground" numberOfLines={2}>
            {mgr.dir}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch vault"
            onPress={() => {
              setDrawerOpen(false);
              mgr.setListOpen(true);
            }}
            className="mt-4 rounded-md border border-border bg-card px-3 py-2"
          >
            <Text className="text-center text-sm font-medium text-foreground">Switch vault…</Text>
          </Pressable>
          <Text className="mt-3 text-sm text-muted-foreground">
            Drag the panel, tap the scrim, or press system back to close.
          </Text>
          <Link href="/dev" className="mt-6 text-primary">
            Engine bridge dev screen →
          </Link>
        </ScrollView>
      </AppDrawer>

      {dialogs}
    </View>
  );
}
