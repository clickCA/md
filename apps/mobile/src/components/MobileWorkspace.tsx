import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MobileSearchModal } from './MobileSearchModal';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Download,
  FilePlus,
  FileText,
  GitBranch,
  Menu,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react-native';
import {
  buildObsidianTree,
  compileResolvedMarkdown,
  hasUnresolvedConflicts,
  parseConflictedMarkdown,
  resolveConflict,
  VaultIndexer,
  type ChangeStatus,
  type DocumentSegment,
  type FileNode,
  type NativeGitPort,
  type RepoState,
} from '@git-notes/core';

const COLORS = {
  paper: '#FAF9F6',
  sidebar: '#F4F2ED',
  ink: '#1c1917',
  muted: '#78716c',
  line: '#e7e5e4',
};

const STATUS_COLOR: Record<ChangeStatus, string> = {
  M: '#a8a29e',
  U: '#0ea5e9',
  C: '#f59e0b',
};

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

interface MobileWorkspaceProps {
  git: NativeGitPort;
}

export function MobileWorkspace({ git }: MobileWorkspaceProps) {
  const [paths, setPaths] = useState<string[]>([]);
  const [repoState, setRepoState] = useState<RepoState | null>(null);
  const [activePath, setActivePath] = useState('');
  const [content, setContent] = useState('');
  const [segments, setSegments] = useState<DocumentSegment[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [filesOpen, setFilesOpen] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const savedContent = useRef('');
  const indexer = useMemo(() => new VaultIndexer(git), [git]);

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
            (change) => change.path === path && change.status === 'C'
          )
            ? parseConflictedMarkdown(text)
            : []
        );
        setFilesOpen(false);
        setError(null);
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [git]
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
        const firstNote = nextPaths.find((path) => path.toLowerCase().endsWith('.md'));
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

  const statusMap = useMemo(() => {
    const map: Record<string, ChangeStatus> = {};
    repoState?.changes.forEach((change) => {
      map[change.path] = change.status;
    });
    return map;
  }, [repoState]);

  const tree = useMemo(() => buildObsidianTree(paths, statusMap), [paths, statusMap]);
  const hasConflictHunks = segments.length > 0;

  const runRepoAction = async (action: () => Promise<RepoState>) => {
    try {
      setRepoState(await action());
      setPaths(await git.listAllPaths());
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const createNote = async () => {
    try {
      const taken = new Set(paths);
      let name = 'Untitled.md';
      let counter = 2;
      while (taken.has(name)) name = `Untitled ${counter++}.md`;

      await git.writeFile(name, '# Untitled\n');
      await indexer.updateSingleNote(name, '# Untitled\n');
      await refresh();
      await openFile(name);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const createNoteFromTitle = async (title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const slug = trimmed.endsWith('.md') ? trimmed : `${trimmed}.md`;

    try {
      if (paths.includes(slug)) {
        await openFile(slug);
        return;
      }
      const heading = trimmed.replace(/\.md$/i, '');
      const initial = `# ${heading}\n\n`;
      await git.writeFile(slug, initial);
      await indexer.updateSingleNote(slug, initial);
      setPaths(await git.listAllPaths());
      await openFile(slug);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const resolveHunk = async (hunkId: string, choice: 'local' | 'remote' | 'both') => {
    const updated = segments.map((segment) =>
      segment.kind === 'conflict' && segment.id === hunkId
        ? resolveConflict(segment, choice)
        : segment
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
            (change) => change.path === activePath && change.status === 'C'
          )
            ? parseConflictedMarkdown(text)
            : []
        );
      } else {
        setRepoState(await git.getRepoState());
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const renderTree = (nodes: FileNode[], depth = 0) =>
    nodes.map((node) => {
      const isFolder = node.type === 'folder';
      const isOpen = Boolean(expanded[node.path]);
      const isActive = node.path === activePath;
      const displayName = isFolder ? node.name : node.name.replace(/\.md$/i, '');

      return (
        <View key={node.id}>
          <TouchableOpacity
            onPress={() =>
              isFolder
                ? setExpanded((previous) => ({
                    ...previous,
                    [node.path]: !previous[node.path],
                  }))
                : void openFile(node.path)
            }
            style={[
              styles.treeRow,
              { paddingLeft: depth * 16 + 12 },
              isActive && styles.treeRowActive,
            ]}
          >
            <View style={styles.treeLabel}>
              {isFolder ? (
                isOpen ? (
                  <ChevronDown size={15} color={COLORS.muted} />
                ) : (
                  <ChevronRight size={15} color={COLORS.muted} />
                )
              ) : (
                <FileText size={14} color="#a8a29e" style={{ marginLeft: 15 }} />
              )}
              <Text
                numberOfLines={1}
                style={[styles.treeText, isActive && styles.treeTextActive]}
              >
                {displayName}
              </Text>
            </View>
            {node.status ? (
              <View
                style={[styles.statusDot, { backgroundColor: STATUS_COLOR[node.status] }]}
              />
            ) : null}
          </TouchableOpacity>
          {isFolder && isOpen && node.children
            ? renderTree(node.children, depth + 1)
            : null}
        </View>
      );
    });

  const noteTitle =
    activePath.split('/').pop()?.replace(/\.md$/i, '') || 'No note';

  if (loading) {
    return (
      <SafeAreaView style={styles.loading} edges={['top', 'bottom']}>
        <ActivityIndicator size="small" color={COLORS.ink} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => setFilesOpen(true)} style={styles.iconButton}>
          <Menu size={20} color="#57534e" />
        </TouchableOpacity>

        <Text numberOfLines={1} style={styles.noteTitle}>
          {noteTitle}
        </Text>

        <TouchableOpacity
          onPress={() => setSearchOpen(true)}
          style={styles.iconButton}
        >
          <Search size={18} color="#57534e" />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setGitOpen(true)}
          style={[
            styles.syncPill,
            repoState?.hasConflicts && styles.syncPillConflict,
          ]}
        >
          <GitBranch
            size={12}
            color={repoState?.hasConflicts ? '#92400e' : '#047857'}
          />
          <Text
            style={[
              styles.syncPillText,
              repoState?.hasConflicts && { color: '#92400e' },
            ]}
          >
            {repoState?.hasConflicts
              ? 'Conflict'
              : repoState?.changes.length
                ? `${repoState.changes.length} unsynced`
                : 'Synced'}
          </Text>
        </TouchableOpacity>
      </View>

      {error ? (
        <View style={styles.errorBanner}>
          <AlertTriangle size={14} color="#b91c1c" />
          <Text numberOfLines={2} style={styles.errorBannerText}>
            {error}
          </Text>
          <TouchableOpacity onPress={() => setError(null)}>
            <X size={14} color="#b91c1c" />
          </TouchableOpacity>
        </View>
      ) : null}

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        {activePath === '' ? (
          <View style={styles.emptyState}>
            <FileText size={30} color="#d6d3d1" />
            <Text style={styles.emptyText}>Pick a note, or start a new one.</Text>
            <TouchableOpacity
              onPress={() => void createNote()}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>New note</Text>
            </TouchableOpacity>
          </View>
        ) : hasConflictHunks ? (
          <ScrollView contentContainerStyle={styles.conflictList}>
            <View style={styles.conflictBanner}>
              <AlertTriangle size={16} color="#92400e" />
              <Text style={styles.conflictBannerText}>
                Two versions of this note conflict. Choose which version to keep for
                each section.
              </Text>
            </View>

            {segments.map((segment, index) =>
              segment.kind === 'clean' ? (
                <Text key={`clean-${index}`} style={styles.cleanText}>
                  {segment.text}
                </Text>
              ) : segment.resolution ? (
                <View key={segment.id} style={styles.resolvedCard}>
                  <View style={styles.resolvedHeader}>
                    <Check size={14} color="#047857" />
                    <Text style={styles.resolvedText}>Resolved - {segment.resolution}</Text>
                  </View>
                  <Text style={styles.versionBody}>{segment.resolvedText}</Text>
                </View>
              ) : (
                <View key={segment.id} style={styles.conflictCard}>
                  <View style={styles.versionBox}>
                    <Text style={styles.versionLabel}>
                      This device ({segment.localLabel})
                    </Text>
                    <Text style={styles.versionBody}>{segment.localText}</Text>
                  </View>
                  <View style={[styles.versionBox, styles.versionBoxRemote]}>
                    <Text style={[styles.versionLabel, { color: '#2563eb' }]}>
                      Remote ({segment.remoteLabel})
                    </Text>
                    <Text style={styles.versionBody}>{segment.remoteText}</Text>
                  </View>

                  <View style={styles.choiceRow}>
                    <TouchableOpacity
                      onPress={() => void resolveHunk(segment.id, 'local')}
                      style={styles.choiceBtnDark}
                    >
                      <Text style={styles.choiceBtnLightText}>Keep local</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => void resolveHunk(segment.id, 'remote')}
                      style={styles.choiceBtnBlue}
                    >
                      <Text style={styles.choiceBtnLightText}>Keep remote</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => void resolveHunk(segment.id, 'both')}
                      style={styles.choiceBtnOutline}
                    >
                      <Text style={styles.choiceBtnOutlineText}>Both</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )
            )}
          </ScrollView>
        ) : (
          <TextInput
            value={content}
            onChangeText={setContent}
            placeholder="Start writing..."
            placeholderTextColor="#a8a29e"
            multiline
            textAlignVertical="top"
            style={styles.editor}
          />
        )}
      </KeyboardAvoidingView>

      {/* File tree sheet */}
      <Modal
        visible={filesOpen}
        animationType="slide"
        onRequestClose={() => setFilesOpen(false)}
      >
        <SafeAreaView style={styles.sheet} edges={['top', 'bottom']}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>NOTES</Text>
            <View style={styles.sheetActions}>
              <TouchableOpacity onPress={() => void createNote()} style={styles.iconButton}>
                <FilePlus size={18} color="#57534e" />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setExpanded({})} style={styles.iconButton}>
                <ChevronsDownUp size={18} color="#57534e" />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setFilesOpen(false)} style={styles.iconButton}>
                <X size={18} color="#57534e" />
              </TouchableOpacity>
            </View>
          </View>
          <ScrollView contentContainerStyle={{ paddingVertical: 8 }}>
            {renderTree(tree)}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Git sheet */}
      <Modal
        visible={gitOpen}
        animationType="slide"
        onRequestClose={() => setGitOpen(false)}
      >
        <SafeAreaView style={styles.sheet} edges={['top', 'bottom']}>
          <View style={styles.sheetHeader}>
            <Text style={styles.gitTitle}>Git Sync & Branches</Text>
            <TouchableOpacity onPress={() => setGitOpen(false)} style={styles.iconButton}>
              <X size={18} color="#57534e" />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.gitBody}>
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>
                Active branch: {repoState?.branch ?? 'main'}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
                {repoState?.branches.map((branch) => (
                  <TouchableOpacity
                    key={branch}
                    onPress={() => {
                      if (branch !== repoState?.branch) {
                        void runRepoAction(() => git.checkoutBranch(branch, true));
                      }
                    }}
                    style={[
                      styles.branchChip,
                      branch === repoState?.branch && styles.branchChipActive,
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        color: branch === repoState?.branch ? '#fff' : '#44403c',
                      }}
                    >
                      {branch}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={newBranch}
                  onChangeText={setNewBranch}
                  placeholder="new-branch"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, { flex: 1 }]}
                />
                <TouchableOpacity
                  disabled={!newBranch.trim()}
                  onPress={() => {
                    void runRepoAction(() => git.createBranch(newBranch.trim()));
                    setNewBranch('');
                  }}
                  style={[styles.secondaryBtn, !newBranch.trim() && { opacity: 0.4 }]}
                >
                  <Text style={styles.secondaryBtnText}>Create</Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => void runRepoAction(() => git.fetch())}
                style={[styles.secondaryBtn, { flex: 1 }]}
              >
                <RefreshCw size={14} color={COLORS.ink} />
                <Text style={styles.secondaryBtnText}>Fetch</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void runRepoAction(() => git.pullRebase())}
                style={[styles.secondaryBtn, { flex: 1 }]}
              >
                <Download size={14} color={COLORS.ink} />
                <Text style={styles.secondaryBtnText}>
                  Pull ({repoState?.behind ?? 0})
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ gap: 8 }}>
              <TextInput
                value={commitMsg}
                onChangeText={setCommitMsg}
                placeholder="Note update summary..."
                style={styles.input}
              />
              <TouchableOpacity
                disabled={repoState?.hasConflicts}
                onPress={() => {
                  void (async () => {
                    await runRepoAction(() =>
                      git.commitAndPush(commitMsg.trim() || 'Mobile note update')
                    );
                    setCommitMsg('');
                  })();
                }}
                style={[
                  styles.primaryBtn,
                  repoState?.hasConflicts && { opacity: 0.4 },
                ]}
              >
                <Upload size={14} color="#fff" />
                <Text style={styles.primaryBtnText}>
                  Commit & Push ({repoState?.changes.length ?? 0})
                </Text>
              </TouchableOpacity>
              {repoState?.hasConflicts ? (
                <Text style={{ fontSize: 11, color: '#92400e' }}>
                  Resolve conflicted notes before pushing.
                </Text>
              ) : null}
            </View>

            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Changed notes</Text>
              <View style={styles.changeList}>
                {(repoState?.changes ?? []).length === 0 ? (
                  <Text style={styles.changeEmpty}>Working tree clean</Text>
                ) : (
                  repoState?.changes.map((change) => (
                    <TouchableOpacity
                      key={change.path}
                      onPress={() => {
                        setGitOpen(false);
                        void openFile(change.path);
                      }}
                      style={styles.changeRow}
                    >
                      <Text numberOfLines={1} style={styles.changePath}>
                        {change.path}
                      </Text>
                      <Text
                        style={[
                          styles.changeBadge,
                          { color: STATUS_COLOR[change.status] },
                        ]}
                      >
                        {change.status}
                      </Text>
                    </TouchableOpacity>
                  ))
                )}
              </View>
            </View>

            {repoState?.hasConflicts ? (
              <TouchableOpacity
                onPress={() => void runRepoAction(() => git.abortRebaseOrMerge())}
                style={styles.abortBtn}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#b91c1c' }}>
                  Abort rebase / merge
                </Text>
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <MobileSearchModal
        visible={searchOpen}
        indexer={indexer}
        onClose={() => setSearchOpen(false)}
        onSelectNote={(path) => void openFile(path)}
        onCreateNote={(title) => void createNoteFromTitle(title)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.paper },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.paper,
  },
  topBar: {
    height: 48,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
  },
  iconButton: { padding: 4 },
  noteTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '600',
    color: '#292524',
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  syncPillConflict: { backgroundColor: '#fffbeb', borderColor: '#fcd34d' },
  syncPillText: { fontSize: 11, fontWeight: '600', color: '#065f46' },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#fef2f2',
    borderBottomWidth: 1,
    borderBottomColor: '#fecaca',
  },
  errorBannerText: { flex: 1, fontSize: 11, color: '#b91c1c' },
  editor: {
    flex: 1,
    paddingHorizontal: 22,
    paddingTop: 24,
    fontSize: 16,
    lineHeight: 26,
    color: COLORS.ink,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emptyText: { fontSize: 14, color: '#a8a29e' },
  conflictList: { padding: 20, gap: 16 },
  conflictBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    backgroundColor: '#fffbeb',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fde68a',
  },
  conflictBannerText: { fontSize: 12, color: '#92400e', flex: 1 },
  cleanText: { fontSize: 15, lineHeight: 24, color: '#44403c' },
  conflictCard: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#fcd34d',
    gap: 10,
  },
  resolvedCard: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#ecfdf5',
    borderWidth: 1,
    borderColor: '#a7f3d0',
    gap: 6,
  },
  resolvedHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  resolvedText: { fontSize: 11, fontWeight: '700', color: '#047857' },
  versionBox: {
    padding: 10,
    borderRadius: 8,
    backgroundColor: '#fafaf9',
    borderWidth: 1,
    borderColor: COLORS.line,
    gap: 4,
  },
  versionBoxRemote: { backgroundColor: '#eff6ff', borderColor: '#bfdbfe' },
  versionLabel: { fontSize: 11, fontWeight: '700', color: '#57534e' },
  versionBody: { fontSize: 13, color: COLORS.ink, lineHeight: 20 },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choiceBtnDark: {
    backgroundColor: '#292524',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 6,
  },
  choiceBtnBlue: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 6,
  },
  choiceBtnOutline: {
    borderWidth: 1,
    borderColor: '#d6d3d1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 6,
  },
  choiceBtnLightText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  choiceBtnOutlineText: { color: '#292524', fontSize: 12, fontWeight: '600' },
  sheet: { flex: 1, backgroundColor: COLORS.paper },
  sheetHeader: {
    height: 52,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
  },
  sheetTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    color: '#a8a29e',
  },
  sheetActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  gitTitle: { fontSize: 15, fontWeight: '600', color: COLORS.ink },
  gitBody: { padding: 16, gap: 18 },
  treeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
    paddingRight: 12,
    marginHorizontal: 6,
    borderRadius: 6,
  },
  treeRowActive: { backgroundColor: COLORS.line },
  treeLabel: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  treeText: { fontSize: 14, color: '#57534e' },
  treeTextActive: { color: COLORS.ink, fontWeight: '600' },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  label: { fontSize: 12, fontWeight: '500', color: COLORS.muted },
  branchChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#d6d3d1',
    backgroundColor: '#fafaf9',
  },
  branchChipActive: { backgroundColor: '#292524', borderColor: '#292524' },
  input: {
    borderWidth: 1,
    borderColor: '#d6d3d1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: COLORS.ink,
    backgroundColor: '#fff',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#d6d3d1',
  },
  secondaryBtnText: { fontSize: 12, fontWeight: '600', color: COLORS.ink },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.ink,
    paddingVertical: 11,
    borderRadius: 8,
  },
  primaryBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  changeList: {
    borderWidth: 1,
    borderColor: COLORS.line,
    borderRadius: 8,
    overflow: 'hidden',
  },
  changeEmpty: { paddingVertical: 16, textAlign: 'center', fontSize: 12, color: '#a8a29e' },
  changeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  changePath: { flex: 1, fontSize: 12, color: '#57534e' },
  changeBadge: { fontSize: 11, fontWeight: '700' },
  abortBtn: {
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
    backgroundColor: '#fef2f2',
  },
});
