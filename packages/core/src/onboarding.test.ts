import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GITATTRIBUTES,
  DEFAULT_GITIGNORE,
  VaultOnboardingController,
  WELCOME_NOTE,
} from './onboarding';
import { REMOTE_URL_MESSAGES } from './remote-url';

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
  setRemoteAndPush: vi.fn(
    async (_target: string, _remoteUrl: string, _token: string) => {}
  ),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('VaultOnboardingController', () => {
  it('creates a local vault with default dotfiles and a welcome note', async () => {
    const actions = makeActions();
    const controller = new VaultOnboardingController(makeCredentials(), actions);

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
    const controller = new VaultOnboardingController(credentials, actions);

    await controller.cloneRepository(' https://github.com/me/notes.git ', '/vault', ' ghp_abc ');

    expect(actions.cloneRepo).toHaveBeenCalledWith(
      'https://github.com/me/notes.git',
      '/vault',
      'ghp_abc'
    );
    expect(credentials.saveToken).toHaveBeenCalledWith('ghp_abc');
  });

  it('rejects insecure or credential-bearing remote URLs before cloning', async () => {
    const credentials = makeCredentials();
    const actions = makeActions();
    const controller = new VaultOnboardingController(credentials, actions);

    await expect(
      controller.cloneRepository('http://github.com/me/notes.git', '/vault', 'ghp_abc')
    ).rejects.toThrow(REMOTE_URL_MESSAGES.insecureScheme);
    await expect(
      controller.cloneRepository('https://me:ghp_abc@github.com/me/notes.git', '/vault', 'ghp_abc')
    ).rejects.toThrow(REMOTE_URL_MESSAGES.embeddedCredentials);
    await expect(
      controller.cloneRepository('git://10.0.2.2:9418/notes.git', '/vault', 'ghp_abc')
    ).rejects.toThrow(REMOTE_URL_MESSAGES.tokenWithGitProtocol);

    expect(actions.cloneRepo).not.toHaveBeenCalled();
    expect(credentials.saveToken).not.toHaveBeenCalled();
  });

  it('allows anonymous git:// test remotes', async () => {
    const actions = makeActions();
    const controller = new VaultOnboardingController(makeCredentials(), actions);

    await controller.cloneRepository('git://10.0.2.2:9418/notes.git', '/vault', '');

    expect(actions.cloneRepo).toHaveBeenCalledWith('git://10.0.2.2:9418/notes.git', '/vault', '');
  });

  it('does not save a token when the clone fails or no token was given', async () => {
    const credentials = makeCredentials();
    const actions = makeActions();
    const controller = new VaultOnboardingController(credentials, actions);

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

  it('connects a GitHub account with a token only after GitHub accepts it', async () => {
    const credentials = makeCredentials();
    const actions = makeActions();
    const controller = new VaultOnboardingController(credentials, actions);

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === 'https://api.github.com/user') {
        return new Response(JSON.stringify({ login: 'octocat', name: 'Octo' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = await controller.connectGitHubAccount('  ghp_good  ');
    expect(user.login).toBe('octocat');
    expect(credentials.saveToken).toHaveBeenCalledWith('ghp_good');

    credentials.saveToken.mockClear();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 })
    );
    await expect(controller.connectGitHubAccount('ghp_bad')).rejects.toMatchObject({ status: 401 });
    expect(credentials.saveToken).not.toHaveBeenCalled();
  });

  it('creates a private repo, local vault and first push in one step', async () => {
    const credentials = makeCredentials();
    const actions = makeActions();
    const controller = new VaultOnboardingController(credentials, actions);
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe('https://api.github.com/user/repos');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toMatchObject({ name: 'md-notes', private: true });
      return new Response(
        JSON.stringify({
          name: 'md-notes',
          full_name: 'octocat/md-notes',
          private: true,
          clone_url: 'https://github.com/octocat/md-notes.git',
          owner: { login: 'octocat' },
        }),
        { status: 201 }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const repo = await controller.createGitHubVault(' ghp_good ', 'md-notes', '/vault');

    expect(repo.cloneUrl).toBe('https://github.com/octocat/md-notes.git');
    expect(actions.initLocalRepo).toHaveBeenCalledWith('/vault');
    expect(actions.writeInitialFile).toHaveBeenCalledWith('/vault', 'Welcome.md', WELCOME_NOTE);
    expect(actions.setRemoteAndPush).toHaveBeenCalledWith(
      '/vault',
      'https://github.com/octocat/md-notes.git',
      'ghp_good'
    );
    expect(credentials.saveToken).toHaveBeenCalledWith('ghp_good');

    // A failed push keeps the token out of the store (mirrors the clone flow).
    credentials.saveToken.mockClear();
    actions.setRemoteAndPush.mockRejectedValueOnce(new Error('push rejected'));
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          name: 'md-notes-2',
          full_name: 'octocat/md-notes-2',
          private: true,
          clone_url: 'https://github.com/octocat/md-notes-2.git',
          owner: { login: 'octocat' },
        }),
        { status: 201 }
      )
    );
    await expect(controller.createGitHubVault('ghp_good', 'md-notes-2', '/vault-2')).rejects.toThrow(
      'push rejected'
    );
    expect(credentials.saveToken).not.toHaveBeenCalled();
  });
});
