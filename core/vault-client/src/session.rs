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

use crate::dto::{
    CommitDto, ConflictDto, HistoryEntryDto, RevisionDto, SearchHitDto, StatusDto, SyncDto,
};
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
    /// Monotonic write counter: sync clears `dirty` only if no write
    /// landed during the cycle (BUG-04).
    write_seq: u64,
    jobs: BTreeMap<u64, JobRecord>,
    next_job: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum JobState {
    Queued,
    Running,
    Finished,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct SyncJobStatus {
    pub id: u64,
    pub state: JobState,
    /// Coarse phase label (see SyncPhase); `queued`/`cancelled` while pending.
    pub phase: String,
    pub result: Option<crate::dto::SyncDto>,
    pub error_code: String,
    pub error_message: String,
}

#[derive(Debug, Clone)]
struct JobRecord {
    state: JobState,
    cancel_requested: bool,
    result: Option<crate::dto::SyncDto>,
    error: Option<crate::ClientError>,
}

struct JobRequest {
    id: u64,
    credentials: Option<crate::Credentials>,
}

fn run_job(core: &SessionCore, id: u64, credentials: Option<crate::Credentials>) {
    {
        let mut inner = core.inner.lock().unwrap();
        match inner.jobs.get_mut(&id) {
            Some(rec) if rec.state == JobState::Queued && !rec.cancel_requested => {
                rec.state = JobState::Running;
            }
            _ => return,
        }
    }
    let outcome = core.sync_inner(credentials.as_ref());
    let mut inner = core.inner.lock().unwrap();
    if let Some(rec) = inner.jobs.get_mut(&id) {
        if rec.cancel_requested {
            rec.state = JobState::Cancelled;
            rec.result = None;
            rec.error = None;
        } else {
            match outcome {
                Ok(dto) => {
                    rec.state = JobState::Finished;
                    rec.result = Some(dto);
                }
                Err(e) => {
                    rec.state = JobState::Failed;
                    rec.error = Some(e);
                }
            }
        }
    }
}

pub fn stat_sig(path: &Path) -> Option<(i64, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as i64)
        .unwrap_or(0);
    Some((mtime, meta.len()))
}

pub struct SessionCore {
    root: PathBuf,
    vault: Mutex<Vault>,
    inner: Mutex<Inner>,
    listener: Option<Arc<dyn VaultEventListener>>,
}

impl SessionCore {
    fn from_vault(
        root: PathBuf,
        vault: Vault,
        listener: Option<Arc<dyn VaultEventListener>>,
    ) -> Arc<Self> {
        let core = Arc::new(Self {
            root,
            vault: Mutex::new(vault),
            inner: Mutex::new(Inner {
                queue: VecDeque::new(),
                dirty: false,
                last_write: None,
                last_attempt: None,
                auto_sync: true,
                snapshot: BTreeMap::new(),
                write_seq: 0,
                jobs: BTreeMap::new(),
                next_job: 1,
            }),
            listener,
        });
        core.refresh_snapshot();
        core
    }

    /// Poll a job started with `sync_start` (via VaultSession).
    pub fn poll_job(&self, id: u64) -> Option<SyncJobStatus> {
        let inner = self.inner.lock().unwrap();
        let rec = inner.jobs.get(&id)?;
        let (state, phase) = match rec.state {
            JobState::Queued => (JobState::Queued, "queued".to_string()),
            JobState::Running => (JobState::Running, "fetching".to_string()),
            JobState::Finished => (JobState::Finished, "idle".to_string()),
            JobState::Failed => (JobState::Failed, "failed".to_string()),
            JobState::Cancelled => (JobState::Cancelled, "cancelled".to_string()),
        };
        Some(SyncJobStatus {
            id,
            state,
            phase,
            result: rec.result.clone(),
            error_code: rec
                .error
                .as_ref()
                .map(|e| e.code.clone())
                .unwrap_or_default(),
            error_message: rec
                .error
                .as_ref()
                .map(|e| e.message.clone())
                .unwrap_or_default(),
        })
    }

