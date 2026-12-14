use crate::abort_point;
use crate::git_backend::GitBackend;
use crate::merge::{flatten_blobs, try_line_merge};
use crate::vault::Vault;
use anyhow::{Result, anyhow};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex, MutexGuard};

/// One mutating git operation per vault, process-wide (REL-9 in
/// docs/PRODUCT_REQUIREMENTS.md). The UI guards auto-sync with a frontend
/// flag, but a manual sync could still overlap an in-flight cycle — this is
/// the engine-level serialization. Note read/write and search deliberately
/// never take it: editing is never blocked by a running fetch.
///
/// One mutex is leaked per distinct vault root (bounded: ~dozens of bytes,
/// once per vault per process) so the returned guard can claim the
/// `'static` lifetime without `unsafe`.
static VAULT_MUTATIONS: LazyLock<Mutex<HashMap<PathBuf, &'static Mutex<()>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Hold this to serialize vault-level mutations for `vault.root`. Keyed by
/// canonical path, so two `Vault` handles to the same vault share one lock
/// and different vaults never contend. Poisoned locks recover instead of
/// cascading panics — a crashed sync must not wedge the next one.
pub fn vault_mutation_guard(vault: &Vault) -> MutexGuard<'static, ()> {
    let key = vault
        .root
        .canonicalize()
        .unwrap_or_else(|_| vault.root.clone());
    let lock = {
        let mut map = VAULT_MUTATIONS.lock().unwrap_or_else(|p| p.into_inner());
        *map.entry(key)
            .or_insert_with(|| Box::leak(Box::new(Mutex::new(()))))
    };
    lock.lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Debug)]
pub struct ConflictRecord {
    pub path: String,
    pub conflict_copy: String,
    pub winner: String,
}

#[derive(Debug)]
pub struct SyncOutcome {
    pub action: String,
    pub head: Option<String>,
    pub remote: Option<String>,
    pub conflicts: Vec<ConflictRecord>,
}

impl SyncOutcome {
    /// Outcome with no conflicts (the common case).
    fn plain(action: &str, head: Option<String>, remote: Option<String>) -> Self {
        Self {
            action: action.into(),
            head,
            remote,
            conflicts: Vec::new(),
        }
    }
}

fn winner_key(time: i64, oid: &str) -> (i64, String) {
    (time, oid.to_string())
}

pub fn sync(vault: &Vault) -> Result<SyncOutcome> {
    sync_with(vault, None)
}

/// Clone-like initial pull for a vault that was just created with a remote set:
/// one full sync cycle (fetch → materialize), tolerating an *empty* remote the
/// way `git clone` does. A repo with no commits yet is a valid clone target —
/// the vault stays empty with the remote configured instead of failing on the
/// `(None, None)` "nothing to sync" branch.
///
/// Auth/transport failures propagate unchanged (`AuthRequired` → typed auth).
pub fn clone_with(
    vault: &Vault,
    creds: Option<&crate::git_backend::Credentials>,
) -> Result<SyncOutcome> {
    let primary = vault.git.primary_remote()?;
    // Clone never commits pending files first: a crash between materializing
    // and moving the branch (see `fast_forward`) leaves the remote's files in
    // the worktree with no local history. Committing those as a root commit
    // would make the histories unrelated on retry. A clone target is a fresh
    // directory, so there is nothing local to preserve.
    match run_cycle(vault, &primary, creds, false) {
        Ok(outcome) => Ok(outcome),
        Err(e) => {
            // Only the *legitimate* empty-remote case may be tolerated: the
            // fetch completed and genuinely found no history on either side.
            // Previously any sync failure on a fresh repo was misread here as
            // "empty remote" (both oids are None after a failed fetch too),
            // which turned transport/TLS/auth failures into silent hollow
            // vaults. `EmptyRemote` is raised only for that specific branch.
            if e.downcast_ref::<crate::git_backend::EmptyRemote>()
                .is_some()
            {
                return Ok(SyncOutcome::plain("clone (empty remote)", None, None));
            }
            Err(e)
        }
    }
}

