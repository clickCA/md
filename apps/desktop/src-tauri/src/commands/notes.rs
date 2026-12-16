//! Note CRUD, per-note git status, search, and folder commands.
//! Thin wrappers over `vault-client` (Phase A consolidation).

use std::path::PathBuf;

use super::blocking;
use super::dto::{BrokenLinkDto, NoteStatusDto, SearchHitDto, SnapshotNoteDto};
use crate::error::AppError;

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_list(dir: String) -> Result<Vec<String>, AppError> {
    blocking(move || vault_client::ops::note_list(&PathBuf::from(&dir)).map_err(AppError::from))
        .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_read(dir: String, path: String) -> Result<String, AppError> {
    blocking(move || {
        vault_client::ops::note_read(&PathBuf::from(&dir), &path).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err, skip(content, base))]
pub async fn note_write(
    dir: String,
    path: String,
    content: String,
    base: Option<String>,
) -> Result<(), AppError> {
    blocking(move || {
        vault_client::ops::note_write(&PathBuf::from(&dir), &path, &content, base.as_deref())
            .map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_delete(dir: String, path: String) -> Result<(), AppError> {
    blocking(move || {
        vault_client::ops::note_delete(&PathBuf::from(&dir), &path).map_err(AppError::from)
    })
    .await
}

/// Per-note working-tree status derived from blob oids (no content I/O).
#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_statuses(dir: String) -> Result<Vec<NoteStatusDto>, AppError> {
    blocking(move || vault_client::ops::note_statuses(&PathBuf::from(&dir)).map_err(AppError::from))
        .await
}

/// Committed content of a note (HEAD), or `None` when it is untracked.
#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_base(dir: String, path: String) -> Result<Option<String>, AppError> {
    blocking(move || {
        vault_client::ops::note_base(&PathBuf::from(&dir), &path).map_err(AppError::from)
    })
    .await
}

/// Everything the editor needs in one round trip: path, content, and the
/// committed base for every note.
#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_snapshot(dir: String) -> Result<Vec<SnapshotNoteDto>, AppError> {
    blocking(move || vault_client::ops::note_snapshot(&PathBuf::from(&dir)).map_err(AppError::from))
        .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_move(dir: String, from: String, to: String) -> Result<(), AppError> {
    blocking(move || {
        vault_client::ops::note_move(&PathBuf::from(&dir), &from, &to).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn folder_create(dir: String, path: String) -> Result<(), AppError> {
    blocking(move || {
        vault_client::ops::folder_create(&PathBuf::from(&dir), &path).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn search_notes(dir: String, query: String) -> Result<Vec<SearchHitDto>, AppError> {
    blocking(move || {
        vault_client::ops::search_notes(&PathBuf::from(&dir), &query).map_err(AppError::from)
    })
    .await
}

/// Scan the visible notes for unresolved [[wikilinks]] and relative
/// Markdown links.
#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn broken_links(dir: String) -> Result<Vec<BrokenLinkDto>, AppError> {
    blocking(move || vault_client::ops::broken_links(&PathBuf::from(&dir)).map_err(AppError::from))
        .await
}
