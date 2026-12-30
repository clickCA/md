import { Directory, File, Paths } from 'expo-file-system';
import type { CredentialStore, NativeGitPort, RepoState } from '@md/core';
import NativeGit from '../../modules/native-git';

export { NativeGit };

/**
 * Mobile NativeGitPort: the vault filesystem comes from expo-file-system's
 * modern File/Directory API, git operations from the native module.
 */
export class ExpoGitAdapter implements NativeGitPort {
  private readonly vaultDir: Directory;
  private readonly rawVaultPath: string;

  constructor(
    vaultFolderName: string,
    private readonly credentials: CredentialStore
  ) {
    this.vaultDir = new Directory(Paths.document, vaultFolderName);
    this.rawVaultPath = this.vaultDir.uri.replace(/^file:\/\//, '');
  }

  get vaultUri(): string {
    return this.vaultDir.uri;
  }

  private async requireToken(): Promise<string> {
    return (await this.credentials.getToken()) ?? '';
  }

  private parts(relPath: string): string[] {
    return relPath.split('/').filter(Boolean);
  }

  private fileFor(relPath: string): File {
    return new File(this.vaultDir, ...this.parts(relPath));
  }

  private directoryFor(relPath: string): Directory {
    return new Directory(this.vaultDir, ...this.parts(relPath));
  }

  // --- Filesystem ---

  async listAllPaths(): Promise<string[]> {
    const results: string[] = [];
    if (!this.vaultDir.exists) return results;

    const walk = (dir: Directory, prefix: string) => {
      for (const entry of dir.list()) {
        // Hidden files/folders (.git, .app-cache, .obsidian, dotfiles) are not
        // notes and are kept out of search, move targets and change lists.
        if (entry.name.startsWith('.')) continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry instanceof Directory) {
          walk(entry, rel);
        } else {
          results.push(rel);
        }
      }
    };

    walk(this.vaultDir, '');
    return results;
  }

  async listFolders(): Promise<string[]> {
    const results: string[] = [];
    if (!this.vaultDir.exists) return results;

    const walk = (dir: Directory, prefix: string) => {
      for (const entry of dir.list()) {
        if (entry.name.startsWith('.')) continue;
        if (entry instanceof Directory) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          results.push(rel);
          walk(entry, rel);
        }
      }
    };

    walk(this.vaultDir, '');
    return results.sort((a, b) => a.localeCompare(b));
  }

  async createFolder(path: string): Promise<void> {
    const dir = this.directoryFor(path);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  }

  async readFile(path: string): Promise<string> {
    return this.fileFor(path).text();
  }

  async writeFile(path: string, content: string): Promise<void> {
    const parts = this.parts(path);
    const parent = new Directory(this.vaultDir, ...parts.slice(0, -1));
    if (!parent.exists) parent.create({ intermediates: true });

    const file = this.fileFor(path);
    if (!file.exists) file.create({ intermediates: true, overwrite: true });
    await file.write(content);
  }

  async deletePath(path: string): Promise<void> {
    const file = this.fileFor(path);
    if (file.exists) {
      file.delete();
      return;
    }
    const dir = this.directoryFor(path);
    if (dir.exists) dir.delete();
  }

  async renamePath(oldPath: string, newPath: string): Promise<void> {
    const targetParts = this.parts(newPath);
    const parent = new Directory(this.vaultDir, ...targetParts.slice(0, -1));
    if (!parent.exists) parent.create({ intermediates: true });

    const sourceFile = this.fileFor(oldPath);
    if (sourceFile.exists) {
      await sourceFile.move(this.fileFor(newPath));
      return;
    }
    await this.directoryFor(oldPath).move(this.directoryFor(newPath));
  }

  // --- Git ---

  async getRepoState(): Promise<RepoState> {
    return NativeGit.getRepoState(this.rawVaultPath);
  }

  async readFileAtHead(path: string): Promise<string | null> {
    return NativeGit.readFileAtHead(this.rawVaultPath, path);
  }

  async fetch(): Promise<RepoState> {
    return NativeGit.fetch(this.rawVaultPath, await this.requireToken());
  }

  async pullRebase(): Promise<RepoState> {
    return NativeGit.pullRebase(this.rawVaultPath, await this.requireToken());
  }

  async commitAndPush(message: string): Promise<RepoState> {
    return NativeGit.commitAndPush(this.rawVaultPath, message, await this.requireToken());
  }

  async checkoutBranch(name: string, autoStash: boolean): Promise<RepoState> {
    return NativeGit.checkoutBranch(this.rawVaultPath, name, autoStash);
  }

  async createBranch(name: string): Promise<RepoState> {
    return NativeGit.createBranch(this.rawVaultPath, name);
  }

  async markResolved(path: string, finalContent: string): Promise<void> {
    await this.writeFile(path, finalContent);
    await NativeGit.markResolved(this.rawVaultPath, path, finalContent);
  }

  async continueRebaseOrMerge(): Promise<RepoState> {
    return NativeGit.continueRebaseOrMerge(this.rawVaultPath);
  }

  async abortRebaseOrMerge(): Promise<RepoState> {
    return NativeGit.abortRebaseOrMerge(this.rawVaultPath);
  }

  async getRemoteUrl(): Promise<string | null> {
    return NativeGit.getRemoteUrl(this.rawVaultPath);
  }

  async setRemoteUrl(remoteUrl: string, initialPush = false): Promise<RepoState> {
    return NativeGit.setRemoteUrl(
      this.rawVaultPath,
      remoteUrl,
      await this.requireToken(),
      initialPush
    );
  }
}
