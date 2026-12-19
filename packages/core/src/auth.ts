export interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export interface CredentialStore {
  getToken(): Promise<string | null>;
  saveToken(token: string): Promise<void>;
  clearToken(): Promise<void>;
}

const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';

interface OAuthResponse {
  access_token?: string;
  device_code?: string;
  user_code?: string;
  verification_uri?: string;
  expires_in?: number;
  interval?: number;
  error?: string;
  error_description?: string;
}

/**
 * GitHub's OAuth endpoints answer form-encoded requests with JSON when the
 * Accept header asks for it. This helper keeps the two calls consistent.
 */
async function postOAuth(url: string, params: Record<string, string>): Promise<OAuthResponse> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params).toString(),
  });

  const text = await response.text();
  let data: OAuthResponse;
  try {
    data = JSON.parse(text) as OAuthResponse;
  } catch {
    throw new Error(`GitHub responded with ${response.status}: ${text.slice(0, 120)}`);
  }
  return data;
}

function abortError(): Error {
  const error = new Error('Polling aborted');
  error.name = 'AbortError';
  return error;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Step 1: request a one-time user code from GitHub. No backend or redirect
 * URI is involved, which is what makes device flow work on desktop and mobile.
 */
export async function startGitHubDeviceAuth(
  clientId: string,
  scope = 'repo'
): Promise<DeviceCodeResponse> {
  const data = await postOAuth(DEVICE_CODE_URL, { client_id: clientId, scope });
  if (data.error) throw new Error(data.error_description ?? data.error);

  if (!data.device_code || !data.user_code || !data.verification_uri) {
    throw new Error('GitHub returned an incomplete device code response');
  }

  return {
    device_code: data.device_code,
    user_code: data.user_code,
    verification_uri: data.verification_uri,
    expires_in: data.expires_in ?? 900,
    interval: data.interval ?? 5,
  };
}

export interface PollOptions {
  signal?: AbortSignal;
  /** Injectable delay for tests; defaults to a setTimeout-based sleep. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Step 2: poll until the user approves the code in their browser. Handles the
 * `authorization_pending` and `slow_down` states GitHub uses.
 */
export async function pollGitHubDeviceToken(
  clientId: string,
  deviceCode: string,
  intervalSec = 5,
  options: PollOptions = {}
): Promise<string> {
  let interval = intervalSec;
  const sleep = options.sleep ?? delay;

  for (;;) {
    await sleep(interval * 1000, options.signal);

    const data = await postOAuth(ACCESS_TOKEN_URL, {
      client_id: clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });

    if (data.access_token) return data.access_token;
    if (data.error === 'authorization_pending') continue;
    if (data.error === 'slow_down') {
      interval += 5;
      continue;
    }
    throw new Error(data.error_description ?? data.error ?? 'GitHub device flow failed');
  }
}
