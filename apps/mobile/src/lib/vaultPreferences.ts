import * as SecureStore from 'expo-secure-store';

// SecureStore keys allow only alphanumerics, ".", "-" and "_".
const VAULT_FOLDER_KEY = 'md.vault-folder';

export const DEFAULT_VAULT_FOLDER = 'my-vault';

/** The vault folder name saved on this device, or the default when unset. */
export async function loadVaultFolderPreference(): Promise<string> {
  try {
    const value = await SecureStore.getItemAsync(VAULT_FOLDER_KEY);
    return value?.trim() || DEFAULT_VAULT_FOLDER;
  } catch {
    return DEFAULT_VAULT_FOLDER;
  }
}

/** Stores the active vault folder name; best-effort so storage never blocks opening it. */
export async function saveVaultFolderPreference(folder: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(VAULT_FOLDER_KEY, folder);
  } catch {
    // The vault still opens for this session; it just won't be remembered.
  }
}
