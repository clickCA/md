//! `VaultSession` — the long-lived, stateful client handle (TDLib pattern).
//!
//! A session owns one vault root and serializes the *interactive* state
//! the old React hook used to carry: dirty tracking, debounced auto-sync
//! (5 s after writes, mirroring `useVault.ts` `AUTOSYNC_DELAY_MS`),
//! external-change detection (REL-5, poll-based watcher), and a typed
//! [`VaultEvent`] stream (queued for pull via [`VaultSession::poll_events`]
//! and/or pushed to a [`VaultEventListener`]).
//!
//! Handle policy (REL-9): the session holds ONE open `Vault` behind a
//! mutex for status/sync/git operations. Note reads/writes/search go
//! through the stateless `ops::*` functions (fresh vault handle per call,
//! exactly like the legacy commands), so editing and searching are never
//! blocked behind a running sync's fetch; the engine's own per-vault
//! mutation guard serializes sync cycles. Threading is the caller's:
//! session methods are safe to call from worker threads (`VaultSession`
//! is `Send + Sync`); shells dispatch work off their UI thread and drain
//! events via `poll_events` or a listener.

use std::collections::{BTreeMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vault_core::Vault;

use crate::dto::{ConflictDto, SearchHitDto, StatusDto, SyncDto};
use crate::{ClientError, ClientResult, Credentials};

/// Debounce between the last local write and an auto-sync tick
/// (mirrors the legacy UI's `AUTOSYNC_DELAY_MS`).
pub const AUTOSYNC_DELAY: Duration = Duration::from_secs(5);

/// Typed updates pushed to shells. Pull-based via `poll_events` and/or
/// push-based via `VaultEventListener` — callbacks from Rust into
/// foreign runtimes stay at this single trait boundary.
#[derive(Debug, Clone, uniffi::Enum)]
pub enum VaultEvent {
    StatusChanged(StatusDto),
    SyncPhase { phase: SyncPhase },
    SyncFinished(SyncDto),
    SyncFailed { code: String, message: String },
    ExternalChanges { paths: Vec<String> },
    ConflictsDetected(Vec<ConflictDto>),
    NoteStale { path: String },
}

/// Coarse sync phases. The engine journals finer states internally
/// (committing/fetching/merging/pushing in the sync journal); shells
/// needing detail read them from `StatusDto.last_run`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SyncPhase {
    Committing,
    Fetching,
    Merging,
    Pushing,
    Idle,
}

impl SyncPhase {
    pub fn as_str(&self) -> &'static str {
        match self {
            SyncPhase::Committing => "committing",
            SyncPhase::Fetching => "fetching",
            SyncPhase::Merging => "merging",
            SyncPhase::Pushing => "pushing",
            SyncPhase::Idle => "idle",
        }
    }
}

/// Push listener for session events (foreign runtimes implement this via
/// UniFFI callback interfaces in Phase C; Rust shells use it directly).
pub trait VaultEventListener: Send + Sync {
    fn on_event(&self, event: &VaultEvent);
}

/// Listener that queues events for pull-based draining (tests, simple shells).
#[derive(Default)]
pub struct QueueListener {
    queue: Mutex<VecDeque<VaultEvent>>,
}

impl QueueListener {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn drain(&self) -> Vec<VaultEvent> {
        self.queue.lock().unwrap().drain(..).collect()
    }
}

impl VaultEventListener for QueueListener {
    fn on_event(&self, event: &VaultEvent) {
        self.queue.lock().unwrap().push_back(event.clone());
    }
}

struct Inner {
    queue: VecDeque<VaultEvent>,
    dirty: bool,
    last_write: Option<Instant>,
    last_attempt: Option<Instant>,
    auto_sync: bool,
    snapshot: BTreeMap<String, (i64, u64)>,
}

#[derive(uniffi::Object)]
pub struct VaultSession {
    root: PathBuf,
    vault: Mutex<Vault>,
    inner: Mutex<Inner>,
    listener: Option<Arc<dyn VaultEventListener>>,
}

impl VaultSession {
    fn from_vault(
        root: PathBuf,
        vault: Vault,
        listener: Option<Arc<dyn VaultEventListener>>,
    ) -> Self {
        let session = Self {
            root,
            vault: Mutex::new(vault),
            inner: Mutex::new(Inner {
                queue: VecDeque::new(),
                dirty: false,
                last_write: None,
                last_attempt: None,
                auto_sync: true,
                snapshot: BTreeMap::new(),
            }),
            listener,
        };
        session.refresh_snapshot();
        session
    }

    /// Open an existing vault as a long-lived session.
    pub fn open_path(root: &Path) -> ClientResult<Self> {
        Self::open_path_with_listener(root, None)
    }

    pub fn open_path_with_listener(
        root: &Path,
        listener: Option<Arc<dyn VaultEventListener>>,
    ) -> ClientResult<Self> {
        let vault = Vault::open(root).map_err(ClientError::from)?;
        Ok(Self::from_vault(root.to_path_buf(), vault, listener))
    }

