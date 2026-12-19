import { afterEach, describe, expect, it, vi } from 'vitest';
import { pollGitHubDeviceToken, startGitHubDeviceAuth } from './auth';

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const fetchMock = (
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
) =>
  vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    return handler(url, init);
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('startGitHubDeviceAuth', () => {
  it('requests a device code from GitHub and normalizes the response', async () => {
    const mock = fetchMock(() =>
      jsonResponse({
        device_code: 'device-1',
        user_code: 'ABCD-1234',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      })
    );
    vi.stubGlobal('fetch', mock);

    const result = await startGitHubDeviceAuth('client-id', 'repo');

    expect(result).toEqual({
      device_code: 'device-1',
      user_code: 'ABCD-1234',
      verification_uri: 'https://github.com/login/device',
      expires_in: 900,
      interval: 5,
    });

    const call = mock.mock.calls[0]!;
    expect(call[0]).toBe('https://github.com/login/device/code');
    expect(String(call[1]?.body)).toContain('client_id=client-id');
    expect(String(call[1]?.body)).toContain('scope=repo');
  });

  it('throws the GitHub error description', async () => {
    vi.stubGlobal(
      'fetch',
      fetchMock(() =>
        jsonResponse({ error: 'invalid_client', error_description: 'Bad client id' })
      )
    );

    await expect(startGitHubDeviceAuth('nope')).rejects.toThrow('Bad client id');
  });

  it('rejects an incomplete device code response', async () => {
    vi.stubGlobal('fetch', fetchMock(() => jsonResponse({ user_code: 'ABCD-1234' })));
    await expect(startGitHubDeviceAuth('client-id')).rejects.toThrow(
      'incomplete device code response'
    );
  });
});

describe('pollGitHubDeviceToken', () => {
  it('keeps polling through authorization_pending and slow_down', async () => {
    const replies = [
      jsonResponse({ error: 'authorization_pending' }),
      jsonResponse({ error: 'slow_down' }),
      jsonResponse({ access_token: 'gho_token' }),
    ];
    const mock = fetchMock(() => replies.shift()!);
    vi.stubGlobal('fetch', mock);
    const sleep = vi.fn(async (_ms: number) => {});

    await expect(
      pollGitHubDeviceToken('client-id', 'device-1', 5, { sleep })
    ).resolves.toBe('gho_token');

    expect(mock).toHaveBeenCalledTimes(3);
    // slow_down bumps the interval by 5 seconds.
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([5000, 5000, 10000]);
  });

  it('throws when authorization is denied', async () => {
    vi.stubGlobal(
      'fetch',
      fetchMock(() =>
        jsonResponse({ error: 'access_denied', error_description: 'User denied' })
      )
    );

    await expect(
      pollGitHubDeviceToken('client-id', 'device-1', 0, { sleep: async () => {} })
    ).rejects.toThrow('User denied');
  });

  it('stops polling when the signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      pollGitHubDeviceToken('client-id', 'device-1', 0, { signal: controller.signal })
    ).rejects.toThrow('Polling aborted');
  });
});
