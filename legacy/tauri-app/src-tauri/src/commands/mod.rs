//! Tauri command surface — the ONLY place the UI crosses into Rust (FND-12).
//!
//! Layout:
//! - [`vault`] — vault lifecycle (probe/create/open) + synchronization
//! - [`notes`] — note CRUD, per-note git status, search, folders
//! - [`git`]   — git state + explicit user-triggered git actions
//! - [`fsx`]   — binary/file access (images, absolute paths)
//! - [`agent`] — coding-agent CLI integration (opencode/codex/Claude Code)
//! - [`ai`]   — inline AI: single-shot tool-disabled text via the same CLIs
//! - [`dto`]   — shared wire types (camelCase) + vault status assembly
//!
//! The full contract is documented in `docs/api.md`. Command names,
//! argument names (camelCase) and DTO shapes are UI-visible API: change them
//! in lockstep with `legacy/tauri-app/src/**` or not at all.

pub mod agent;
pub mod ai;
pub mod dto;
pub mod fsx;
pub mod git;
pub mod notes;
pub mod vault;

use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use vault_core::vault::Vault;

use crate::error::AppError;

/// Resolve a vault-relative path, rejecting anything that escapes the vault
/// root (REL-11). The path is normalized lexically first: `Path::starts_with`
/// alone accepts `vault/../elsewhere` because `..` is just a component, so a
/// naive join check would let `../` read or write outside the vault.
pub(crate) fn contained_path(root: &Path, rel: &str) -> Result<PathBuf, AppError> {
    let joined = root.join(rel);
    let mut normalized = PathBuf::new();
    for comp in joined.components() {
        match comp {
            Component::ParentDir => {
                // `pop` refuses to climb above a root/prefix; the normalized
                // path then no longer starts with the vault root and is
                // rejected below.
                normalized.pop();
            }
            Component::CurDir => {}
            other => normalized.push(other.as_os_str()),
        }
    }
    if !normalized.starts_with(root) {
        return Err(AppError::PathEscape(rel.to_string()));
    }
    Ok(normalized)
}

/// Validate a directory argument for a command that operates on one.
pub(crate) fn require_dir(dir: &str) -> Result<PathBuf, AppError> {
    let path = PathBuf::from(dir);
    if path.is_dir() {
        Ok(path)
    } else {
        Err(AppError::InvalidInput(format!("not a directory: {dir}")))
    }
}

/// Watch a running child process: kill it when `cancel` is set or `deadline`
/// passes, and exit by itself once the child is gone. Returns the stop flag;
/// set it once both output pipes are drained so the watcher exits promptly.
pub(crate) fn watch_child(
    child: Arc<Mutex<Option<Child>>>,
    cancel: Arc<AtomicBool>,
    deadline: Option<Instant>,
) -> Arc<AtomicBool> {
    let stop = Arc::new(AtomicBool::new(false));
    let stop2 = stop.clone();
    thread::spawn(move || {
        loop {
            if stop2.load(Ordering::SeqCst) {
                return;
            }
            if cancel.load(Ordering::SeqCst) || deadline.is_some_and(|d| Instant::now() >= d) {
                if let Some(c) = child.lock().unwrap().as_mut() {
                    let _ = c.kill();
                }
                return;
            }
            let exited = child
                .lock()
                .unwrap()
                .as_mut()
                .and_then(|c| c.try_wait().ok().flatten())
                .is_some();
            if exited {
                return;
            }
            thread::sleep(Duration::from_millis(25));
        }
    });
    stop
}

/// Kill (if still running) and reap the child, returning its exit status.
pub(crate) fn kill_and_wait(slot: &Mutex<Option<Child>>) -> Option<std::process::ExitStatus> {
    let mut guard = slot.lock().unwrap();
    let child = guard.as_mut()?;
    let _ = child.kill();
    child.wait().ok()
}

/// Open a vault, mapping engine failures onto structured [`AppError`]s.
pub(crate) fn open_vault(dir: &str) -> Result<Vault, AppError> {
    Vault::open(&PathBuf::from(dir)).map_err(Into::into)
}

/// Spawn a child process, retrying briefly on `ETXTBSY` ("Text file busy").
///
/// On overlayfs (CI containers, some setups' `/tmp`), exec'ing a file that
/// was *just* written can race the underlying copy-up and report ETXTBSY
/// even though the write handle is long closed — observed intermittently in
/// CI for the fake-CLI process tests. A short retry is the standard cure;
/// every other error surfaces unchanged. Giving up after ~2 s keeps a
/// genuinely busy binary from stalling the command.
pub(crate) fn spawn_with_busy_retry(cmd: &mut Command) -> std::io::Result<Child> {
    const DEADLINE: Duration = Duration::from_secs(2);
    const TICK: Duration = Duration::from_millis(20);
    let started = Instant::now();
    loop {
        match cmd.spawn() {
            Ok(child) => return Ok(child),
            Err(e) if is_text_file_busy(&e) && started.elapsed() < DEADLINE => {
                thread::sleep(TICK);
            }
            Err(e) => return Err(e),
        }
    }
}

/// `ETXTBSY` is Linux/Unix-only; `std::io::ErrorKind::TextFileBusy` is not
/// stable yet, so compare the raw errno.
fn is_text_file_busy(e: &std::io::Error) -> bool {
    #[cfg(unix)]
    {
        e.raw_os_error() == Some(26)
    }
    #[cfg(not(unix))]
    {
        let _ = e;
        false
    }
}

/// Run blocking engine work (git network I/O, FTS rebuilds, worktree scans)
/// on the async runtime's blocking pool.
///
/// Tauri executes non-async commands inline on the main thread — a slow
/// fetch/push there stalls the GTK event loop and freezes the whole window.
/// Every command that touches disk, git, or SQLite is therefore `async` and
/// hops through this helper; the UI stays responsive for the duration.
pub(crate) async fn blocking<T, F>(work: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, AppError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| AppError::Internal(format!("background worker: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::contained_path;
    use crate::error::AppError;
    use std::path::Path;

    fn root() -> &'static Path {
        Path::new("vault")
    }

    #[test]
    fn contained_path_accepts_paths_inside_the_vault() {
        assert_eq!(
            contained_path(root(), "note.md").unwrap(),
            root().join("note.md")
        );
        assert_eq!(
            contained_path(root(), "dir/sub/note.md").unwrap(),
            root().join("dir/sub/note.md")
        );
        // Normalization inside the vault is allowed.
        assert_eq!(
            contained_path(root(), "dir/../note.md").unwrap(),
            root().join("note.md")
        );
    }

    #[test]
    fn contained_path_rejects_every_escape_shape() {
        for rel in [
            "../secret.md",
            "dir/../../secret.md",
            "../../../etc/passwd",
            "/etc/passwd",
        ] {
            match contained_path(root(), rel) {
                Err(AppError::PathEscape(p)) => assert_eq!(p, rel),
                other => panic!("{rel:?} must be rejected, got {other:?}"),
            }
        }
    }
}