    /// Create a new vault (or open-or-set-remote like `vault_make`).
    pub fn create_path(
        root: &Path,
        remote_url: Option<&str>,
        listener: Option<Arc<dyn VaultEventListener>>,
    ) -> ClientResult<Self> {
        crate::ops::vault_make(root, remote_url)?;
        Self::open_path_with_listener(root, listener)
    }

    pub fn root_path(&self) -> &Path {
        &self.root
    }

    pub fn set_auto_sync(&self, on: bool) {
        self.inner.lock().unwrap().auto_sync = on;
    }

    fn emit(&self, event: VaultEvent) {
        self.inner.lock().unwrap().queue.push_back(event.clone());
        if let Some(listener) = &self.listener {
            listener.on_event(&event);
        }
    }

    fn mark_dirty(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.dirty = true;
        inner.last_write = Some(Instant::now());
    }

    /// Snapshot visible `.md` files (path → (mtime_ns, size)) for the
    /// poll watcher. Uses a fresh handle (never blocks behind sync).
    fn scan_snapshot(&self) -> BTreeMap<String, (i64, u64)> {
        let mut map = BTreeMap::new();
        if let Ok(vault) = Vault::open(&self.root)
            && let Ok(files) = vault.visible_files()
        {
            for (rel, path) in files {
                if !rel.ends_with(".md") {
                    continue;
                }
                if let Ok(meta) = std::fs::metadata(&path) {
                    let mtime = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_nanos() as i64)
                        .unwrap_or(0);
                    map.insert(rel, (mtime, meta.len()));
                }
            }
        }
        map
    }

    fn refresh_snapshot(&self) {
        let snap = self.scan_snapshot();
        self.inner.lock().unwrap().snapshot = snap;
    }

    /// Drain queued events, then scan for external changes (REL-5):
    /// files created/edited/deleted outside the session since the last
    /// scan surface as one `ExternalChanges` event and mark the vault
    /// dirty (so the next `tick` auto-syncs them, like local writes).
    fn poll_events_inner(&self) -> Vec<VaultEvent> {
        let current = self.scan_snapshot();
        {
            let mut inner = self.inner.lock().unwrap();
            let mut changed: Vec<String> = Vec::new();
            for (path, sig) in &current {
                if inner.snapshot.get(path) != Some(sig) {
                    changed.push(path.clone());
                }
            }
            for path in inner.snapshot.keys() {
                if !current.contains_key(path) {
                    changed.push(path.clone());
                }
            }
            inner.snapshot = current;
            if !changed.is_empty() {
                inner.dirty = true;
                inner.last_write = Some(Instant::now());
                let event = VaultEvent::ExternalChanges { paths: changed };
                inner.queue.push_back(event.clone());
                drop(inner);
                if let Some(listener) = &self.listener {
                    listener.on_event(&event);
                }
            }
        }
        // Queued events were already pushed to the listener at emit time;
        // draining here must not deliver them twice.
        self.inner.lock().unwrap().queue.drain(..).collect()
    }

    /// Auto-sync scheduler step (call from a timer): runs one sync cycle
    /// when writes are dirty and the debounce window has elapsed since
    /// the last write AND the last attempt (failed attempts back off by
    /// the same window instead of spinning). Returns the outcome.
    pub fn tick(&self) -> Option<ClientResult<SyncDto>> {
        let due = {
            let inner = self.inner.lock().unwrap();
            inner.auto_sync
                && inner.dirty
                && inner
                    .last_write
                    .is_some_and(|t| t.elapsed() >= AUTOSYNC_DELAY)
                && inner
                    .last_attempt
                    .is_none_or(|t| t.elapsed() >= AUTOSYNC_DELAY)
        };
        if !due {
            return None;
        }
        Some(self.sync_inner(None))
    }

    pub fn status_inner(&self) -> ClientResult<StatusDto> {
        let vault = self.vault.lock().unwrap();
        crate::dto::status_dto(&vault)
    }

    pub fn note_list_inner(&self) -> ClientResult<Vec<String>> {
        crate::ops::note_list(&self.root)
    }

    pub fn note_read_inner(&self, path: &str) -> ClientResult<String> {
        crate::ops::note_read(&self.root, path)
    }

    /// Guarded write. A `stale` refusal also emits `NoteStale` so shells
    /// can surface reconciliation without string-matching errors.
    pub fn note_write_inner(
        &self,
        path: &str,
        content: &str,
        base: Option<&str>,
    ) -> ClientResult<()> {
        match crate::ops::note_write(&self.root, path, content, base) {
            Ok(()) => {
                self.mark_dirty();
                Ok(())
            }
            Err(e) if e.code == "stale" => {
                self.emit(VaultEvent::NoteStale {
                    path: path.to_string(),
                });
                Err(e)
            }
            Err(e) => Err(e),
        }
    }

    pub fn note_delete_inner(&self, path: &str) -> ClientResult<()> {
        crate::ops::note_delete(&self.root, path)?;
        self.mark_dirty();
        Ok(())
    }

    pub fn note_move_inner(&self, from: &str, to: &str) -> ClientResult<()> {
        crate::ops::note_move(&self.root, from, to)?;
        self.mark_dirty();
        Ok(())
    }

    pub fn search_inner(&self, query: &str) -> ClientResult<Vec<SearchHitDto>> {
        crate::ops::search_notes(&self.root, query)
    }

    /// One sync cycle on the held vault handle. Emits Fetching →
    /// SyncFinished (+ ConflictsDetected when applicable) or SyncFailed.
    /// Concurrent calls serialize in the engine (REL-9); note editing
    /// via the stateless ops is never blocked by this call.
    pub fn sync_inner(&self, credentials: Option<&Credentials>) -> ClientResult<SyncDto> {
        {
            let mut inner = self.inner.lock().unwrap();
            inner.last_attempt = Some(Instant::now());
        }
        self.emit(VaultEvent::SyncPhase {
            phase: SyncPhase::Fetching,
        });
        let creds = credentials.map(vault_core::git_backend::Credentials::from);
        let result = {
            let vault = self.vault.lock().unwrap();
            vault_core::sync::sync_with(&vault, creds.as_ref())
                .map(crate::dto::sync_dto)
                .map_err(ClientError::from)
        };
        match result {
            Ok(dto) => {
                let conflicts = dto.conflicts.clone();
                {
                    let mut inner = self.inner.lock().unwrap();
                    inner.dirty = false;
                }
                self.emit(VaultEvent::SyncPhase {
                    phase: SyncPhase::Idle,
                });
                if !conflicts.is_empty() {
                    self.emit(VaultEvent::ConflictsDetected(conflicts));
                }
                self.emit(VaultEvent::SyncFinished(dto.clone()));
                self.refresh_snapshot();
                Ok(dto)
            }
            Err(e) => {
                self.emit(VaultEvent::SyncPhase {
                    phase: SyncPhase::Idle,
                });
                self.emit(VaultEvent::SyncFailed {
                    code: e.code.clone(),
                    message: e.message.clone(),
                });
                Err(e)
            }
        }
    }

    /// Close the session (drops the held vault handle). REL-12: reopening
    /// the same root afterwards is a fresh session over intact state.
    pub fn close(self) {}
}

