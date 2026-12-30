/**
 * Remote URL policy shared by the onboarding flow, Source control and the
 * native git bridge:
 *
 * - `https://` URLs are accepted without embedded credentials. Tokens live in
 *   the credential store and are handed to the git client out-of-band, never
 *   written into `.git/config` or the URL.
 * - `git://` is accepted only for anonymous local test remotes (no token), so
 *   a personal access token can never travel over a plaintext transport.
 * - Everything else (`http://`, `ssh://`, `file://`, `git@host:path`) is
 *   rejected with a plain-language message.
 */
export const REMOTE_URL_MESSAGES = {
  invalid:
    'That doesn’t look like a repository URL. Copy the HTTPS URL from GitHub, like https://github.com/you/notes.git.',
  embeddedCredentials:
    'Remove the username or token from the URL — md sends your token separately.',
  insecureScheme: 'Use an https:// repository URL. md only sends your GitHub token over HTTPS.',
  tokenWithGitProtocol:
    'Tokens are only sent over HTTPS. Leave the token blank for a git:// test remote.',
} as const;

const SCHEME = /^([a-z][a-z0-9+.-]*):\/\//i;
const SCP_LIKE = /^[^/\s:@]+@[^/\s:]+:/;

/** Validates and returns a trimmed remote URL, or throws a friendly Error. */
export function validateRemoteUrl(
  raw: string,
  options: { token?: string; allowGitProtocol?: boolean } = {}
): string {
  const url = raw.trim();
  if (!url) throw new Error(REMOTE_URL_MESSAGES.invalid);
  if (SCP_LIKE.test(url)) throw new Error(REMOTE_URL_MESSAGES.insecureScheme);

  const match = SCHEME.exec(url);
  if (!match) throw new Error(REMOTE_URL_MESSAGES.invalid);

  const scheme = (match[1] ?? '').toLowerCase();
  if (scheme !== 'https' && scheme !== 'git') {
    throw new Error(REMOTE_URL_MESSAGES.insecureScheme);
  }

  const rest = url.slice(match[0].length);
  if (/\s/.test(rest)) throw new Error(REMOTE_URL_MESSAGES.invalid);

  const authority = rest.split(/[/?#]/, 1)[0] ?? '';
  if (!authority) throw new Error(REMOTE_URL_MESSAGES.invalid);
  if (authority.includes('@')) throw new Error(REMOTE_URL_MESSAGES.embeddedCredentials);

  if (scheme === 'git') {
    if (options.allowGitProtocol === false) throw new Error(REMOTE_URL_MESSAGES.insecureScheme);
    if (options.token?.trim()) throw new Error(REMOTE_URL_MESSAGES.tokenWithGitProtocol);
  }
  return url;
}

/** Hides any userinfo in a remote URL before it is shown in the UI. */
export function redactRemoteUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.replace(
    /^([a-z][a-z0-9+.-]*:\/\/)([^/?#\s]*)@/i,
    (_match, scheme: string) => `${scheme}***@`
  );
}
