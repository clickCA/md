/**
 * Locally persisted app preferences (#154): theme choice and reader
 * typography. Values are small JSON blobs in `expo-secure-store` — the
 * same device-local store the vault manager already uses for the last
 * vault and sync credentials, so settings survive restarts without a new
 * native dependency. Everything here is pure except `loadPreferences` /
 * `savePreferences`, which take the store seam tests inject.
 */

export type ThemePreference = "system" | "light" | "dark";

export const THEME_PREFERENCES: ThemePreference[] = ["system", "light", "dark"];

export interface ReaderTypography {
  /** Body text size in points. */
  size: number;
  /** Fenced/inline code size in points. */
  codeSize: number;
}

export interface AppPreferences {
  theme: ThemePreference;
  reader: ReaderTypography;
}

export const PREFERENCES_KEY = "md.settings.v1";

export const READER_SIZE_LIMITS = { min: 12, max: 30 } as const;
export const CODE_SIZE_LIMITS = { min: 10, max: 24 } as const;

/** Mirrors `@md/ui`'s typography defaults for the reading surface. */
export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: "system",
  reader: { size: 17, codeSize: 14 },
};

export interface PreferencesStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
}

function defaultStore(): PreferencesStoreLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SecureStore = require("expo-secure-store") as typeof import("expo-secure-store");
  return SecureStore;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(value)));

export const clampReaderSize = (size: number) =>
  clamp(size, READER_SIZE_LIMITS.min, READER_SIZE_LIMITS.max);

export const clampCodeSize = (size: number) =>
  clamp(size, CODE_SIZE_LIMITS.min, CODE_SIZE_LIMITS.max);

const isThemePreference = (value: unknown): value is ThemePreference =>
  THEME_PREFERENCES.some((theme) => theme === value);

/** Healing parse: missing or invalid fields fall back to the defaults. */
export function parsePreferences(raw: string | null): AppPreferences {
  if (!raw) return { ...DEFAULT_PREFERENCES, reader: { ...DEFAULT_PREFERENCES.reader } };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_PREFERENCES, reader: { ...DEFAULT_PREFERENCES.reader } };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ...DEFAULT_PREFERENCES, reader: { ...DEFAULT_PREFERENCES.reader } };
  }
  const record = parsed as Record<string, unknown>;
  const reader =
    record.reader && typeof record.reader === "object"
      ? (record.reader as Record<string, unknown>)
      : {};
  return {
    theme: isThemePreference(record.theme) ? record.theme : DEFAULT_PREFERENCES.theme,
    reader: {
      size:
        typeof reader.size === "number" && Number.isFinite(reader.size)
          ? clampReaderSize(reader.size)
          : DEFAULT_PREFERENCES.reader.size,
      codeSize:
        typeof reader.codeSize === "number" && Number.isFinite(reader.codeSize)
          ? clampCodeSize(reader.codeSize)
          : DEFAULT_PREFERENCES.reader.codeSize,
    },
  };
}

export function serializePreferences(preferences: AppPreferences): string {
  return JSON.stringify(preferences);
}

/** Read persisted preferences; any store/parse failure means defaults. */
export async function loadPreferences(
  store: PreferencesStoreLike = defaultStore(),
): Promise<AppPreferences> {
  try {
    return parsePreferences(await store.getItemAsync(PREFERENCES_KEY));
  } catch {
    return { ...DEFAULT_PREFERENCES, reader: { ...DEFAULT_PREFERENCES.reader } };
  }
}

export async function savePreferences(
  preferences: AppPreferences,
  store: PreferencesStoreLike = defaultStore(),
): Promise<void> {
  await store.setItemAsync(PREFERENCES_KEY, serializePreferences(preferences));
}

export interface SettingsState {
  preferences: AppPreferences;
  /** True once persisted values have been read; writes wait for it so a
      first render never overwrites the stored settings with defaults. */
  hydrated: boolean;
}

export const INITIAL_SETTINGS_STATE: SettingsState = {
  preferences: DEFAULT_PREFERENCES,
  hydrated: false,
};

export type SettingsAction =
  | { type: "hydrate"; preferences: AppPreferences }
  | { type: "setTheme"; theme: ThemePreference }
  | { type: "setReaderSize"; size: number }
  | { type: "setCodeSize"; size: number }
  | { type: "resetTypography" };

/** Fill fields the user has not touched yet from the stored values; an
    edit that raced the async startup read always wins per field. */
function mergeBeforeHydrate(current: AppPreferences, stored: AppPreferences): AppPreferences {
  const defaults = DEFAULT_PREFERENCES;
  return {
    theme: current.theme === defaults.theme ? stored.theme : current.theme,
    reader: {
      size: current.reader.size === defaults.reader.size ? stored.reader.size : current.reader.size,
      codeSize:
        current.reader.codeSize === defaults.reader.codeSize
          ? stored.reader.codeSize
          : current.reader.codeSize,
    },
  };
}

/** Settings reducer: the single place preference edits are clamped and
    merged, so the provider and the screen cannot disagree. */
export function settingsReducer(state: SettingsState, action: SettingsAction): SettingsState {
  switch (action.type) {
    case "hydrate":
      return state.hydrated
        ? state
        : {
            preferences: mergeBeforeHydrate(state.preferences, action.preferences),
            hydrated: true,
          };
    case "setTheme":
      return {
        ...state,
        preferences: { ...state.preferences, theme: action.theme },
      };
    case "setReaderSize":
      return {
        ...state,
        preferences: {
          ...state.preferences,
          reader: { ...state.preferences.reader, size: clampReaderSize(action.size) },
        },
      };
    case "setCodeSize":
      return {
        ...state,
        preferences: {
          ...state.preferences,
          reader: { ...state.preferences.reader, codeSize: clampCodeSize(action.size) },
        },
      };
    case "resetTypography":
      return {
        ...state,
        preferences: {
          ...state.preferences,
          reader: { ...DEFAULT_PREFERENCES.reader },
        },
      };
  }
}
