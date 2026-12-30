use std::path::Path;

use git2::{
    build::{CheckoutBuilder, RepoBuilder},
    BranchType, Cred, FetchOptions, IndexAddOption, PushOptions, RemoteCallbacks, Repository,
    Signature, StatusOptions,
};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStatusItem {
    pub path: String,
    pub status: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoStateDto {
    pub branch: String,
    pub branches: Vec<String>,
    pub ahead: usize,
    pub behind: usize,
    pub changes: Vec<FileStatusItem>,
    pub has_conflicts: bool,
}

fn str_err(err: git2::Error) -> String {
    err.to_string()
}

fn signature() -> Result<Signature<'static>, String> {
    Signature::now("md", "md@local").map_err(str_err)
}

fn current_branch(repo: &Repository) -> Result<String, String> {
    match repo.head() {
        Ok(head) => Ok(head.shorthand().unwrap_or("main").to_string()),
        // Unborn branch (fresh repo with no commits yet).
        Err(_) => Ok("main".to_string()),
    }
}

fn make_callbacks<'a>(token: &'a str) -> RemoteCallbacks<'a> {
    let mut callbacks = RemoteCallbacks::new();
    callbacks.credentials(move |_url, _username, _allowed| Cred::userpass_plaintext("git", token));
    callbacks
}

/// Builds the snapshot the UI renders: branch list, ahead/behind, dirty files
/// and whether the working tree has conflicts.
pub(crate) fn repo_state(repo: &Repository) -> Result<RepoStateDto, String> {
    let branch = current_branch(repo)?;

    let mut branches = Vec::new();
    for entry in repo.branches(Some(BranchType::Local)).map_err(str_err)? {
        let (branch_ref, _) = entry.map_err(str_err)?;
        if let Some(name) = branch_ref.name().map_err(str_err)? {
            branches.push(name.to_string());
        }
    }

    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false);

    let statuses = repo.statuses(Some(&mut options)).map_err(str_err)?;
    let mut changes = Vec::new();
    let mut has_conflicts = false;

    for entry in statuses.iter() {
        let status = entry.status();
        let code = if status.is_conflicted() {
            has_conflicts = true;
            "C"
        } else if status.is_wt_new() || status.is_index_new() {
            "U"
        } else if status.is_wt_modified()
            || status.is_index_modified()
            || status.is_wt_deleted()
            || status.is_index_deleted()
            || status.is_wt_renamed()
            || status.is_index_renamed()
            || status.is_wt_typechange()
            || status.is_index_typechange()
        {
            "M"
        } else {
            continue;
        };

        if let Some(path) = entry.path() {
            // Hidden files (.gitignore, .gitattributes, .app-cache, …) are not
            // notes: keep them out of the badge, changed list and diffs.
            if path.split('/').any(|part| part.starts_with('.')) {
                continue;
            }
            changes.push(FileStatusItem {
                path: path.to_string(),
                status: code.to_string(),
            });
        }
    }

    let (ahead, behind) = ahead_behind(repo, &branch);

    Ok(RepoStateDto {
        branch,
        branches,
        ahead,
        behind,
        changes,
        has_conflicts,
    })
}

fn ahead_behind(repo: &Repository, branch: &str) -> (usize, usize) {
    let local = match repo.head().ok().and_then(|head| head.target()) {
        Some(id) => id,
        None => return (0, 0),
    };
    let remote = match repo
        .revparse_single(&format!("origin/{branch}"))
        .ok()
        .and_then(|object| object.as_commit().map(|commit| commit.id()))
    {
        Some(id) => id,
        None => return (0, 0),
    };
    repo.graph_ahead_behind(local, remote).unwrap_or((0, 0))
}

fn fetch_origin(repo: &Repository, branch: &str, token: &str) -> Result<(), String> {
    let mut remote = repo.find_remote("origin").map_err(str_err)?;
    let mut options = FetchOptions::new();
    options.remote_callbacks(make_callbacks(token));
    remote
        .fetch(&[branch], Some(&mut options), None)
        .map_err(str_err)?;
    // Every fetch writes a pack and libgit2 has no maintenance API: repack
    // once the odb crosses the limits. Never fail the fetch for maintenance.
    let _ = odb_maintenance::consolidate_if_needed(repo);
    Ok(())
}

