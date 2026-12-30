import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Download,
  Eye,
  FilePlus,
  FileText,
  GitBranch,
  GitMerge,
  Link2,
  PanelRight,
  Pencil,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  buildObsidianTree,
  compileResolvedMarkdown,
  extractWikiLinks,
  hasUnresolvedConflicts,
  friendlyGitError,
  parseConflictedMarkdown,
  parseWikiHref,
  preprocessWikiLinks,
  resolveConflict,
  VaultIndexer,
  type ChangeStatus,
  type ConflictResolution,
  type CredentialStore,
  type DocumentSegment,
  type FileNode,
  type NativeGitPort,
  type RepoState,
} from '@md/core';
import { QuickSwitcherModal } from './components/QuickSwitcherModal';
import { RemoteSettingsModal } from './components/RemoteSettingsModal';

const errorMessage = (err: unknown): string => friendlyGitError(err, 'generic');

const STATUS_TEXT: Record<ChangeStatus, string> = {
  M: 'text-muted-foreground',
  U: 'text-primary',
  C: 'text-modified',
};

const STATUS_LABEL: Record<ChangeStatus, string> = {
  M: 'Modified',
  U: 'Untracked',
  C: 'Conflicted',
};

const STATUS_BADGE: Record<ChangeStatus, string> = {
  M: 'border-border bg-secondary text-muted-foreground',
  U: 'border-primary/30 bg-primary/15 text-primary',
  C: 'border-modified/30 bg-modified/15 text-modified',
};

interface WorkspaceProps {
  git: NativeGitPort;
  credentials: CredentialStore;
  githubClientId: string;
}

