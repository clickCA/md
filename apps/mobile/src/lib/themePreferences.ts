import * as SecureStore from 'expo-secure-store';
import { DEFAULT_ACCENT_ID, isAccentId, type AccentId } from '../theme/accents';

// SecureStore keys allow only alphanumerics, ".", "-" and "_".
const ACCENT_KEY = 'md.accent';

/** The theme colour saved on this device, or the default when unset/invalid. */
export async function loadAccentPreference(): Promise<AccentId> {
  try {
    const value = await SecureStore.getItemAsync(ACCENT_KEY);
    return isAccentId(value) ? value : DEFAULT_ACCENT_ID;
  } catch {
    return DEFAULT_ACCENT_ID;
  }
}

/** Stores the theme colour; best-effort so a storage hiccup never blocks the switch. */
export async function saveAccentPreference(id: AccentId): Promise<void> {
  try {
    await SecureStore.setItemAsync(ACCENT_KEY, id);
  } catch {
    // The theme still applies for this session; it just won't persist.
  }
}
