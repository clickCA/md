import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { Link, useRouter } from "expo-router";
import { Command, Menu, NotebookText, Plus, Settings } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useVault } from "@md/shared";

import { toVaultError, vaultIpc } from "../src/lib/ipc";
import { registerMobileSharedHosts } from "../src/lib/sharedHost";
import { syncNowWithDefaults } from "../src/lib/syncNow";
import { NoteList } from "../src/notes/NoteList";
import { newNotePath } from "../src/notes/newNotePath";
import { useNoteList } from "../src/notes/useNoteList";
import { CommandPalette } from "../src/palette/CommandPalette";
import { buildMobileCommands } from "../src/palette/mobileCommands";
import { AppDrawer } from "../src/shell/AppDrawer";
import { useTheme } from "../src/theme/ThemeProvider";
import { AddVaultDialog } from "../src/vault/AddVaultDialog";
import { CredentialsDialog } from "../src/vault/CredentialsDialog";
import { useVaultManager } from "../src/vault/useVaultManager";
import { VaultsDialog } from "../src/vault/VaultsDialog";
import { Welcome } from "../src/vault/Welcome";

// Must run before `useVault` mounts.
registerMobileSharedHosts();

export default function Index() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [actionLine, setActionLine] = useState<string | null>(null);
  const mgr = useVaultManager();
  const vault = useVault(mgr.dir);
  const noteList = useNoteList(mgr.dir);
  const { notes, refresh: refreshNotes } = noteList;
  const vaultName = vault.name || mgr.dir.split("/").filter(Boolean).pop() || mgr.dir;

  const openNote = useCallback(
    (path: string, line?: number) => {
      router.push({
        pathname: "/note",
        params: { path, dir: mgr.dir, ...(line ? { line: String(line) } : {}) },
      });
    },
    [mgr.dir, router],
  );

  const writeAndOpen = useCallback(
    async (path: string, content: string) => {
      await vaultIpc.invoke("note_write", { dir: mgr.dir, path, content });
      refreshNotes();
      openNote(path);
    },
    [mgr.dir, openNote, refreshNotes],
  );

  const createNote = useCallback(() => {
    router.push({
      pathname: "/editor",
      params: { path: newNotePath(notes), dir: mgr.dir, new: "1" },
    });
  }, [mgr.dir, notes, router]);

  const openDailyNote = useCallback(async () => {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const path = `Journal/${stamp}.md`;
    if (notes.includes(path)) {
      openNote(path);
      return;
    }
    try {
      await writeAndOpen(path, `# ${stamp}\n\n`);
      setActionLine(null);
    } catch (e) {
      const { code, message } = toVaultError(e);
      setActionLine(`[${code}] ${message}`);
    }
  }, [notes, openNote, writeAndOpen]);

  const runSync = useCallback(async () => {
    setActionLine("Syncing…");
    try {
      const outcome = await syncNowWithDefaults();
      const conflicts =
        outcome.conflictCount > 0
          ? ` · ${outcome.conflictCount} conflict${outcome.conflictCount === 1 ? "" : "s"}`
          : "";
      setActionLine(`Synced: ${outcome.action ?? "up to date"}${conflicts}`);
    } catch (e) {
      const { code, message } = toVaultError(e);
      setActionLine(`[${code}] ${message}`);
    }
  }, []);

  const commands = buildMobileCommands({
    openNoteBrowser: () => setDrawerOpen(true),
    openVaults: () => mgr.setListOpen(true),
    openVaultHistory: () => router.push({ pathname: "/history", params: { dir: mgr.dir } }),
    createNote,
    openDailyNote,
    refreshNotes,
    syncNow: runSync,
  });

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
      {/* Header height anchors the drawer's edge-pull strip. */}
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New note"
          onPress={() =>
            router.push({
              pathname: "/editor",
              params: { path: newNotePath(noteList.notes), dir: mgr.dir, new: "1" },
            })
          }
          className="p-2"
          style={({ pressed }) => [
            { borderRadius: 24 },
            pressed && { backgroundColor: theme.accent },
          ]}
        >
          <Plus color={theme.foreground} size={22} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open command palette"
          android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
          style={({ pressed }) => [
            { borderRadius: 24 },
            pressed && { backgroundColor: theme.accent },
          ]}
          onPress={() => setPaletteOpen(true)}
          className="p-2"
        >
          <Command color={theme.foreground} size={22} />
        </Pressable>
      </View>

      {errorLine ? (
        <Text className="bg-destructive/10 px-4 py-1.5 text-xs text-destructive">{errorLine}</Text>
      ) : null}
      {actionLine ? (
        <Text className="bg-accent px-4 py-1.5 text-xs text-accent-foreground" numberOfLines={2}>
          {actionLine}
        </Text>
      ) : null}

      <View className="flex-1 px-6" style={{ paddingTop: 24, paddingBottom: insets.bottom + 24 }}>
        <Text className="text-xl font-semibold text-foreground">{vaultName}</Text>
        <Text className="mt-1 text-sm text-muted-foreground">
          {noteList.notes.length} note{noteList.notes.length === 1 ? "" : "s"} in this vault
        </Text>
        <Text className="mt-1 text-xs text-muted-foreground" numberOfLines={1}>
          {mgr.dir}
        </Text>
        <Text className="mt-4 text-sm text-muted-foreground">
          Open a note from the drawer to read it.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Switch vault"
          onPress={() => mgr.setListOpen(true)}
          className="mt-6 rounded-md border border-border bg-card px-3 py-2"
        >
          <Text className="text-center text-sm font-medium text-foreground">Switch vault…</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Vault history"
          onPress={() => router.push({ pathname: "/history", params: { dir: mgr.dir } })}
          className="mt-3 rounded-md border border-border bg-card px-3 py-2"
        >
          <Text className="text-center text-sm font-medium text-foreground">Vault history</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Source control"
          onPress={() => router.push({ pathname: "/git", params: { dir: mgr.dir } })}
          className="mt-3 rounded-md border border-border bg-card px-3 py-2"
        >
          <Text className="text-center text-sm font-medium text-foreground">Source control</Text>
        </Pressable>
      </View>

      {/* Panel pan fails on vertical pulls; the FlashList scrolls natively. */}
      <AppDrawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <View
          className="flex-1 bg-sidebar"
          style={{
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 8,
            paddingHorizontal: 16,
          }}
        >
          <Text className="text-lg font-semibold text-sidebar-foreground">{vaultName}</Text>
          <Text className="mt-1 text-xs text-muted-foreground" numberOfLines={2}>
            {mgr.dir}
          </Text>
          <View className="mt-3 flex-1">
            <NoteList
              key={mgr.dir}
              dir={mgr.dir}
              notes={noteList.notes}
              loading={noteList.loading}
              refreshing={noteList.refreshing}
              loadError={noteList.error}
              onRefresh={noteList.refresh}
              onOpenNote={(path) => {
                setDrawerOpen(false);
                router.push({ pathname: "/note", params: { path, dir: mgr.dir } });
              }}
              onOpenSearchHit={(path, line) => {
                setDrawerOpen(false);
                router.push({
                  pathname: "/note",
                  params: { path, dir: mgr.dir, line: String(line) },
                });
              }}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sync"
            onPress={() => {
              setDrawerOpen(false);
              router.push({ pathname: "/sync", params: { dir: mgr.dir } });
            }}
            className="mt-3 rounded-md border border-border bg-card px-3 py-2"
          >
            <Text className="text-center text-sm font-medium text-foreground">Sync</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch vault"
            onPress={() => {
              setDrawerOpen(false);
              mgr.setListOpen(true);
            }}
            className="mt-3 rounded-md border border-border bg-card px-3 py-2"
          >
            <Text className="text-center text-sm font-medium text-foreground">Switch vault…</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            onPress={() => {
              setDrawerOpen(false);
              router.push({ pathname: "/settings", params: { dir: mgr.dir } });
            }}
            className="mt-2 flex-row items-center justify-center gap-2 rounded-md border border-border bg-card px-3 py-2"
          >
            <Settings color={theme.foreground} size={16} />
            <Text className="text-center text-sm font-medium text-foreground">Settings</Text>
          </Pressable>
          <Link href="/dev" className="mt-4 text-primary">
            Engine bridge dev screen →
          </Link>
        </View>
      </AppDrawer>

      {paletteOpen ? (
        <CommandPalette
          dir={mgr.dir}
          commands={commands}
          onOpenNote={openNote}
          onClose={() => setPaletteOpen(false)}
        />
      ) : null}

      {dialogs}
    </View>
  );
}
