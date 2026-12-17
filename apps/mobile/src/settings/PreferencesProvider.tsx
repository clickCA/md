import { createContext, useContext, useEffect, useMemo, useReducer, type ReactNode } from "react";

import {
  INITIAL_SETTINGS_STATE,
  loadPreferences,
  savePreferences,
  settingsReducer,
  type AppPreferences,
  type PreferencesStoreLike,
  type ThemePreference,
} from "./preferences";

export interface PreferencesContextValue {
  preferences: AppPreferences;
  /** Persisted values have been read (the theme override can now apply). */
  ready: boolean;
  setTheme(theme: ThemePreference): void;
  setReaderSize(size: number): void;
  setCodeSize(size: number): void;
  resetTypography(): void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

/**
 * App preferences for the whole tree (#154). Mounted above the theme
 * provider in `app/_layout.tsx` so a stored light/dark choice drives the
 * theme on the next frame, and above every screen so the reader picks up
 * typography changes immediately. The store is a prop seam for tests;
 * the app uses SecureStore (see `preferences.ts`).
 */
export function PreferencesProvider({
  children,
  store,
}: {
  children: ReactNode;
  store?: PreferencesStoreLike;
}) {
  const preferencesStore = store ?? null;
  const [state, dispatch] = useReducer(settingsReducer, INITIAL_SETTINGS_STATE);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = preferencesStore
        ? await loadPreferences(preferencesStore)
        : await loadPreferences();
      if (!cancelled) dispatch({ type: "hydrate", preferences: stored });
    })();
    return () => {
      cancelled = true;
    };
  }, [preferencesStore]);

  useEffect(() => {
    if (!state.hydrated) return;
    const write = preferencesStore
      ? savePreferences(state.preferences, preferencesStore)
      : savePreferences(state.preferences);
    void write.catch(() => undefined);
  }, [preferencesStore, state.hydrated, state.preferences]);

  const value = useMemo<PreferencesContextValue>(
    () => ({
      preferences: state.preferences,
      ready: state.hydrated,
      setTheme: (theme) => dispatch({ type: "setTheme", theme }),
      setReaderSize: (size) => dispatch({ type: "setReaderSize", size }),
      setCodeSize: (size) => dispatch({ type: "setCodeSize", size }),
      resetTypography: () => dispatch({ type: "resetTypography" }),
    }),
    [state.hydrated, state.preferences],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const value = useContext(PreferencesContext);
  if (!value) {
    throw new Error("usePreferences must be used inside <PreferencesProvider>");
  }
  return value;
}
