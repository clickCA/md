//! Vault lifecycle (probe / create / open) and synchronization commands.
//!
//! Thin Tauri wrappers over `vault-client` (Phase A consolidation): all
//! domain assembly lives in `apps/core/vault-client`; this module only adapts
//! Tauri app-data paths in/out and hops to the blocking pool.

use std::path::PathBuf;
use tauri::Manager;

use super::blocking;
use super::dto::{CredDto, ProbeDto, StatusDto, SyncDto, VaultInfoDto};
use crate::error::AppError;

#[tauri::command]
#[tracing::instrument(level = "debug", err, skip(app))]
pub fn default_vault_dir(app: tauri::AppHandle) -> Result<String, AppError> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("app data dir: {e}")))?;
    let vault = base.join("vault");
    std::fs::create_dir_all(&vault)?;
    Ok(vault.to_string_lossy().to_string())
}

#[tauri::command]
#[tracing::instrument(level = "debug")]
pub async fn vault_probe(dir: String) -> ProbeDto {
    blocking(move || Ok(vault_client::ops::vault_probe(&PathBuf::from(&dir))))
        .await
        .unwrap_or(ProbeDto {
            exists: false,
            is_vault: false,
            remote_url: None,
            note_count: None,
        })
}

/// Open the folder as a vault, creating one if it is not a vault yet.
#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn vault_make(dir: String, remote_url: Option<String>) -> Result<StatusDto, AppError> {
    blocking(move || {
        vault_client::ops::vault_make(&PathBuf::from(&dir), remote_url.as_deref())
            .map_err(AppError::from)
    })
    .await
}

#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn vault_status(dir: String) -> Result<StatusDto, AppError> {
    blocking(move || vault_client::dto::vault_status(&PathBuf::from(&dir)).map_err(AppError::from))
        .await
}

/// Toggle selective sync for this device (see docs/api.md).
#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn vault_set_sync_excluded(dir: String, on: bool) -> Result<StatusDto, AppError> {
    blocking(move || {
        vault_client::ops::vault_set_sync_excluded(&PathBuf::from(&dir), on).map_err(AppError::from)
    })
    .await
}

/// One idempotent sync cycle: commit pending → fetch → merge → push.
#[tauri::command]
#[tracing::instrument(level = "debug", err, skip(credentials))]
pub async fn vault_sync(dir: String, credentials: Option<CredDto>) -> Result<SyncDto, AppError> {
    blocking(move || {
        let creds = credentials.as_ref().map(vault_client::Credentials::from);
        vault_client::ops::vault_sync(&PathBuf::from(&dir), creds.as_ref()).map_err(AppError::from)
    })
    .await
}

/// Sync against a specific remote: fetch + merge FROM it, push the result
/// to the primary push target.
#[tauri::command]
#[tracing::instrument(level = "debug", err, skip(credentials))]
pub async fn vault_sync_from(
    dir: String,
    remote: String,
    credentials: Option<CredDto>,
) -> Result<SyncDto, AppError> {
    blocking(move || {
        let creds = credentials.as_ref().map(vault_client::Credentials::from);
        vault_client::ops::vault_sync_from(&PathBuf::from(&dir), &remote, creds.as_ref())
            .map_err(AppError::from)
    })
    .await
}

// ---------------------------------------------------------------------------
// Mobile vault manager: multi-vault state in app-sandboxed storage.
// Desktop keeps the single folder-picker flow; mobile vaults live under
// `<app data>/vaults/<name>` and are managed through vault-client.
// ---------------------------------------------------------------------------

/// Absolute app-sandboxed container for managed vaults (`<app data>/vaults`).
fn vaults_home_dir(app: &tauri::AppHandle) -> Result<PathBuf, AppError> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("app data dir: {e}")))?;
    let home = base.join("vaults");
    std::fs::create_dir_all(&home)?;
    Ok(home)
}

/// Absolute app-sandboxed container for managed vaults (created on demand).
#[tauri::command]
#[tracing::instrument(level = "debug")]
pub async fn vaults_home(app: tauri::AppHandle) -> Result<String, AppError> {
    vaults_home_dir(&app).map(|p| p.to_string_lossy().to_string())
}

/// Every vault under the sandboxed vaults home, sorted by name.
#[tauri::command]
#[tracing::instrument(level = "debug")]
pub async fn vault_list(app: tauri::AppHandle) -> Result<Vec<VaultInfoDto>, AppError> {
    blocking(move || {
        let home = vaults_home_dir(&app)?;
        vault_client::ops::vault_list(&home).map_err(AppError::from)
    })
    .await
}

/// Clone an http(s) git remote into the sandboxed vaults home.
#[tauri::command]
#[tracing::instrument(level = "debug", err, skip(credentials))]
pub async fn vault_clone(
    app: tauri::AppHandle,
    url: String,
    name: Option<String>,
    credentials: Option<CredDto>,
) -> Result<VaultInfoDto, AppError> {
    blocking(move || {
        let home = vaults_home_dir(&app)?;
        let creds = credentials.as_ref().map(vault_client::Credentials::from);
        vault_client::ops::vault_clone(&home, &url, name.as_deref(), creds.as_ref())
            .map_err(AppError::from)
    })
    .await
}
