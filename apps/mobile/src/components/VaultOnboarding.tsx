import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { Directory, Paths } from 'expo-file-system';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FolderPlus,
  GitBranch,
  GitFork as GithubIcon,
} from 'lucide-react-native';
import type { DeviceCodeResponse, VaultOnboardingController } from '@git-notes/core';

interface MobileVaultOnboardingProps {
  controller: VaultOnboardingController;
  /** Called with the vault folder name once it exists on disk. */
  onReady: (vaultFolderName: string) => void;
}

type Step = 'select' | 'github-url' | 'github-verify' | 'local';

const COLORS = {
  paper: '#FAF9F6',
  sidebar: '#F4F2ED',
  ink: '#1c1917',
  muted: '#78716c',
  line: '#e7e5e4',
};

export function MobileVaultOnboarding({ controller, onReady }: MobileVaultOnboardingProps) {
  const [step, setStep] = useState<Step>('select');
  const [vaultName, setVaultName] = useState('my-vault');
  const [repoUrl, setRepoUrl] = useState('');
  const [deviceCode, setDeviceCode] = useState<DeviceCodeResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pollAbort = useRef<AbortController | null>(null);

  useEffect(() => () => pollAbort.current?.abort(), []);

  const sanitizedFolder =
    vaultName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-') || 'my-vault';

  const targetVaultDir = new Directory(Paths.document, sanitizedFolder);
  // JGit / libgit2 want a plain path, not a file:// URI.
  const nativeVaultPath = targetVaultDir.uri.replace(/^file:\/\//, '');

  const goBack = () => {
    pollAbort.current?.abort();
    pollAbort.current = null;
    setError(null);
    setLoading(false);
    setStep('select');
  };

  const handleStartGitHub = async () => {
    if (!repoUrl.trim()) {
      setError('Enter your GitHub repository HTTPS URL first.');
      return;
    }
    setError(null);
    setLoading(true);

    try {
      const codeRes = await controller.requestDeviceCode();
      setDeviceCode(codeRes);
      setStep('github-verify');
      setLoading(false);

      const abort = new AbortController();
      pollAbort.current = abort;
      await controller.waitAndCloneGitHubRepo(
        codeRes.device_code,
        codeRes.interval,
        repoUrl,
        nativeVaultPath,
        { signal: abort.signal }
      );
      onReady(sanitizedFolder);
    } catch (err) {
      setLoading(false);
      if (err instanceof Error && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'GitHub login or clone failed');
    } finally {
      pollAbort.current = null;
    }
  };

  const handleCreateLocal = async () => {
    setError(null);
    setLoading(true);
    try {
      await controller.createLocalVault(nativeVaultPath);
      onReady(sanitizedFolder);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create local vault');
    } finally {
      setLoading(false);
    }
  };

  const copyCode = async () => {
    if (!deviceCode) return;
    await Clipboard.setStringAsync(deviceCode.user_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const openGitHubBrowser = async () => {
    if (!deviceCode) return;
    await WebBrowser.openBrowserAsync(deviceCode.verification_uri);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            {step !== 'select' && (
              <TouchableOpacity onPress={goBack} style={styles.backBtn}>
                <ArrowLeft size={15} color={COLORS.muted} />
                <Text style={styles.backText}>Back</Text>
              </TouchableOpacity>
            )}

            <View style={styles.iconBadge}>
              <GitBranch size={18} color="#ffffff" />
            </View>

            <Text style={styles.title}>Set up your Vault</Text>
            <Text style={styles.subtitle}>
              Plain Markdown files stored on your device, synced directly via Git - no
              middleman servers.
            </Text>

            {error && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            {/* Step 0: choose setup path */}
            {step === 'select' && (
              <View style={styles.optionList}>
                <TouchableOpacity
                  style={styles.optionCard}
                  onPress={() => setStep('github-url')}
                >
                  <GithubIcon size={22} color={COLORS.ink} style={{ marginTop: 2 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.optionTitle}>Clone Repo via GitHub</Text>
                    <Text style={styles.optionDesc}>
                      Sign in with an 8-digit device code and clone your notes
                      repository.
                    </Text>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.optionCard}
                  onPress={() => setStep('local')}
                >
                  <FolderPlus size={22} color="#44403c" style={{ marginTop: 2 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.optionTitle}>Create Local Vault</Text>
                    <Text style={styles.optionDesc}>
                      Start writing offline immediately and connect a Git remote later.
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>
            )}

            {/* Step 1A: GitHub repo URL */}
            {step === 'github-url' && (
              <View style={styles.form}>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Repository HTTPS URL</Text>
                  <TextInput
                    value={repoUrl}
                    onChangeText={setRepoUrl}
                    placeholder="https://github.com/you/notes.git"
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    style={styles.input}
                  />
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Local Folder Name</Text>
                  <TextInput
                    value={vaultName}
                    onChangeText={setVaultName}
                    placeholder="my-vault"
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.input}
                  />
                </View>

                <TouchableOpacity
                  disabled={loading}
                  onPress={() => void handleStartGitHub()}
                  style={[styles.primaryBtn, loading && { opacity: 0.6 }]}
                >
                  {loading ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <GithubIcon size={16} color="#ffffff" />
                  )}
                  <Text style={styles.primaryBtnText}>Generate GitHub Code</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Step 1B: device code verification */}
            {step === 'github-verify' && deviceCode && (
              <View style={styles.verifyBox}>
                <Text style={styles.verifyHint}>
                  Copy this one-time code and enter it on GitHub to authorize your
                  device:
                </Text>

                <View style={styles.codeRow}>
                  <Text style={styles.codeText}>{deviceCode.user_code}</Text>
                  <TouchableOpacity onPress={() => void copyCode()} style={styles.copyBtn}>
                    {copied ? (
                      <Check size={18} color="#059669" />
                    ) : (
                      <Copy size={18} color="#57534e" />
                    )}
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  onPress={() => void openGitHubBrowser()}
                  style={styles.primaryBtn}
                >
                  <Text style={styles.primaryBtnText}>Open GitHub Verification</Text>
                  <ExternalLink size={15} color="#ffffff" />
                </TouchableOpacity>

                <View style={styles.pollingRow}>
                  <ActivityIndicator size="small" color={COLORS.muted} />
                  <Text style={styles.pollingText}>
                    Waiting for approval, then cloning automatically...
                  </Text>
                </View>
              </View>
            )}

            {/* Step 2: local vault */}
            {step === 'local' && (
              <View style={styles.form}>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Local Vault Name</Text>
                  <TextInput
                    value={vaultName}
                    onChangeText={setVaultName}
                    placeholder="my-vault"
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.input}
                  />
                </View>

                <TouchableOpacity
                  disabled={loading}
                  onPress={() => void handleCreateLocal()}
                  style={[styles.primaryBtn, loading && { opacity: 0.6 }]}
                >
                  {loading && <ActivityIndicator size="small" color="#ffffff" />}
                  <Text style={styles.primaryBtnText}>Create Vault & Start Writing</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.paper },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: COLORS.line,
    padding: 24,
    gap: 16,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
  },
  backText: { fontSize: 13, color: COLORS.muted, fontWeight: '500' },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: COLORS.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 21, fontWeight: '700', color: COLORS.ink },
  subtitle: { fontSize: 14, lineHeight: 20, color: COLORS.muted },
  errorBox: {
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  errorText: { fontSize: 12, color: '#b91c1c' },
  optionList: { gap: 12, marginTop: 4 },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: '#fafaf9',
  },
  optionTitle: { fontSize: 15, fontWeight: '600', color: COLORS.ink },
  optionDesc: { fontSize: 12, lineHeight: 18, color: COLORS.muted, marginTop: 2 },
  form: { gap: 16, marginTop: 4 },
  fieldGroup: { gap: 6 },
  label: { fontSize: 12, fontWeight: '600', color: '#57534e' },
  input: {
    borderWidth: 1,
    borderColor: '#d6d3d1',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: COLORS.ink,
    backgroundColor: '#ffffff',
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.ink,
    paddingVertical: 13,
    borderRadius: 10,
    marginTop: 4,
  },
  primaryBtnText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  verifyBox: { gap: 16, alignItems: 'center', marginTop: 4 },
  verifyHint: {
    fontSize: 13,
    lineHeight: 19,
    color: '#57534e',
    textAlign: 'center',
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    backgroundColor: COLORS.sidebar,
    borderWidth: 1,
    borderColor: COLORS.line,
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 24,
    width: '100%',
  },
  codeText: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: 3,
    color: COLORS.ink,
  },
  copyBtn: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: COLORS.line,
  },
  pollingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pollingText: { fontSize: 12, color: COLORS.muted },
});