pub fn sync_with(
    vault: &Vault,
    creds: Option<&crate::git_backend::Credentials>,
) -> Result<SyncOutcome> {
    let primary = vault.git.primary_remote()?;
    sync_with_remote(vault, &primary, creds)
}

/// One sync cycle against a specific remote: fetch + merge FROM it, push
/// the result to the primary push target. This is how a secondary remote
/// is consumed without making it the push target.
pub fn sync_with_remote(
    vault: &Vault,
    remote: &str,
    creds: Option<&crate::git_backend::Credentials>,
) -> Result<SyncOutcome> {
    run_cycle(vault, remote, creds, true)
}

/// Shared journaling wrapper for one sync/clone cycle. `commit_first` is
/// false only for clone (fresh worktree, nothing local to preserve).
fn run_cycle(
    vault: &Vault,
    remote: &str,
    creds: Option<&crate::git_backend::Credentials>,
    commit_first: bool,
) -> Result<SyncOutcome> {
    let _mutation = vault_mutation_guard(vault);
    if vault.git.remote_url_of(remote)?.is_none() {
        return Err(anyhow!("no such remote: {remote}"));
    }
    let run = vault.db.begin_run()?;
    let result = sync_inner(vault, remote, run, creds, commit_first);
    match &result {
        Ok(outcome) => {
            let o = if outcome.conflicts.is_empty() {
                "ok"
            } else {
                "conflicts"
            };
            let _ = vault.db.finish_run(run, o, &outcome.action);
        }
        Err(e) => {
            // `{e:#}` keeps the full anyhow chain — the outer context alone
            // ("libgit2 push") hides the actual transport/credential error.
            let _ = vault.db.finish_run(run, "error", &format!("{e:#}"));
        }
    }
    result
}

fn sync_inner(
    vault: &Vault,
    fetch_from: &str,
    run: i64,
    creds: Option<&crate::git_backend::Credentials>,
    commit_first: bool,
) -> Result<SyncOutcome> {
    if commit_first {
        vault.commit_pending("auto: pending changes")?;
    }
    let local = vault.git.head_oid()?;

    if vault.git.remote_url()?.is_none() {
        return Ok(SyncOutcome::plain(
            "no remote configured (local vault)",
            local,
            None,
        ));
    }

    vault.db.event(run, "fetching")?;
    let remote = vault.git.fetch_from(fetch_from, creds)?;
    abort_point("fetching");

    let (local, remote) = match (local, remote) {
        (None, None) => return Err(crate::git_backend::EmptyRemote.into()),
        (None, Some(r)) => {
            fast_forward(vault, &r)?;
            return Ok(SyncOutcome::plain(
                "fast-forward (initial)",
                Some(r.clone()),
                Some(r),
            ));
        }
        (Some(l), None) => {
            push(vault, run, &l, creds)?;
            return Ok(SyncOutcome::plain(
                "push (initial)",
                Some(l.clone()),
                Some(l),
            ));
        }
        (Some(l), Some(r)) => (l, r),
    };

    if local == remote {
        return Ok(SyncOutcome::plain("up-to-date", Some(local), Some(remote)));
    }

    vault.db.event(run, "merging")?;
    let mb = vault
        .git
        .merge_base(&local, &remote)?
        .ok_or_else(|| anyhow!("histories are unrelated; refusing to merge"))?;

    if mb == remote {
        push(vault, run, &local, creds)?;
        return Ok(SyncOutcome::plain("push", Some(local.clone()), Some(local)));
    }

    if mb == local {
        fast_forward(vault, &remote)?;
        return Ok(SyncOutcome::plain(
            "fast-forward",
            Some(remote.clone()),
            Some(remote),
        ));
    }

    let blobs_at = |oid: &String| -> Result<BTreeMap<String, String>> {
        vault.sync_blobs_of(&vault.git.tree_of(&vault.git.commit_tree_of(oid)?)?)
    };
    let base_tree = blobs_at(&mb)?;
    let ours_tree = blobs_at(&local)?;
    let theirs_tree = blobs_at(&remote)?;

    let ours_time = vault.git.commit_time(&local)?;
    let theirs_time = vault.git.commit_time(&remote)?;
    let ours_wins = winner_key(ours_time, &local) > winner_key(theirs_time, &remote);

    let mut merged: BTreeMap<String, String> = BTreeMap::new();
    let mut conflicts: Vec<ConflictRecord> = Vec::new();
    let mut paths: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    paths.extend(base_tree.keys().cloned());
    paths.extend(ours_tree.keys().cloned());
    paths.extend(theirs_tree.keys().cloned());

    for path in paths {
        let b = base_tree.get(&path);
        let o = ours_tree.get(&path);
        let t = theirs_tree.get(&path);
        for (entry_path, oid) in merge_path(vault, &path, b, o, t, ours_wins, &mut conflicts)? {
            merged.insert(entry_path, oid);
        }
    }
    abort_point("merging");

    vault.materialize(&merged)?;
    for c in &conflicts {
        let _ = vault
            .db
            .record_conflict(&c.path, &c.conflict_copy, &c.winner);
    }

    vault.db.event(run, "committing")?;
    let tree = tree_from_blobs(&merged);
    let commit =
        vault
            .git
            .create_commit(&tree, &[local.clone(), remote.clone()], "merge origin")?;
    vault.git.update_branch(&commit)?;
    abort_point("committing");

    push(vault, run, &commit, creds)?;
    Ok(SyncOutcome {
        conflicts,
        ..SyncOutcome::plain("merge", Some(commit.clone()), Some(commit))
    })
}

