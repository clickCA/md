import type { NativeGitPort, RepoState } from '@md/core';

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

declare global {
  interface Window {
    __TAURI__?: { core?: { invoke?: InvokeFn } };
  }
}

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && Boolean(window.__TAURI__?.core?.invoke);

export interface TauriGitConfig {
  vaultPath: string;
  /**
   * Returns the Git host personal access token. Called per operation, so a
   * token saved from the remote-settings modal takes effect immediately.
   * Production builds should back this with the OS keychain.
   */
  getToken: () => string;
}

function tauriInvoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const fn = window.__TAURI__?.core?.invoke;
  if (!fn) return Promise.reject(new Error('Tauri runtime is not available'));
  return fn<T>(cmd, args);
}

/** Onboarding helpers: these commands run before a vault path exists. */
export async function cloneRepo(
  remoteUrl: string,
  targetPath: string,
  token: string
): Promise<void> {
  await tauriInvoke('clone_repo', { remoteUrl, targetPath, token });
}

export async function initLocalRepo(targetPath: string): Promise<void> {
  await tauriInvoke('init_local_repo', { targetPath });
}

/**
 * Desktop NativeGitPort: bridges to the Rust `git2` commands in
 * apps/desktop/src-tauri/src and the plain filesystem commands.
 */
export function createTauriGitPort({ vaultPath, getToken }: TauriGitConfig): NativeGitPort {
  const invoke = <T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> =>
    tauriInvoke<T>(cmd, { vaultPath, ...args });

  return {
    listAllPaths: () => invoke<string[]>('list_all_paths'),
    listFolders: () => invoke<string[]>('list_folders'),
    readFile: (path) => invoke<string>('read_file', { path }),
    writeFile: (path, content) => invoke<void>('write_file', { path, content }),
    createFolder: (path) => invoke<void>('create_folder', { path }),
    deletePath: (path) => invoke<void>('delete_path', { path }),
    renamePath: (oldPath, newPath) => invoke<void>('rename_path', { oldPath, newPath }),

    getRepoState: () => invoke<RepoState>('get_repo_state'),
    readFileAtHead: (path) => invoke<string | null>('read_file_at_head', { relPath: path }),
    fetch: () => invoke<RepoState>('fetch', { token: getToken() }),
    pullRebase: () => invoke<RepoState>('pull_rebase', { token: getToken() }),
    commitAndPush: (message) =>
      invoke<RepoState>('commit_and_push', { message, token: getToken() }),
    checkoutBranch: (name, autoStash) =>
      invoke<RepoState>('checkout_branch', { name, autoStash }),
    createBranch: (name) => invoke<RepoState>('create_branch', { name }),
    markResolved: (path, finalContent) =>
      invoke<void>('mark_resolved', { relPath: path, content: finalContent }),
    continueRebaseOrMerge: () => invoke<RepoState>('continue_rebase_or_merge'),
    abortRebaseOrMerge: () => invoke<RepoState>('abort_rebase_or_merge'),

    getRemoteUrl: () => invoke<string | null>('get_remote_url'),
    setRemoteUrl: (remoteUrl, initialPush = false) =>
      invoke<RepoState>('set_remote_url', {
        remoteUrl,
        token: getToken(),
        initialPush,
      }),
  };
}
