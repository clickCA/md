import type { ChangeStatus } from './tree';

export interface FileStatusItem {
  path: string;
  status: ChangeStatus;
}

export interface RepoState {
  branch: string;
  branches: string[];
  ahead: number;
  behind: number;
  changes: FileStatusItem[];
  hasConflicts: boolean;
}

/** Keychain/Keystore-backed storage for the GitHub token. */
export interface CredentialStore {
  getToken(): Promise<string | null>;
  saveToken(token: string): Promise<void>;
  clearToken(): Promise<void>;
}

/**
 * The contract the Android host implements: filesystem access plus git
 * operations, fulfilled by Expo Modules + JGit.
 */
export interface NativeGitPort {
  // Filesystem
  listAllPaths(): Promise<string[]>;
  /** Every folder path in the vault (including empty folders), `/`-separated. */
  listFolders(): Promise<string[]>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  /** Creates a folder and any missing parents; idempotent. */
  createFolder(path: string): Promise<void>;
  deletePath(path: string): Promise<void>;
  renamePath(oldPath: string, newPath: string): Promise<void>;

  // Git operations
  getRepoState(): Promise<RepoState>;
  /**
   * Content of `path` at the last commit (HEAD). `null` when the file is new
   * and not committed yet, or when the repository has no commits.
   */
  readFileAtHead(path: string): Promise<string | null>;
  fetch(): Promise<RepoState>;
  pullRebase(): Promise<RepoState>;
  commitAndPush(message: string): Promise<RepoState>;
  checkoutBranch(name: string, autoStash: boolean): Promise<RepoState>;
  createBranch(name: string): Promise<RepoState>;
  markResolved(path: string, finalContent: string): Promise<void>;
  continueRebaseOrMerge(): Promise<RepoState>;
  abortRebaseOrMerge(): Promise<RepoState>;

  // Remote configuration (attach an origin to a local-only vault)
  getRemoteUrl(): Promise<string | null>;
  setRemoteUrl(remoteUrl: string, initialPush?: boolean): Promise<RepoState>;
}