fn push(
    vault: &Vault,
    run: i64,
    oid: &crate::git_backend::Oid,
    creds: Option<&crate::git_backend::Credentials>,
) -> Result<()> {
    vault.db.event(run, "pushing")?;
    vault.git.push_current(oid, creds)?;
    abort_point("pushing");
    Ok(())
}

fn fast_forward(vault: &Vault, remote: &crate::git_backend::Oid) -> Result<()> {
    let tree = flatten_blobs(&vault.git.tree_of(&vault.git.commit_tree_of(remote)?)?);
    vault.materialize(&tree)?;
    // Crash window: files are on disk but the branch still points at the old
    // tip. The next cycle re-materializes from the remote and converges.
    abort_point("materializing");
    vault.git.update_branch(remote)?;
    Ok(())
}

fn tree_from_blobs(blobs: &BTreeMap<String, String>) -> crate::git_backend::Tree {
    blobs
        .iter()
        .map(|(p, oid)| {
            (
                p.clone(),
                crate::git_backend::TreeEntry {
                    oid: oid.clone(),
                    is_dir: false,
                },
            )
        })
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn merge_path(
    vault: &Vault,
    path: &str,
    b: Option<&String>,
    o: Option<&String>,
    t: Option<&String>,
    ours_wins: bool,
    conflicts: &mut Vec<ConflictRecord>,
) -> Result<Vec<(String, String)>> {
    if o == t {
        return Ok(o
            .map(|oid| (path.to_string(), oid.clone()))
            .into_iter()
            .collect());
    }
    let ours_changed = o != b;
    let theirs_changed = t != b;
    if !ours_changed {
        return Ok(t
            .map(|oid| (path.to_string(), oid.clone()))
            .into_iter()
            .collect());
    }
    if !theirs_changed {
        return Ok(o
            .map(|oid| (path.to_string(), oid.clone()))
            .into_iter()
            .collect());
    }

    let base = b.map(|oid| vault.git.read_blob(oid)).transpose()?;
    if let (Some(o_oid), Some(t_oid)) = (o, t) {
        let ours = vault.git.read_blob(o_oid)?;
        let theirs = vault.git.read_blob(t_oid)?;
        if let Some(merged) = try_line_merge(base.as_deref().unwrap_or_default(), &ours, &theirs) {
            let oid = vault.git.write_blob(&merged)?;
            return Ok(vec![(path.to_string(), oid)]);
        }
    }

    let (winner_oid, loser_content, winner_label) = match (o, t, base) {
        (None, Some(t_oid), base) => (
            t_oid.clone(),
            base.unwrap_or_default(),
            "theirs (ours deleted)",
        ),
        (Some(o_oid), None, base) => (
            o_oid.clone(),
            base.unwrap_or_default(),
            "ours (theirs deleted)",
        ),
        (Some(o_oid), Some(t_oid), _) => {
            if ours_wins {
                (o_oid.clone(), vault.git.read_blob(t_oid)?, "ours")
            } else {
                (t_oid.clone(), vault.git.read_blob(o_oid)?, "theirs")
            }
        }
        (None, None, _) => unreachable!("both unchanged cannot reach here"),
    };

    let copy_oid = vault.git.write_blob(&loser_content)?;
    let copy_path = conflict_copy_name(path, &copy_oid);
    conflicts.push(ConflictRecord {
        path: path.to_string(),
        conflict_copy: copy_path.clone(),
        winner: winner_label.to_string(),
    });
    Ok(vec![(path.to_string(), winner_oid), (copy_path, copy_oid)])
}

/// Conflict copies must never collide: two clashes on the same note within
/// one second would otherwise overwrite each other and silently lose a
/// version (REL-3). The loser's blob oid disambiguates identical-timestamp
/// copies; identical content yields the same oid, so overwriting is harmless.
///
/// The original extension is preserved: a losing `photo.png` stays a PNG
/// (`photo.conflict-<ts>-<oid>.png`), not a `.md` file holding binary bytes
/// that the editor and search would then try to treat as Markdown.
fn conflict_copy_name(path: &str, loser_oid: &str) -> String {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default();
    let short: String = loser_oid.chars().take(7).collect();
    // Extension lives on the final segment only: `my.dir/note` must not
    // split at the directory's dot (BUG-17).
    let (dir_prefix, file) = match path.rsplit_once('/') {
        Some((dir, file)) => (format!("{dir}/"), file),
        None => (String::new(), path),
    };
    match file.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => {
            format!("{dir_prefix}{stem}.conflict-{ts}-{short}.{ext}")
        }
        _ => format!("{path}.conflict-{ts}-{short}"),
    }
}

