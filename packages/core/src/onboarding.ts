import type { CredentialStore, DeviceCodeResponse } from './auth';
import type { PollOptions } from './auth';
import { pollGitHubDeviceToken, startGitHubDeviceAuth } from './auth';
import { createGitHubRepo, verifyGitHubToken, type GitHubRepo, type GitHubUser } from './github-api';

export interface OnboardingNativeActions {
  cloneRepo(remoteUrl: string, targetPath: string, token: string): Promise<void>;
  initLocalRepo(targetPath: string): Promise<void>;
  writeInitialFile(targetPath: string, relPath: string, content: string): Promise<void>;
  /** Point origin at a brand-new empty repository and push the first commit. */
  setRemoteAndPush(targetPath: string, remoteUrl: string, token: string): Promise<void>;
}

export const DEFAULT_GITIGNORE = ['.app-cache/', '.DS_Store', 'Thumbs.db', '*.tmp', ''].join(
  '\n'
);

export const DEFAULT_GITATTRIBUTES = ['*.md text eol=lf', '*.webp binary -delta', ''].join(
  '\n'
);

export const WELCOME_NOTE = [
  '# Welcome to Your Local Vault',
  '',
  'Your notes live as plain Markdown files on your device.',
  '- Type `[[` to link notes together',
  '- Add #ideas or #project/alpha to group notes across folders',
  '- Use the ⋯ menu on any note or folder to rename, move or delete it',
  '- Attach images and keep them in `assets/`',
  '- Open Source control to connect a Git remote or switch branches',
  '',
].join('\n');

/**
 * Shared onboarding state machine: GitHub device-flow login for cloning an
 * existing vault, or an immediate local-first vault with no account at all.
 * Rendered by the platform shells; all logic lives here.
 */
export class VaultOnboardingController {
  constructor(
    private readonly githubClientId: string,
    private readonly credentials: CredentialStore,
    private readonly actions: OnboardingNativeActions
  ) {}

  requestDeviceCode(): Promise<DeviceCodeResponse> {
    return startGitHubDeviceAuth(this.githubClientId);
  }

  async waitAndCloneGitHubRepo(
    deviceCode: string,
    intervalSec: number,
    repoUrl: string,
    targetPath: string,
    options: PollOptions = {}
  ): Promise<void> {
    const token = await pollGitHubDeviceToken(
      this.githubClientId,
      deviceCode,
      intervalSec,
      options
    );
    await this.credentials.saveToken(token);
    await this.actions.cloneRepo(repoUrl.trim(), targetPath, token);
  }

  /**
   * Clones with a pasted personal access token (or none for public repos).
   * The token is saved to the credential store only after the clone succeeds.
   */
  async cloneRepository(repoUrl: string, targetPath: string, token: string): Promise<void> {
    const trimmedUrl = repoUrl.trim();
    const trimmedToken = token.trim();
    await this.actions.cloneRepo(trimmedUrl, targetPath, trimmedToken);
    if (trimmedToken) await this.credentials.saveToken(trimmedToken);
  }

  async createLocalVault(targetPath: string): Promise<void> {
    await this.actions.initLocalRepo(targetPath);
    await this.actions.writeInitialFile(targetPath, '.gitignore', DEFAULT_GITIGNORE);
    await this.actions.writeInitialFile(
      targetPath,
      '.gitattributes',
      DEFAULT_GITATTRIBUTES
    );
    await this.actions.writeInitialFile(targetPath, 'Welcome.md', WELCOME_NOTE);
  }

  /**
   * Device-flow sign-in for the "Connect GitHub account" dialog: polls until
   * approved, verifies the account and stores the token. Returns the token
   * too so the dialog can list or create repositories right away.
   */
  async waitForGitHubAccount(
    deviceCode: string,
    intervalSec: number,
    options: PollOptions = {}
  ): Promise<{ user: GitHubUser; token: string }> {
    const token = await pollGitHubDeviceToken(
      this.githubClientId,
      deviceCode,
      intervalSec,
      options
    );
    const user = await verifyGitHubToken(token);
    await this.credentials.saveToken(token);
    return { user, token };
  }

  /**
   * "Connect GitHub account": checks a pasted token against GitHub and keeps
   * it in the credential store only once GitHub accepts it.
   */
  async connectGitHubAccount(token: string): Promise<GitHubUser> {
    const trimmed = token.trim();
    const user = await verifyGitHubToken(trimmed);
    await this.credentials.saveToken(trimmed);
    return user;
  }

  /**
   * One-tap GitHub start for people who don't use Git yet: create a private
   * repository on the signed-in account, build the local vault (Welcome note
   * and dotfiles) and push the first commit to it. The token is saved once the
   * push succeeds, like the clone flow.
   */
  async createGitHubVault(
    token: string,
    repoName: string,
    targetPath: string
  ): Promise<GitHubRepo> {
    const trimmed = token.trim();
    const repo = await createGitHubRepo(trimmed, { name: repoName, private: true });
    await this.createLocalVault(targetPath);
    await this.actions.setRemoteAndPush(targetPath, repo.cloneUrl, trimmed);
    await this.credentials.saveToken(trimmed);
    return repo;
  }
}
