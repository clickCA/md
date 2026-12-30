import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Pressable,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from "react-native";

import { Directory, Paths } from "expo-file-system";
// Solar Icons (Linear), the same set and weight the groundwork shell uses.
import { AddIcon } from "@solar-icons/react-native/linear/add";
import { AltArrowRightIcon } from "@solar-icons/react-native/linear/alt-arrow-right";
import { BookIcon } from "@solar-icons/react-native/linear/book";
import { CloseCircleIcon } from "@solar-icons/react-native/linear/close-circle";
import { CloudCheckIcon } from "@solar-icons/react-native/linear/cloud-check";
import { CloudCrossIcon } from "@solar-icons/react-native/linear/cloud-cross";
import { CloudUploadIcon } from "@solar-icons/react-native/linear/cloud-upload";
import { DoubleAltArrowUpIcon } from "@solar-icons/react-native/linear/double-alt-arrow-up";
import { FilePlusIcon } from "@solar-icons/react-native/linear/file-plus";
import { GitBranchIcon } from "@solar-icons/react-native/linear/git-branch";
import { HamburgerMenuIcon } from "@solar-icons/react-native/linear/hamburger-menu";
import { MagnifierIcon } from "@solar-icons/react-native/linear/magnifier";
import { Notebook2Icon } from "@solar-icons/react-native/linear/notebook-2";
import { PenIcon } from "@solar-icons/react-native/linear/pen";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  buildObsidianTree,
  compileResolvedMarkdown,
  hasUnresolvedConflicts,
  parseConflictedMarkdown,
  resolveConflict,
  VaultIndexer,
  type ChangeStatus,
  type DocumentSegment,
  type NativeGitPort,
  type RepoState,
} from "@md/core";

import { useTheme } from "../theme/ThemeProvider";
import { AppDrawer, useDrawerGesture } from "./AppDrawer";
import { ConflictResolver, type ConflictChoice } from "./ConflictResolver";
import { GitPanel } from "./GitPanel";
import { NoteReader } from "./NoteReader";
import { NoteTree, SearchHits } from "./NoteTree";

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

interface MobileWorkspaceProps {
  git: NativeGitPort;
  vaultName?: string;
}

