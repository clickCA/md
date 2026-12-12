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

use std::fs;
use std::path::{Component, Path, PathBuf};

use vault_core::sync::SyncOutcome;
use vault_core::sync::sync_with;
use vault_core::{Vault, clone_with};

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

    fn vault(error: anyhow::Error) -> Self {
        // Single classification site: vault_core::error_code (shared with
        // the Tauri layer — see core/vault-core/src/error.rs). Message is
        // the full causal chain, matching the Tauri adapter.
        let code = vault_core::error::error_code(&error);
        Self::new(code, format!("{error:#}"))
    }

    fn io(error: std::io::Error) -> Self {
        Self::new("io", error.to_string())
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
#[derive(Debug, Clone, serde::Deserialize)]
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Conflict {
    pub path: String,
    pub conflict_copy: String,
    pub winner: String,
    /// Journal timestamp (`docs/api.md` `Conflict.at`); `None` on this
    /// surface until the journal read lands here (Tauri layer fills it).
    pub at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncResult {
    pub action: String,
    pub head: Option<String>,
    pub remote: Option<String>,
    pub conflicts: Vec<Conflict>,
}

impl From<SyncOutcome> for SyncResult {
    fn from(outcome: SyncOutcome) -> Self {
        Self {
            action: outcome.action,
            head: outcome.head,
            remote: outcome.remote,
            conflicts: outcome
                .conflicts
                .into_iter()
                .map(|c| Conflict {
                    path: c.path,
                    conflict_copy: c.conflict_copy,
                    winner: c.winner,
                    at: None,
                })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchMatch {
    pub line: u32,
    pub snippet: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchHit {
    pub path: String,
    pub matches: Vec<SearchMatch>,
}

/// Resolve a vault-relative path, rejecting anything that escapes the vault
/// root (REL-11). Lexical check: absolute paths and `..`/root/prefix
/// components are refused before any filesystem access.
fn resolve_inside(root: &Path, rel: &str) -> FfiResult<PathBuf> {
    let rel_path = Path::new(rel);
    for component in rel_path.components() {
        match component {
            Component::Normal(_) => {}
            Component::CurDir => {}
            _ => {
                return Err(FfiError::new(
                    "path-escape",
                    format!("path escapes the vault root: {rel}"),
                ));
            }
        }
    }
    Ok(root.join(rel_path))
}

fn open_vault(root: &str) -> FfiResult<Vault> {
    Vault::open(Path::new(root)).map_err(FfiError::vault)
}

/// Create (or open) a vault at `root`, optionally setting the `origin`
/// remote. Desktop apps pass a user-chosen folder; mobile apps pass a path
/// inside their sandbox — the engine does not care which.
pub fn vault_create(root: &str, remote_url: Option<&str>) -> FfiResult<String> {
    let vault = Vault::create(Path::new(root), remote_url).map_err(FfiError::vault)?;
    Ok(vault.root.to_string_lossy().into_owned())
}

/// True when `root` is an existing vault (a `.git` dir the engine can open).
pub fn vault_is_vault(root: &str) -> bool {
    open_vault(root).is_ok()
}

/// Vault-relative `.md` paths the app should show (`.quireignore` applied),
/// sorted — mirrors `note_list` in `docs/api.md`.
pub fn note_list(root: &str) -> FfiResult<Vec<String>> {
    let vault = open_vault(root)?;
    let mut paths: Vec<String> = vault
        .visible_files()
        .map_err(FfiError::vault)?
        .into_iter()
        .map(|(rel, _)| rel)
        .filter(|rel| rel.ends_with(".md"))
        .collect();
    paths.sort();
    Ok(paths)
}

/// Read a note's UTF-8 content.
pub fn note_read(root: &str, path: &str) -> FfiResult<String> {
    let vault = open_vault(root)?;
    let abs = resolve_inside(&vault.root, path)?;
    fs::read_to_string(&abs).map_err(FfiError::io)
}

/// Write a note atomically. With `base` (the content the caller last saw)
/// the write is refused with code `stale` when the note changed on disk
/// since (REL-7); without it, the write overwrites unconditionally.
pub fn note_write(root: &str, path: &str, content: &str, base: Option<&str>) -> FfiResult<()> {
    let vault = open_vault(root)?;
    resolve_inside(&vault.root, path)?;
    let result = match base {
        Some(base) => vault.write_note_checked(path, content, base),
        None => vault.write_note(path, content),
    };
    result.map_err(FfiError::vault)
}

/// Delete a note (and its parent folder if that empties it).
pub fn note_delete(root: &str, path: &str) -> FfiResult<()> {
    let vault = open_vault(root)?;
    resolve_inside(&vault.root, path)?;
    vault.delete_note(path).map_err(FfiError::vault)
}

/// FTS5-backed search over visible notes, most relevant first.
pub fn search_notes(root: &str, query: &str, limit: u32) -> FfiResult<Vec<SearchHit>> {
    let vault = open_vault(root)?;
    let hits = vault
        .search(query, limit.max(1) as usize)
        .map_err(FfiError::vault)?;
    Ok(hits
        .into_iter()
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
    let vault = open_vault(root)?;
    let creds = credentials.map(vault_core::git_backend::Credentials::from);
    sync_with(&vault, creds.as_ref())
        .map(SyncResult::from)
        .map_err(FfiError::vault)
}

/// Clone-like initial pull into a freshly created vault (vault must
/// already exist with its remote configured — see [`vault_clone_url`]).
pub fn vault_clone(root: &str, credentials: Option<&Credentials>) -> FfiResult<SyncResult> {
    let vault = open_vault(root)?;
    let creds = credentials.map(vault_core::git_backend::Credentials::from);
    clone_with(&vault, creds.as_ref())
        .map(SyncResult::from)
        .map_err(FfiError::vault)
}

/// Create a vault at `root` with `remote_url` as origin, then clone into
/// it — the FFI counterpart of `vault_clone(url, …)` in `docs/api.md`,
/// with the destination path explicit (sandbox layout is the shell's).
pub fn vault_clone_url(
    root: &str,
    remote_url: &str,
    credentials: Option<&Credentials>,
) -> FfiResult<SyncResult> {
    Vault::validate_remote_url(remote_url).map_err(FfiError::vault)?;
    let vault = Vault::create(Path::new(root), Some(remote_url)).map_err(FfiError::vault)?;
    let creds = credentials.map(vault_core::git_backend::Credentials::from);
    clone_with(&vault, creds.as_ref())
        .map(SyncResult::from)
        .map_err(FfiError::vault)
}
