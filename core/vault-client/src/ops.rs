//! Stateless application operations over `vault-core` — the full
//! `docs/api.md` surface minus the desktop-only agent/AI commands
//! (those spawn user CLIs via Tauri channels and stay in the legacy
//! shell). Every function opens the vault it needs; `VaultSession`
//! (session.rs) is the long-lived alternative for interactive shells.

use std::path::{Path, PathBuf};

use base64::Engine;
use vault_core::git_backend::GitBackend;
use vault_core::merge::flatten_blobs;
use vault_core::vault::Vault;
use vault_core::{history, sync};

use crate::dto::*;
use crate::{ClientError, ClientResult, Credentials, open_vault};

// --- Vault lifecycle ---------------------------------------------------

/// Probe a directory without failing: defaults on any open problem
/// (mirrors the legacy command, which never errors).
pub fn vault_probe(dir: &Path) -> ProbeDto {
    let default = ProbeDto {
        exists: false,
        is_vault: false,
        remote_url: None,
        note_count: None,
    };
    let is_vault = dir.join(".git").exists();
    let (remote_url, note_count) = match Vault::open(dir) {
        Ok(v) => (
            v.git.remote_url().ok().flatten(),
            v.visible_files().map(|f| f.len() as u64).ok(),
        ),
        Err(_) => (None, None),
    };
    if !is_vault && !dir.exists() {
        return default;
    }
    ProbeDto {
        exists: dir.exists(),
        is_vault,
        remote_url,
        note_count,
    }
}

/// Open the folder as a vault, creating one if it is not a vault yet.
/// Existing vaults get their remote updated when `remote_url` is provided.
pub fn vault_make(dir: &Path, remote_url: Option<&str>) -> ClientResult<StatusDto> {
    if dir.join(".git").exists() {
        let mut v = open_vault(dir)?;
        if let Some(url) = remote_url {
            v.git.set_remote("origin", url)?;
        }
        return status_dto(&v);
    }
    let v = Vault::create(dir, remote_url).map_err(ClientError::from)?;
    status_dto(&v)
}

/// Create (or open) a vault, returning its root path. Convenience for
/// shells that only need the path string back.
pub fn vault_create_root(dir: &Path, remote_url: Option<&str>) -> ClientResult<String> {
    Ok(vault_make(dir, remote_url)?.root)
}

/// Toggle selective sync for this device (see docs/api.md).
pub fn vault_set_sync_excluded(dir: &Path, on: bool) -> ClientResult<StatusDto> {
    let vault = open_vault(dir)?;
    vault.set_sync_excluded_files(on)?;
    status_dto(&vault)
}

/// One idempotent sync cycle: commit pending → fetch → merge → push.
pub fn vault_sync(dir: &Path, credentials: Option<&Credentials>) -> ClientResult<SyncDto> {
    let vault = open_vault(dir)?;
    let creds = credentials.map(vault_core::git_backend::Credentials::from);
    let outcome = sync::sync_with(&vault, creds.as_ref())?;
    Ok(sync_dto(outcome))
}

/// Sync against a specific remote: fetch + merge FROM it, push the result
/// to the primary push target.
pub fn vault_sync_from(
    dir: &Path,
    remote: &str,
    credentials: Option<&Credentials>,
) -> ClientResult<SyncDto> {
    let vault = open_vault(dir)?;
    let creds = credentials.map(vault_core::git_backend::Credentials::from);
    let outcome = sync::sync_with_remote(&vault, remote, creds.as_ref())?;
    Ok(sync_dto(outcome))
}

// --- Mobile vault manager (sandboxed multi-vault) ----------------------

fn remote_url_and_count(v: &Vault) -> ClientResult<VaultInfoDto> {
    Ok(VaultInfoDto {
        name: v
            .root
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default(),
        dir: v.root.to_string_lossy().to_string(),
        remote_url: v.git.remote_url()?,
        note_count: v.visible_files().map(|f| f.len() as u64).ok(),
    })
}