export function Workspace({ git, credentials, githubClientId }: WorkspaceProps) {
  const [paths, setPaths] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [repoState, setRepoState] = useState<RepoState | null>(null);
  const [activePath, setActivePath] = useState('');
  const [content, setContent] = useState('');
  const [segments, setSegments] = useState<DocumentSegment[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [previewMode, setPreviewMode] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const savedContent = useRef('');
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const indexer = useMemo(() => new VaultIndexer(git), [git]);

  const refresh = useCallback(async () => {
    try {
      const [nextPaths, nextFolders, nextState] = await Promise.all([
        git.listAllPaths(),
        git.listFolders(),
        git.getRepoState(),
      ]);
      setPaths(nextPaths);
      setFolders(nextFolders);
      setRepoState(nextState);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [git]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Keep the search index warm; it lives in .app-cache and never hits git.
  useEffect(() => {
    void indexer.syncIndex().catch((err) => setError(errorMessage(err)));
  }, [indexer]);

  // Cmd/Ctrl+K toggles the quick switcher.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSwitcherOpen((previous) => !previous);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const openFile = useCallback(
    async (path: string) => {
      if (path === activePath) return;
      try {
        // Switching tabs must not drop the last few keystrokes.
        if (activePath && content !== savedContent.current) {
          await git.writeFile(activePath, content);
          savedContent.current = content;
        }

        // Read the repo state fresh so a conflicted note is never opened in
        // the plain editor because the cached state was stale.
        const [text, state] = await Promise.all([
          git.readFile(path),
          git.getRepoState(),
        ]);
        setRepoState(state);
        savedContent.current = text;
        setActivePath(path);
        setContent(text);
        setOpenTabs((previous) =>
          previous.includes(path) ? previous : [...previous, path]
        );
        setDrafts({});
        setSegments(
          state.changes.some(
            (change) => change.path === path && change.status === 'C'
          )
            ? parseConflictedMarkdown(text)
            : []
        );
        setError(null);
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [git, activePath, content]
  );

  const closeTab = async (path: string) => {
    if (path === activePath && content !== savedContent.current) {
      try {
        await git.writeFile(path, content);
        savedContent.current = content;
      } catch (err) {
        setError(errorMessage(err));
        return;
      }
    }

    const remaining = openTabs.filter((tab) => tab !== path);
    setOpenTabs(remaining);

    if (path === activePath) {
      const fallback = remaining[remaining.length - 1];
      if (fallback) {
        await openFile(fallback);
      } else {
        setActivePath('');
        setContent('');
        setSegments([]);
        savedContent.current = '';
      }
    }
  };

  // Debounced autosave: every keystroke eventually lands on disk.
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

  const tree = useMemo(
    () => buildObsidianTree(paths, statusMap, folders),
    [paths, statusMap, folders]
  );
  const isConflictedFile = activePath !== '' && statusMap[activePath] === 'C';

  const isDirty = content !== savedContent.current;
  const wordCount = useMemo(
    () => (content.trim() ? content.trim().split(/\s+/).length : 0),
    [content]
  );

  const outline = useMemo(() => {
    const items: { level: number; text: string; line: number }[] = [];
    content.split('\n').forEach((line, index) => {
      const match = /^(#{1,6})\s+(.+)$/.exec(line);
      if (match?.[1] && match[2]) {
        items.push({ level: match[1].length, text: match[2].trim(), line: index });
      }
    });
    return items;
  }, [content]);

  // `content` and `paths` stand in for index updates: the indexer is a mutable
  // object, so recompute whenever the vault or the open note changes.
  const backlinks = useMemo(
    () => (activePath ? indexer.getBacklinks(activePath) : []),
    [activePath, indexer, content, paths]
  );

  const outgoingLinks = useMemo(
    () => (activePath ? extractWikiLinks(content, paths) : []),
    [activePath, content, paths]
  );

  const jumpToLine = (line: number) => {
    setPreviewMode(false);
    requestAnimationFrame(() => {
      const element = editorRef.current;
      if (!element) return;
      const before = content.split('\n').slice(0, line).join('\n');
      const position = line === 0 ? 0 : before.length + 1;
      element.focus();
      element.setSelectionRange(position, position);
    });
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

  const runRepoAction = async (action: () => Promise<RepoState>) => {
    try {
      setRepoState(await action());
      setPaths(await git.listAllPaths());
      await indexer.syncIndex();
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const handleWikiNavigation = async (target: string, isNew: boolean) => {
    if (!isNew) {
      await openFile(target);
      return;
    }
    try {
      const path = target.endsWith('.md') ? target : `${target}.md`;
      if (!paths.includes(path)) {
        const title = path.split('/').pop()?.replace(/\.md$/i, '') ?? 'Untitled';
        await git.writeFile(path, `# ${title}\n`);
        await refresh();
      }
      await openFile(path);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const resolveHunk = async (
    hunkId: string,
    choice: ConflictResolution,
    customText?: string
  ) => {
    const updated = segments.map((segment) =>
      segment.kind === 'conflict' && segment.id === hunkId
        ? resolveConflict(segment, choice, customText)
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

        // The rebase can stop on another conflicted commit; reload the note
        // so the resolver reflects whatever is now on disk.
        const text = await git.readFile(activePath);
        savedContent.current = text;
        setContent(text);
        setDrafts({});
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

  const activateNode = (node: FileNode) => {
    if (node.type === 'folder') {
      setExpanded((previous) => ({
        ...previous,
        [node.path]: !previous[node.path],
      }));
    } else {
      void openFile(node.path);
    }
  };

  const renderTree = (nodes: FileNode[], depth = 0) =>
    nodes.map((node) => {
      const isFolder = node.type === 'folder';
      const isOpen = Boolean(expanded[node.path]);
      const isActive = node.path === activePath;
      const displayName = isFolder ? node.name : node.name.replace(/\.md$/i, '');

      return (
        <div key={node.id}>
          <div
            role="button"
            tabIndex={0}
            title={node.path}
            onClick={() => activateNode(node)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                activateNode(node);
              }
            }}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className={`flex cursor-pointer select-none items-center justify-between rounded-md py-1.5 pr-2 text-sm ${
              isActive
                ? 'bg-accent font-medium text-heading'
                : 'text-muted-foreground hover:bg-accent'
            }`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {isFolder ? (
                isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                )
              ) : (
                <FileText className="ml-3.5 h-3.5 w-3.5 shrink-0 opacity-50" />
              )}
              <span className="truncate">{displayName}</span>
            </div>
            {node.status ? (
              <span
                title={STATUS_LABEL[node.status]}
                aria-label={STATUS_LABEL[node.status]}
                className={`shrink-0 text-[9px] font-bold leading-none ${STATUS_TEXT[node.status]}`}
              >
                {node.status}
              </span>
            ) : null}
          </div>
          {isFolder && isOpen && node.children ? renderTree(node.children, depth + 1) : null}
        </div>
      );
    });

  const pillTone = repoState?.hasConflicts
    ? 'border-modified/40 bg-modified/10 text-modified'
    : (repoState?.changes.length ?? 0) > 0
      ? 'border-input bg-secondary text-foreground'
      : 'border-added/30 bg-added/10 text-added';

  return (
    <div className="flex h-screen overflow-hidden bg-background font-sans text-foreground">
      {/* 1. Obsidian-style nested sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-sidebar">
        <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Notes
          </span>
          <div className="flex items-center gap-1 text-muted-foreground">
            <button
              type="button"
              title="New note"
              onClick={() => void createNote()}
              className="rounded p-1 hover:bg-accent"
            >
              <FilePlus className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="Collapse all"
              onClick={() => setExpanded({})}
              className="rounded p-1 hover:bg-accent"
            >
              <ChevronsDownUp className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain p-2">{renderTree(tree)}</div>
      </aside>

      {/* 2. Writing-first canvas */}
      <main className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-6">
          <span className="truncate text-xs text-muted-foreground">
            {activePath || 'Select a note'}
          </span>

          <div className="flex items-center gap-2">
            {activePath !== '' && !isConflictedFile ? (
              <div className="flex items-center gap-0.5 rounded-md border border-border bg-card/70 p-0.5">
                <button
                  type="button"
                  title="Edit"
                  aria-label="Edit note"
                  aria-pressed={!previewMode}
                  onClick={() => setPreviewMode(false)}
                  className={`rounded p-1 transition ${
                    previewMode
                      ? 'text-muted-foreground hover:text-foreground'
                      : 'bg-accent text-foreground'
                  }`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Preview"
                  aria-label="Preview note"
                  aria-pressed={previewMode}
                  onClick={() => setPreviewMode(true)}
                  className={`rounded p-1 transition ${
                    previewMode
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}

            {/* Unobtrusive sync pill */}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition ${pillTone}`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>{repoState?.branch ?? 'main'}</span>
              <span className="opacity-40">•</span>
              <span>
                {repoState?.hasConflicts
                  ? 'Conflict'
                  : repoState?.changes.length
                    ? `${repoState.changes.length} unsynced`
                    : 'Synced'}
              </span>
            </button>

            <button
              type="button"
              title="Toggle inspector"
              aria-label="Toggle inspector"
              aria-pressed={inspectorOpen}
              onClick={() => setInspectorOpen((previous) => !previous)}
              className={`rounded-md border p-1.5 transition ${
                inspectorOpen
                  ? 'border-input bg-accent text-foreground'
                  : 'border-border bg-card/70 text-muted-foreground hover:text-foreground'
              }`}
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Open note tabs */}
        {openTabs.length > 0 ? (
          <div className="flex h-9 shrink-0 items-stretch gap-0.5 overflow-x-auto border-b border-border/60 bg-sidebar px-2">
            {openTabs.map((path) => {
              const isActive = path === activePath;
              const name = path.split('/').pop()?.replace(/\.md$/i, '') ?? path;
              return (
                <div
                  key={path}
                  className={`group flex max-w-[200px] items-center gap-1.5 border-b-2 px-3 text-xs ${
                    isActive
                      ? 'border-primary bg-background text-heading'
                      : 'border-transparent text-muted-foreground hover:bg-accent'
                  }`}
                >
                  <button
                    type="button"
                    title={path}
                    onClick={() => void openFile(path)}
                    className="truncate"
                  >
                    {name}
                  </button>
                  <button
                    type="button"
                    title="Close tab"
                    onClick={() => void closeTab(path)}
                    className="rounded p-0.5 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}

        {error ? (
          <div className="flex items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">
            <span className="flex min-w-0 items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{error}</span>
            </span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="shrink-0 rounded p-0.5 hover:bg-destructive/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {activePath === '' ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
            <FileText className="h-8 w-8 opacity-40" />
            <p className="text-sm">Pick a note on the left, or start a new one.</p>
            <button
              type="button"
              onClick={() => void createNote()}
              className="rounded-md border border-input px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent"
            >
              New note
            </button>
          </div>
        ) : isConflictedFile ? (
          /* 3-way conflict resolver */
          <div className="mx-auto w-full max-w-3xl flex-1 space-y-6 overflow-y-auto overscroll-contain px-8 py-10">
            <div className="flex items-center gap-2 rounded-lg border border-modified/30 bg-modified/10 px-4 py-3 text-sm text-modified">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Two versions of this note conflict. Choose which version to keep for
                each section.
              </span>
            </div>

            {segments.map((segment, index) =>
              segment.kind === 'clean' ? (
                <pre
                  key={`clean-${index}`}
                  className="whitespace-pre-wrap font-sans leading-relaxed text-foreground"
                >
                  {segment.text}
                </pre>
              ) : segment.resolution ? (
                <div
                  key={segment.id}
                  className="rounded-xl border border-added/30 bg-added/10 p-4"
                >
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-added">
                    <Check className="h-3.5 w-3.5" />
                    Resolved · {segment.resolution}
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-sm text-foreground">
                    {segment.resolvedText}
                  </pre>
                </div>
              ) : (
                <div
                  key={segment.id}
                  className="space-y-3 rounded-3xl border border-modified/40 bg-card p-4 shadow-sm"
                >
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-lg border border-border bg-muted p-3">
                      <div className="mb-1 text-xs font-semibold text-muted-foreground">
                        This device ({segment.localLabel})
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-sm">
                        {segment.localText}
                      </pre>
                    </div>
                    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
                      <div className="mb-1 text-xs font-semibold text-primary">
                        Remote ({segment.remoteLabel})
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-sm">
                        {segment.remoteText}
                      </pre>
                    </div>
                  </div>

                  {segment.baseText !== undefined ? (
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer select-none">
                        Common ancestor ({segment.baseLabel})
                      </summary>
                      <pre className="mt-1 whitespace-pre-wrap rounded border border-border bg-muted p-2 font-sans">
                        {segment.baseText}
                      </pre>
                    </details>
                  ) : null}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void resolveHunk(segment.id, 'local')}
                      className="rounded-md border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      Keep local
                    </button>
                    <button
                      type="button"
                      onClick={() => void resolveHunk(segment.id, 'remote')}
                      className="rounded-md border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      Keep remote
                    </button>
                    <button
                      type="button"
                      onClick={() => void resolveHunk(segment.id, 'both')}
                      className="rounded-md border border-input px-3 py-1.5 text-xs font-medium hover:bg-muted"
                    >
                      Keep both
                    </button>
                  </div>

                  <div className="space-y-1.5 border-t border-border/60 pt-3">
                    <label className="text-xs font-medium text-muted-foreground">
                      Or write the merged version
                    </label>
                    <textarea
                      rows={3}
                      value={drafts[segment.id] ?? segment.localText}
                      onChange={(event) =>
                        setDrafts((previous) => ({
                          ...previous,
                          [segment.id]: event.target.value,
                        }))
                      }
                      className="w-full resize-y rounded-lg border border-border bg-muted px-2.5 py-2 font-sans text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void resolveHunk(
                          segment.id,
                          'custom',
                          drafts[segment.id] ?? segment.localText
                        )
                      }
                      className="flex items-center gap-1.5 rounded-md border border-input px-3 py-1.5 text-xs font-medium hover:bg-muted"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Apply edit
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        ) : previewMode ? (
          <div className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto overscroll-contain px-8 py-12">
            <div className="markdown-preview">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href = '', children }) => {
                    const wiki = parseWikiHref(href);
                    if (wiki) {
                      return (
                        <button
                          type="button"
                          onClick={() =>
                            void handleWikiNavigation(wiki.target, wiki.isNew)
                          }
                          className={wiki.isNew ? 'wikilink wikilink-new' : 'wikilink'}
                        >
                          {children}
                        </button>
                      );
                    }
                    return (
                      <a href={href} target="_blank" rel="noreferrer">
                        {children}
                      </a>
                    );
                  },
                }}
              >
                {preprocessWikiLinks(content, paths)}
              </ReactMarkdown>
            </div>
          </div>
        ) : (
          <textarea
            ref={editorRef}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Start writing..."
            className="note-editor mx-auto w-full max-w-3xl flex-1 resize-none bg-transparent px-8 py-12 text-base leading-relaxed text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
          />
        )}

        <footer className="flex h-6 shrink-0 items-center justify-between border-t border-border/60 px-3 text-[10px] text-muted-foreground">
          <span>{wordCount} words</span>
          <span className="flex items-center gap-2">
            <span>{isDirty ? 'Unsaved changes' : 'Saved'}</span>
            <span>·</span>
            <span>{repoState?.branch ?? 'main'}</span>
            <span>
              ↑{repoState?.ahead ?? 0} ↓{repoState?.behind ?? 0}
            </span>
          </span>
        </footer>
      </main>

      {/* Right inspector: outline, backlinks and outgoing links */}
      {inspectorOpen ? (
        <aside className="flex w-64 shrink-0 flex-col border-l border-border bg-sidebar">
          <div className="flex h-12 items-center justify-between border-b border-border px-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Inspector
            </span>
            <button
              type="button"
              onClick={() => setInspectorOpen(false)}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-3 text-xs">
            <section className="space-y-1">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Outline
              </h4>
              {outline.length === 0 ? (
                <p className="px-1 text-muted-foreground">No headings</p>
              ) : (
                outline.map((item, index) => (
                  <button
                    key={`${item.line}-${index}`}
                    type="button"
                    onClick={() => jumpToLine(item.line)}
                    style={{ paddingLeft: (item.level - 1) * 10 + 4 }}
                    className="block w-full truncate rounded py-0.5 pr-1 text-left text-muted-foreground hover:bg-accent hover:text-heading"
                  >
                    {item.text}
                  </button>
                ))
              )}
            </section>

            <section className="space-y-1">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Backlinks ({backlinks.length})
              </h4>
              {backlinks.length === 0 ? (
                <p className="px-1 text-muted-foreground">No incoming links</p>
              ) : (
                backlinks.map((entry) => (
                  <button
                    key={entry.sourcePath}
                    type="button"
                    title={entry.sourcePath}
                    onClick={() => void openFile(entry.sourcePath)}
                    className="block w-full rounded px-1 py-1 text-left hover:bg-accent"
                  >
                    <div className="truncate font-medium text-foreground">
                      {entry.sourceTitle}
                    </div>
                    <div className="line-clamp-2 text-[11px] text-muted-foreground">
                      {entry.snippet}
                    </div>
                  </button>
                ))
              )}
            </section>

            <section className="space-y-1">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Links ({outgoingLinks.length})
              </h4>
              {outgoingLinks.length === 0 ? (
                <p className="px-1 text-muted-foreground">No outgoing links</p>
              ) : (
                outgoingLinks.map((link, index) => (
                  <button
                    key={`${link.start}-${index}`}
                    type="button"
                    title={link.target}
                    onClick={() =>
                      void handleWikiNavigation(link.target, link.resolvedPath === null)
                    }
                    className={`block w-full truncate rounded px-1 py-0.5 text-left hover:bg-accent ${
                      link.resolvedPath === null
                        ? 'text-primary/70'
                        : 'text-muted-foreground hover:text-heading'
                    }`}
                  >
                    {link.embed ? '!' : ''}
                    {link.alias}
                  </button>
                ))
              )}
            </section>
          </div>
        </aside>
      ) : null}

      {/* 3. On-demand Git slide-over drawer */}
      {drawerOpen ? (
        <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-card shadow-xl">
          <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <GitMerge className="h-4 w-4 text-muted-foreground" />
              Git sync & branches
            </h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Remote settings"
                onClick={() => setRemoteOpen(true)}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Link2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-4">
            {/* Branch switcher */}
            <section className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Current branch</label>
              <select
                value={repoState?.branch ?? ''}
                onChange={(event) => {
                  const name = event.target.value;
                  if (name && name !== repoState?.branch) {
                    void runRepoAction(() => git.checkoutBranch(name, true));
                  }
                }}
                className="w-full rounded-lg border border-border bg-muted px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {(repoState?.branches ?? []).map((branch) => (
                  <option key={branch} value={branch}>
                    {branch}
                  </option>
                ))}
              </select>
              <div className="flex gap-1.5">
                <input
                  value={newBranch}
                  onChange={(event) => setNewBranch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && newBranch.trim()) {
                      void runRepoAction(() => git.createBranch(newBranch.trim()));
                      setNewBranch('');
                    }
                  }}
                  placeholder="new-branch"
                  className="min-w-0 flex-1 rounded-lg border border-border px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <button
                  type="button"
                  disabled={!newBranch.trim()}
                  onClick={() => {
                    void runRepoAction(() => git.createBranch(newBranch.trim()));
                    setNewBranch('');
                  }}
                  className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Create
                </button>
              </div>
            </section>

            {/* Pull & fetch */}
            <section className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void runRepoAction(() => git.fetch())}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-border py-2 text-xs font-medium hover:bg-muted"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Fetch
              </button>
              <button
                type="button"
                onClick={() => void runRepoAction(() => git.pullRebase())}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-border py-2 text-xs font-medium hover:bg-muted"
              >
                <Download className="h-3.5 w-3.5" />
                Pull ({repoState?.behind ?? 0})
              </button>
            </section>

            {/* Commit & push */}
            <section className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Commit message</label>
              <input
                value={commitMsg}
                onChange={(event) => setCommitMsg(event.target.value)}
                placeholder="Note update summary..."
                className="w-full rounded-lg border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <button
                type="button"
                disabled={repoState?.hasConflicts}
                onClick={() => {
                  void (async () => {
                    await runRepoAction(() =>
                      git.commitAndPush(commitMsg.trim() || 'Update notes')
                    );
                    setCommitMsg('');
                  })();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                Commit & push ({repoState?.changes.length ?? 0})
              </button>
              {repoState?.hasConflicts ? (
                <p className="text-[11px] text-modified">
                  Resolve conflicted notes before pushing.
                </p>
              ) : null}
            </section>

            {/* Changed notes */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-muted-foreground">
                  Changed notes
                </label>
                <span className="text-[11px] text-muted-foreground">
                  {repoState?.ahead ?? 0} ahead
                </span>
              </div>
              <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border">
                {(repoState?.changes ?? []).length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                    Working tree clean
                  </p>
                ) : (
                  repoState?.changes.map((change) => (
                    <button
                      key={change.path}
                      type="button"
                      title={change.path}
                      onClick={() => void openFile(change.path)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-muted"
                    >
                      <span className="truncate text-muted-foreground">{change.path}</span>
                      <span
                        className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[change.status]}`}
                      >
                        {change.status}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>

            {repoState?.hasConflicts ? (
              <button
                type="button"
                onClick={() => void runRepoAction(() => git.abortRebaseOrMerge())}
                className="w-full rounded-lg border border-destructive/30 py-2 text-xs font-medium text-destructive hover:bg-destructive/10"
              >
                Abort rebase / merge
              </button>
            ) : null}
          </div>
        </aside>
      ) : null}

      <QuickSwitcherModal
        indexer={indexer}
        isOpen={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        onSelectNote={(path) => void openFile(path)}
        onCreateNote={(title) => void createNoteFromTitle(title)}
      />

      {remoteOpen ? (
        <RemoteSettingsModal
          git={git}
          credentials={credentials}
          githubClientId={githubClientId}
          onOpenExternalUrl={(url) =>
            window.open(url, '_blank', 'noopener,noreferrer')
          }
          onStateUpdated={(state) => {
            setRepoState(state);
            void refresh();
            void indexer.syncIndex();
          }}
          onClose={() => setRemoteOpen(false)}
        />
      ) : null}
    </div>
  );
}
