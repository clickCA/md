import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { Workspace } from './Workspace';
import { createMockGitPort } from './lib/mockGit';
import { createTauriGitPort, isTauri } from './lib/tauriGit';
import { DesktopCredentialStore } from './lib/desktopCredentials';
import type { NativeGitPort } from '@git-notes/core';

// OAuth app client id from github.com/settings/developers. Device flow needs
// no client secret and no redirect URI.
const GITHUB_CLIENT_ID = 'YOUR_GITHUB_OAUTH_APP_CLIENT_ID';

function selectGitPort(): NativeGitPort {
  if (isTauri()) {
    const vaultPath = localStorage.getItem('git-notes:vault-path');
    if (vaultPath) {
      return createTauriGitPort({
        vaultPath,
        getToken: () => localStorage.getItem('git-notes:token') ?? '',
      });
    }
  }
  return createMockGitPort({ latency: 120 });
}

const credentials = new DesktopCredentialStore();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Workspace
      git={selectGitPort()}
      credentials={credentials}
      githubClientId={GITHUB_CLIENT_ID}
    />
  </StrictMode>
);