fn push_branch(repo: &Repository, branch: &str, token: &str) -> Result<(), String> {
    let mut remote = repo.find_remote("origin").map_err(str_err)?;
    let refspec = format!("refs/heads/{branch}:refs/heads/{branch}");
    let mut options = PushOptions::new();
    options.remote_callbacks(make_callbacks(token));
    remote
        .push(&[refspec.as_str()], Some(&mut options))
        .map_err(str_err)?;
    Ok(())
}

#[tauri::command]
pub fn get_repo_state(vault_path: String) -> Result<RepoStateDto, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;
    repo_state(&repo)
}

#[tauri::command]
pub fn clone_repo(
    remote_url: String,
    target_path: String,
    token: String,
) -> Result<RepoStateDto, String> {
    let mut fetch_options = FetchOptions::new();
    fetch_options.remote_callbacks(make_callbacks(&token));

    let mut builder = RepoBuilder::new();
    builder.fetch_options(fetch_options);
    builder
        .clone(&remote_url, Path::new(&target_path))
        .map_err(|err| format!("Clone failed: {err}"))?;

    let repo = Repository::open(&target_path).map_err(str_err)?;
    repo_state(&repo)
}

#[tauri::command]
pub fn init_local_repo(target_path: String) -> Result<RepoStateDto, String> {
    std::fs::create_dir_all(&target_path).map_err(|err| err.to_string())?;
    let repo = Repository::init(&target_path).map_err(str_err)?;
    // Point HEAD at main even before the first commit exists.
    repo.set_head("refs/heads/main").map_err(str_err)?;
    repo_state(&repo)
}

#[tauri::command]
pub fn fetch(vault_path: String, token: String) -> Result<RepoStateDto, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;
    let branch = current_branch(&repo)?;
    fetch_origin(&repo, &branch, &token)?;
    repo_state(&repo)
}

#[tauri::command]
pub fn pull_rebase(vault_path: String, token: String) -> Result<RepoStateDto, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;
    let branch = current_branch(&repo)?;

    fetch_origin(&repo, &branch, &token)?;

    let fetch_head = repo.find_reference("FETCH_HEAD").map_err(str_err)?;
    let fetch_commit = repo
        .reference_to_annotated_commit(&fetch_head)
        .map_err(str_err)?;
    let (analysis, _) = repo.merge_analysis(&[&fetch_commit]).map_err(str_err)?;

    if analysis.is_up_to_date() {
        return repo_state(&repo);
    }

    let refname = format!("refs/heads/{branch}");

    if analysis.is_unborn() {
        repo.reference(&refname, fetch_commit.id(), true, "Initial checkout")
            .map_err(str_err)?;
        repo.set_head(&refname).map_err(str_err)?;
        repo.checkout_head(Some(CheckoutBuilder::default().force()))
            .map_err(str_err)?;
        return repo_state(&repo);
    }

    if analysis.is_fast_forward() {
        {
            let mut reference = repo.find_reference(&refname).map_err(str_err)?;
            reference
                .set_target(fetch_commit.id(), "Fast-forward")
                .map_err(str_err)?;
        }
        repo.set_head(&refname).map_err(str_err)?;
        repo.checkout_head(Some(CheckoutBuilder::default().force()))
            .map_err(str_err)?;
        return repo_state(&repo);
    }

    // Divergent history: rebase the local branch onto the fetched tip.
    let mut rebase = repo
        .rebase(None, Some(&fetch_commit), None, None)
        .map_err(str_err)?;
    let sig = signature()?;

    while let Some(operation) = rebase.next() {
        operation.map_err(str_err)?;
        if repo.index().map_err(str_err)?.has_conflicts() {
            // Leave the markers in the working tree and keep the rebase open;
            // the conflict resolver in the UI takes over from here.
            return repo_state(&repo);
        }
        rebase.commit(None, &sig, None).map_err(str_err)?;
    }
    rebase.finish(None).map_err(str_err)?;

    repo_state(&repo)
}

