import { requireNativeModule } from 'expo-modules-core';
import type { RepoState } from '@md/core';

/**
 * Methods exposed by modules/native-git (JGit on Android, SwiftGit2 on iOS).
 * Git state crosses the bridge as the shared RepoState shape; paths are plain
 * filesystem paths (no file:// scheme) because native git libraries operate on
 * paths, not content URIs.
 */
export interface NativeGitModule {
  getRepoState(vaultPath: string): Promise<RepoState>;
  readFileAtHead(vaultPath: string, relPath: string): Promise<string | null>;
  fetch(vaultPath: string, token: string): Promise<RepoState>;
  pullRebase(vaultPath: string, token: string): Promise<RepoState>;
  commitAndPush(vaultPath: string, message: string, token: string): Promise<RepoState>;
  checkoutBranch(vaultPath: string, branch: string, autoStash: boolean): Promise<RepoState>;
  createBranch(vaultPath: string, branch: string): Promise<RepoState>;
  markResolved(vaultPath: string, relPath: string, content: string): Promise<void>;
  continueRebaseOrMerge(vaultPath: string): Promise<RepoState>;
  abortRebaseOrMerge(vaultPath: string): Promise<RepoState>;
  getRemoteUrl(vaultPath: string): Promise<string | null>;
  setRemoteUrl(
    vaultPath: string,
    remoteUrl: string,
    token: string,
    initialPush: boolean
  ): Promise<RepoState>;
  cloneRepo(url: string, targetPath: string, token: string): Promise<RepoState>;
  initLocalRepo(targetPath: string): Promise<RepoState>;
}

export default requireNativeModule<NativeGitModule>('NativeGit');