export function MobileWorkspace({ git, vaultName = "my-vault" }: MobileWorkspaceProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [paths, setPaths] = useState<string[]>([]);
  const [repoState, setRepoState] = useState<RepoState | null>(null);
  const [activePath, setActivePath] = useState("");
  const [content, setContent] = useState("");
  const [segments, setSegments] = useState<DocumentSegment[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null);
  const [mode, setMode] = useState<"read" | "edit">("read");

  const savedContent = useRef("");
  const editorRef = useRef<TextInputInstance>(null);
  // 0 = sidebar closed, 1 = open; shared by the drawer and the edge-swipe gesture.
  const drawerProgress = useRef(new Animated.Value(0)).current;
  const { edgeHandlers: drawerEdgeHandlers } = useDrawerGesture({
    open: drawerOpen,
    progress: drawerProgress,
    onOpenChange: setDrawerOpen,
  });
  const indexer = useMemo(() => new VaultIndexer(git), [git]);
  // `file://` URI of the vault folder, so the reader can resolve local images.
  const vaultUri = useMemo(
    () => new Directory(Paths.document, vaultName).uri.replace(/\/+$/, ""),
    [vaultName],
  );

  const refresh = useCallback(async () => {
    const [nextPaths, nextState] = await Promise.all([
      git.listAllPaths(),
      git.getRepoState(),
    ]);
    setPaths(nextPaths);
    setRepoState(nextState);
  }, [git]);

  const openFile = useCallback(
    async (path: string) => {
      try {
        const [text, state] = await Promise.all([
          git.readFile(path),
          git.getRepoState(),
        ]);
        setRepoState(state);
        savedContent.current = text;
        setActivePath(path);
        setContent(text);
        setSegments(
          state.changes.some(
            (change) => change.path === path && change.status === "C",
          )
            ? parseConflictedMarkdown(text)
            : [],
        );
        setError(null);
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [git],
  );

  useEffect(() => {
    void (async () => {
      try {
        const [nextPaths, nextState] = await Promise.all([
          git.listAllPaths(),
          git.getRepoState(),
        ]);
        setPaths(nextPaths);
        setRepoState(nextState);
        await indexer.syncIndex();
        // Prefer the first real note: skip dotfiles and hidden folders such as
        // Syncthing's `.DS_Store.conflict-*.md` copies.
        const notes = nextPaths.filter((path) => path.toLowerCase().endsWith(".md"));
        const firstNote =
          notes.find((path) => !path.split("/").some((part) => part.startsWith("."))) ?? notes[0];
        if (firstNote) await openFile(firstNote);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, [git, openFile, indexer]);

  // Debounced autosave.
  useEffect(() => {
    if (!activePath || content === savedContent.current) return;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          await git.writeFile(activePath, content);
          savedContent.current = content;
          await indexer.updateSingleNote(activePath, content);
          setRepoState(await git.getRepoState());
        } catch (err) {
          setError(errorMessage(err));
        }
      })();
    }, 500);
    return () => clearTimeout(timer);
  }, [content, activePath, git, indexer]);

  // Opening an overlay while the editor is focused leaves the keyboard (and its
  // native cursor handle popup, which draws above the drawer) on screen. Blur
  // the editor so overlays open clean.
  useEffect(() => {
    if (drawerOpen || gitOpen) editorRef.current?.blur();
  }, [drawerOpen, gitOpen]);

  // System back closes the drawer before it can leave the app.
  useEffect(() => {
    if (!drawerOpen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setDrawerOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [drawerOpen]);

  // The remote URL is only shown in the Source control panel.
  useEffect(() => {
    if (!gitOpen) return;
    let cancelled = false;
    git
      .getRemoteUrl()
      .then((url) => {
        if (!cancelled) setRemoteUrl(url);
      })
      .catch(() => {
        if (!cancelled) setRemoteUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [gitOpen, git, repoState]);

  const statusMap = useMemo(() => {
    const map: Record<string, ChangeStatus> = {};
    repoState?.changes.forEach((change) => {
      map[change.path] = change.status;
    });
    return map;
  }, [repoState]);

  const tree = useMemo(() => buildObsidianTree(paths, statusMap), [paths, statusMap]);
  const searching = query.trim() !== "";
  const hits = useMemo(
    () => (searching ? indexer.search(query, 20) : []),
    // `paths` re-runs the query after a vault refresh; the indexer map is not React state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, searching, indexer, activePath, paths],
  );
  const hasConflictHunks = segments.length > 0;

  const runRepoAction = async (action: () => Promise<RepoState>) => {
    setBusy(true);
    try {
      setRepoState(await action());
      setPaths(await git.listAllPaths());
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const createNote = async () => {
    try {
      const taken = new Set(paths);
      let name = "Untitled.md";
      let counter = 2;
      while (taken.has(name)) name = `Untitled ${counter++}.md`;

      await git.writeFile(name, "# Untitled\n");
      await indexer.updateSingleNote(name, "# Untitled\n");
      await refresh();
      await openFile(name);
      // A fresh note opens straight in the editor, as in Obsidian.
      setMode("edit");
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const createNoteFromTitle = async (title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const slug = trimmed.endsWith(".md") ? trimmed : `${trimmed}.md`;

    try {
      if (paths.includes(slug)) {
        await openFile(slug);
        return;
      }
      const heading = trimmed.replace(/\.md$/i, "");
      const initial = `# ${heading}\n\n`;
      await git.writeFile(slug, initial);
      await indexer.updateSingleNote(slug, initial);
      setPaths(await git.listAllPaths());
      await openFile(slug);
      setMode("edit");
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const resolveHunk = async (hunkId: string, choice: ConflictChoice) => {
    const updated = segments.map((segment) =>
      segment.kind === "conflict" && segment.id === hunkId
        ? resolveConflict(segment, choice)
        : segment,
    );
    const compiled = compileResolvedMarkdown(updated);

    setSegments(updated);
    setContent(compiled);
    savedContent.current = compiled;

    try {
      await git.writeFile(activePath, compiled);
      await indexer.updateSingleNote(activePath, compiled);
      if (!hasUnresolvedConflicts(updated)) {
        await git.markResolved(activePath, compiled);
        const nextState = await git.continueRebaseOrMerge();
        setRepoState(nextState);
        await refresh();

        const text = await git.readFile(activePath);
        savedContent.current = text;
        setContent(text);
        await indexer.updateSingleNote(activePath, text);
        setSegments(
          nextState.changes.some(
            (change) => change.path === activePath && change.status === "C",
          )
            ? parseConflictedMarkdown(text)
            : [],
        );
      } else {
        setRepoState(await git.getRepoState());
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="small" color={theme.primary} />
      </View>
    );
  }

  const noteTitle = activePath
    ? activePath.split("/").pop()?.replace(/\.md$/i, "") || "No note"
    : vaultName;
  const conflict = Boolean(repoState?.hasConflicts);
  const unsynced = repoState?.changes.length ?? 0;
  const pillLabel = conflict ? "Conflict" : unsynced > 0 ? `${unsynced} unsynced` : "Synced";

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top }}
      {...drawerEdgeHandlers}
    >
      {/* Topbar: the groundwork phone shell — 64px bar with a hairline, page
          name on the left and icon actions on the right. The vault name lives
          in the drawer (groundwork hides the workspace crumb on phones too),
          and the sync state is an icon with a count badge instead of a text
          pill, so the bar keeps room to breathe. */}
      <View className="h-16 flex-row items-center border-b border-border bg-background pl-1.5 pr-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open drawer"
          android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
          onPress={() => setDrawerOpen(true)}
          className="h-11 w-11 items-center justify-center rounded-[7px]"
          style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
        >
          <HamburgerMenuIcon color={theme["muted-foreground"]} size={21} />
        </Pressable>
        <Text
          className="min-w-0 flex-1 px-2 font-ui-semibold text-[17px] text-foreground"
          numberOfLines={1}
        >
          {noteTitle}
        </Text>
        <View className="flex-row items-center gap-1">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Source control: ${pillLabel}`}
            onPress={() => setGitOpen(true)}
            className="h-11 w-11 items-center justify-center rounded-[7px]"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            {conflict ? (
              <CloudCrossIcon color={theme.destructive} size={21} />
            ) : unsynced > 0 ? (
              <CloudUploadIcon color={theme.modified} size={21} />
            ) : (
              <CloudCheckIcon color={theme.added} size={21} />
            )}
            {!conflict && unsynced > 0 ? (
              <View className="absolute right-0 top-0.5 h-4 min-w-[16px] items-center justify-center rounded-full bg-modified px-[3px]">
                <Text className="font-ui-semibold text-[10px] leading-[13px] text-background">
                  {unsynced > 99 ? "99+" : unsynced}
                </Text>
              </View>
            ) : null}
          </Pressable>
          {activePath !== "" && !hasConflictHunks ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={mode === "read" ? "Edit note" : "Reading view"}
              accessibilityState={{ selected: mode === "edit" }}
              android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
              onPress={() => setMode((value) => (value === "read" ? "edit" : "read"))}
              className="h-11 w-11 items-center justify-center rounded-[7px]"
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              {mode === "read" ? (
                <PenIcon color={theme["muted-foreground"]} size={20} />
              ) : (
                <BookIcon color={theme["muted-foreground"]} size={20} />
              )}
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New note"
            android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
            onPress={() => void createNote()}
            className="h-11 w-11 items-center justify-center rounded-[7px]"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <AddIcon color={theme["muted-foreground"]} size={22} />
          </Pressable>
        </View>
      </View>

      {error ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss error"
          onPress={() => setError(null)}
          className="bg-destructive-soft px-4 py-2"
        >
          <Text className="font-ui text-[13px] leading-5 text-destructive">{error}</Text>
        </Pressable>
      ) : null}

      <View className="flex-1">
        {activePath === "" ? (
          <View
            className="flex-1 items-center justify-center gap-3 px-8"
            style={{ paddingBottom: insets.bottom + 32 }}
          >
            <View className="mb-1 h-12 w-12 items-center justify-center rounded-xl bg-muted">
              <FilePlusIcon color={theme["muted-foreground"]} size={22} />
            </View>
            <Text className="max-w-[280px] text-center font-ui text-[15px] leading-6 text-muted-foreground">
              No note open. Every note is a plain markdown file in your vault.
            </Text>
            <Text className="font-ui text-[12px] text-muted-foreground">
              {paths.length} file{paths.length === 1 ? "" : "s"} in this vault
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="New note"
              onPress={() => void createNote()}
              className="mt-2 h-11 flex-row items-center justify-center gap-2 rounded-lg border border-border bg-card px-5"
              style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
            >
              <FilePlusIcon color={theme.foreground} size={17} />
              <Text className="font-ui-medium text-[14px] text-foreground">New note</Text>
            </Pressable>
          </View>
        ) : hasConflictHunks ? (
          <ConflictResolver segments={segments} onResolve={(id, choice) => void resolveHunk(id, choice)} />
        ) : mode === "read" ? (
          <NoteReader
            path={activePath}
            content={content}
            notes={paths}
            vaultUri={vaultUri}
            onOpenNote={(path) => void openFile(path)}
          />
        ) : (
          <View className="flex-1">
            <TextInput
              ref={editorRef}
              value={content}
              onChangeText={setContent}
              placeholder="Start writing…"
              placeholderTextColor={theme["muted-foreground"]}
              multiline
              textAlignVertical="top"
              accessibilityLabel="Note content"
              className="flex-1 bg-background px-[18px] pt-4 font-ui text-[16px] text-foreground"
              style={{
                lineHeight: 26,
                includeFontPadding: false,
                paddingBottom: insets.bottom + 28,
              }}
            />
          </View>
        )}
      </View>

      <AppDrawer open={drawerOpen} onOpenChange={setDrawerOpen} progress={drawerProgress}>
        <View className="flex-1 bg-sidebar" style={{ paddingTop: insets.top + 22 }}>
          {/* Brand block, as in the groundwork sidebar: 34px mark, name on
              top, one-line subtitle underneath. */}
          <View className="flex-row items-center gap-2.5 px-3.5 pb-[22px]">
            <View className="h-[34px] w-[34px] items-center justify-center rounded-[11px] bg-primary">
              <Notebook2Icon color={theme["primary-foreground"]} size={19} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="font-ui-semibold text-[15px] tracking-wide text-sidebar-foreground">
                md
              </Text>
              <Text
                className="mt-0.5 font-ui text-[11px] text-muted-foreground"
                numberOfLines={1}
              >
                Local-first vault
              </Text>
            </View>
          </View>

          {/* Search field: groundwork input metrics (radius 8, 8px vertical). */}
          <View className="mx-3.5 mb-2 h-10 flex-row items-center gap-2 rounded-lg border border-input bg-background px-2.5">
            <MagnifierIcon color={theme["muted-foreground"]} size={16} />
            <TextInput
              accessibilityLabel="Search notes"
              value={query}
              onChangeText={setQuery}
              placeholder="Search notes"
              placeholderTextColor={theme["muted-foreground"]}
              returnKeyType="search"
              autoCapitalize="none"
              autoCorrect={false}
              className="h-10 flex-1 py-0 font-ui text-[14px] text-foreground"
              style={{ includeFontPadding: false }}
            />
            {query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => setQuery("")}
                className="h-8 w-8 items-center justify-center rounded-full"
              >
                <CloseCircleIcon color={theme["muted-foreground"]} size={18} />
              </Pressable>
            ) : null}
          </View>

          <View className="flex-1 px-3.5">
            <View className="h-8 flex-row items-center pl-2.5">
              <Text className="flex-1 font-ui-semibold text-[11px] uppercase tracking-wider text-muted-foreground">
                Files
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New note"
                onPress={() => {
                  setDrawerOpen(false);
                  void createNote();
                }}
                className="h-8 w-8 items-center justify-center rounded-[7px]"
                style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
              >
                <FilePlusIcon color={theme["muted-foreground"]} size={18} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Collapse folders"
                onPress={() => setExpanded({})}
                className="h-8 w-8 items-center justify-center rounded-[7px]"
                style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
              >
                <DoubleAltArrowUpIcon color={theme["muted-foreground"]} size={18} />
              </Pressable>
            </View>
            {searching ? (
              <SearchHits
                query={query}
                hits={hits}
                onOpen={(path) => {
                  setQuery("");
                  setDrawerOpen(false);
                  void openFile(path);
                }}
                onCreate={(title) => {
                  setQuery("");
                  setDrawerOpen(false);
                  void createNoteFromTitle(title);
                }}
              />
            ) : (
              <NoteTree
                tree={tree}
                activePath={activePath}
                expanded={expanded}
                onToggleFolder={(path) =>
                  setExpanded((previous) => ({ ...previous, [path]: !previous[path] }))
                }
                onOpenNote={(path) => {
                  setDrawerOpen(false);
                  void openFile(path);
                }}
              />
            )}
          </View>

          {/* Footer profile block, as in the groundwork sidebar: avatar tile,
              vault name + sync status line, opens Source control. */}
          <View
            className="border-t border-sidebar-border px-3.5 pt-3.5"
            style={{ paddingBottom: insets.bottom + 14 }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Sync: ${pillLabel}`}
              onPress={() => {
                setDrawerOpen(false);
                setGitOpen(true);
              }}
              className="flex-row items-center gap-2.5 rounded-[9px] px-2 py-1"
              style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
            >
              <View className="h-[31px] w-[31px] items-center justify-center rounded-[9px] bg-accent">
                <GitBranchIcon color={theme["accent-foreground"]} size={16} />
              </View>
              <View className="min-w-0 flex-1">
                <Text
                  className="font-ui-semibold text-[12px] text-sidebar-foreground"
                  numberOfLines={1}
                >
                  {vaultName}
                </Text>
                <View className="mt-0.5 flex-row items-center gap-1.5">
                  <View
                    className={`size-1.5 rounded-full ${
                      conflict ? "bg-destructive" : unsynced > 0 ? "bg-modified" : "bg-added"
                    }`}
                  />
                  <Text
                    className={`font-ui text-[11px] ${
                      conflict ? "text-destructive" : "text-muted-foreground"
                    }`}
                    numberOfLines={1}
                  >
                    {pillLabel} · Git sync
                  </Text>
                </View>
              </View>
              <AltArrowRightIcon color={theme["muted-foreground"]} size={16} />
            </Pressable>
          </View>
        </View>
      </AppDrawer>

      <GitPanel
        visible={gitOpen}
        onClose={() => {
          setGitOpen(false);
          setError(null);
        }}
        repoState={repoState}
        remoteUrl={remoteUrl}
        error={error}
        busy={busy}
        onDismissError={() => setError(null)}
        onRefresh={() => void refresh()}
        onFetch={() => void runRepoAction(() => git.fetch())}
        onPull={() => void runRepoAction(() => git.pullRebase())}
        onCommitPush={(message) => void runRepoAction(() => git.commitAndPush(message))}
        onCheckout={(branch) => void runRepoAction(() => git.checkoutBranch(branch, true))}
        onCreateBranch={(name) => void runRepoAction(() => git.createBranch(name))}
        onAbort={() => void runRepoAction(() => git.abortRebaseOrMerge())}
        onOpenNote={(path) => {
          setGitOpen(false);
          void openFile(path);
        }}
      />
    </View>
  );
}
