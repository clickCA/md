//! Git state inspection, explicit user-triggered git actions, history,
//! branches, and remotes. Thin wrappers over `vault-client`.

use std::path::PathBuf;

use super::dto::{
    BranchesDto, CommitDto, CredDto, GitStateDto, HistoryEntryDto, RemotesDto, RevisionDto,
};
use crate::error::AppError;

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_state_cmd(dir: String) -> Result<GitStateDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_state_cmd(&PathBuf::from(&dir)).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err, skip(credentials))]
pub async fn git_action(
    dir: String,
    action: String,
    credentials: Option<CredDto>,
) -> Result<GitStateDto, AppError> {
    super::blocking(move || {
        let creds = credentials.as_ref().map(vault_client::Credentials::from);
        vault_client::ops::git_action(&PathBuf::from(&dir), &action, creds.as_ref())
            .map_err(AppError::from)
    })
    .await
}

// --- History (browse + restore) ---

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_history(
    dir: String,
    path: String,
    limit: Option<u32>,
) -> Result<Vec<HistoryEntryDto>, AppError> {
    super::blocking(move || {
        vault_client::ops::note_history(&PathBuf::from(&dir), &path, limit).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn vault_history(dir: String, limit: Option<u32>) -> Result<Vec<CommitDto>, AppError> {
    super::blocking(move || {
        vault_client::ops::vault_history(&PathBuf::from(&dir), limit).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_revision(
    dir: String,
    path: String,
    oid: String,
    change: String,
) -> Result<RevisionDto, AppError> {
    super::blocking(move || {
        vault_client::ops::note_revision(&PathBuf::from(&dir), &path, &oid, &change)
            .map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn note_restore(
    dir: String,
    path: String,
    oid: String,
    change: String,
) -> Result<(), AppError> {
    super::blocking(move || {
        vault_client::ops::note_restore(&PathBuf::from(&dir), &path, &oid, &change)
            .map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn vault_restore(dir: String, oid: String) -> Result<(), AppError> {
    super::blocking(move || {
        vault_client::ops::vault_restore(&PathBuf::from(&dir), &oid).map_err(AppError::from)
    })
    .await
}

// --- Branches ---

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_branches(dir: String) -> Result<BranchesDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_branches(&PathBuf::from(&dir)).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_branch_create(dir: String, name: String) -> Result<BranchesDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_branch_create(&PathBuf::from(&dir), &name).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_branch_switch(dir: String, name: String) -> Result<GitStateDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_branch_switch(&PathBuf::from(&dir), &name).map_err(AppError::from)
    })
    .await
}

// --- Remotes ---

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_remotes(dir: String) -> Result<RemotesDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_remotes(&PathBuf::from(&dir)).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_remote_add(
    dir: String,
    name: String,
    url: String,
) -> Result<RemotesDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_remote_add(&PathBuf::from(&dir), &name, &url).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_remote_remove(dir: String, name: String) -> Result<RemotesDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_remote_remove(&PathBuf::from(&dir), &name).map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_remote_rename(
    dir: String,
    from: String,
    to: String,
) -> Result<RemotesDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_remote_rename(&PathBuf::from(&dir), &from, &to)
            .map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn git_remote_set_primary(dir: String, name: String) -> Result<RemotesDto, AppError> {
    super::blocking(move || {
        vault_client::ops::git_remote_set_primary(&PathBuf::from(&dir), &name)
            .map_err(AppError::from)
    })
    .await
}
