//! FFI facade over `vault-core` for the native per-platform apps
//! (`platforms/android`, `platforms/ios`, `platforms/macos`, `platforms/windows`, `platforms/linux`;
//! see `docs/NATIVE_PLAN.md`).
//!
//! This crate is the single replacement for the Tauri command layer
//! (`legacy/tauri-app/src-tauri/src/commands/`): it mirrors the `docs/api.md` DTOs and
//! typed error codes with plain owned types — no `PathBuf`, no anyhow, no
//! async — so UniFFI can generate Kotlin/Swift bindings from it and a C ABI
//! can wrap it for Windows/Linux. Every function is synchronous and
//! blocking (disk/Git/SQLite work); native callers must invoke it off the
//! main thread, exactly like the old `commands::blocking` pool.
//!
//! Scope: vault create/open-check/clone, note list/read/write/delete,
//! search, and sync. The remaining `docs/api.md` surface (git
//! state/branches/remotes, history, images) lands incrementally.
//!
//! Known deltas from `docs/api.md` (documented, not accidental):
//! `Conflict.at` is `null` here (the journal timestamp is surfaced only by
//! the Tauri layer), and clone takes an explicit sandbox `root` +
//! `remoteUrl` instead of `url` + derived `name` — native shells own
//! their sandbox layout, so the engine does not derive paths from URLs.

pub mod cabi;
pub mod uniffi_api;

// Per-crate UniFFI scaffolding (defines this crate's UniFfiTag, which
// the Record derives below reference as crate::UniFfiTag).
uniffi::setup_scaffolding!();

/// `__chkstk_darwin` stub for iOS targets.
///
/// libgit2's C objects (built via cc/cmake for arm64) emit calls to the
/// stack-probe helper `__chkstk_darwin`, which macOS libSystem provides
/// but iOS libSystem does not — linking any iOS binary that includes
/// libgit2 then fails with undefined symbols. The probe only touches
/// guard pages for very large frames; vault-core's call depth is modest
/// and bounded, so a no-op stub is the standard workaround (the same one
/// Tauri/UniFFI iOS apps use for libgit2). iOS-only: macOS resolves the
/// symbol from libSystem and must not see a duplicate.
#[cfg(target_os = "ios")]
#[unsafe(no_mangle)]
pub extern "C" fn __chkstk_darwin() {}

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

impl FfiError {
    fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }
}

impl std::fmt::Display for FfiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for FfiError {}

pub type FfiResult<T> = Result<T, FfiError>;

/// Credentials for one sync/clone call. Used only for the duration of the
/// call, never persisted or logged (same rule as `docs/api.md`).
#[derive(Debug, Clone, serde::Deserialize, uniffi::Record)]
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

fn to_client_creds(credentials: Option<&Credentials>) -> Option<vault_client::Credentials> {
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
                    line: m.line as u32,
                    snippet: m.snippet,
                })
                .collect(),
        })
        .collect())
}

/// One idempotent sync cycle against the primary remote:
/// commit pending → fetch → merge → push.
pub fn vault_sync(root: &str, credentials: Option<&Credentials>) -> FfiResult<SyncResult> {
    Ok(ops::vault_sync(Path::new(root), to_client_creds(credentials).as_ref())?.into())
}

/// Clone-like initial pull into a freshly created vault (vault must
/// already exist with its remote configured — see [`vault_clone_url`]).
pub fn vault_clone(root: &str, credentials: Option<&Credentials>) -> FfiResult<SyncResult> {
    Ok(ops::clone_existing(Path::new(root), to_client_creds(credentials).as_ref())?.into())
}

/// Create a vault at `root` with `remote_url` as origin, then clone into
/// it — the FFI counterpart of `vault_clone(url, …)` in `docs/api.md`,
/// with the destination path explicit (sandbox layout is the shell's).
pub fn vault_clone_url(
    root: &str,
    remote_url: &str,
    credentials: Option<&Credentials>,
) -> FfiResult<SyncResult> {
    vault_core::Vault::validate_remote_url(remote_url)
        .map_err(|e| FfiError::from(vault_client::ClientError::from(e)))?;
    let creds = to_client_creds(credentials);
    Ok(ops::clone_into(Path::new(root), remote_url, creds.as_ref())?.into())
}
