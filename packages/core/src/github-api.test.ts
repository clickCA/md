import { describe, expect, it } from 'vitest';
import {
  GitHubApiError,
  createGitHubRepo,
  friendlyGitHubError,
  isValidRepoName,
  listGitHubRepos,
  sanitizeRepoName,
  verifyGitHubToken,
  type FetchLike,
} from './github-api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === null ? '' : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fakeFetch(response: Response): { fetchImpl: FetchLike; calls: Array<{ url: string; init?: RequestInit }> } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return response;
  }) as FetchLike;
  return { fetchImpl, calls };
}

describe('github-api', () => {
  it('verifies a token against /user with Bearer auth', async () => {
    const { fetchImpl, calls } = fakeFetch(
      jsonResponse({ login: 'octocat', name: 'The Octocat', avatar_url: 'https://example.test/a.png' })
    );
    const user = await verifyGitHubToken(' ghp_test ', fetchImpl);
    expect(user).toEqual({ login: 'octocat', name: 'The Octocat', avatarUrl: 'https://example.test/a.png' });
    expect(calls[0]!.url).toBe('https://api.github.com/user');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer ghp_test');
    expect(headers.Accept).toBe('application/vnd.github+json');
  });

  it('rejects an empty token before calling GitHub', async () => {
    const { fetchImpl, calls } = fakeFetch(jsonResponse({}));
    await expect(verifyGitHubToken('   ', fetchImpl)).rejects.toMatchObject({ status: 0, code: 'empty' });
    expect(calls).toHaveLength(0);
  });

  it('maps a 401 to a helpful message', async () => {
    const { fetchImpl } = fakeFetch(jsonResponse({ message: 'Bad credentials' }, 401));
    const error = await verifyGitHubToken('ghp_wrong', fetchImpl).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(GitHubApiError);
    expect((error as GitHubApiError).status).toBe(401);
    expect(friendlyGitHubError(error)).toContain('didn’t accept that token');
  });

  it('turns network failures into a friendly GitHubApiError', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as FetchLike;
    await expect(verifyGitHubToken('ghp_test', fetchImpl)).rejects.toMatchObject({ status: 0, code: 'network' });
  });

  it('lists only pushable repos and maps the fields', async () => {
    const { fetchImpl, calls } = fakeFetch(
      jsonResponse([
        {
          name: 'notes',
          full_name: 'octocat/notes',
          private: true,
          clone_url: 'https://github.com/octocat/notes.git',
          html_url: 'https://github.com/octocat/notes',
          updated_at: '2026-12-30T00:00:00Z',
          owner: { login: 'octocat' },
          permissions: { push: true },
        },
        {
          name: 'readonly',
          full_name: 'other/readonly',
          private: false,
          clone_url: 'https://github.com/other/readonly.git',
          permissions: { push: false },
        },
      ])
    );
    const repos = await listGitHubRepos('ghp_test', fetchImpl);
    expect(repos).toHaveLength(1);
    expect(repos[0]).toMatchObject({
      fullName: 'octocat/notes',
      name: 'notes',
      owner: 'octocat',
      private: true,
      cloneUrl: 'https://github.com/octocat/notes.git',
      canPush: true,
    });
    expect(calls[0]!.url).toContain('https://api.github.com/user/repos?');
    expect(calls[0]!.url).toContain('per_page=100');
  });

  it('creates a private repo with a sanitized name', async () => {
    const { fetchImpl, calls } = fakeFetch(
      jsonResponse(
        {
          name: 'md-notes',
          full_name: 'octocat/md-notes',
          private: true,
          clone_url: 'https://github.com/octocat/md-notes.git',
          owner: { login: 'octocat' },
        },
        201
      )
    );
    const repo = await createGitHubRepo('ghp_test', { name: '  md notes!  ' }, fetchImpl);
    expect(repo.fullName).toBe('octocat/md-notes');
    expect(repo.cloneUrl).toBe('https://github.com/octocat/md-notes.git');
    expect(calls[0]!.url).toBe('https://api.github.com/user/repos');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toMatchObject({
      name: 'md-notes',
      private: true,
      auto_init: false,
    });
  });

  it('surfaces the 422 name-already-exists reason', async () => {
    const { fetchImpl } = fakeFetch(
      jsonResponse(
        {
          message: 'Repository creation failed.',
          errors: [{ resource: 'Repository', code: 'custom', field: 'name', message: 'name already exists on this account' }],
        },
        422
      )
    );
    const error = await createGitHubRepo('ghp_test', { name: 'md-notes' }, fetchImpl).catch(
      (err: unknown) => err
    );
    expect(error).toBeInstanceOf(GitHubApiError);
    expect((error as GitHubApiError).status).toBe(422);
    expect(friendlyGitHubError(error)).toContain('name already exists on this account');
    expect(friendlyGitHubError(error)).toContain('choose another name');
  });

  it('sanitizes and validates repository names', () => {
    expect(sanitizeRepoName('  md notes!  ')).toBe('md-notes');
    expect(sanitizeRepoName('...')).toBe('md-notes');
    expect(sanitizeRepoName('')).toBe('md-notes');
    expect(sanitizeRepoName('a'.repeat(120))).toHaveLength(100);
    expect(isValidRepoName('md-notes')).toBe(true);
    expect(isValidRepoName('notes_2.0')).toBe(true);
    expect(isValidRepoName('..')).toBe(false);
    expect(isValidRepoName('has space')).toBe(false);
  });
});

