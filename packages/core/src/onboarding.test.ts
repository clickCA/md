import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GITATTRIBUTES,
  DEFAULT_GITIGNORE,
  VaultOnboardingController,
  WELCOME_NOTE,
} from './onboarding';

const makeCredentials = () => ({
  getToken: vi.fn(async () => null),
  saveToken: vi.fn(async (_token: string) => {}),
  clearToken: vi.fn(async () => {}),
});

const makeActions = () => ({
  cloneRepo: vi.fn(async (_url: string, _target: string, _token: string) => {}),
  initLocalRepo: vi.fn(async (_target: string) => {}),
  writeInitialFile: vi.fn(
    async (_target: string, _relPath: string, _content: string) => {}
  ),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('VaultOnboardingController', () => {
  it('creates a local vault with default dotfiles and a welcome note', async () => {
    const actions = makeActions();
    const controller = new VaultOnboardingController(
      'client-id',
      makeCredentials(),
      actions
    );

    await controller.createLocalVault('/vault');

    expect(actions.initLocalRepo).toHaveBeenCalledWith('/vault');
    expect(actions.writeInitialFile).toHaveBeenCalledWith(
      '/vault',
      '.gitignore',
      DEFAULT_GITIGNORE
    );
    expect(actions.writeInitialFile).toHaveBeenCalledWith(
      '/vault',
      '.gitattributes',
      DEFAULT_GITATTRIBUTES
    );
    expect(actions.writeInitialFile).toHaveBeenCalledWith(
      '/vault',
      'Welcome.md',
      WELCOME_NOTE
    );
  });

  it('saves the device-flow token and clones the repo', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ access_token: 'gho_123' }), {
            headers: { 'Content-Type': 'application/json' },
          })
      )
    );

    const credentials = makeCredentials();
    const actions = makeActions();
    const controller = new VaultOnboardingController(
      'client-id',
      credentials,
      actions
    );

    await controller.waitAndCloneGitHubRepo(
      'device-code',
      0,
      ' https://github.com/me/notes.git ',
      '/vault',
      { sleep: async () => {} }
    );

    expect(credentials.saveToken).toHaveBeenCalledWith('gho_123');
    expect(actions.cloneRepo).toHaveBeenCalledWith(
      'https://github.com/me/notes.git',
      '/vault',
      'gho_123'
    );
  });
});