/// UniFFI-foreign surface: String/Record/Enum signatures only. Internal
/// helpers above stay Rust-only; event delivery to foreign shells is
/// pull-based via `poll_events` (no callbacks across the boundary).
#[uniffi::export]
impl VaultSession {
    #[uniffi::constructor]
    pub fn open(root: String) -> Result<Arc<Self>, crate::VaultClientError> {
        Self::open_path(Path::new(&root))
            .map(Arc::new)
            .map_err(crate::VaultClientError::from)
    }

    #[uniffi::constructor]
    pub fn create(
        root: String,
        remote_url: Option<String>,
    ) -> Result<Arc<Self>, crate::VaultClientError> {
        Self::create_path(Path::new(&root), remote_url.as_deref(), None)
            .map(Arc::new)
            .map_err(crate::VaultClientError::from)
    }

    pub fn root(&self) -> String {
        self.root.to_string_lossy().into_owned()
    }

    pub fn status(&self) -> Result<StatusDto, crate::VaultClientError> {
        self.status_inner().map_err(crate::VaultClientError::from)
    }

    pub fn note_list(&self) -> Result<Vec<String>, crate::VaultClientError> {
        self.note_list_inner()
            .map_err(crate::VaultClientError::from)
    }

    pub fn note_read(&self, path: String) -> Result<String, crate::VaultClientError> {
        self.note_read_inner(&path)
            .map_err(crate::VaultClientError::from)
    }

    pub fn note_write(
        &self,
        path: String,
        content: String,
        base: Option<String>,
    ) -> Result<(), crate::VaultClientError> {
        self.note_write_inner(&path, &content, base.as_deref())
            .map_err(crate::VaultClientError::from)
    }

    pub fn note_delete(&self, path: String) -> Result<(), crate::VaultClientError> {
        self.note_delete_inner(&path)
            .map_err(crate::VaultClientError::from)
    }

    pub fn note_move(&self, from: String, to: String) -> Result<(), crate::VaultClientError> {
        self.note_move_inner(&from, &to)
            .map_err(crate::VaultClientError::from)
    }

    pub fn search(&self, query: String) -> Result<Vec<SearchHitDto>, crate::VaultClientError> {
        self.search_inner(&query)
            .map_err(crate::VaultClientError::from)
    }

    pub fn sync(
        &self,
        credentials: Option<crate::Credentials>,
    ) -> Result<SyncDto, crate::VaultClientError> {
        self.sync_inner(credentials.as_ref())
            .map_err(crate::VaultClientError::from)
    }

    pub fn poll_events(&self) -> Vec<VaultEvent> {
        self.poll_events_inner()
    }
}
