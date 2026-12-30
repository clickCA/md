/** GitHub setup links used by the in-app onboarding help. */
export const GITHUB_URLS = {
  newRepo: 'https://github.com/new',
  newToken: 'https://github.com/settings/tokens/new?scopes=repo&description=md',
  tokens: 'https://github.com/settings/tokens',
  deviceLogin: 'https://github.com/login/device',
  docs: 'https://docs.github.com/en/get-started/start-your-journey',
} as const;

/**
 * True when a real OAuth app client id was compiled in. The template ships a
 * placeholder, so device-flow login stays hidden until someone configures it.
 */
export function isGithubOAuthConfigured(clientId: string | null | undefined): boolean {
  const value = (clientId ?? '').trim();
  if (!value) return false;
  if (/your[_-]?github/i.test(value)) return false;
  if (/^(client[_-]?id|placeholder|x{3,}|<.*>)$/i.test(value)) return false;
  return true;
}
