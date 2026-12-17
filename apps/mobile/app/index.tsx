import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { Link, useRouter } from "expo-router";
import {
  ChevronsUpDown,
  Command,
  FolderClosed,
  Menu,
  NotebookText,
  Plus,
  Settings,
} from "lucide-react-native";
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
          <Text className="bg-destructive/10 px-4 py-1.5 font-ui text-xs text-destructive">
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
      {/* h-11 matches the web shell headers (NoteHeader / Sidebar); the
          drawer's edge-pull strip starts below it. */}
      <View className="h-11 flex-row items-center gap-1 px-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open drawer"
          android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
          style={({ pressed }) => [
            { borderRadius: 24 },
            pressed && { backgroundColor: theme.accent },
          ]}
          onPress={() => setDrawerOpen(true)}
          className="h-11 w-11 items-center justify-center"
        >
          <Menu color={theme.foreground} size={20} />
        </Pressable>
        <NotebookText color={theme.primary} size={16} />
        <Text className="ml-1 flex-1 font-ui-medium text-[13px] text-foreground" numberOfLines={1}>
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
        <Text className="bg-destructive/10 px-4 py-1.5 font-ui text-xs text-destructive">
          {errorLine}
        </Text>
      ) : null}
      {actionLine ? (
        <Text className="bg-accent px-4 py-1.5 text-xs text-accent-foreground" numberOfLines={2}>
          {actionLine}
        </Text>
      ) : null}

      <View
        className="flex-1 items-center justify-center gap-4 p-8"
        style={{ paddingBottom: insets.bottom + 32 }}
      >
        <Text className="max-w-xs text-center font-ui text-sm leading-relaxed text-muted-foreground">
          No note open. Every note is a plain markdown file in your vault.
        </Text>
        <Text className="max-w-xs text-center font-ui text-xs text-muted-foreground">
          {noteList.notes.length} note{noteList.notes.length === 1 ? "" : "s"} in this vault
        </Text>
        <Text
          className="max-w-xs text-center font-code text-[11px] text-muted-foreground"
          numberOfLines={2}
        >
          {mgr.dir}
        </Text>
        <View className="mt-2 w-full max-w-xs gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch vault"
            onPress={() => mgr.setListOpen(true)}
            className="h-11 flex-row items-center justify-center gap-2 rounded-md border border-border px-3"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <FolderClosed color={theme.foreground} size={14} />
            <Text className="font-ui text-[13px] text-foreground">Switch vault…</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Vault history"
            onPress={() => router.push({ pathname: "/history", params: { dir: mgr.dir } })}
            className="h-11 flex-row items-center justify-center gap-2 rounded-md border border-border px-3"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <Text className="font-ui text-[13px] text-foreground">Vault history</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Source control"
            onPress={() => router.push({ pathname: "/git", params: { dir: mgr.dir } })}
            className="h-11 flex-row items-center justify-center gap-2 rounded-md border border-border px-3"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <Text className="font-ui text-[13px] text-foreground">Source control</Text>
          </Pressable>
        </View>
      </View>

      {/* Panel pan fails on vertical pulls; the FlashList scrolls natively. */}
      <AppDrawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <View
          className="flex-1 bg-sidebar"
          style={{
            paddingTop: insets.top,
            paddingBottom: insets.bottom + 8,
          }}
        >
          {/* Sidebar-style header: vault switcher. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch vault"
            onPress={() => {
              setDrawerOpen(false);
              mgr.setListOpen(true);
            }}
            className="mx-2 h-11 flex-row items-center gap-1.5 rounded-md px-2"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <FolderClosed color={theme["muted-foreground"]} size={14} />
            <Text
              className="min-w-0 flex-1 font-ui-medium text-[13px] text-sidebar-foreground"
              numberOfLines={1}
            >
              {vaultName}
            </Text>
            <ChevronsUpDown color={theme["muted-foreground"]} size={12} />
          </Pressable>

          <View className="mt-1 flex-1 px-1.5">
            <View className="h-8 flex-row items-center pl-2">
              <Text className="font-ui-medium text-xs text-muted-foreground">Vault</Text>
            </View>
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
            className="mx-3 mt-2 h-9 flex-row items-center justify-center gap-2 rounded-md border border-border px-3"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <Text className="font-ui text-[13px] text-foreground">Sync</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            onPress={() => {
              setDrawerOpen(false);
              router.push({ pathname: "/settings", params: { dir: mgr.dir } });
            }}
            className="mx-3 mt-2 h-9 flex-row items-center justify-center gap-2 rounded-md border border-border px-3"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <Settings color={theme.foreground} size={14} />
            <Text className="font-ui text-[13px] text-foreground">Settings</Text>
          </Pressable>
          <Link href="/dev" className="mx-3 mt-2 mb-2 font-ui text-xs text-primary">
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
