import type { CredentialStore } from './port';
import { createGitHubRepo, verifyGitHubToken, type GitHubRepo, type GitHubUser } from './github-api';
import { validateRemoteUrl } from './remote-url';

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
 * Shared onboarding state machine: create a local-first vault, clone one with
 * a personal access token, or connect a GitHub account (token verified against
 * the GitHub API) and create the repository + vault + first push in one step.
 */
export class VaultOnboardingController {
  constructor(
    private readonly credentials: CredentialStore,
    private readonly actions: OnboardingNativeActions
  ) {}

  /**
   * Clones with a pasted personal access token (or none for public repos).
   * The token is saved to the credential store only after the clone succeeds.
   */
  async cloneRepository(repoUrl: string, targetPath: string, token: string): Promise<void> {
    const trimmedToken = token.trim();
    const url = validateRemoteUrl(repoUrl, { token: trimmedToken });
    await this.actions.cloneRepo(url, targetPath, trimmedToken);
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
    const cloneUrl = validateRemoteUrl(repo.cloneUrl, { token: trimmed });
    await this.createLocalVault(targetPath);
    await this.actions.setRemoteAndPush(targetPath, cloneUrl, trimmed);
    await this.credentials.saveToken(trimmed);
    return repo;
  }
}
