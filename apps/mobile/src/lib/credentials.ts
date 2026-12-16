/**
 * Sync credentials in the OS Keystore/Keychain (#128 spike).
 *
 * The username/password live ONLY in `expo-secure-store` (Android
 * Keystore-backed). They are read per sync call (`loadCredentials`)
 * and handed straight to the engine's `vault_sync` arguments; nothing
 * here — or in the engine — persists or logs them. The engine sees
 * them transiently as call arguments, exactly like the desktop/web
 * adapters pass `credentials` through `invoke`.
 *
 * The store is a lazy `require` so importing this module in Jest
 * (no native side) and in the headless background-task JS context
 * stays safe; tests inject a fake store.
 */

export interface SyncCredentials {
  username: string;
  password: string;
}

export interface CredentialStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export const USERNAME_KEY = "md.sync.username";
export const PASSWORD_KEY = "md.sync.password";

function defaultStore(): CredentialStoreLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SecureStore = require("expo-secure-store") as typeof import("expo-secure-store");
  return SecureStore;
}

/** Save both halves of the credential pair. Values are never logged. */
export async function saveCredentials(
  credentials: SyncCredentials,
  store: CredentialStoreLike = defaultStore(),
): Promise<void> {
  await store.setItemAsync(USERNAME_KEY, credentials.username);
  await store.setItemAsync(PASSWORD_KEY, credentials.password);
}

/**
 * Read the credential pair, or `null` when either half is missing or
 * blank (a half-saved pair must never reach the engine).
 */
export async function loadCredentials(
  store: CredentialStoreLike = defaultStore(),
): Promise<SyncCredentials | null> {
  const [username, password] = await Promise.all([
    store.getItemAsync(USERNAME_KEY),
    store.getItemAsync(PASSWORD_KEY),
  ]);
  if (!username || !password) return null;
  return { username, password };
}

/** Presence flags for UI status — reports booleans, never values. */
export async function credentialPresence(
  store: CredentialStoreLike = defaultStore(),
): Promise<{ username: boolean; password: boolean }> {
  const [username, password] = await Promise.all([
    store.getItemAsync(USERNAME_KEY),
    store.getItemAsync(PASSWORD_KEY),
  ]);
  return { username: Boolean(username), password: Boolean(password) };
}

export async function clearCredentials(store: CredentialStoreLike = defaultStore()): Promise<void> {
  await store.deleteItemAsync(USERNAME_KEY);
  await store.deleteItemAsync(PASSWORD_KEY);
}
