//! Wire DTOs are owned by `vault-client` (`apps/core/vault-client/src/dto.rs`)
//! since the Phase A consolidation — this module re-exports them so the
//! command signatures stay unchanged, and keeps only the Tauri-side
//! credential argument shape.

use serde::Deserialize;

pub use vault_client::dto::{
    BranchesDto, BrokenLinkDto, CommitDto, GitStateDto, HistoryEntryDto, NoteStatusDto, ProbeDto,
    RemotesDto, RevisionDto, SearchHitDto, SnapshotNoteDto, StatusDto, SyncDto, VaultInfoDto,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CredDto {
    pub username: String,
    pub password: String,
}

impl CredDto {
    pub fn creds(&self) -> vault_client::Credentials {
        vault_client::Credentials {
            username: self.username.clone(),
            password: self.password.clone(),
        }
    }
}

impl From<&CredDto> for vault_client::Credentials {
    fn from(c: &CredDto) -> Self {
        c.creds()
    }
}