    /// Cancel a queued job (returns true) or request cancellation of a
    /// running one (returns false — an in-flight engine cycle cannot be
    /// interrupted safely; its result is discarded when it lands and the
    /// job ends Cancelled). Unknown/finished ids return false.
    pub fn cancel_job(&self, id: u64) -> bool {
        let mut inner = self.inner.lock().unwrap();
        match inner.jobs.get_mut(&id) {
            Some(rec) if rec.state == JobState::Queued => {
                rec.state = JobState::Cancelled;
                true
            }
            Some(rec) if rec.state == JobState::Running => {
                rec.cancel_requested = true;
                false
            }
            _ => false,
        }
    }
}

/// Foreign-facing session handle: owns the shared core plus the sync-job
/// worker thread. Pull-based job API (start/poll/cancel) — no callbacks
/// cross the FFI boundary into foreign runtimes.
#[derive(uniffi::Object)]
pub struct VaultSession {
    core: Arc<SessionCore>,
    job_tx: Mutex<Option<std::sync::mpsc::Sender<JobRequest>>>,
    worker: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl std::ops::Deref for VaultSession {
    type Target = SessionCore;
    fn deref(&self) -> &SessionCore {
        &self.core
    }
}

impl VaultSession {
    fn new(core: Arc<SessionCore>) -> Self {
        let (job_tx, job_rx) = std::sync::mpsc::channel::<JobRequest>();
        let worker_core = Arc::clone(&core);
        let handle = std::thread::spawn(move || {
            while let Ok(req) = job_rx.recv() {
                run_job(&worker_core, req.id, req.credentials);
            }
        });
        Self {
            core,
            job_tx: Mutex::new(Some(job_tx)),
            worker: Mutex::new(Some(handle)),
        }
    }

    /// Open an existing vault as a long-lived session.
    pub fn open_path(root: &Path) -> ClientResult<VaultSession> {
        Self::open_path_with_listener(root, None)
    }

    pub fn open_path_with_listener(
        root: &Path,
        listener: Option<Arc<dyn VaultEventListener>>,
    ) -> ClientResult<VaultSession> {
        let vault = Vault::open(root).map_err(ClientError::from)?;
        let core = SessionCore::from_vault(root.to_path_buf(), vault, listener);
        Ok(VaultSession::new(core))
    }

    /// Create a new vault (or open-or-set-remote like `vault_make`).
    pub fn create_path(
        root: &Path,
        remote_url: Option<&str>,
        listener: Option<Arc<dyn VaultEventListener>>,
    ) -> ClientResult<VaultSession> {
        crate::ops::vault_make(root, remote_url)?;
        Self::open_path_with_listener(root, listener)
    }

    /// Close the session: stop the job worker and drop the core.
    /// REL-12: reopening the same root afterwards is a fresh session.
    pub fn close(self) {
        if let Some(tx) = self.job_tx.lock().unwrap().take() {
            drop(tx);
        }
        if let Some(handle) = self.worker.lock().unwrap().take() {
            let _ = handle.join();
        }
    }
}

impl SessionCore {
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
        inner.write_seq += 1;
        inner.last_write = Some(Instant::now());
    }

