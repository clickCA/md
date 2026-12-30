import * as SecureStore from 'expo-secure-store';
import type { CredentialStore } from '@md/core';

// SecureStore keys allow only alphanumerics, ".", "-" and "_".
const TOKEN_KEY = 'md.github-token';

/** Keychain-backed token storage (iOS Keychain / Android Keystore). */
export class MobileCredentialStore implements CredentialStore {
  async getToken(): Promise<string | null> {
    return SecureStore.getItemAsync(TOKEN_KEY);
  }

  async saveToken(token: string): Promise<void> {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  }

  async clearToken(): Promise<void> {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  }
}
