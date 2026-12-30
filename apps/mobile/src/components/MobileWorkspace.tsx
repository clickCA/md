import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from "react-native";

import { Directory, Paths } from "expo-file-system";
// Solar Icons (Linear), the same set and weight the groundwork shell uses.
import { AddFolderIcon } from "@solar-icons/react-native/linear/add-folder";
import { AddIcon } from "@solar-icons/react-native/linear/add";
import { AltArrowRightIcon } from "@solar-icons/react-native/linear/alt-arrow-right";
import { BookIcon } from "@solar-icons/react-native/linear/book";
import { CloseCircleIcon } from "@solar-icons/react-native/linear/close-circle";
import { CloseIcon } from "@solar-icons/react-native/linear/close";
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
import { SettingsIcon } from "@solar-icons/react-native/linear/settings";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  addTagToContent,
  availableMoveTargets,
  buildObsidianTree,
  compileResolvedMarkdown,
  ensureNoteExtension,
  extractTags,
  friendlyGitError,
  hasPathCollision,
  hasUnresolvedConflicts,
  joinVaultPath,
  nameOf,
  nextUntitledNotePath,
  normalizeTag,
  parentOf,
  parseConflictedMarkdown,
  removeTagFromContent,
  replacePathPrefix,
  resolveConflict,
  validateEntryName,
  VaultIndexer,
  type ChangeStatus,
  type CredentialStore,
  type DocumentSegment,
  type FileNode,
  type GitErrorContext,
  type NativeGitPort,
  type RepoState,
} from "@md/core";

import type { AccentId } from "../theme/accents";
import { useTheme } from "../theme/ThemeProvider";
import { AppDrawer, useDrawerGesture } from "./AppDrawer";
import { ConflictResolver, type ConflictChoice } from "./ConflictResolver";
import type { GitDiffData } from "./DiffViewer";
import { GitPanel } from "./GitPanel";
import { SettingsPanel } from "./SettingsPanel";
import { NoteReader } from "./NoteReader";
import { NoteTree, SearchHits } from "./NoteTree";
import {
  EntryActionsDialog,
  MoveDialog,
  NameDialog,
  TagEditorDialog,
  type EntryAction,
} from "./VaultDialogs";

const errorMessage = (err: unknown): string => friendlyGitError(err, "generic");

const firstVisibleNote = (allPaths: string[]): string => {
  // Prefer the first real note: skip dotfiles and hidden folders such as
  // Syncthing's `.DS_Store.conflict-*.md` copies.
  const notes = allPaths.filter((path) => path.toLowerCase().endsWith(".md"));
  return (
    notes.find((path) => !path.split("/").some((part) => part.startsWith("."))) ??
    notes[0] ??
    ""
  );
};

type DialogState =
  | { kind: "new-folder"; parent: string }
  | { kind: "rename"; path: string; isFolder: boolean }
  | { kind: "move"; path: string; isFolder: boolean }
  | { kind: "tags" }
  | null;

interface MobileWorkspaceProps {
  git: NativeGitPort;
  credentials: CredentialStore;
  vaultName?: string;
  /** Applies a theme colour everywhere, saves it and recolours the Android launcher icon. */
  onAccentChange: (accent: AccentId) => Promise<boolean>;
}