    /// Re-stat one path into the watcher snapshot after the session's
    /// own write, so poll_events never reports it as external (BUG-14).
    fn refresh_snapshot_entry(&self, rel: &str) {
        let sig = stat_sig(&self.root.join(rel));
        let mut inner = self.inner.lock().unwrap();
        match sig {
            Some(sig) => {
                inner.snapshot.insert(rel.to_string(), sig);
            }
            None => {
                inner.snapshot.remove(rel);
            }
        }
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
                if let Some(sig) = stat_sig(&path) {
                    map.insert(rel, sig);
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
                self.refresh_snapshot_entry(path);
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
        self.refresh_snapshot_entry(path);
        Ok(())
    }

    pub fn note_move_inner(&self, from: &str, to: &str) -> ClientResult<()> {
        crate::ops::note_move(&self.root, from, to)?;
        self.mark_dirty();
        self.refresh_snapshot_entry(from);
        self.refresh_snapshot_entry(to);
        Ok(())
    }

    pub fn search_inner(&self, query: &str) -> ClientResult<Vec<SearchHitDto>> {
        crate::ops::search_notes(&self.root, query)
    }

    pub fn note_history_inner(
        &self,
        path: &str,
        limit: Option<u32>,
    ) -> ClientResult<Vec<HistoryEntryDto>> {
        crate::ops::note_history(&self.root, path, limit)
    }

    pub fn vault_history_inner(&self, limit: Option<u32>) -> ClientResult<Vec<CommitDto>> {
        crate::ops::vault_history(&self.root, limit)
    }

    pub fn note_revision_inner(
        &self,
        path: &str,
        oid: &str,
        change: &str,
    ) -> ClientResult<RevisionDto> {
        crate::ops::note_revision(&self.root, path, oid, change)
    }

    /// Restore one revision through the normal write path; the restore
    /// is a new pending change, so the session goes dirty and the
    /// watcher snapshot tracks the restored file (no false external).
    pub fn note_restore_inner(&self, path: &str, oid: &str, change: &str) -> ClientResult<()> {
        crate::ops::note_restore(&self.root, path, oid, change)?;
        self.mark_dirty();
        self.refresh_snapshot_entry(path);
        Ok(())
    }

    /// Snapshot restore; the `ops` clean-tree guard refuses with
    /// `stale` while unsaved edits are pending. A successful restore
    /// writes many files: mark dirty so the next tick syncs them and
    /// rescan the watcher snapshot so they are not seen as external.
    pub fn vault_restore_inner(&self, oid: &str) -> ClientResult<()> {
        crate::ops::vault_restore(&self.root, oid)?;
        self.mark_dirty();
        self.refresh_snapshot();
        Ok(())
    }

    /// One sync cycle on the held vault handle. Emits Fetching →
    /// SyncFinished (+ ConflictsDetected when applicable) or SyncFailed.
    /// Concurrent calls serialize in the engine (REL-9); note editing
    /// via the stateless ops is never blocked by this call.
    pub fn sync_inner(&self, credentials: Option<&Credentials>) -> ClientResult<SyncDto> {
        let seq_at_start = {
            let mut inner = self.inner.lock().unwrap();
            inner.last_attempt = Some(Instant::now());
            inner.write_seq
        };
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
                    // Only clear dirty if no write landed during the cycle;
                    // a mid-sync edit must leave the session dirty so the
                    // next tick syncs it (BUG-04).
                    if inner.write_seq == seq_at_start {
                        inner.dirty = false;
                    }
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

    /// Start an asynchronous sync cycle on the session worker thread.
    /// Returns the job id; observe progress with `poll_job` and events
    /// via `poll_events`. Concurrent starts queue behind the worker.
    pub fn sync_start(&self, credentials: Option<crate::Credentials>) -> u64 {
        let id = {
            let mut inner = self.core.inner.lock().unwrap();
            let id = inner.next_job;
            inner.next_job += 1;
            inner.jobs.insert(
                id,
                JobRecord {
                    state: JobState::Queued,
                    cancel_requested: false,
                    result: None,
                    error: None,
                },
            );
            id
        };
        let tx = self.job_tx.lock().unwrap().clone();
        match tx {
            Some(tx) => {
                if tx.send(JobRequest { id, credentials }).is_err() {
                    let mut inner = self.core.inner.lock().unwrap();
                    if let Some(rec) = inner.jobs.get_mut(&id) {
                        rec.state = JobState::Failed;
                        rec.error = Some(crate::ClientError::internal("sync worker stopped"));
                    }
                }
            }
            None => {
                let mut inner = self.core.inner.lock().unwrap();
                if let Some(rec) = inner.jobs.get_mut(&id) {
                    rec.state = JobState::Failed;
                    rec.error = Some(crate::ClientError::internal("session closed"));
                }
            }
        }
        id
    }

    pub fn poll_job(&self, id: u64) -> Option<SyncJobStatus> {
        self.core.poll_job(id)
    }

    pub fn cancel_job(&self, id: u64) -> bool {
        self.core.cancel_job(id)
    }
}
