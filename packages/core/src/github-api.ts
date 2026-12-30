/**
 * Minimal GitHub REST helpers behind the in-app "Connect GitHub account" flow.
 * The token is a normal personal access token (classic `repo` scope or a
 * fine-grained token with repository read/write); these calls only verify it,
 * list pushable repositories and create a private notes repository.
 */

export interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface GitHubRepo {
  fullName: string;
  name: string;
  owner: string;
  private: boolean;
  cloneUrl: string;
  htmlUrl: string;
  updatedAt: string | null;
  canPush: boolean;
}

export type FetchLike = typeof fetch;

const API_ROOT = 'https://api.github.com';

export class GitHubApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = 'GitHubApiError';
  }
}

interface RawRepo {
  name?: string;
  full_name?: string;
  private?: boolean;
  clone_url?: string;
  html_url?: string;
  updated_at?: string | null;
  owner?: { login?: string };
  permissions?: { push?: boolean };
}

interface ApiErrorBody {
  message?: string;
  errors?: Array<{ message?: string; code?: string; field?: string }>;
}

function authHeaders(token: string, hasBody: boolean): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
  };
}

async function githubRequest(
  token: string,
  path: string,
  init: RequestInit = {},
  fetchImpl: FetchLike = fetch
): Promise<unknown> {
  const trimmed = token.trim();
  if (!trimmed) {
    throw new GitHubApiError('Enter a GitHub access token first.', 0, 'empty');
  }

  let response: Response;
  try {
    response = await fetchImpl(`${API_ROOT}${path}`, {
      ...init,
      headers: { ...authHeaders(trimmed, Boolean(init.body)), ...(init.headers as Record<string, string> | undefined) },
    });
  } catch {
    throw new GitHubApiError(
      'Couldn’t reach GitHub. Check your connection and try again.',
      0,
      'network'
    );
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const body = (data ?? {}) as ApiErrorBody;
    const detail = body.errors?.[0]?.message || body.message || `GitHub responded with ${response.status}`;
    throw new GitHubApiError(detail, response.status, body.errors?.[0]?.code);
  }
  return data;
}

function toRepo(raw: RawRepo): GitHubRepo {
  const fullName = raw.full_name ?? '';
  const owner = raw.owner?.login ?? fullName.split('/')[0] ?? '';
  const name = raw.name ?? fullName.split('/')[1] ?? '';
  return {
    fullName: fullName || `${owner}/${name}`,
    name,
    owner,
    private: Boolean(raw.private),
    cloneUrl: raw.clone_url ?? `https://github.com/${owner}/${name}.git`,
    htmlUrl: raw.html_url ?? `https://github.com/${owner}/${name}`,
    updatedAt: raw.updated_at ?? null,
    canPush: raw.permissions ? raw.permissions.push !== false : true,
  };
}

/** Check a token and return the account it belongs to. */
export async function verifyGitHubToken(
  token: string,
  fetchImpl: FetchLike = fetch
): Promise<GitHubUser> {
  const data = (await githubRequest(token, '/user', {}, fetchImpl)) as {
    login?: string;
    name?: string | null;
    avatar_url?: string | null;
  } | null;
  if (!data?.login) {
    throw new GitHubApiError('GitHub didn’t return an account for that token.', 0);
  }
  return { login: data.login, name: data.name ?? null, avatarUrl: data.avatar_url ?? null };
}

/** Repositories the token can push to, most recently updated first. */
export async function listGitHubRepos(
  token: string,
  fetchImpl: FetchLike = fetch
): Promise<GitHubRepo[]> {
  const data = await githubRequest(
    token,
    '/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=100',
    {},
    fetchImpl
  );
  if (!Array.isArray(data)) return [];
  return (data as RawRepo[]).map(toRepo).filter((repo) => repo.canPush);
}

/** Create a repository under the authenticated account (private by default). */
export async function createGitHubRepo(
  token: string,
  options: { name: string; private?: boolean; description?: string },
  fetchImpl: FetchLike = fetch
): Promise<GitHubRepo> {
  const data = await githubRequest(
    token,
    '/user/repos',
    {
      method: 'POST',
      body: JSON.stringify({
        name: sanitizeRepoName(options.name),
        private: options.private ?? true,
        description: options.description ?? 'Notes synced from md',
        auto_init: false,
      }),
    },
    fetchImpl
  );
  return toRepo((data ?? {}) as RawRepo);
}

/** Turn free text into a repository name GitHub accepts. */
export function sanitizeRepoName(input: string): string {
  const cleaned = input
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 100);
  return cleaned || 'md-notes';
}

export function isValidRepoName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== '.' && name !== '..';
}

/** Plain-language explanation for failures from the helpers above. */
export function friendlyGitHubError(err: unknown): string {
  if (err instanceof GitHubApiError) {
    if (err.status === 401) {
      return 'GitHub didn’t accept that token. Create a new token (or check it wasn’t copied incompletely) and try again.';
    }
    if (err.status === 403) {
      return 'That token is missing permission. When creating the token, tick the “repo” scope (or give a fine-grained token read and write access to repositories).';
    }
    if (err.status === 404) {
      return 'GitHub couldn’t find that. For fine-grained tokens, make sure the token has access to your repositories.';
    }
    if (err.status === 422) {
      return `GitHub refused the request: ${err.message}. If a repository with that name already exists, choose another name or connect the existing repository.`;
    }
    if (err.status === 0) return err.message;
    return `GitHub request failed (${err.status}): ${err.message}`;
  }
  return err instanceof Error ? err.message : 'GitHub request failed.';
}
