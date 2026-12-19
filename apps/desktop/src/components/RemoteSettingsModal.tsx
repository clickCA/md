import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  GitFork,
  KeyRound,
  Link2,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  pollGitHubDeviceToken,
  startGitHubDeviceAuth,
  type CredentialStore,
  type DeviceCodeResponse,
  type NativeGitPort,
  type RepoState,
} from '@git-notes/core';

interface RemoteSettingsModalProps {
  git: NativeGitPort;
  credentials: CredentialStore;
  githubClientId: string;
  onOpenExternalUrl: (url: string) => void;
  onStateUpdated: (state: RepoState) => void;
  onClose: () => void;
}

/**
 * Attaches (or updates) `origin` on a local-only vault. Auth can come from the
 * GitHub device flow or a pasted personal access token; the optional initial
 * push commits existing notes and sets the upstream branch.
 */
export function RemoteSettingsModal({
  git,
  credentials,
  githubClientId,
  onOpenExternalUrl,
  onStateUpdated,
  onClose,
}: RemoteSettingsModalProps) {
  const [remoteUrl, setRemoteUrl] = useState('');
  const [authMode, setAuthMode] = useState<'github' | 'pat'>('github');
  const [patToken, setPatToken] = useState('');
  const [pushNow, setPushNow] = useState(true);
  const [deviceInfo, setDeviceInfo] = useState<DeviceCodeResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const existingUrl = await git.getRemoteUrl();
        if (existingUrl) setRemoteUrl(existingUrl);
        const existingToken = await credentials.getToken();
        if (existingToken) setPatToken(existingToken);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [git, credentials]);

  const handleConnectWithGitHub = async () => {
    if (!remoteUrl.trim()) {
      setError('Enter your empty GitHub repository HTTPS URL first.');
      return;
    }
    setError(null);
    setSaving(true);

    try {
      let token = await credentials.getToken();
      if (!token) {
        const codeRes = await startGitHubDeviceAuth(githubClientId);
        setDeviceInfo(codeRes);
        token = await pollGitHubDeviceToken(
          githubClientId,
          codeRes.device_code,
          codeRes.interval
        );
        await credentials.saveToken(token);
      }

      const nextState = await git.setRemoteUrl(remoteUrl.trim(), pushNow);
      onStateUpdated(nextState);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect GitHub remote');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWithPat = async () => {
    if (!remoteUrl.trim()) {
      setError('Repository URL is required.');
      return;
    }
    setError(null);
    setSaving(true);

    try {
      if (patToken.trim()) {
        await credentials.saveToken(patToken.trim());
      }
      const nextState = await git.setRemoteUrl(remoteUrl.trim(), pushNow);
      onStateUpdated(nextState);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save or push to remote');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-md space-y-5 rounded-xl border border-border bg-card p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-foreground" />
            <h3 className="text-base font-semibold text-heading">
              Remote Repository Settings
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          Attach an empty remote repository (<code>origin</code>) to sync this local
          vault across your devices.
        </p>

        {error ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Origin HTTPS URL</label>
          <input
            value={remoteUrl}
            onChange={(event) => setRemoteUrl(event.target.value)}
            placeholder="https://github.com/you/notes.git"
            className="w-full rounded-lg border border-input px-3 py-2 text-sm focus:border-primary focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-lg bg-secondary p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setAuthMode('github')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
              authMode === 'github' ? 'bg-card text-heading shadow-xs' : 'text-muted-foreground'
            }`}
          >
            <GitFork className="h-3.5 w-3.5" /> GitHub Login
          </button>
          <button
            type="button"
            onClick={() => setAuthMode('pat')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
              authMode === 'pat' ? 'bg-card text-heading shadow-xs' : 'text-muted-foreground'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" /> Access Token
          </button>
        </div>

        {authMode === 'pat' ? (
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Personal Access Token
            </label>
            <input
              type="password"
              value={patToken}
              onChange={(event) => setPatToken(event.target.value)}
              placeholder="ghp_... or glpat-..."
              className="w-full rounded-lg border border-input px-3 py-2 text-sm focus:border-primary focus:outline-none"
            />
          </div>
        ) : null}

        {deviceInfo ? (
          <div className="space-y-3 rounded-xl border border-border bg-sidebar p-4 text-center">
            <div className="text-xs text-muted-foreground">Enter this code on GitHub:</div>
            <div className="flex items-center justify-center gap-2">
              <span className="font-mono text-xl font-bold tracking-widest text-heading">
                {deviceInfo.user_code}
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(deviceInfo.user_code);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="rounded-md border border-border bg-card p-1.5"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-added" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <button
              type="button"
              onClick={() => onOpenExternalUrl(deviceInfo.verification_uri)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-heading underline"
            >
              Open GitHub Verification <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        ) : null}

        <label className="flex cursor-pointer select-none items-center gap-2.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={pushNow}
            onChange={(event) => setPushNow(event.target.checked)}
            className="rounded border-input text-heading focus:ring-0"
          />
          <span>Commit & push existing local notes immediately</span>
        </label>

        <button
          type="button"
          disabled={saving}
          onClick={() =>
            void (authMode === 'github' ? handleConnectWithGitHub() : handleSaveWithPat())
          }
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Upload className="h-3.5 w-3.5" />
          )}
          {pushNow ? 'Save Remote & Push Notes' : 'Save Remote URL'}
        </button>
      </div>
    </div>
  );
}