export function MobileWorkspace({
  git,
  credentials,
  vaultName = "my-vault",
  onAccentChange,
}: MobileWorkspaceProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [paths, setPaths] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [repoState, setRepoState] = useState<RepoState | null>(null);
  const [activePath, setActivePath] = useState("");
  const [content, setContent] = useState("");
  const [segments, setSegments] = useState<DocumentSegment[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tagsOpen, setTagsOpen] = useState(true);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [tagVersion, setTagVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null);
  const [mode, setMode] = useState<"read" | "edit">("read");

  const [selectedNode, setSelectedNode] = useState<FileNode | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);

  const savedContent = useRef("");
  const contentRef = useRef("");
  const activePathRef = useRef("");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Serialises file writes so an in-flight autosave can never land after a tag
  // edit, rename, move, delete or Git action.
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const editorRef = useRef<TextInputInstance>(null);
  // 0 = sidebar closed, 1 = open; shared by the drawer and the edge-swipe gesture.
  const drawerProgress = useRef(new Animated.Value(0)).current;
  const { edgeHandlers: drawerEdgeHandlers } = useDrawerGesture({
    open: drawerOpen,
    progress: drawerProgress,
    onOpenChange: setDrawerOpen,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const indexer = useMemo(() => new VaultIndexer(git), [git]);
  // `file://` URI of the vault folder, so the reader can resolve local images.
  const vaultUri = useMemo(
    () => new Directory(Paths.document, vaultName).uri.replace(/\/+$/, ""),
    [vaultName],
  );

  const loadVault = useCallback(async () => {
    const [nextPaths, nextFolders, nextState] = await Promise.all([
      git.listAllPaths(),
      git.listFolders(),
      git.getRepoState(),
    ]);
    setPaths(nextPaths);
    setFolders(nextFolders);
    setRepoState(nextState);
    return { paths: nextPaths, folders: nextFolders, state: nextState };
  }, [git]);

  const refresh = useCallback(async () => {
    try {
      await loadVault();
      await indexer.syncIndex();
      setTagVersion((value) => value + 1);
    } catch (err) {
      setError(friendlyGitError(err, "generic"));
    }
  }, [loadVault, indexer]);

  const cancelPendingSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const persistNote = useCallback(
    (path: string, text: string): Promise<void> => {
      const run = async () => {
        await git.writeFile(path, text);
        await indexer.updateSingleNote(path, text);
        if (activePathRef.current === path) {
          savedContent.current = text;
          setRepoState(await git.getRepoState());
        }
        setTagVersion((value) => value + 1);
      };
      const next = saveChainRef.current.then(run, run);
      saveChainRef.current = next.catch(() => {});
      return next;
    },
    [git, indexer],
  );

  const applyLoadedNote = useCallback(
    (path: string, text: string, nextSegments: DocumentSegment[]) => {
      activePathRef.current = path;
      contentRef.current = text;
      savedContent.current = text;
      setActivePath(path);
      setContent(text);
      setSegments(nextSegments);
    },
    [],
  );

  const clearActiveNote = useCallback(() => {
    activePathRef.current = "";
    contentRef.current = "";
    savedContent.current = "";
    setActivePath("");
    setContent("");
    setSegments([]);
  }, []);

  const flushActiveSave = useCallback(async () => {
    cancelPendingSave();
    const path = activePathRef.current;
    const text = contentRef.current;
    if (!path || text === savedContent.current) {
      await saveChainRef.current;
      return;
    }
    await persistNote(path, text);
  }, [cancelPendingSave, persistNote]);

  const openFile = useCallback(
    async (path: string) => {
      try {
        // Never drop a debounced edit when switching notes.
        await flushActiveSave();
        const [text, state] = await Promise.all([
          git.readFile(path),
          git.getRepoState(),
        ]);
        setRepoState(state);
        applyLoadedNote(
          path,
          text,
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
    [applyLoadedNote, flushActiveSave, git],
  );

  useEffect(() => {
    void (async () => {
      try {
        const { paths: nextPaths, state: nextState } = await loadVault();
        await indexer.syncIndex();
        setTagVersion((value) => value + 1);
        const first = firstVisibleNote(nextPaths);
        if (first) await openFile(first);
        else if (nextState.changes.some((change) => change.status === "C")) {
          setError("A note has conflicts. Open it from the drawer to resolve them.");
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, [git, loadVault, openFile, indexer]);

  // Debounced autosave, scheduled directly from editor input so every direct
  // write path can cancel the timer synchronously.
  const scheduleSave = useCallback(() => {
    cancelPendingSave();
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      const path = activePathRef.current;
      const text = contentRef.current;
      if (!path || text === savedContent.current) return;
      void persistNote(path, text).catch((err) => {
        setError(errorMessage(err));
      });
    }, 500);
  }, [cancelPendingSave, persistNote]);

  const handleEditorChange = useCallback(
    (text: string) => {
      contentRef.current = text;
      setContent(text);
      scheduleSave();
    },
    [scheduleSave],
  );

  useEffect(() => cancelPendingSave, [cancelPendingSave]);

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

  const allTags = useMemo(
    () => indexer.getAllTags(),
    // `tagVersion` and `paths` re-run this after indexing; the indexer is not React state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [indexer, tagVersion, paths],
  );
  const activeTagFilter =
    tagFilter && allTags.some((entry) => entry.tag === tagFilter) ? tagFilter : null;
  const visiblePaths = useMemo(() => {
    if (!activeTagFilter) return paths;
    return paths.filter(
      (path) =>
        path.toLowerCase().endsWith(".md") &&
        indexer.getTagsForNote(path).includes(activeTagFilter),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths, activeTagFilter, indexer, tagVersion]);
  const tree = useMemo(
    () => buildObsidianTree(visiblePaths, statusMap, activeTagFilter ? [] : folders),
    [visiblePaths, statusMap, activeTagFilter, folders, tagVersion],
  );
  const visibleNoteCount = useMemo(
    () => visiblePaths.filter((path) => path.toLowerCase().endsWith(".md")).length,
    [visiblePaths],
  );
  const activeTags = useMemo(
    () => (activePath ? indexer.getTagsForNote(activePath) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [indexer, activePath, tagVersion, content],
  );
  const moveTargets = useMemo(
    () =>
      dialog?.kind === "move"
        ? availableMoveTargets(dialog.path, folders, [...paths, ...folders])
        : [],
    [dialog, folders, paths],
  );

  useEffect(() => {
    if (tagFilter && !allTags.some((entry) => entry.tag === tagFilter)) {
      setTagFilter(null);
    }
  }, [tagFilter, allTags]);

  const searching = query.trim() !== "";
  const hits = useMemo(
    () => (searching ? indexer.search(query, 20) : []),
    // `paths` re-runs the query after a vault refresh; the indexer map is not React state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, searching, indexer, activePath, paths, tagVersion],
  );
  const hasConflictHunks = segments.length > 0;

  const closeDialog = () => {
    setDialog(null);
    setDialogError(null);
    setDialogBusy(false);
  };

  const runRepoAction = async (
    action: () => Promise<RepoState>,
    context: GitErrorContext = "generic",
  ) => {
    setBusy(true);
    try {
      // Persist pending typing before stash/commit/checkout/pull can run.
      await flushActiveSave();
      const nextState = await action();
      setRepoState(nextState);
      const [nextPaths, nextFolders] = await Promise.all([
        git.listAllPaths(),
        git.listFolders(),
      ]);
      setPaths(nextPaths);
      setFolders(nextFolders);
      await indexer.syncIndex();
      setTagVersion((value) => value + 1);
      setError(null);

      // Refresh the open note after pull / checkout / push (it may now carry
      // conflicts or new content), or fall back to another note if it vanished.
      const current = activePathRef.current;
      if (current && nextPaths.includes(current)) {
        await openFile(current);
      } else {
        const fallback = firstVisibleNote(nextPaths);
        if (fallback) {
          await openFile(fallback);
        } else {
          clearActiveNote();
        }
      }
    } catch (err) {
      setError(friendlyGitError(err, context));
    } finally {
      setBusy(false);
    }
  };

  const openCreatedNote = async (folder: string) => {
    await flushActiveSave();
    // Folders can share a file's name (e.g. an empty `Untitled.md` folder), so
    // avoid both when picking the new note's path.
    const name = nextUntitledNotePath(folder, [...paths, ...folders]);
    const initial = "# Untitled\n";
    await persistNote(name, initial);
    if (folder) setExpanded((previous) => ({ ...previous, [folder]: true }));
    await loadVault();
    await openFile(name);
    // A fresh note opens straight in the editor, as in Obsidian.
    setMode("edit");
  };

  const createNote = async () => {
    try {
      setTagFilter(null);
      await openCreatedNote("");
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const createNoteFromTitle = async (title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const heading = trimmed.replace(/\.md$/i, "");
    const nameError = validateEntryName(heading);
    if (nameError) {
      setError(nameError);
      return;
    }
    const slug = ensureNoteExtension(heading);

    try {
      setTagFilter(null);
      const existing = paths.find((path) => path.toLowerCase() === slug.toLowerCase());
      if (existing) {
        await openFile(existing);
        return;
      }
      if (hasPathCollision(slug, [...paths, ...folders])) {
        setError(`A folder named “${heading}” already exists here. Choose another title.`);
        return;
      }
      await flushActiveSave();
      const initial = `# ${heading}\n\n`;
      await persistNote(slug, initial);
      setPaths(await git.listAllPaths());
      await openFile(slug);
      setMode("edit");
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const createNoteInFolder = async (folder: string) => {
    setSelectedNode(null);
    setDrawerOpen(false);
    setTagFilter(null);
    try {
      await openCreatedNote(folder);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const applyPathChange = (oldPath: string, newPath: string) => {
    const current = activePathRef.current;
    if (current && (current === oldPath || current.startsWith(`${oldPath}/`))) {
      const nextActive = replacePathPrefix(current, oldPath, newPath);
      activePathRef.current = nextActive;
      setActivePath(nextActive);
    }
    setExpanded((previous) => {
      const next: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(previous)) {
        next[replacePathPrefix(key, oldPath, newPath)] = value;
      }
      return next;
    });
  };

  const submitNewFolder = async (rawName: string) => {
    if (dialog?.kind !== "new-folder") return;
    const nameError = validateEntryName(rawName);
    if (nameError) {
      setDialogError(nameError);
      return;
    }
    const name = rawName.trim();
    const folderPath = joinVaultPath(dialog.parent, name);
    if (hasPathCollision(folderPath, [...paths, ...folders])) {
      setDialogError(`A note or folder named “${name}” already exists here.`);
      return;
    }
    setDialogBusy(true);
    try {
      await git.createFolder(folderPath);
      if (dialog.parent) {
        setExpanded((previous) => ({ ...previous, [dialog.parent]: true }));
      }
      await loadVault();
      closeDialog();
    } catch (err) {
      setDialogError(errorMessage(err));
    } finally {
      setDialogBusy(false);
    }
  };

  const submitRename = async (rawName: string) => {
    if (dialog?.kind !== "rename") return;
    const oldPath = dialog.path;
    const trimmed = rawName.trim();
    const nameError = validateEntryName(trimmed);
    if (nameError) {
      setDialogError(nameError);
      return;
    }
    const finalName = dialog.isFolder ? trimmed : ensureNoteExtension(trimmed);
    const newPath = joinVaultPath(parentOf(oldPath), finalName);
    if (newPath === oldPath) {
      closeDialog();
      return;
    }
    if (hasPathCollision(newPath, [...paths, ...folders], oldPath)) {
      setDialogError(`Something named “${finalName}” already exists here.`);
      return;
    }
    setDialogBusy(true);
    try {
      await flushActiveSave();
      await git.renamePath(oldPath, newPath);
      applyPathChange(oldPath, newPath);
      await indexer.syncIndex();
      setTagVersion((value) => value + 1);
      await loadVault();
      closeDialog();
    } catch (err) {
      setDialogError(errorMessage(err));
      await refresh();
    } finally {
      setDialogBusy(false);
    }
  };

  const submitMove = async (destination: string) => {
    if (dialog?.kind !== "move") return;
    const oldPath = dialog.path;
    const newPath = joinVaultPath(destination, nameOf(oldPath));
    if (newPath === oldPath) {
      closeDialog();
      return;
    }
    if (hasPathCollision(newPath, [...paths, ...folders], oldPath)) {
      setDialogError(
        `A note or folder named “${nameOf(oldPath)}” already exists in ${
          destination ? `“${destination}”` : "the vault root"
        }.`,
      );
      return;
    }
    setDialogBusy(true);
    try {
      await flushActiveSave();
      await git.renamePath(oldPath, newPath);
      applyPathChange(oldPath, newPath);
      if (destination) {
        setExpanded((previous) => ({ ...previous, [destination]: true }));
      }
      await indexer.syncIndex();
      setTagVersion((value) => value + 1);
      await loadVault();
      closeDialog();
    } catch (err) {
      setDialogError(errorMessage(err));
      await refresh();
    } finally {
      setDialogBusy(false);
    }
  };

  const deleteEntry = async (target: string) => {
    const current = activePathRef.current;
    const removesActive =
      current !== "" && (current === target || current.startsWith(`${target}/`));
    const previousActive = removesActive ? current : null;
    let cleared = false;
    try {
      // Flush pending edits first (and settle any in-flight write) so the
      // autosave timer cannot recreate a deleted file. If this fails, abort
      // before touching the active note.
      await flushActiveSave();
      if (removesActive) {
        clearActiveNote();
        cleared = true;
      }
      await git.deletePath(target);
      await indexer.syncIndex();
      setTagVersion((value) => value + 1);
      const { paths: nextPaths } = await loadVault();
      setExpanded((previous) =>
        Object.fromEntries(
          Object.entries(previous).filter(
            ([key]) => key !== target && !key.startsWith(`${target}/`),
          ),
        ),
      );
      if (removesActive) {
        const next = firstVisibleNote(nextPaths);
        if (next) await openFile(next);
        else setMode("read");
      }
    } catch (err) {
      setError(errorMessage(err));
      await refresh();
      if (previousActive && cleared) await openFile(previousActive);
    }
  };

  const confirmDelete = (node: FileNode) => {
    const isFolder = node.type === "folder";
    const affected = paths.filter(
      (path) =>
        path.toLowerCase().endsWith(".md") &&
        (path === node.path || path.startsWith(`${node.path}/`)),
    ).length;
    const title = isFolder
      ? `Delete folder “${node.name}”?`
      : `Delete note “${node.name.replace(/\.md$/i, "")}”?`;
    const message = isFolder
      ? `This removes the folder${
          affected > 0 ? ` and ${affected} note${affected === 1 ? "" : "s"} inside it` : ""
        } from this device. Committed notes can be recovered from Git history.`
      : node.status === "U"
        ? "This note has not been committed yet, so it cannot be recovered from Git."
        : "It will be removed from this device. Earlier commits still keep a copy in Git history.";
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void deleteEntry(node.path) },
    ]);
  };

  const openEntryAction = (action: EntryAction) => {
    const node = selectedNode;
    if (!node) return;
    setSelectedNode(null);
    setDialogError(null);
    switch (action) {
      case "new-note":
        void createNoteInFolder(node.path);
        break;
      case "new-folder":
        setDialog({ kind: "new-folder", parent: node.path });
        break;
      case "rename":
        setDialog({ kind: "rename", path: node.path, isFolder: node.type === "folder" });
        break;
      case "move":
        setDialog({ kind: "move", path: node.path, isFolder: node.type === "folder" });
        break;
      case "tags":
        setDrawerOpen(false);
        void (async () => {
          if (node.path !== activePath) await openFile(node.path);
          setDialog({ kind: "tags" });
        })();
        break;
      case "delete":
        confirmDelete(node);
        break;
    }
  };

  /**
   * Applies a synchronous transform to the latest note text (not the render
   * closure), cancels any pending autosave, and marks the note saved only after
   * the write and index update succeed. Transform-based updates keep rapid tag
   * additions/removals from overwriting each other.
   */
  const applyActiveContent = async (mutate: (current: string) => string) => {
    const path = activePathRef.current;
    if (!path) return;
    cancelPendingSave();
    const previous = contentRef.current;
    const next = mutate(previous);
    if (next === previous) return;
    contentRef.current = next;
    setContent(next);
    try {
      await persistNote(path, next);
    } catch (err) {
      if (activePathRef.current === path && contentRef.current === next) {
        contentRef.current = previous;
        setContent(previous);
      }
      throw err;
    }
  };

  const addTagToActive = async (raw: string): Promise<boolean> => {
    if (!activePathRef.current) return false;
    const tag = normalizeTag(raw);
    if (!tag) {
      setDialogError(
        "That isn’t a valid tag. Use letters, numbers, “_”, “-” or “/” — for example ideas or project/alpha.",
      );
      return false;
    }
    if (extractTags(contentRef.current).includes(tag) || activeTags.includes(tag)) {
      setDialogError(`#${tag} is already on this note.`);
      return false;
    }
    try {
      await applyActiveContent((current) => addTagToContent(current, tag));
      setDialogError(null);
      return true;
    } catch (err) {
      setDialogError(errorMessage(err));
      return false;
    }
  };

  const removeTagFromActive = async (tag: string) => {
    if (!activePathRef.current) return;
    try {
      await applyActiveContent((current) => removeTagFromContent(current, tag));
      setDialogError(null);
    } catch (err) {
      setDialogError(errorMessage(err));
    }
  };

  const loadDiff = async (path: string, status: ChangeStatus): Promise<GitDiffData> => {
    const [oldResult, newResult] = await Promise.allSettled([
      git.readFileAtHead(path),
      git.readFile(path),
    ]);

    if (oldResult.status === "fulfilled") {
      if (newResult.status === "fulfilled") {
        return { oldText: oldResult.value, newText: newResult.value, deleted: false };
      }
      // The file exists in HEAD but not in the working tree: a deleted note.
      return { oldText: oldResult.value, newText: "", deleted: true };
    }

    if (newResult.status === "fulfilled" && status === "U") {
      // Untracked notes simply have no HEAD version yet.
      return { oldText: null, newText: newResult.value, deleted: false };
    }

    // A tracked note whose HEAD version can't be read (e.g. unsupported on
    // this platform) would otherwise look like an all-new file. Surface it.
    if (newResult.status === "fulfilled") {
      throw new Error(
        "Couldn’t load the previous version of this note from Git history, so the diff isn’t available.",
      );
    }
    throw new Error(
      "Couldn’t read this note to build a diff. Pull the latest changes and try again.",
    );
  };

  const connectRemote = async (url: string, token: string, pushNow: boolean) => {
    setBusy(true);
    const trimmedToken = token.trim();
    let previousToken: string | null = null;
    try {
      await flushActiveSave();
      previousToken = await credentials.getToken();
      if (trimmedToken) await credentials.saveToken(trimmedToken);

      let nextState: RepoState;
      try {
        nextState = await git.setRemoteUrl(url.trim(), pushNow);
      } catch (err) {
        // A failed URL or push must not overwrite a previously working token.
        if (trimmedToken) {
          try {
            if (previousToken) await credentials.saveToken(previousToken);
            else await credentials.clearToken();
          } catch {
            // Keep the original Git failure; the token is still recoverable.
          }
        }
        throw err;
      }

      setRepoState(nextState);
      const [nextPaths, nextFolders, nextRemote] = await Promise.all([
        git.listAllPaths(),
        git.listFolders(),
        git.getRemoteUrl(),
      ]);
      setPaths(nextPaths);
      setFolders(nextFolders);
      setRemoteUrl(nextRemote);
      await indexer.syncIndex();
      setTagVersion((value) => value + 1);
      setError(null);
      const current = activePathRef.current;
      if (current && nextPaths.includes(current)) {
        await openFile(current);
      }
    } catch (err) {
      // A push attempted during connect may already have created a local
      // commit (or attached the remote) before failing. Refresh state so the
      // panel shows the real branch/change state; GitPanel maps the error.
      try {
        const [state, currentRemote] = await Promise.all([
          git.getRepoState(),
          git.getRemoteUrl(),
        ]);
        setRepoState(state);
        setRemoteUrl(currentRemote);
      } catch {
        // Keep the original connect error.
      }
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const resolveHunk = async (hunkId: string, choice: ConflictChoice) => {
    const path = activePathRef.current;
    if (!path) return;
    const updated = segments.map((segment) =>
      segment.kind === "conflict" && segment.id === hunkId
        ? resolveConflict(segment, choice)
        : segment,
    );
    const compiled = compileResolvedMarkdown(updated);

    cancelPendingSave();
    contentRef.current = compiled;
    setSegments(updated);
    setContent(compiled);

    try {
      await persistNote(path, compiled);
      if (!hasUnresolvedConflicts(updated)) {
        await git.markResolved(path, compiled);
        const nextState = await git.continueRebaseOrMerge();
        setRepoState(nextState);
        await refresh();

        const text = await git.readFile(path);
        const nextSegments = nextState.changes.some(
          (change) => change.path === path && change.status === "C",
        )
          ? parseConflictedMarkdown(text)
          : [];
        if (activePathRef.current === path) {
          applyLoadedNote(path, text, nextSegments);
          setTagVersion((value) => value + 1);
        }
      } else {
        setRepoState(await git.getRepoState());
      }
    } catch (err) {
      setError(friendlyGitError(err, "generic"));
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
            tags={activeTags}
            onTagPress={(tag) => {
              setTagFilter(tag);
              setDrawerOpen(true);
            }}
            onManageTags={() => {
              setDialogError(null);
              setDialog({ kind: "tags" });
            }}
          />
        ) : (
          <View className="flex-1">
            <TextInput
              ref={editorRef}
              value={content}
              onChangeText={handleEditorChange}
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
            {/* Monochrome brand mark: the detailed app icon stays on the home
                screen and onboarding hero, not inside the dense drawer. */}
            <View className="h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-action">
              <Notebook2Icon color={theme["action-foreground"]} size={19} />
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open settings"
              onPress={() => {
                setDrawerOpen(false);
                setSettingsOpen(true);
              }}
              className="h-9 w-9 items-center justify-center rounded-[9px]"
              style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
            >
              <SettingsIcon color={theme["muted-foreground"]} size={19} />
            </Pressable>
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

          {allTags.length > 0 ? (
            <View className="px-3.5 pb-1">
              <View className="h-8 flex-row items-center pl-2.5">
                <Text className="flex-1 font-ui-semibold text-[11px] uppercase tracking-wider text-muted-foreground">
                  Tags
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Toggle tags list"
                  accessibilityState={{ expanded: tagsOpen }}
                  onPress={() => setTagsOpen((value) => !value)}
                  className="h-8 w-8 items-center justify-center rounded-[7px]"
                  style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
                >
                  <AltArrowRightIcon
                    color={theme["muted-foreground"]}
                    size={16}
                    style={{ transform: [{ rotate: tagsOpen ? "90deg" : "0deg" }] }}
                  />
                </Pressable>
              </View>
              {tagsOpen ? (
                <ScrollView
                  style={{ maxHeight: 104 }}
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                >
                  <View className="flex-row flex-wrap gap-1.5 px-1 pb-1">
                    {allTags.map((entry) => {
                      const selected = activeTagFilter === entry.tag;
                      return (
                        <Pressable
                          key={entry.tag}
                          accessibilityRole="button"
                          accessibilityLabel={`Filter by tag #${entry.tag}`}
                          accessibilityState={{ selected }}
                          onPress={() =>
                            setTagFilter((previous) =>
                              previous === entry.tag ? null : entry.tag,
                            )
                          }
                          className={`h-7 flex-row items-center gap-1 rounded-full border px-2.5 ${
                            selected
                              ? "border-primary-line bg-primary-soft"
                              : "border-border bg-card"
                          }`}
                        >
                          <Text
                            className={`font-ui-medium text-[12px] ${
                              selected ? "text-primary" : "text-sidebar-foreground"
                            }`}
                          >
                            #{entry.tag}
                          </Text>
                          <Text
                            className={`font-code text-[10px] ${
                              selected ? "text-primary" : "text-muted-foreground"
                            }`}
                          >
                            {entry.count}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </ScrollView>
              ) : null}
            </View>
          ) : null}

          <View className="flex-1 px-3.5">
            {/* New note is a labelled primary pill so it never reads as the
                same icon as the folder-plus "New folder" button next to it. */}
            <View className="h-8 flex-row items-center gap-0.5 pl-2.5">
              <Text className="flex-1 font-ui-semibold text-[11px] uppercase tracking-wider text-muted-foreground">
                Files
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New folder"
                onPress={() => {
                  setDialogError(null);
                  setDialog({ kind: "new-folder", parent: "" });
                }}
                className="h-8 w-8 items-center justify-center rounded-[7px]"
                style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
              >
                <AddFolderIcon color={theme["muted-foreground"]} size={18} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New note"
                onPress={() => {
                  setDrawerOpen(false);
                  void createNote();
                }}
                className="h-8 flex-row items-center gap-1 rounded-full bg-action pl-2 pr-2.5"
                style={({ pressed }) => [pressed && { opacity: 0.85 }]}
              >
                <AddIcon color={theme["action-foreground"]} size={14} />
                <Text className="font-ui-semibold text-[12px] text-action-foreground">
                  Note
                </Text>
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

            {activeTagFilter ? (
              <View className="mx-1 mb-1 h-9 flex-row items-center justify-between rounded-lg bg-primary-soft px-2.5">
                <Text
                  className="min-w-0 flex-1 font-ui-medium text-[12px] text-primary"
                  numberOfLines={1}
                >
                  Tagged #{activeTagFilter} · {visibleNoteCount} note
                  {visibleNoteCount === 1 ? "" : "s"}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear tag filter"
                  onPress={() => setTagFilter(null)}
                  className="h-8 w-8 items-center justify-center rounded-full"
                >
                  <CloseIcon color={theme.primary} size={16} />
                </Pressable>
              </View>
            ) : null}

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
            ) : activeTagFilter && tree.length === 0 ? (
              <Text className="px-2 py-6 text-center font-ui text-[13px] text-muted-foreground">
                No notes with this tag.
              </Text>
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
                onEntryActions={(node) => {
                  setDialogError(null);
                  setSelectedNode(node);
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
        onFetch={() => void runRepoAction(() => git.fetch(), "fetch")}
        onPull={() => void runRepoAction(() => git.pullRebase(), "pull")}
        onCommitPush={(message) => void runRepoAction(() => git.commitAndPush(message), "push")}
        onCheckout={(branch) => void runRepoAction(() => git.checkoutBranch(branch, true), "branch")}
        onCreateBranch={(name) => void runRepoAction(() => git.createBranch(name), "branch")}
        onAbort={() => void runRepoAction(() => git.abortRebaseOrMerge(), "generic")}
        onOpenNote={(path) => {
          setGitOpen(false);
          void openFile(path);
        }}
        onLoadDiff={loadDiff}
        onConnectRemote={connectRemote}
      />

      <EntryActionsDialog
        node={selectedNode}
        onClose={() => setSelectedNode(null)}
        onAction={openEntryAction}
      />
      <SettingsPanel
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onAccentChange={onAccentChange}
      />
      <NameDialog
        open={dialog?.kind === "new-folder"}
        title={
          dialog?.kind === "new-folder" && dialog.parent
            ? `New folder in “${dialog.parent}”`
            : "New folder"
        }
        label="Folder name"
        initialValue=""
        placeholder="Projects"
        confirmLabel="Create folder"
        error={dialogError}
        busy={dialogBusy}
        onCancel={closeDialog}
        onSubmit={(value) => void submitNewFolder(value)}
      />
      <NameDialog
        open={dialog?.kind === "rename"}
        title={dialog?.kind === "rename" && dialog.isFolder ? "Rename folder" : "Rename note"}
        label={dialog?.kind === "rename" && dialog.isFolder ? "Folder name" : "Note name"}
        initialValue={
          dialog?.kind === "rename"
            ? dialog.isFolder
              ? nameOf(dialog.path)
              : nameOf(dialog.path).replace(/\.md$/i, "")
            : ""
        }
        placeholder="Name"
        confirmLabel="Rename"
        error={dialogError}
        busy={dialogBusy}
        onCancel={closeDialog}
        onSubmit={(value) => void submitRename(value)}
      />
      <MoveDialog
        node={
          dialog?.kind === "move"
            ? {
                id: dialog.path,
                name: nameOf(dialog.path),
                path: dialog.path,
                type: dialog.isFolder ? "folder" : "file",
              }
            : null
        }
        currentParent={dialog?.kind === "move" ? parentOf(dialog.path) : ""}
        targets={moveTargets}
        error={dialogError}
        busy={dialogBusy}
        onCancel={closeDialog}
        onMove={(destination) => void submitMove(destination)}
      />
      <TagEditorDialog
        open={dialog?.kind === "tags"}
        noteTitle={activePath ? (nameOf(activePath).replace(/\.md$/i, "")) : ""}
        tags={activeTags}
        error={dialogError}
        onCancel={closeDialog}
        onAdd={addTagToActive}
        onRemove={(tag) => void removeTagFromActive(tag)}
      />
    </View>
  );
}