#[tauri::command]
pub fn commit_and_push(
    vault_path: String,
    message: String,
    token: String,
) -> Result<RepoStateDto, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;
    let branch = current_branch(&repo)?;

    let mut index = repo.index().map_err(str_err)?;
    index
        .add_all(["*"].iter(), IndexAddOption::DEFAULT, None)
        .map_err(str_err)?;
    index.write().map_err(str_err)?;

    if index.has_conflicts() {
        return Err("Cannot commit while the index has unresolved conflicts".to_string());
    }

    let tree_id = index.write_tree().map_err(str_err)?;
    let tree = repo.find_tree(tree_id).map_err(str_err)?;
    let sig = signature()?;
    let parent = repo.head().ok().and_then(|head| head.peel_to_commit().ok());

    let message = message.trim();
    let message = if message.is_empty() {
        "Update notes"
    } else {
        message
    };

    let nothing_to_commit = parent
        .as_ref()
        .map(|commit| commit.tree_id() == tree_id)
        .unwrap_or(false);

    if !nothing_to_commit {
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &parents)
            .map_err(str_err)?;
    }

    push_branch(&repo, &branch, &token)?;
    repo_state(&repo)
}

#[tauri::command]
pub fn checkout_branch(
    vault_path: String,
    name: String,
    auto_stash: bool,
) -> Result<RepoStateDto, String> {
    let mut repo = Repository::open(&vault_path).map_err(str_err)?;

    if repo.find_branch(&name, BranchType::Local).is_err() {
        return Err(format!("Unknown branch: {name}"));
    }

    if auto_stash {
        let mut options = StatusOptions::new();
        options.include_untracked(true).recurse_untracked_dirs(true);
        let dirty = repo
            .statuses(Some(&mut options))
            .map_err(str_err)?
            .iter()
            .any(|entry| !entry.status().is_empty());
        if dirty {
            let sig = signature()?;
            repo.stash_save(&sig, "auto-stash before checkout", None)
                .map_err(str_err)?;
        }
    }

    let refname = format!("refs/heads/{name}");
    repo.set_head(&refname).map_err(str_err)?;
    repo.checkout_head(Some(CheckoutBuilder::default().safe()))
        .map_err(str_err)?;
    repo_state(&repo)
}

#[tauri::command]
pub fn create_branch(vault_path: String, name: String) -> Result<RepoStateDto, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;
    let head = repo
        .head()
        .map_err(str_err)?
        .peel_to_commit()
        .map_err(str_err)?;
    repo.branch(&name, &head, false).map_err(str_err)?;

    let refname = format!("refs/heads/{name}");
    repo.set_head(&refname).map_err(str_err)?;
    repo.checkout_head(Some(CheckoutBuilder::default().safe()))
        .map_err(str_err)?;
    repo_state(&repo)
}

#[tauri::command]
pub fn mark_resolved(vault_path: String, rel_path: String, content: String) -> Result<(), String> {
    let full_path = crate::fs::safe_join(Path::new(&vault_path), &rel_path)?;
    if let Some(parent) = full_path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    std::fs::write(&full_path, content).map_err(|err| err.to_string())?;

    let repo = Repository::open(&vault_path).map_err(str_err)?;
    let mut index = repo.index().map_err(str_err)?;
    index.add_path(Path::new(&rel_path)).map_err(str_err)?;
    index.write().map_err(str_err)?;
    Ok(())
}

#[tauri::command]
pub fn continue_rebase_or_merge(vault_path: String) -> Result<RepoStateDto, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;

    if let Ok(mut rebase) = repo.open_rebase(None) {
        if repo.index().map_err(str_err)?.has_conflicts() {
            return Err("Conflicts remain in the index".to_string());
        }
        let sig = signature()?;
        // Commit the step that was paused on a conflict.
        rebase.commit(None, &sig, None).map_err(str_err)?;

        while let Some(operation) = rebase.next() {
            operation.map_err(str_err)?;
            if repo.index().map_err(str_err)?.has_conflicts() {
                return repo_state(&repo);
            }
            rebase.commit(None, &sig, None).map_err(str_err)?;
        }
        rebase.finish(None).map_err(str_err)?;
        return repo_state(&repo);
    }

    if repo.state() == git2::RepositoryState::Merge {
        let mut index = repo.index().map_err(str_err)?;
        if index.has_conflicts() {
            return Err("Conflicts remain in the index".to_string());
        }
        let tree_id = index.write_tree().map_err(str_err)?;
        let tree = repo.find_tree(tree_id).map_err(str_err)?;
        let sig = signature()?;
        let head_commit = repo
            .head()
            .map_err(str_err)?
            .peel_to_commit()
            .map_err(str_err)?;
        let merge_head = repo
            .find_reference("MERGE_HEAD")
            .map_err(str_err)?
            .peel_to_commit()
            .map_err(str_err)?;
        repo.commit(
            Some("HEAD"),
            &sig,
            &sig,
            "Merge conflict resolution",
            &tree,
            &[&head_commit, &merge_head],
        )
        .map_err(str_err)?;
        repo.cleanup_state().map_err(str_err)?;
        return repo_state(&repo);
    }

    repo_state(&repo)
}

