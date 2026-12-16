//! FFI facade over `vault-core` for the mobile Android app
//! (`apps/mobile`; see `docs/adr/2026-12-15-expo-mobile-tauri-desktop.md`).
//! Desktop talks to `vault-client` directly through Tauri commands.
//!
//! This crate mirrors the `docs/api.md` DTOs and typed error codes with
//! plain owned types — no `PathBuf`, no anyhow, no async — so UniFFI can
//! generate Kotlin bindings from it. Every function is synchronous and
//! blocking (disk/Git/SQLite work); native callers must invoke it off the
//! main thread, exactly like the Tauri `commands::blocking` pool.
//!
//! Scope: vault create/open-check/clone, note list/read/write/delete,
//! search, and sync. The remaining `docs/api.md` surface (git
//! state/branches/remotes, history, images) lands incrementally.
//!
//! Known deltas from `docs/api.md` (documented, not accidental):
//! `Conflict.at` is `null` here (the journal timestamp is surfaced only by
//! the desktop layer), and clone takes an explicit sandbox `root` +
//! `remoteUrl` instead of `url` + derived `name` — the Android shell owns
//! its sandbox layout, so the engine does not derive paths from URLs.
//! (The JSON dispatcher in [`dispatch`] serializes the `vault-client`
//! DTOs directly, so its `conflicts[].at` is the DTO's string value.)
//!
//! [`dispatch`] is the JSON-shaped counterpart of the typed surface
//! below: `vault_invoke(command, args_json)` plus `JsonVaultSession`,
//! routing to `vault_client::ops` / `VaultSession` only.

pub mod dispatch;
pub mod uniffi_api;

// Per-crate UniFFI scaffolding (defines this crate's UniFfiTag, which
// the Record derives below reference as crate::UniFfiTag).
uniffi::setup_scaffolding!();

use std::path::Path;

use vault_client::dto::SyncDto;
use vault_client::ops;

/// Engine version reported to native shells (workspace version, e.g. `0.1.0`).
pub fn ffi_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Typed error crossing the FFI boundary. `code` uses the `docs/api.md`
/// vocabulary: `auth | vault | path-escape | invalid-input | io | internal |
/// stale`. Native UIs branch on `code`, display `message`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FfiError {
    pub code: String,
    pub message: String,
}

impl std::fmt::Display for FfiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for FfiError {}

pub type FfiResult<T> = Result<T, FfiError>;

/// Foreign-boundary error: one variant per `docs/api.md` code so
/// Kotlin/Swift callers match exhaustively instead of string-matching.
/// This type lives here (not in `vault-client`, which is binding-free)
/// because this crate is the sole owner of the foreign surface; the
/// plain Rust error inside `vault-client` stays `ClientError`.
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

impl From<anyhow::Error> for VaultClientError {
    fn from(e: anyhow::Error) -> Self {
        vault_client::ClientError::from(e).into()
    }
}

/// VaultCredentials for one sync/clone call. Used only for the duration of the
/// call, never persisted or logged (same rule as `docs/api.md`).
#[derive(Debug, Clone, serde::Deserialize, uniffi::Record)]
pub struct VaultCredentials {
    pub username: String,
    pub password: String,
}

