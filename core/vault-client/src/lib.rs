//! The single application layer between every shell (Tauri legacy,
//! vault-ffi C ABI/JNI, native Linux) and the `vault-core` engine.
//!
//! All application/domain assembly that used to be trapped in the Tauri
//! command layer lives here: vault lifecycle (probe/clone slug/status),
//! note ops, git state + the 10-state relation ladder, history, and
//! file/image access — as plain synchronous functions over owned DTOs
//! (`docs/api.md` shapes, camelCase serde). Shells adapt errors/results;
//! they contain no domain judgment of their own.
//!
//! `VaultSession` (stateful, event-emitting) builds on these stateless
//! ops in `session.rs`.

pub mod dto;
pub mod ops;
pub mod session;

// Per-crate UniFFI scaffolding (defines this crate's UniFfiTag, which
// the Record/Object derives in this crate reference).
uniffi::setup_scaffolding!();

use serde::{Deserialize, Serialize};

/// One error type for the whole client surface. `code` is the stable
/// `docs/api.md` vocabulary (`auth | vault | path-escape |
/// invalid-input | io | internal | stale`); shells branch on it and
/// display `message`. Classification of engine errors happens ONCE in
/// `vault_core::error::error_code` — both this crate and the legacy
/// Tauri `AppError` map through it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ClientError {
    pub code: String,
    pub message: String,
}

impl ClientError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }
    pub fn vault(message: impl Into<String>) -> Self {
        Self::new("vault", message)
    }
    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self::new("invalid-input", message)
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("internal", message)
    }
    pub fn path_escape(path: &str) -> Self {
        Self::new("path-escape", format!("path escapes vault: {path}"))
    }
}

impl std::fmt::Display for ClientError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for ClientError {}

impl From<anyhow::Error> for ClientError {
    fn from(error: anyhow::Error) -> Self {
        Self::new(vault_core::error::error_code(&error), format!("{error:#}"))
    }
}

impl From<std::io::Error> for ClientError {
    fn from(error: std::io::Error) -> Self {
        Self::new("io", error.to_string())
    }
}

pub type ClientResult<T> = Result<T, ClientError>;

/// Foreign-boundary error (UniFFI): one variant per `docs/api.md` code so
/// Kotlin/Swift callers match exhaustively instead of string-matching.
/// The JSON C ABI keeps using `ClientError`'s code strings.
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

impl From<ClientError> for VaultClientError {
    fn from(e: ClientError) -> Self {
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

impl From<anyhow::Error> for VaultClientError {
    fn from(e: anyhow::Error) -> Self {
        ClientError::from(e).into()
    }
}

/// Credentials for one sync/clone/git call. Used only for the duration of
/// the call, never persisted or logged (same rule as `docs/api.md`).
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct Credentials {
    pub username: String,
    pub password: String,
}

impl From<&Credentials> for vault_core::git_backend::Credentials {
    fn from(creds: &Credentials) -> Self {
        Self {
            username: creds.username.clone(),
            password: creds.password.clone(),
        }
    }
}

pub fn open_vault(dir: &std::path::Path) -> ClientResult<vault_core::Vault> {
    vault_core::Vault::open(dir).map_err(ClientError::from)
}
