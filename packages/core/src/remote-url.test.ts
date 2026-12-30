import { describe, expect, it } from 'vitest';
import { redactRemoteUrl, REMOTE_URL_MESSAGES, validateRemoteUrl } from './remote-url';

describe('validateRemoteUrl', () => {
  it('accepts https URLs with or without a token', () => {
    expect(validateRemoteUrl(' https://github.com/me/notes.git ', { token: 'ghp_x' })).toBe(
      'https://github.com/me/notes.git'
    );
    expect(validateRemoteUrl('https://github.com/me/notes.git')).toBe(
      'https://github.com/me/notes.git'
    );
  });

  it('rejects https URLs with embedded credentials', () => {
    expect(() => validateRemoteUrl('https://user:ghp_secret@github.com/me/notes.git')).toThrow(
      REMOTE_URL_MESSAGES.embeddedCredentials
    );
    expect(() => validateRemoteUrl('https://ghp_secret@github.com/me/notes.git')).toThrow(
      REMOTE_URL_MESSAGES.embeddedCredentials
    );
  });

  it('allows anonymous git:// test remotes but never with a token', () => {
    expect(validateRemoteUrl('git://10.0.2.2:9418/notes.git', { token: '' })).toBe(
      'git://10.0.2.2:9418/notes.git'
    );
    expect(() =>
      validateRemoteUrl('git://10.0.2.2:9418/notes.git', { token: 'ghp_secret' })
    ).toThrow(REMOTE_URL_MESSAGES.tokenWithGitProtocol);
    expect(() =>
      validateRemoteUrl('git://10.0.2.2:9418/notes.git', { allowGitProtocol: false })
    ).toThrow(REMOTE_URL_MESSAGES.insecureScheme);
  });

  it('rejects insecure schemes and scp-style addresses', () => {
    for (const url of [
      'http://github.com/me/notes.git',
      'ssh://git@github.com/me/notes.git',
      'git@github.com:me/notes.git',
      'file:///tmp/notes.git',
    ]) {
      expect(() => validateRemoteUrl(url)).toThrow(REMOTE_URL_MESSAGES.insecureScheme);
    }
  });

  it('rejects malformed input with the friendly URL message', () => {
    for (const url of ['', 'not-a-url', 'https://', 'https://github.com/me/notes repo.git']) {
      expect(() => validateRemoteUrl(url)).toThrow(REMOTE_URL_MESSAGES.invalid);
    }
  });
});

describe('redactRemoteUrl', () => {
  it('masks userinfo and leaves clean URLs alone', () => {
    expect(redactRemoteUrl('https://user:token@github.com/me/notes.git')).toBe(
      'https://***@github.com/me/notes.git'
    );
    expect(redactRemoteUrl('https://github.com/me/notes.git')).toBe(
      'https://github.com/me/notes.git'
    );
    expect(redactRemoteUrl(null)).toBe('');
  });
});
