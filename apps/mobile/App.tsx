import './global.css';

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Directory, File, Paths } from 'expo-file-system';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { VaultOnboardingController } from '@md/core';
import { MobileCredentialStore } from './src/lib/mobileCredentials';
import { ExpoGitAdapter, NativeGit } from './src/lib/expoGit';
import { MobileVaultOnboarding } from './src/components/VaultOnboarding';
import { MobileWorkspace } from './src/components/MobileWorkspace';
import { ThemeProvider, useTheme } from './src/theme/ThemeProvider';
import { useAppFonts } from './src/theme/useAppFonts';

// OAuth app client id from github.com/settings/developers. Device flow needs
// no client secret and no redirect URI, so it is safe to ship in the app.
const GITHUB_CLIENT_ID = 'YOUR_GITHUB_OAUTH_APP_CLIENT_ID';
const DEFAULT_VAULT = 'my-vault';

const toDirectory = (targetPath: string): Directory =>
  targetPath.startsWith('file://')
    ? new Directory(targetPath)
    : new Directory(`file://${targetPath}`);

export default function App() {
  const fontsLoaded = useAppFonts();
  // Mount the UI only once the Inter / JetBrains Mono faces are registered:
  // text measured with the platform fallback is laid out narrower than the
  // custom face renders on Android, which clips centred onboarding labels.
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        {fontsLoaded ? <Root /> : <FontLoadingScreen />}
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

function Root() {
  const { theme, isDark } = useTheme();
  const [vaultFolder, setVaultFolder] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const credentials = useMemo(() => new MobileCredentialStore(), []);

  useEffect(() => {
    (async () => {
      try {
        // Reopen the default vault if it was set up on a previous launch.
        const gitDir = new Directory(Paths.document, DEFAULT_VAULT, '.git');
        if (gitDir.exists) setVaultFolder(DEFAULT_VAULT);
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  const onboardingController = useMemo(
    () =>
      new VaultOnboardingController(GITHUB_CLIENT_ID, credentials, {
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
      }),
    [credentials],
  );

  const gitAdapter = useMemo(
    () => (vaultFolder ? new ExpoGitAdapter(vaultFolder, credentials) : null),
    [vaultFolder, credentials],
  );

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {booting ? (
        <View className="flex-1 items-center justify-center bg-background">
          <ActivityIndicator size="small" color={theme.primary} />
        </View>
      ) : gitAdapter ? (
        <MobileWorkspace
          git={gitAdapter}
          credentials={credentials}
          vaultName={vaultFolder ?? DEFAULT_VAULT}
        />
      ) : (
        <MobileVaultOnboarding
          controller={onboardingController}
          githubClientId={GITHUB_CLIENT_ID}
          onReady={setVaultFolder}
        />
      )}
    </>
  );
}
