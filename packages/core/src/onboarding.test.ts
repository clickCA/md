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

  it('clones with a pasted token and saves it only after the clone succeeds', async () => {
    const credentials = makeCredentials();
    const actions = makeActions();
    const controller = new VaultOnboardingController('client-id', credentials, actions);

    await controller.cloneRepository(' https://github.com/me/notes.git ', '/vault', ' ghp_abc ');

    expect(actions.cloneRepo).toHaveBeenCalledWith(
      'https://github.com/me/notes.git',
      '/vault',
      'ghp_abc'
    );
    expect(credentials.saveToken).toHaveBeenCalledWith('ghp_abc');
  });

  it('does not save a token when the clone fails or no token was given', async () => {
    const credentials = makeCredentials();
    const actions = makeActions();
    const controller = new VaultOnboardingController('client-id', credentials, actions);

    await controller.cloneRepository('https://github.com/me/public.git', '/vault', '');
    expect(actions.cloneRepo).toHaveBeenCalledWith(
      'https://github.com/me/public.git',
      '/vault',
      ''
    );
    expect(credentials.saveToken).not.toHaveBeenCalled();

    actions.cloneRepo.mockRejectedValueOnce(new Error('not authorized'));
    await expect(
      controller.cloneRepository('https://github.com/me/private.git', '/vault', 'bad-token')
    ).rejects.toThrow('not authorized');
    expect(credentials.saveToken).not.toHaveBeenCalled();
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
