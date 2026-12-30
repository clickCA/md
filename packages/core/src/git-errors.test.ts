import { describe, expect, it } from 'vitest';
import { friendlyGitError } from './git-errors';
import { isGithubOAuthConfigured } from './github';

describe('friendlyGitError', () => {
  it('maps JGit authentication failures', () => {
    const message = friendlyGitError(
      new Error(
        'org.eclipse.jgit.api.errors.TransportException: https://github.com/me/private.git: not authorized'
      ),
      'clone'
    );
    expect(message).toMatch(/rejected the sign-in/i);
    expect(message).toMatch(/token/i);
    expect(message).not.toMatch(/Exception|org\.eclipse/);
  });

  it('maps authentication-required and 403 errors', () => {
    expect(
      friendlyGitError(
        'org.eclipse.jgit.api.errors.TransportException: https://github.com/me/notes.git: Authentication is required but no CredentialsProvider has been registered'
      )
    ).toMatch(/rejected the sign-in/i);
    expect(friendlyGitError('TransportException: returned status code: 403')).toMatch(
      /rejected the sign-in/i
    );
  });

  it('maps repository-not-found errors', () => {
    const message = friendlyGitError(
      'org.eclipse.jgit.api.errors.TransportException: https://github.com/me/nope.git: remote: Repository not found.',
      'clone'
    );
    expect(message).toMatch(/Repository not found/i);
    expect(message).toMatch(/private repositories need a token/i);
    expect(friendlyGitError('TransportException: cannot open git-upload-pack')).toMatch(
      /Repository not found/i
    );
  });

  it('maps DNS, connection and timeout failures to a network message', () => {
    for (const raw of [
      'org.eclipse.jgit.api.errors.TransportException: https://github.com/me/notes.git: java.net.UnknownHostException: github.com',
      'Unable to resolve host "github.com": No address associated with hostname',
      'Failed to connect to github.com/140.82.121.4:443',
      'Read timed out',
    ]) {
      expect(friendlyGitError(raw, 'fetch')).toMatch(/Couldn't reach GitHub/i);
    }
  });

  it('maps empty remotes, rejected pushes and missing remotes', () => {
    expect(
      friendlyGitError(
        'org.eclipse.jgit.api.errors.TransportException: https://github.com/me/notes.git: Remote does not have main available for fetch.',
        'pull'
      )
    ).toMatch(/nothing to sync/i);
    expect(
      friendlyGitError(
        'org.eclipse.jgit.api.errors.TransportException: [rejected] main -> main (non-fast-forward)',
        'push'
      )
    ).toMatch(/Pull first/i);
    expect(friendlyGitError('Remote origin not found', 'fetch')).toMatch(/isn’t connected/i);
    expect(friendlyGitError('NoRemote: no remote configured', 'fetch')).toMatch(/isn’t connected/i);
    expect(
      friendlyGitError(
        "TransportException: git-receive-pack not permitted on 'git://10.0.2.2:9418/md-test-remote.git'",
        'push'
      )
    ).toMatch(/read-only for md/i);
  });

  it('maps JGit git-daemon errors by context (push vs clone)', () => {
    const raw =
      'org.eclipse.jgit.api.errors.TransportException: git://127.0.0.1:9418/md-test-remote.git: access denied or repository not exported: /md-test-remote.git';
    const pushMessage = friendlyGitError(raw, 'push');
    expect(pushMessage).toMatch(/read-only for md/i);
    expect(pushMessage).toMatch(/--enable=receive-pack/);
    expect(pushMessage).not.toMatch(/sign-in|Exception|org\.eclipse/);

    const connectMessage = friendlyGitError(raw, 'connect');
    expect(connectMessage).toMatch(/read-only for md/i);

    const cloneMessage = friendlyGitError(raw, 'clone');
    expect(cloneMessage).toMatch(/Repository not found, or the server isn’t sharing it/i);
    expect(cloneMessage).not.toMatch(/sign-in|Exception|org\.eclipse/);
  });

  it('asks for write access when a push is rejected and survives a second mapping', () => {
    const message = friendlyGitError(
      'org.eclipse.jgit.api.errors.TransportException: https://github.com/me/notes.git: not authorized',
      'push'
    );
    expect(message).toMatch(/push/i);
    expect(message).toMatch(/write access/i);
    expect(message).toMatch(/Contents: Read and write/);
    // Callers should map once, but a double pass must never degrade to a fallback.
    expect(friendlyGitError(new Error(message), 'connect')).toBe(message);
    const readOnly = friendlyGitError('git-receive-pack: service not enabled', 'push');
    expect(friendlyGitError(new Error(readOnly), 'connect')).toBe(readOnly);
  });

  it('gives actionable branch and vault-name errors', () => {
    expect(friendlyGitError('RefAlreadyExistsException: refs/heads/main already exists')).toMatch(
      /already exists/i
    );
    expect(
      friendlyGitError('org.eclipse.jgit.api.errors.InvalidRefNameException: Invalid branch name: bad name')
    ).toMatch(/isn’t a valid branch name/i);
    expect(friendlyGitError('Target folder is not empty: /data/notes', 'clone')).toMatch(
      /already exists on this device/i
    );
  });

  it('passes through readable app errors and hides Java stack traces', () => {
    expect(friendlyGitError(new Error('Enter your GitHub repository HTTPS URL first.'), 'clone')).toBe(
      'Enter your GitHub repository HTTPS URL first.'
    );
    const raw = [
      'java.lang.IllegalStateException: org.eclipse.jgit.errors.NoWorkTreeException: Bare Repository',
      '\tat org.eclipse.jgit.api.Git.open(Git.java:1)',
      'Caused by: java.io.IOException: broken',
    ].join('\n');
    const message = friendlyGitError(raw, 'push');
    expect(message).toBe("Couldn't push your changes. Check your internet connection and try again.");
    expect(message).not.toMatch(/java\.|Exception|\tat /);
  });

  it('uses the right fallback for the operation context', () => {
    expect(friendlyGitError('???', 'pull')).toMatch(/pull the latest changes/i);
    expect(friendlyGitError(null, 'connect')).toMatch(/connect this vault/i);
  });
});

describe('isGithubOAuthConfigured', () => {
  it('treats placeholders and empty values as not configured', () => {
    expect(isGithubOAuthConfigured('YOUR_GITHUB_OAUTH_APP_CLIENT_ID')).toBe(false);
    expect(isGithubOAuthConfigured('')).toBe(false);
    expect(isGithubOAuthConfigured(undefined)).toBe(false);
    expect(isGithubOAuthConfigured('client-id')).toBe(false);
  });

  it('accepts real-looking client ids', () => {
    expect(isGithubOAuthConfigured('Ov23liAbCdEf12345678')).toBe(true);
  });
});