impl From<&VaultCredentials> for vault_core::git_backend::Credentials {
    fn from(creds: &VaultCredentials) -> Self {
        Self {
            username: creds.username.clone(),
            password: creds.password.clone(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Conflict {
    pub path: String,
    pub conflict_copy: String,
    pub winner: String,
    /// Journal timestamp (`docs/api.md` `Conflict.at`); `None` on this
    /// surface until the journal read lands here (Tauri layer fills it).
    pub at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SyncResult {
    pub action: String,
    pub head: Option<String>,
    pub remote: Option<String>,
    pub conflicts: Vec<Conflict>,
}

impl From<SyncDto> for SyncResult {
    fn from(dto: SyncDto) -> Self {
        Self {
            action: dto.action,
            head: dto.head,
            remote: dto.remote,
            conflicts: dto
                .conflicts
                .into_iter()
                .map(|c| Conflict {
                    path: c.path,
                    conflict_copy: c.conflict_copy,
                    winner: c.winner,
                    at: if c.at.is_empty() { None } else { Some(c.at) },
                })
                .collect(),
        }
    }
}

impl From<vault_client::ClientError> for FfiError {
    fn from(e: vault_client::ClientError) -> Self {
        Self {
            code: e.code,
            message: e.message,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SearchMatch {
    pub line: u32,
    pub snippet: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SearchHit {
    pub path: String,
    pub matches: Vec<SearchMatch>,
}

// Every operation delegates to vault-client (Phase A consolidation):
// containment, assembly, and classification live in core/, this crate is
// only marshalling. No Vault::open, no fs access, no logic here.

pub(crate) fn to_client_creds(
    credentials: Option<&VaultCredentials>,
) -> Option<vault_client::Credentials> {
    credentials.map(|c| vault_client::Credentials {
        username: c.username.clone(),
        password: c.password.clone(),
    })
}

/// Create (or open) a vault at `root`, optionally setting the `origin`
/// remote. Desktop apps pass a user-chosen folder; mobile apps pass a path
/// inside their sandbox — the engine does not care which.
pub fn vault_create(root: &str, remote_url: Option<&str>) -> FfiResult<String> {
    Ok(ops::vault_create_root(Path::new(root), remote_url)?)
}

/// True when `root` is an existing vault (a `.git` dir the engine can open).
pub fn vault_is_vault(root: &str) -> bool {
    ops::vault_probe(Path::new(root)).is_vault
}

/// Vault-relative `.md` paths the app should show (`.quireignore` applied),
/// sorted — mirrors `note_list` in `docs/api.md`.
pub fn note_list(root: &str) -> FfiResult<Vec<String>> {
    Ok(ops::note_list(Path::new(root))?)
}

/// Read a note's UTF-8 content (containment enforced in vault-core).
pub fn note_read(root: &str, path: &str) -> FfiResult<String> {
    Ok(ops::note_read(Path::new(root), path)?)
}

/// Write a note atomically. With `base` the write is refused with code
/// `stale` when the note changed on disk since (REL-7).
pub fn note_write(root: &str, path: &str, content: &str, base: Option<&str>) -> FfiResult<()> {
    ops::note_write(Path::new(root), path, content, base)?;
    Ok(())
}

/// Delete a note (and its parent folder if that empties it).
pub fn note_delete(root: &str, path: &str) -> FfiResult<()> {
    ops::note_delete(Path::new(root), path)?;
    Ok(())
}

/// FTS5-backed search over visible notes, most relevant first.
pub fn search_notes(root: &str, query: &str, limit: u32) -> FfiResult<Vec<SearchHit>> {
    let hits = ops::search_notes(Path::new(root), query)?;
    Ok(hits
        .into_iter()
        .take(limit.max(1) as usize)
        .map(|hit| SearchHit {
            path: hit.path,
            matches: hit
                .matches
                .into_iter()
                .map(|m| SearchMatch {
                    line: m.line,
                    snippet: m.snippet,
                })
                .collect(),
        })
        .collect())
}

/// One idempotent sync cycle against the primary remote:
/// commit pending → fetch → merge → push.
pub fn vault_sync(root: &str, credentials: Option<&VaultCredentials>) -> FfiResult<SyncResult> {
    Ok(ops::vault_sync(Path::new(root), to_client_creds(credentials).as_ref())?.into())
}

/// Clone-like initial pull into a freshly created vault (vault must
/// already exist with its remote configured — see [`vault_clone_url`]).
pub fn vault_clone(root: &str, credentials: Option<&VaultCredentials>) -> FfiResult<SyncResult> {
    Ok(ops::clone_existing(Path::new(root), to_client_creds(credentials).as_ref())?.into())
}

/// Create a vault at `root` with `remote_url` as origin, then clone into
/// it — the FFI counterpart of `vault_clone(url, …)` in `docs/api.md`,
/// with the destination path explicit (sandbox layout is the shell's).
pub fn vault_clone_url(
    root: &str,
    remote_url: &str,
    credentials: Option<&VaultCredentials>,
) -> FfiResult<SyncResult> {
    vault_core::Vault::validate_remote_url(remote_url)
        .map_err(|e| FfiError::from(vault_client::ClientError::from(e)))?;
    let creds = to_client_creds(credentials);
    Ok(ops::clone_into(Path::new(root), remote_url, creds.as_ref())?.into())
}
