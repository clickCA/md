import type { CredentialStore } from '@git-notes/core';

const TOKEN_KEY = 'git-notes:token';

/**
 * Development fallback only. A production desktop build should keep the Git
 * token in the OS keychain (for example via Tauri Stronghold) instead of
 * localStorage. Mobile already uses SecureStore.
 */
export class DesktopCredentialStore implements CredentialStore {
  async getToken(): Promise<string | null> {
    return localStorage.getItem(TOKEN_KEY);
  }

  async saveToken(token: string): Promise<void> {
    localStorage.setItem(TOKEN_KEY, token);
  }

  async clearToken(): Promise<void> {
    localStorage.removeItem(TOKEN_KEY);
  }
}