/// Absolute default vault dir under a shell-owned base (`<base>/vault`,
/// created on demand) — the `default_vault_dir` Tauri shape. The base is
/// the shell's app-data/sandbox dir; the engine never derives it.
pub fn default_vault_dir(base: &Path) -> ClientResult<String> {
    let dir = vault_dir_in(base, "vault");
    std::fs::create_dir_all(&dir)?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Absolute managed-vaults container under a shell-owned base
/// (`<base>/vaults`, created on demand) — the `vaults_home` Tauri shape.
pub fn vaults_home(base: &Path) -> ClientResult<String> {
    let home = vault_dir_in(base, "vaults");
    std::fs::create_dir_all(&home)?;
    Ok(home.to_string_lossy().into_owned())
}

/// Every vault directly under `home`, sorted by name. Non-vault entries
/// are skipped (same tolerance as the legacy command).
pub fn vault_list(home: &Path) -> ClientResult<Vec<VaultInfoDto>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(home)?.flatten() {
        let dir = entry.path();
        if !dir.is_dir() || !dir.join(".git").exists() {
            continue;
        }
        if let Ok(v) = Vault::open(&dir)
            && let Ok(info) = remote_url_and_count(&v)
        {
            out.push(info);
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

/// Clone-like initial pull into an explicit directory: adopt an existing
/// vault only when its remote already matches `url` (retry of a partial
/// clone), otherwise create-with-remote then clone. Shared by the
/// sandboxed manager below and the FFI surface.
pub fn clone_into(
    dir: &Path,
    url: &str,
    credentials: Option<&Credentials>,
) -> ClientResult<SyncDto> {
    let creds = credentials.map(vault_core::git_backend::Credentials::from);
    if dir.join(".git").exists() {
        let mut v = open_vault(dir)?;
        match v.git.remote_url()? {
            Some(cur) if cur != url => {
                return Err(ClientError::invalid_input(format!(
                    "vault at {} already exists with a different remote ({cur})",
                    dir.display()
                )));
            }
            _ => {}
        }
        v.git.set_remote("origin", url)?;
        Ok(crate::dto::sync_dto(sync::clone_with(&v, creds.as_ref())?))
    } else {
        let v = Vault::create(dir, Some(url)).map_err(ClientError::from)?;
        Ok(crate::dto::sync_dto(sync::clone_with(&v, creds.as_ref())?))
    }
}

/// Clone-like initial pull into a vault that already exists (and already
/// has its remote configured) — the FFI `vault_clone` shape.
pub fn clone_existing(dir: &Path, credentials: Option<&Credentials>) -> ClientResult<SyncDto> {
    let vault = open_vault(dir)?;
    let creds = credentials.map(vault_core::git_backend::Credentials::from);
    Ok(crate::dto::sync_dto(sync::clone_with(
        &vault,
        creds.as_ref(),
    )?))
}

/// Clone an http(s) git remote into the sandboxed vaults home. `name` is
/// optional — the remote's last two path segments derive a slug.
pub fn vault_clone(
    home: &Path,
    url: &str,
    name: Option<&str>,
    credentials: Option<&Credentials>,
) -> ClientResult<VaultInfoDto> {
    let url = url.trim();
    validate_remote_url(url)?;
    let slug = name
        .filter(|n| !n.trim().is_empty())
        .map(safe_name)
        .unwrap_or_else(|| slug_from_url(url));
    let dir = home.join(&slug);
    if dir.join(".git").exists() {
        // Refuse to hijack a vault that already points at a different remote.
        let existing = open_vault(&dir)?;
        if let Some(cur) = existing.git.remote_url()?
            && cur != url
        {
            return Err(ClientError::invalid_input(format!(
                "vault '{slug}' already exists with a different remote ({cur}) — give this clone another name"
            )));
        }
    }
    let _ = clone_into(&dir, url, credentials)?;
    remote_url_and_count(&open_vault(&dir)?)
}

/// Mobile clone is HTTPS-only (no ssh-agent on device): reject scp-style
/// `user@host:path`, `ssh://`, and `git://` URLs up front.
pub fn validate_remote_url(url: &str) -> ClientResult<()> {
    if url.len() > 2048 {
        return Err(ClientError::invalid_input("git remote URL is too long"));
    }
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("ssh://")
        || lower.starts_with("git://")
        || url.starts_with("git@")
        || (url.contains('@') && !lower.starts_with("http"))
    {
        return Err(ClientError::invalid_input(
            "SSH remotes aren't supported here — use an https:// URL",
        ));
    }
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err(ClientError::invalid_input(
            "git remote must be an http:// or https:// URL",
        ));
    }
    Ok(())
}

/// Filesystem-safe vault name: unsafe characters become `-`, runs collapse,
/// leading/trailing punctuation is trimmed, `vault` when nothing remains.
pub fn safe_name(raw: &str) -> String {
    let mut cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let mut collapsed = String::with_capacity(cleaned.len());
    let mut prev = '\0';
    for c in cleaned.drain(..) {
        if c == '-' && c == prev {
            continue;
        }
        prev = c;
        collapsed.push(c);
    }
    let trimmed = collapsed.trim_matches(|c| c == '-' || c == '_' || c == '.');
    if trimmed.is_empty() {
        "vault".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Derive a vault name from a git URL: the last ≤2 path segments joined
/// with `-` (`owner/repo` → `owner-repo`), trailing `.git` stripped.
pub fn slug_from_url(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    let segs: Vec<&str> = trimmed.split('/').filter(|s| !s.is_empty()).collect();
    let tail: Vec<&str> = segs
        .iter()
        .rev()
        .take(2)
        .cloned()
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let joined = tail.join("-");
    let stem = joined.strip_suffix(".git").unwrap_or(&joined);
    safe_name(stem)
}

// --- Notes -------------------------------------------------------------

pub fn note_list(dir: &Path) -> ClientResult<Vec<String>> {
    let vault = open_vault(dir)?;
    let mut notes: Vec<String> = vault
        .visible_files()?
        .into_iter()
        .map(|(rel, _)| rel)
        .filter(|rel| rel.ends_with(".md"))
        .collect();
    notes.sort();
    Ok(notes)
}

pub fn note_read(dir: &Path, path: &str) -> ClientResult<String> {
    Ok(open_vault(dir)?.read_note(path)?)
}

/// Guarded write when `base` is given (REL-7 `stale`), unconditional
/// otherwise. Containment is enforced inside vault-core.
pub fn note_write(dir: &Path, path: &str, content: &str, base: Option<&str>) -> ClientResult<()> {
    let vault = open_vault(dir)?;
    let result = match base {
        Some(b) => vault.write_note_checked(path, content, b),
        None => vault.write_note(path, content),
    };
    result.map_err(ClientError::from)
}

pub fn note_delete(dir: &Path, path: &str) -> ClientResult<()> {
    Ok(open_vault(dir)?.delete_note(path)?)
}

pub fn note_move(dir: &Path, from: &str, to: &str) -> ClientResult<()> {
    Ok(open_vault(dir)?.move_note(from, to)?)
}

pub fn folder_create(dir: &Path, path: &str) -> ClientResult<()> {
    Ok(open_vault(dir)?.create_folder(path)?)
}

/// Per-note working-tree status derived from blob oids (no content I/O).
pub fn note_statuses(dir: &Path) -> ClientResult<Vec<NoteStatusDto>> {
    let vault = open_vault(dir)?;
    let fs_blobs = flatten_blobs(&vault.fs_tree()?);
    let head_blobs = flatten_blobs(&vault.git.head_tree()?);
    let mut out: Vec<NoteStatusDto> = fs_blobs
        .into_iter()
        .filter(|(path, _)| path.ends_with(".md"))
        .map(|(path, oid)| {
            let status = match head_blobs.get(&path) {
                None => "untracked",
                Some(h) if h == &oid => "clean",
                Some(_) => "modified",
            };
            NoteStatusDto {
                path,
                status: status.to_string(),
            }
        })
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Committed content of a note (HEAD), or `None` when it is untracked.
pub fn note_base(dir: &Path, path: &str) -> ClientResult<Option<String>> {
    let vault = open_vault(dir)?;
    let head = vault.git.head_tree()?;
    let Some(entry) = head.get(path) else {
        return Ok(None);
    };
    if entry.is_dir {
        return Ok(None);
    }
    let data = vault.git.read_blob(&entry.oid)?;
    Ok(String::from_utf8(data).ok())
}

/// Everything the editor needs in one round trip: path, content, and the
/// committed base for every visible note.
pub fn note_snapshot(dir: &Path) -> ClientResult<Vec<SnapshotNoteDto>> {
    let vault = open_vault(dir)?;
    let exclusions = vault_core::exclude::Exclusions::load(&vault.root);
    let fs_blobs = flatten_blobs(&vault.fs_tree()?);
    let head_blobs = flatten_blobs(&vault.git.head_tree()?);
    let mut out: Vec<SnapshotNoteDto> = fs_blobs
        .into_iter()
        .filter(|(path, _)| path.ends_with(".md") && !exclusions.is_excluded(path))
        .filter_map(|(path, oid)| {
            // Non-UTF-8 (or unreadable) notes are skipped, never shown as
            // empty-clean — an autosave would destroy their bytes (BUG-07).
            let content = vault.read_note(&path).ok()?;
            let committed = match head_blobs.get(&path) {
                None => None,
                Some(h) if h == &oid => Some(content.clone()),
                Some(h) => vault
                    .git
                    .read_blob(h)
                    .ok()
                    .and_then(|d| String::from_utf8(d).ok()),
            };
            Some(SnapshotNoteDto {
                path,
                content,
                committed,
            })
        })
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

pub fn search_notes(dir: &Path, query: &str) -> ClientResult<Vec<SearchHitDto>> {
    let vault = open_vault(dir)?;
    let hits = vault.search(query, 200)?;
    Ok(hits
        .into_iter()
        .map(|h| SearchHitDto {
            path: h.path,
            matches: h
                .matches
                .into_iter()
                .map(|m| SearchMatchDto {
                    line: u32::try_from(m.line).unwrap_or(u32::MAX),
                    snippet: m.snippet,
                })
                .collect(),
        })
        .collect())
}

/// Scan the visible notes for unresolved [[wikilinks]] and relative
/// Markdown links. Excluded notes are neither sources nor targets.
pub fn broken_links(dir: &Path) -> ClientResult<Vec<BrokenLinkDto>> {
    let vault = open_vault(dir)?;
    Ok(vault_core::links::broken_links(&vault)?
        .into_iter()
        .map(|l| BrokenLinkDto {
            source: l.source,
            target: l.target,
            line: u32::try_from(l.line).unwrap_or(u32::MAX),
            kind: l.kind.as_str().to_string(),
            text: l.text,
        })
        .collect())
}

// --- Files & images ----------------------------------------------------

/// Store image bytes under `assets/`, return the vault-relative path.
pub fn save_image(dir: &Path, data_b64: &str, ext: &str) -> ClientResult<String> {
    let vault = open_vault(dir)?;
    let safe_ext: String = ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(5)
        .collect::<String>()
        .to_lowercase();
    if safe_ext.is_empty() {
        return Err(ClientError::invalid_input("invalid image extension"));
    }
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or_default();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_b64)
        .map_err(|e| ClientError::invalid_input(format!("base64 payload: {e}")))?;
    // Fresh vaults have no assets/ yet (BUG-02: the legacy port dropped
    // the create_dir_all), and same-millisecond saves must not collide.
    vault.create_folder("assets")?;
    let mut rel = format!("assets/paste-{millis}.{safe_ext}");
    let mut n = 1u32;
    while vault.resolve_inside(&rel)?.exists() {
        rel = format!("assets/paste-{millis}-{n}.{safe_ext}");
        n += 1;
    }
    vault_core::vault::atomic_write(&vault.resolve_inside(&rel)?, &bytes)?;
    Ok(rel)
}

/// Base64 bytes of a vault-relative file (images render as data URLs).
pub fn read_file_bytes(dir: &Path, path: &str) -> ClientResult<String> {
    let vault = open_vault(dir)?;
    let bytes = vault.read_bytes(path)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Absolute path of a vault-relative file (containment-checked).
pub fn vault_path(dir: &Path, path: &str) -> ClientResult<String> {
    let vault = open_vault(dir)?;
    Ok(vault.resolve_inside(path)?.to_string_lossy().to_string())
}

// --- Git state, actions, branches, remotes -----------------------------

fn git_state(vault: &Vault) -> ClientResult<GitStateDto> {
    let remote_url = vault.git.remote_url()?;
    let branch = vault.git.current_branch()?;
    let head = vault.git.head_oid()?;
    let remote = vault.git.remote_branch_oid(&branch)?;
    let relation = match (&remote_url, &head, &remote) {
        (None, _, _) => "no-remote",
        (_, None, None) => "empty",
        (_, _, None) => "not-published",
        (_, None, Some(_)) => "remote-only",
        (_, Some(h), Some(r)) if h == r => "in-sync",
        (_, Some(h), Some(r)) => match vault.git.merge_base(h, r) {
            Ok(Some(mb)) if mb == *r => "ahead",
            Ok(Some(mb)) if mb == *h => "behind",
            Ok(Some(_)) => "diverged",
            Ok(None) => "unrelated",
            Err(_) => "unknown",
        },
    }
    .to_string();
    Ok(GitStateDto {
        remote_url,
        branch,
        head,
        remote,
        relation,
    })
}

pub fn git_state_cmd(dir: &Path) -> ClientResult<GitStateDto> {
    git_state(&open_vault(dir)?)
}

pub fn git_action(
    dir: &Path,
    action: &str,
    credentials: Option<&Credentials>,
) -> ClientResult<GitStateDto> {
    let vault = open_vault(dir)?;
    let creds = credentials.map(vault_core::git_backend::Credentials::from);
    let result = match action {
        "push" => sync::push_now(&vault, creds.as_ref()),
        "take-remote" => sync::take_remote(&vault, creds.as_ref()),
        "force-publish" => sync::force_publish(&vault, creds.as_ref()),
        other => Err(anyhow::anyhow!("unknown action: {other}")),
    };
    result?;
    git_state(&vault)
}

fn branches_dto(vault: &Vault) -> ClientResult<BranchesDto> {
    Ok(BranchesDto {
        current: vault.git.current_branch()?,
        branches: vault.git.list_branches()?,
    })
}

pub fn git_branches(dir: &Path) -> ClientResult<BranchesDto> {
    branches_dto(&open_vault(dir)?)
}

/// Create a branch at the current head (like `git branch` — no switch).
pub fn git_branch_create(dir: &Path, name: &str) -> ClientResult<BranchesDto> {
    let vault = open_vault(dir)?;
    vault.create_branch(name)?;
    branches_dto(&vault)
}

/// Switch branches. Refused while the working tree is dirty.
pub fn git_branch_switch(dir: &Path, name: &str) -> ClientResult<GitStateDto> {
    let vault = open_vault(dir)?;
    vault.switch_branch(name)?;
    git_state(&vault)
}

fn remotes_dto(vault: &Vault) -> ClientResult<RemotesDto> {
    let all = vault.remotes()?;
    let primary = all
        .iter()
        .find(|r| r.primary)
        .map(|r| r.name.clone())
        .unwrap_or_else(|| "origin".to_string());
    Ok(RemotesDto {
        primary,
        remotes: all
            .into_iter()
            .map(|r| RemoteDto {
                name: r.name,
                url: r.url,
                primary: r.primary,
                relation: r.relation,
            })
            .collect(),
    })
}

pub fn git_remotes(dir: &Path) -> ClientResult<RemotesDto> {
    remotes_dto(&open_vault(dir)?)
}

/// Add a remote. HTTPS-only for user-facing adds (SSH rejected).
pub fn git_remote_add(dir: &Path, name: &str, url: &str) -> ClientResult<RemotesDto> {
    let mut vault = open_vault(dir)?;
    validate_remote_url(url)?;
    vault.add_remote(name, url)?;
    remotes_dto(&vault)
}

pub fn git_remote_remove(dir: &Path, name: &str) -> ClientResult<RemotesDto> {
    let mut vault = open_vault(dir)?;
    vault.remove_remote(name)?;
    remotes_dto(&vault)
}

pub fn git_remote_rename(dir: &Path, from: &str, to: &str) -> ClientResult<RemotesDto> {
    let mut vault = open_vault(dir)?;
    vault.rename_remote(from, to)?;
    remotes_dto(&vault)
}

/// Designate the push target: plain sync fetches from and pushes here.
pub fn git_remote_set_primary(dir: &Path, name: &str) -> ClientResult<RemotesDto> {
    let mut vault = open_vault(dir)?;
    vault.set_primary_remote(name)?;
    remotes_dto(&vault)
}

// --- History (browse + restore) ----------------------------------------

fn clamp_limit(limit: Option<u32>) -> usize {
    limit.unwrap_or(50).clamp(1, 200) as usize
}

pub fn note_history(
    dir: &Path,
    path: &str,
    limit: Option<u32>,
) -> ClientResult<Vec<HistoryEntryDto>> {
    let vault = open_vault(dir)?;
    Ok(history::note_history(&vault, path, clamp_limit(limit))?
        .into_iter()
        .map(|rev| HistoryEntryDto {
            oid: rev.commit.oid,
            message: rev.commit.message,
            author: rev.commit.author,
            time: rev.commit.time,
            change: rev.change.as_str().to_string(),
            path: rev.path,
        })
        .collect())
}

pub fn vault_history(dir: &Path, limit: Option<u32>) -> ClientResult<Vec<CommitDto>> {
    let vault = open_vault(dir)?;
    Ok(history::vault_history(&vault, clamp_limit(limit))?
        .into_iter()
        .map(|c| CommitDto {
            oid: c.oid,
            message: c.message,
            author: c.author,
            time: c.time,
        })
        .collect())
}

/// Read-only content of one history entry. A `deleted` entry resolves to
/// the content the commit removed.
pub fn note_revision(dir: &Path, path: &str, oid: &str, change: &str) -> ClientResult<RevisionDto> {
    let vault = open_vault(dir)?;
    let rev = revision_from(path, oid, change)?;
    Ok(RevisionDto {
        content: history::revision_content(&vault, &rev)?,
    })
}

/// Restore a history entry through the normal write path (additive).
pub fn note_restore(dir: &Path, path: &str, oid: &str, change: &str) -> ClientResult<()> {
    let vault = open_vault(dir)?;
    vault.resolve_inside(path)?;
    let rev = revision_from(path, oid, change)?;
    history::restore_revision(&vault, path, &rev)?;
    Ok(())
}

/// Vault-level restore: write every note present at `oid` back.
/// Guarded against unsaved edits (mirrors the `switch_branch` clean-tree
/// guard): while the working tree has pending uncommitted changes the
/// restore is refused with `stale` and nothing is written, so an
/// uncommitted edit can never be silently overwritten — sync first
/// (which commits the edits into history), then restore.
pub fn vault_restore(dir: &Path, oid: &str) -> ClientResult<()> {
    let vault = open_vault(dir)?;
    if status_dto(&vault)?.pending {
        return Err(ClientError::new(
            "stale",
            "vault_restore refused: unsaved edits pending — sync before restoring a snapshot",
        ));
    }
    history::restore_snapshot(&vault, &oid.to_string())?;
    Ok(())
}

fn revision_from(path: &str, oid: &str, change: &str) -> ClientResult<history::NoteRevision> {
    let change = match change {
        "added" => history::Change::Added,
        "modified" => history::Change::Modified,
        "deleted" => history::Change::Deleted,
        other => {
            return Err(ClientError::invalid_input(format!(
                "unknown change kind: {other}"
            )));
        }
    };
    Ok(history::NoteRevision {
        commit: vault_core::git_backend::CommitMeta {
            oid: oid.to_string(),
            message: String::new(),
            author: String::new(),
            time: 0,
        },
        change,
        path: path.to_string(),
    })
}

/// Path of the managed-vaults container entry for `slug` under `home`
/// (helper for shells that mint sandboxed dirs themselves).
pub fn vault_dir_in(home: &Path, slug: &str) -> PathBuf {
    home.join(slug)
}
