//! UniFFI-typed foreign surface: stateless operations exported with real
//! types for the generated Kotlin bindings (Android). `VaultSession`
//! itself is plain Rust in `vault-client` (binding-free); the session
//! foreign surface is `JsonVaultSession` in `dispatch`. This module
//! exports the stateless free functions.
//!
//! Errors map onto `crate::VaultClientError` (one UniFFI error enum
//! for every foreign surface, owned by this crate).

use crate::VaultClientError;

use crate::{FfiError, SearchHit, SyncResult, VaultCredentials};

fn map_err(e: FfiError) -> VaultClientError {
    vault_client::ClientError {
        code: e.code,
        message: e.message,
    }
    .into()
}

#[uniffi::export]
pub fn vault_create(root: String, remote_url: Option<String>) -> Result<String, VaultClientError> {
    crate::vault_create(&root, remote_url.as_deref()).map_err(map_err)
}

#[uniffi::export]
pub fn vault_is_vault(root: String) -> bool {
    crate::vault_is_vault(&root)
}

#[uniffi::export]
pub fn note_list(root: String) -> Result<Vec<String>, VaultClientError> {
    crate::note_list(&root).map_err(map_err)
}

#[uniffi::export]
pub fn note_read(root: String, path: String) -> Result<String, VaultClientError> {
    crate::note_read(&root, &path).map_err(map_err)
}

#[uniffi::export]
pub fn note_write(
    root: String,
    path: String,
    content: String,
    base: Option<String>,
) -> Result<(), VaultClientError> {
    crate::note_write(&root, &path, &content, base.as_deref()).map_err(map_err)
}

#[uniffi::export]
pub fn note_delete(root: String, path: String) -> Result<(), VaultClientError> {
    crate::note_delete(&root, &path).map_err(map_err)
}

#[uniffi::export]
pub fn search_notes(
    root: String,
    query: String,
    limit: u32,
) -> Result<Vec<SearchHit>, VaultClientError> {
    crate::search_notes(&root, &query, limit).map_err(map_err)
}

#[uniffi::export]
pub fn vault_sync(
    root: String,
    credentials: Option<VaultCredentials>,
) -> Result<SyncResult, VaultClientError> {
    crate::vault_sync(&root, credentials.as_ref()).map_err(map_err)
}

#[uniffi::export]
pub fn md_parse_spans(text: String) -> Vec<md_syntax::SyntaxSpan> {
    md_syntax::parse_spans(&text)
}

#[uniffi::export]
pub fn md_extract_outline(text: String) -> Vec<md_syntax::HeadingItem> {
    md_syntax::extract_outline(&text)
}

#[uniffi::export]
pub fn md_extract_links(text: String) -> Vec<md_syntax::ParsedLink> {
    md_syntax::extract_links(&text)
}

#[uniffi::export]
pub fn md_diff_lines(base: String, current: String) -> Vec<md_syntax::DiffLine> {
    md_syntax::diff_lines(&base, &current)
}

#[uniffi::export]
pub fn vault_clone_url(
    root: String,
    remote_url: String,
    credentials: Option<VaultCredentials>,
) -> Result<SyncResult, VaultClientError> {
    crate::vault_clone_url(&root, &remote_url, credentials.as_ref()).map_err(map_err)
}
