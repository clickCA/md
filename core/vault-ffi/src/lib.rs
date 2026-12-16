//! UniFFI bindings over `vault-client` for mobile shells (`apps/mobile`;
//! see `docs/adr/2026-12-15-expo-mobile-tauri-desktop.md`).
//!
//! The mobile surface is the JSON dispatcher in [`dispatch`]:
//! `vault_invoke(command, args_json)` plus `JsonVaultSession`, routing
//! to `vault_client::ops` / `VaultSession` only and returning the
//! `vault-client` DTOs' `Serialize` shapes. The only typed exports
//! beside it are the md-syntax helpers in [`uniffi_api`]
//! (`md_parse_spans`, `md_extract_outline`, `md_extract_links`,
//! `md_diff_lines`).
//!
//! Every function is synchronous and blocking (disk/Git/SQLite work);
//! native callers must invoke off the main thread. Failures are
//! [`VaultClientError`] values whose `code()` uses the `docs/api.md`
//! vocabulary (`auth | vault | path-escape | invalid-input | io |
//! internal | stale`).

pub mod dispatch;
pub mod uniffi_api;

uniffi::setup_scaffolding!();

/// One variant per `docs/api.md` code, for exhaustive foreign matches.
#[derive(Debug, Clone, thiserror::Error, uniffi::Error)]
pub enum VaultClientError {
    #[error("authentication required")]
    Auth { detail: String },
    #[error("{detail}")]
    Vault { detail: String },
    #[error("{detail}")]
    PathEscape { detail: String },
    #[error("{detail}")]
    InvalidInput { detail: String },
    #[error("{detail}")]
    Io { detail: String },
    #[error("{detail}")]
    Internal { detail: String },
    #[error("{detail}")]
    Stale { detail: String },
}

impl VaultClientError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Auth { .. } => "auth",
            Self::Vault { .. } => "vault",
            Self::PathEscape { .. } => "path-escape",
            Self::InvalidInput { .. } => "invalid-input",
            Self::Io { .. } => "io",
            Self::Internal { .. } => "internal",
            Self::Stale { .. } => "stale",
        }
    }
}

impl From<vault_client::ClientError> for VaultClientError {
    fn from(e: vault_client::ClientError) -> Self {
        match e.code.as_str() {
            "auth" => Self::Auth { detail: e.message },
            "path-escape" => Self::PathEscape { detail: e.message },
            "invalid-input" => Self::InvalidInput { detail: e.message },
            "io" => Self::Io { detail: e.message },
            "internal" => Self::Internal { detail: e.message },
            "stale" => Self::Stale { detail: e.message },
            _ => Self::Vault { detail: e.message },
        }
    }
}

/// Credentials for `JsonVaultSession::sync_start`, used only for the
/// duration of the call, never persisted or logged.
#[derive(Debug, Clone, uniffi::Record)]
pub struct VaultCredentials {
    pub username: String,
    pub password: String,
}

pub(crate) fn to_client_creds(
    credentials: Option<&VaultCredentials>,
) -> Option<vault_client::Credentials> {
    credentials.map(|c| vault_client::Credentials {
        username: c.username.clone(),
        password: c.password.clone(),
    })
}
