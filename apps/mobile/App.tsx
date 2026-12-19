import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Directory, File, Paths } from 'expo-file-system';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { VaultOnboardingController } from '@git-notes/core';
import { MobileCredentialStore } from './src/lib/mobileCredentials';
import { ExpoGitAdapter, NativeGit } from './src/lib/expoGit';
import { MobileVaultOnboarding } from './src/components/VaultOnboarding';
import { MobileWorkspace } from './src/components/MobileWorkspace';

// OAuth app client id from github.com/settings/developers. Device flow needs
// no client secret and no redirect URI, so it is safe to ship in the app.
const GITHUB_CLIENT_ID = 'YOUR_GITHUB_OAUTH_APP_CLIENT_ID';
const DEFAULT_VAULT = 'my-vault';

const toDirectory = (targetPath: string): Directory =>
  targetPath.startsWith('file://')
    ? new Directory(targetPath)
    : new Directory(`file://${targetPath}`);

export default function App() {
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
    [credentials]
  );

  const gitAdapter = useMemo(
    () => (vaultFolder ? new ExpoGitAdapter(vaultFolder, credentials) : null),
    [vaultFolder, credentials]
  );

  if (booting) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator size="small" color="#1c1917" />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {gitAdapter ? (
        <MobileWorkspace git={gitAdapter} />
      ) : (
        <MobileVaultOnboarding
          controller={onboardingController}
          onReady={setVaultFolder}
        />
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FAF9F6',
  },
});
