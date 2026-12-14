//! Canonical wire DTOs (`docs/api.md` field-for-field, camelCase).
//! These shapes were transcribed once from the legacy Tauri `dto.rs`;
//! every shell (Tauri, FFI, Linux) serializes these exact types.

use serde::Serialize;
use vault_core::git_backend::GitBackend;
use vault_core::vault::Vault;

use crate::{ClientResult, open_vault};

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct ConflictDto {
    pub path: String,
    pub conflict_copy: String,
    pub winner: String,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct JournalDto {
    pub id: i64,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub outcome: Option<String>,
    pub events: Vec<JournalEvent>,
}

/// One journal state transition. Serializes as a JSON `[state, at]` tuple
/// (the `docs/api.md` wire shape) while remaining a UniFFI Record — UniFFI
/// has no tuple types.
#[derive(Debug, Clone, uniffi::Record)]
pub struct JournalEvent {
    pub state: String,
    pub at: String,
}

impl Serialize for JournalEvent {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeTuple;
        let mut tuple = serializer.serialize_tuple(2)?;
        tuple.serialize_element(&self.state)?;
        tuple.serialize_element(&self.at)?;
        tuple.end()
    }
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct StatusDto {
    pub root: String,
    pub head: Option<String>,
    pub remote_main: Option<String>,
    pub pending: bool,
    /// Selective sync toggle: excluded paths stay out of commits/pushes.
    pub sync_excluded: bool,
    pub conflicts: Vec<ConflictDto>,
    pub last_run: Option<JournalDto>,
}

pub fn conflict_dto(c: &vault_core::sync::ConflictRecord, at: String) -> ConflictDto {
    ConflictDto {
        path: c.path.clone(),
        conflict_copy: c.conflict_copy.clone(),
        winner: c.winner.clone(),
        at,
    }
}

/// Assemble full vault status: head vs filesystem, conflicts, last journal run.
pub fn status_dto(vault: &Vault) -> ClientResult<StatusDto> {
    let head = vault.git.head_oid()?;
    let branch = vault.git.current_branch()?;
    let remote_main = vault.git.remote_branch_oid(&branch)?;
    // Pending in the sync view: excluded-path edits never surface.
    let fs_blobs = vault_core::merge::flatten_blobs(&vault.sync_tree()?);
    let head_blobs =
        vault_core::merge::flatten_blobs(&vault.filter_sync_tree(vault.git.head_tree()?)?);
    let conflicts = vault
        .db
        .conflicts()?
        .into_iter()
        // Resolved conflicts disappear: once the copy file is deleted
        // (keep-winner) or restored over, the row is history, not status.
        .filter(|c| {
            vault
                .resolve_inside(&c.conflict_copy)
                .map(|p| p.exists())
                .unwrap_or(false)
        })
        .map(|c| ConflictDto {
            path: c.path,
            conflict_copy: c.conflict_copy,
            winner: c.winner,
            at: c.at,
        })
        .collect();
    let last_run = vault.db.last_run()?.map(|run| {
        let events = vault
            .db
            .events_of(run.id)
            .unwrap_or_default()
            .into_iter()
            .map(|(state, at)| JournalEvent { state, at })
            .collect();
        JournalDto {
            id: run.id,
            started_at: run.started_at,
            finished_at: run.finished_at,
            outcome: run.outcome,
            events,
        }
    });
    Ok(StatusDto {
        root: vault.root.display().to_string(),
        head,
        remote_main,
        pending: fs_blobs != head_blobs,
        sync_excluded: vault.sync_excluded_files(),
        conflicts,
        last_run,
    })
}

/// Status of the vault at `dir` (opens it first).
pub fn vault_status(dir: &std::path::Path) -> ClientResult<StatusDto> {
    status_dto(&open_vault(dir)?)
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct ProbeDto {
    pub exists: bool,
    pub is_vault: bool,
    pub remote_url: Option<String>,
    pub note_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct SyncDto {
    pub action: String,
    pub head: Option<String>,
    pub remote: Option<String>,
    pub conflicts: Vec<ConflictDto>,
}

pub fn sync_dto(outcome: vault_core::SyncOutcome) -> SyncDto {
    SyncDto {
        action: outcome.action,
        head: outcome.head,
        remote: outcome.remote,
        conflicts: outcome
            .conflicts
            .iter()
            .map(|c| conflict_dto(c, String::new()))
            .collect(),
    }
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfoDto {
    pub name: String,
    pub dir: String,
    pub remote_url: Option<String>,
    pub note_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct NoteStatusDto {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotNoteDto {
    pub path: String,
    pub content: String,
    /// `Some(content)` when the working tree matches HEAD (avoids a blob
    /// fetch), `None` when untracked, `Some(head)` when modified.
    pub committed: Option<String>,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatchDto {
    pub line: u32,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct SearchHitDto {
    pub path: String,
    pub matches: Vec<SearchMatchDto>,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct BrokenLinkDto {
    pub source: String,
    pub target: String,
    pub line: u32,
    /// "wiki" | "markdown".
    pub kind: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct GitStateDto {
    pub remote_url: Option<String>,
    /// Branch HEAD points at; commits and pushes follow it.
    pub branch: String,
    pub head: Option<String>,
    pub remote: Option<String>,
    pub relation: String,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct BranchesDto {
    pub current: String,
    pub branches: Vec<String>,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDto {
    pub name: String,
    pub url: String,
    /// The push target — plain sync fetches from and pushes here.
    pub primary: bool,
    /// in-sync | ahead | behind | diverged | unrelated | empty |
    /// not-published | remote-only
    pub relation: String,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct RemotesDto {
    pub primary: String,
    pub remotes: Vec<RemoteDto>,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntryDto {
    pub oid: String,
    pub message: String,
    pub author: String,
    pub time: i64,
    /// "added" | "modified" | "deleted" at this revision.
    pub change: String,
    /// Path the note had at this revision (differs after a rename).
    pub path: String,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct CommitDto {
    pub oid: String,
    pub message: String,
    pub author: String,
    pub time: i64,
}

#[derive(Debug, Clone, Serialize, uniffi::Record)]
pub struct RevisionDto {
    pub content: String,
}