#[tauri::command]
pub fn abort_rebase_or_merge(vault_path: String) -> Result<RepoStateDto, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;

    if let Ok(mut rebase) = repo.open_rebase(None) {
        rebase.abort().map_err(str_err)?;
    } else if repo.state() == git2::RepositoryState::Merge {
        repo.cleanup_state().map_err(str_err)?;
    }

    repo_state(&repo)
}

/// Content of `rel_path` at HEAD, or `None` when the file is untracked or the
/// repository has no commits yet. Powers the diff viewer.
#[tauri::command]
pub fn read_file_at_head(vault_path: String, rel_path: String) -> Result<Option<String>, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;
    let head = match repo.head() {
        Ok(head) => head,
        Err(_) => return Ok(None),
    };
    let tree = head.peel_to_tree().map_err(str_err)?;
    let entry = match tree.get_path(Path::new(&rel_path)) {
        Ok(entry) => entry,
        Err(_) => return Ok(None),
    };
    let object = entry.to_object(&repo).map_err(str_err)?;
    let blob = match object.as_blob() {
        Some(blob) => blob,
        None => return Ok(None),
    };
    Ok(Some(String::from_utf8_lossy(blob.content()).into_owned()))
}

#[tauri::command]
pub fn get_remote_url(vault_path: String) -> Result<Option<String>, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;
    // Bind the Remote before returning so its borrow of `repo` ends first.
    let remote = match repo.find_remote("origin") {
        Ok(remote) => remote,
        Err(_) => return Ok(None),
    };
    Ok(remote.url().map(|url| url.to_string()))
}

/// Attaches or updates `origin` for a local-only vault and optionally pushes
/// the current branch, setting its upstream so ahead/behind works immediately.
#[tauri::command]
pub fn set_remote_url(
    vault_path: String,
    remote_url: String,
    token: String,
    initial_push: bool,
) -> Result<RepoStateDto, String> {
    let repo = Repository::open(&vault_path).map_err(str_err)?;

    if repo.find_remote("origin").is_ok() {
        repo.remote_set_url("origin", &remote_url)
            .map_err(str_err)?;
    } else {
        repo.remote("origin", &remote_url).map_err(str_err)?;
    }

    if initial_push {
        // "Commit & push my notes now" covers both a fresh vault with no
        // commits and a local-only vault that already has earlier commits plus
        // newer uncommitted notes.
        let mut index = repo.index().map_err(str_err)?;
        index
            .add_all(["*"].iter(), IndexAddOption::DEFAULT, None)
            .map_err(str_err)?;
        index.write().map_err(str_err)?;
        if index.has_conflicts() {
            return Err("Cannot commit while the index has unresolved conflicts".to_string());
        }

        let tree_id = index.write_tree().map_err(str_err)?;
        let tree = repo.find_tree(tree_id).map_err(str_err)?;
        let sig = signature()?;
        let parent = repo.head().ok().and_then(|head| head.peel_to_commit().ok());
        match parent {
            None => {
                repo.commit(Some("HEAD"), &sig, &sig, "Initial vault commit", &tree, &[])
                    .map_err(str_err)?;
            }
            Some(parent) if parent.tree_id() != tree_id => {
                repo.commit(Some("HEAD"), &sig, &sig, "Update notes", &tree, &[&parent])
                    .map_err(str_err)?;
            }
            Some(_) => {}
        }

        let branch = current_branch(&repo)?;
        push_branch(&repo, &branch, &token).map_err(|err| format!("Initial push failed: {err}"))?;

        let mut local_branch = repo
            .find_branch(&branch, BranchType::Local)
            .map_err(str_err)?;
        local_branch
            .set_upstream(Some(&format!("origin/{branch}")))
            .map_err(str_err)?;
    }

    repo_state(&repo)
}
