import type { CredentialStore, DeviceCodeResponse } from './auth';
import type { PollOptions } from './auth';
import { pollGitHubDeviceToken, startGitHubDeviceAuth } from './auth';

export interface OnboardingNativeActions {
  cloneRepo(remoteUrl: string, targetPath: string, token: string): Promise<void>;
  initLocalRepo(targetPath: string): Promise<void>;
  writeInitialFile(targetPath: string, relPath: string, content: string): Promise<void>;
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
}
