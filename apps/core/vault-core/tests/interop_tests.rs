//! Real-git interop (REL-5, E4): a *foreign* git client (the system `git`)
//! commits behind the app's back, and the app must converge to the actual
//! filesystem/git state. No mocking: bare remote + real clones.
//!
//! `git` availability is guarded with a loud skip note; CI always has it.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;
use vault_core::sync;
use vault_core::vault::Vault;

fn git_available() -> bool {
    Command::new("git")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Run git, asserting success, returning trimmed stdout.
fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "Foreign")
        .env("GIT_AUTHOR_EMAIL", "foreign@example.com")
        .env("GIT_COMMITTER_NAME", "Foreign")
        .env("GIT_COMMITTER_EMAIL", "foreign@example.com")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .expect("spawn git");
    assert!(
        out.status.success(),
        "git {args:?} in {} failed:\n{}{}",
        dir.display(),
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// Run git expecting a boolean answer (`merge-base --is-ancestor` style).
fn git_status(dir: &Path, args: &[&str]) -> bool {
    Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn fsck_clean(repo: &Path) {
    let out = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(["fsck", "--strict", "--no-progress"])
        .output()
        .expect("spawn git fsck");
    assert!(
        out.status.success(),
        "git fsck failed in {}:\n{}",
        repo.display(),
        String::from_utf8_lossy(&out.stderr)
    );
}

fn read(v: &Vault, path: &str) -> String {
    fs::read_to_string(v.root.join(path))
        .unwrap_or_else(|e| panic!("read {path} in {}: {e}", v.root.display()))
}

fn all_md(dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).unwrap() {
        let entry = entry.unwrap();
        let name = entry.file_name().to_string_lossy().to_string();
        if entry.file_type().unwrap().is_dir() {
            if name != ".git" && name != "assets" {
                for sub in all_md(&entry.path()) {
                    out.push(format!("{name}/{sub}"));
                }
            }
        } else if name.ends_with(".md") {
            out.push(name);
        }
    }
    out.sort();
    out
}

struct Env {
    _tmp: TempDir,
    remote: PathBuf,
    foreign: PathBuf,
    a: Vault,
}

fn setup() -> Option<Env> {
    if !git_available() {
        eprintln!("SKIP interop test: the `git` CLI is not available");
        return None;
    }
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote = tmp.path().join("remote.git");
    Vault::create_remote(&remote).expect("create remote");
    let a = Vault::create(&tmp.path().join("a"), Some(remote.to_str().unwrap())).expect("vault a");
    a.write_note("seed.md", "seed\n").unwrap();
    sync::sync(&a).expect("seed push");

    // Plain `git clone` needs the bare remote's HEAD to name the branch the
    // vault actually pushes (main), like any real hosting provider sets it.
    git(&remote, &["symbolic-ref", "HEAD", "refs/heads/main"]);
    let foreign = tmp.path().join("foreign");
    git(
        tmp.path(),
        &["clone", remote.to_str().unwrap(), foreign.to_str().unwrap()],
    );
    Some(Env {
        _tmp: tmp,
        remote,
        foreign,
        a,
    })
}

/// REL-5: create/edit/rename/delete made by a foreign client are all picked
/// up by one app sync (file tree + search converge to disk state).
#[test]
fn foreign_client_mutations_are_picked_up() {
    let Some(e) = setup() else { return };

    // Round 1: create a note in a subfolder + edit the seed note.
    fs::write(e.foreign.join("seed.md"), "seed\nforeign edit\n").unwrap();
    fs::write(e.foreign.join("from-git.md"), "written by plain git\n").unwrap();
    fs::create_dir_all(e.foreign.join("dir")).unwrap();
    fs::write(e.foreign.join("dir/nested.md"), "nested from git\n").unwrap();
    git(&e.foreign, &["add", "-A"]);
    git(&e.foreign, &["commit", "-m", "foreign creates"]);
    git(&e.foreign, &["push", "origin", "main"]);
    sync::sync(&e.a).expect("app syncs foreign creates");
    assert_eq!(read(&e.a, "dir/nested.md"), "nested from git\n");

    // Round 2: rename + delete behind the app's back.
    fs::rename(e.foreign.join("from-git.md"), e.foreign.join("renamed.md")).unwrap();
    fs::remove_file(e.foreign.join("dir/nested.md")).unwrap();
    git(&e.foreign, &["add", "-A"]);
    git(&e.foreign, &["commit", "-m", "foreign rename+delete"]);
    git(&e.foreign, &["push", "origin", "main"]);
    sync::sync(&e.a).expect("app syncs foreign rename+delete");

    assert_eq!(read(&e.a, "seed.md"), "seed\nforeign edit\n");
    assert_eq!(read(&e.a, "renamed.md"), "written by plain git\n");
    assert!(!e.a.root.join("from-git.md").exists(), "rename removes old");
    assert!(
        !e.a.root.join("dir/nested.md").exists(),
        "delete propagates"
    );

    let hits = e.a.search("foreign", 20).unwrap();
    assert!(
        hits.iter().any(|h| h.path == "seed.md"),
        "search sees foreign edit: {hits:?}"
    );

    fsck_clean(&e.remote);
    fsck_clean(&e.a.root);
}

/// REL-5, reverse direction: app edits reach a plain git clone with a normal
/// pull (no app-specific state needed).
#[test]
fn app_changes_reach_the_foreign_client() {
    let Some(e) = setup() else { return };

    e.a.write_note("from-app.md", "app content\n").unwrap();
    sync::sync(&e.a).expect("app pushes");

    git(&e.foreign, &["pull", "--ff-only", "origin", "main"]);
    assert_eq!(
        fs::read_to_string(e.foreign.join("from-app.md")).unwrap(),
        "app content\n"
    );
    fsck_clean(&e.remote);
}

/// REL-3/REL-5: divergent histories merge through sync; the remote history is
/// preserved (a normal merge push, never an automatic force-push), and a
/// same-file clash keeps both versions.
#[test]
fn divergence_merges_without_rewriting_remote_history() {
    let Some(e) = setup() else { return };

    fs::write(e.foreign.join("seed.md"), "seed\nforeign version\n").unwrap();
    git(&e.foreign, &["commit", "-am", "foreign edit"]);
    git(&e.foreign, &["push", "origin", "main"]);
    let foreign_tip = git(&e.remote, &["rev-parse", "refs/heads/main"]);

    e.a.write_note("seed.md", "seed\napp version\n").unwrap();
    let out = sync::sync(&e.a).expect("merge sync");
    assert_eq!(out.action, "merge");
    assert_eq!(out.conflicts.len(), 1, "same line edited on both sides");

    let after = git(&e.remote, &["rev-parse", "refs/heads/main"]);
    assert_ne!(after, foreign_tip);
    assert!(
        git_status(
            &e.remote,
            &["merge-base", "--is-ancestor", &foreign_tip, &after]
        ),
        "foreign commit must remain an ancestor: no automatic force-push"
    );
    assert_eq!(
        git(&e.remote, &["rev-list", "--count", &after]),
        "4",
        "seed + foreign + app merge commit (foreign and app both commit)"
    );

    // Both versions survive: winner in the note, loser in the conflict copy.
    let copies: Vec<String> = all_md(&e.a.root)
        .into_iter()
        .filter(|n| n.starts_with("seed.conflict-"))
        .collect();
    assert_eq!(copies.len(), 1, "one conflict copy: {copies:?}");
    let winner = read(&e.a, "seed.md");
    let loser = read(&e.a, &copies[0]);
    assert!(
        (winner.contains("app version") && loser.contains("foreign version"))
            || (winner.contains("foreign version") && loser.contains("app version")),
        "both sides preserved: winner={winner:?} loser={loser:?}"
    );

    fsck_clean(&e.remote);
    fsck_clean(&e.a.root);
}

/// Non-overlapping edits from both sides merge cleanly (no conflict copy).
#[test]
fn non_overlapping_foreign_edits_merge_cleanly() {
    let Some(e) = setup() else { return };

    e.a.write_note("doc.md", "one\ntwo\nthree\nfour\nfive\n")
        .unwrap();
    sync::sync(&e.a).expect("push base");
    git(&e.foreign, &["pull", "--ff-only", "origin", "main"]);

    fs::write(e.foreign.join("doc.md"), "one\ntwo\nthree\nfour\nFIVE\n").unwrap();
    git(&e.foreign, &["commit", "-am", "foreign tail edit"]);
    git(&e.foreign, &["push", "origin", "main"]);

    e.a.write_note("doc.md", "ONE\ntwo\nthree\nfour\nfive\n")
        .unwrap();
    let out = sync::sync(&e.a).expect("merge");
    assert_eq!(out.action, "merge");
    assert!(out.conflicts.is_empty(), "{:?}", out.conflicts);
    assert_eq!(read(&e.a, "doc.md"), "ONE\ntwo\nthree\nfour\nFIVE\n");

    fsck_clean(&e.remote);
    fsck_clean(&e.a.root);
}