/// Commit pending changes and push (fails if the remote has moved).
pub fn push_now(vault: &Vault, creds: Option<&crate::git_backend::Credentials>) -> Result<()> {
    let _mutation = vault_mutation_guard(vault);
    vault.commit_pending("auto: pending changes")?;
    let local = vault
        .git
        .head_oid()?
        .ok_or_else(|| anyhow!("no local history to push"))?;
    vault.git.push_current(&local, creds)
}

/// Take the remote state verbatim: fetch, materialize, move main.
/// Local-only commits are abandoned (recoverable via reflog).
pub fn take_remote(vault: &Vault, creds: Option<&crate::git_backend::Credentials>) -> Result<()> {
    let _mutation = vault_mutation_guard(vault);
    let remote = vault
        .git
        .fetch(creds)?
        .ok_or_else(|| anyhow!("no remote history to take"))?;
    fast_forward(vault, &remote)
}

/// Commit pending changes and force-push local state to the remote.
pub fn force_publish(vault: &Vault, creds: Option<&crate::git_backend::Credentials>) -> Result<()> {
    let _mutation = vault_mutation_guard(vault);
    vault.commit_pending("auto: pending changes")?;
    let local = vault
        .git
        .head_oid()?
        .ok_or_else(|| anyhow!("no local history to publish"))?;
    vault.git.force_push_current(&local, creds)
}

#[cfg(test)]
mod tests {
    use super::conflict_copy_name;

    #[test]
    fn conflict_copy_name_splits_extension_on_final_segment_only() {
        // BUG-17: dotted directory must not receive the suffix.
        let name = conflict_copy_name("my.dir/note", "abcdef1234567890");
        assert!(
            name.starts_with("my.dir/note.conflict-"),
            "extensionless note in dotted dir: {name}"
        );
        let name = conflict_copy_name("a/b/photo.png", "abcdef1234567890");
        assert!(
            name.starts_with("a/b/photo.conflict-") && name.ends_with(".png"),
            "extension preserved on final segment: {name}"
        );
        let name = conflict_copy_name("note.md", "abcdef1234567890");
        assert!(
            name.starts_with("note.conflict-") && name.ends_with(".md"),
            "{name}"
        );
    }
}
