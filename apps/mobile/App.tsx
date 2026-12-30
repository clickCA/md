import './global.css';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Directory, File, Paths } from 'expo-file-system';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { VaultOnboardingController } from '@md/core';
import { MobileCredentialStore } from './src/lib/mobileCredentials';
import { loadAccentPreference, saveAccentPreference } from './src/lib/themePreferences';
import {
  DEFAULT_VAULT_FOLDER,
  loadVaultFolderPreference,
  saveVaultFolderPreference,
} from './src/lib/vaultPreferences';
import { ExpoGitAdapter, NativeGit } from './src/lib/expoGit';
import { setLauncherIconVariant } from './modules/native-app-icon';
import { MobileVaultOnboarding } from './src/components/VaultOnboarding';
import { MobileWorkspace } from './src/components/MobileWorkspace';
import { DEFAULT_ACCENT_ID, type AccentId } from './src/theme/accents';
import { ThemeProvider, useTheme } from './src/theme/ThemeProvider';
import { useAppFonts } from './src/theme/useAppFonts';

const toDirectory = (targetPath: string): Directory =>
  targetPath.startsWith('file://')
    ? new Directory(targetPath)
    : new Directory(`file://${targetPath}`);

export default function App() {
  const fontsLoaded = useAppFonts();
  const [accent, setAccent] = useState<AccentId>(DEFAULT_ACCENT_ID);
  const [accentLoaded, setAccentLoaded] = useState(false);

  // Load the saved theme colour before the first screen paints, then make sure
  // the launcher icon shows the same accent (e.g. after a reinstall or update).
  useEffect(() => {
    let alive = true;
    (async () => {
      const stored = await loadAccentPreference();
      if (!alive) return;
      setAccent(stored);
      setAccentLoaded(true);
      void setLauncherIconVariant(stored);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const handleAccentChange = useCallback(async (next: AccentId): Promise<boolean> => {
    setAccent(next);
    // Persist first: switching the launcher alias can make Android restart the
    // task on some launchers, so the saved colour must already be on disk.
    await saveAccentPreference(next);
    return setLauncherIconVariant(next);
  }, []);

  // Mount the UI only once the Inter / JetBrains Mono faces are registered and
  // the accent preference is known: text measured with the platform fallback
  // is laid out narrower than the custom face renders on Android, which clips
  // centred onboarding labels, and the accent must not flash blue first.
  return (
    <SafeAreaProvider>
      <ThemeProvider accent={accent}>
        {fontsLoaded && accentLoaded ? (
          <Root onAccentChange={handleAccentChange} />
        ) : (
          <FontLoadingScreen />
        )}
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function FontLoadingScreen() {
  const { theme, isDark } = useTheme();
  return (
    <>
      <StatusBar style={isDark ? "light" : "dark"} />
      <View style={{ flex: 1, backgroundColor: theme.background }} />
    </>
  );
}

function Root({ onAccentChange }: { onAccentChange: (accent: AccentId) => Promise<boolean> }) {
  const { theme, isDark } = useTheme();
  const [vaultFolder, setVaultFolder] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const credentials = useMemo(() => new MobileCredentialStore(), []);

  useEffect(() => {
    (async () => {
      try {
        // Reopen the vault used last time; fall back to the default vault when
        // the saved folder is gone.
        const saved = await loadVaultFolderPreference();
        if (new Directory(Paths.document, saved, '.git').exists) {
          setVaultFolder(saved);
        } else if (new Directory(Paths.document, DEFAULT_VAULT_FOLDER, '.git').exists) {
          setVaultFolder(DEFAULT_VAULT_FOLDER);
        }
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  const onboardingController = useMemo(
    () =>
      new VaultOnboardingController(credentials, {
        cloneRepo: async (url, targetPath, token) => {
          await NativeGit.cloneRepo(url, targetPath, token);
        },
        initLocalRepo: async (targetPath) => {
          await NativeGit.initLocalRepo(targetPath);
        },
        writeInitialFile: async (targetPath, relPath, content) => {
          const dir = toDirectory(targetPath);
          if (!dir.exists) dir.create({ intermediates: true });

          const file = new File(dir, ...relPath.split('/'));
          if (!file.exists) file.create({ intermediates: true, overwrite: true });
          await file.write(content);
        },
        setRemoteAndPush: async (targetPath, remoteUrl, token) => {
          await NativeGit.setRemoteUrl(targetPath, remoteUrl, token, true);
        },
      }),
    [credentials],
  );

  const gitAdapter = useMemo(
    () => (vaultFolder ? new ExpoGitAdapter(vaultFolder, credentials) : null),
    [vaultFolder, credentials],
  );

  const handleVaultReady = useCallback(async (folderName: string) => {
    await saveVaultFolderPreference(folderName);
    setVaultFolder(folderName);
  }, []);

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {booting ? (
        <View className="flex-1 items-center justify-center bg-background">
          <ActivityIndicator size="small" color={theme.primary} />
        </View>
      ) : vaultFolder && gitAdapter ? (
        <MobileWorkspace
          git={gitAdapter}
          credentials={credentials}
          vaultName={vaultFolder}
          onAccentChange={onAccentChange}
        />
      ) : (
        <MobileVaultOnboarding
          controller={onboardingController}
          onReady={(folderName) => void handleVaultReady(folderName)}
        />
      )}
    </>
  );
}
