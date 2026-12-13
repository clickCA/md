//! Structured application errors crossing the UI ⇄ Rust boundary (FND-13).
//!
//! Every command returns `Result<T, AppError>`; Tauri serializes the error
//! side as `{ "code": "<machine>", "message": "<human>" }`. Codes are part of
//! the UI contract (see `docs/api.md`) — do not rename them casually.

use serde::ser::{Serialize, SerializeStruct, Serializer};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    /// Remote refused the operation until credentials are supplied.
    #[error("authentication required")]
    Auth,
    /// vault-core engine failure (git transport, journal, merge, …).
    #[error("{0}")]
    Vault(String),
    /// A requested path is not contained within the vault root.
    #[error("path escapes vault: {0}")]
    PathEscape(String),
    /// Malformed argument coming from the UI layer.
    #[error("invalid input: {0}")]
    InvalidInput(String),
    /// Filesystem I/O failure.
    #[error("{0}")]
    Io(String),
    /// Everything else — bugs and unexpected states.
    #[error("{0}")]
    Internal(String),
    /// The note on disk changed since the editor loaded it; the save was
    /// refused so external edits are not clobbered (REL-7). The UI keeps
    /// the user's buffer and reconciles.
    #[error("note changed on disk since it was loaded: {0}")]
    Stale(String),
}

impl AppError {
    /// Stable machine-readable code sent to the UI (`code` field).
    pub fn code(&self) -> &'static str {
        match self {
            AppError::Auth => "auth",
            AppError::Vault(_) => "vault",
            AppError::PathEscape(_) => "path-escape",
            AppError::InvalidInput(_) => "invalid-input",
            AppError::Io(_) => "io",
            AppError::Internal(_) => "internal",
            AppError::Stale(_) => "stale",
        }
    }
}

/// Wire shape the UI relies on: `{ code, message }` (camelCase-agnostic).
impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut s = serializer.serialize_struct("AppError", 2)?;
        s.serialize_field("code", self.code())?;
        s.serialize_field("message", &self.to_string())?;
        s.end()
    }
}

impl From<anyhow::Error> for AppError {
    fn from(e: anyhow::Error) -> Self {
        // Single classification site: vault_core::error_code (shared with
        // the vault-ffi C ABI — both adapters must agree on every code).
        // It walks the whole chain for typed markers (AuthRequired buried
        // under gix/libgit2 contexts, StaleBase) and falls back to text
        // signals for marker-less transport failures.
        match vault_core::error::error_code(&e) {
            "auth" => AppError::Auth,
            "stale" => {
                let path = e
                    .chain()
                    .find_map(|c| c.downcast_ref::<vault_core::vault::StaleBase>())
                    .map(|s| s.path.clone())
                    .unwrap_or_default();
                AppError::Stale(path)
            }
            _ => AppError::Vault(format!("{e:#}")),
        }
    }
}

/// vault-client errors carry the same code vocabulary; map 1:1, stripping
/// the Display prefixes this enum re-adds itself (Stale/PathEscape/
/// InvalidInput embed their text in the variant's `#[error]` format).
impl From<vault_client::ClientError> for AppError {
    fn from(e: vault_client::ClientError) -> Self {
        let strip = |msg: &str, prefix: &str| msg.strip_prefix(prefix).unwrap_or(msg).to_string();
        match e.code.as_str() {
            "auth" => AppError::Auth,
            "stale" => AppError::Stale(strip(
                &e.message,
                "note changed on disk since it was loaded: ",
            )),
            "path-escape" => AppError::PathEscape(strip(&e.message, "path escapes vault: ")),
            "invalid-input" => AppError::InvalidInput(strip(&e.message, "invalid input: ")),
            "io" => AppError::Io(e.message),
            "internal" => AppError::Internal(e.message),
            _ => AppError::Vault(e.message),
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Io(e.to_string())
    }
}
