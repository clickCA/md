//! Binary and absolute-path access: saved images, file bytes, vault paths.
//! Thin wrappers over `vault-client` (containment enforced in vault-core).

use std::path::PathBuf;

use crate::error::AppError;

/// Store pasted/dropped image bytes under `assets/`, return the vault-relative
/// path to embed in Markdown.
#[tauri::command]
#[tracing::instrument(level = "debug", err, skip(data))]
pub async fn save_image(dir: String, data: String, ext: String) -> Result<String, AppError> {
    super::blocking(move || {
        vault_client::ops::save_image(&PathBuf::from(&dir), &data, &ext).map_err(AppError::from)
    })
    .await
}

/// Base64 bytes of a vault-relative file (images render as data URLs).
#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub async fn read_file_bytes(dir: String, path: String) -> Result<String, AppError> {
    super::blocking(move || {
        vault_client::ops::read_file_bytes(&PathBuf::from(&dir), &path).map_err(AppError::from)
    })
    .await
}

/// Absolute path of a vault-relative file (for the opener plugin's
/// "reveal in file manager" action). Rejects paths escaping the vault.
#[tauri::command]
#[tracing::instrument(level = "debug", err)]
pub fn vault_path(dir: String, path: String) -> Result<String, AppError> {
    vault_client::ops::vault_path(&PathBuf::from(&dir), &path).map_err(AppError::from)
}
