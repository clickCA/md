//! Long-duration soak targets (issue #69). Gated behind `SOAK=1` so
//! `make test` stays fast; the nightly tier runs `make soak`:
//!
//! - 100 consecutive sync cycles across two clones
//! - a 10k-note workspace: write → list → search → sync
//! - 100 open/read/close restart cycles
//!
//! These are engineering targets, not claims about capacity: a failure here
//! is a finding to fix or explain, not a reason to lower the target quietly.

use std::fs;
use tempfile::TempDir;
use vault_core::git_backend::GitBackend;
use vault_core::merge::flatten_blobs;
use vault_core::sync;
use vault_core::vault::Vault;

fn soak_enabled() -> bool {
    if std::env::var("SOAK").is_err() {
        eprintln!("SKIP soak target: set SOAK=1 (or run `make soak`) to run it.");
        return false;
    }
    true
}

/// Remote + two clones, one synced seed note.
fn two_clones() -> (TempDir, Vault, Vault) {
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote_dir = tmp.path().join("remote.git");
    Vault::create_remote(&remote_dir).expect("remote");
    let remote = remote_dir.to_string_lossy().to_string();
    let a = Vault::create(&tmp.path().join("a"), Some(&remote)).expect("a");
    let b = Vault::create(&tmp.path().join("b"), Some(&remote)).expect("b");
    a.write_note("seed.md", "seed\n").expect("seed");
    sync::sync(&a).expect("initial push");
    sync::sync(&b).expect("initial pull");
    (tmp, a, b)
}

#[test]
fn hundred_sync_cycles_converge() {
    if !soak_enabled() {
        return;
    }
    let (_tmp, a, b) = two_clones();

    for i in 0..100 {
        // A → B every cycle…
        a.write_note(&format!("notes/a-{i}.md"), &format!("a cycle {i}\n"))
            .expect("a write");
        sync::sync(&a).expect("a sync");
        sync::sync(&b).expect("b sync");
        assert_eq!(
            fs::read_to_string(b.root.join(format!("notes/a-{i}.md"))).expect("b read"),
            format!("a cycle {i}\n"),
            "cycle {i}: B missed A's note"
        );

        // …and B → A on odd cycles.
        if i % 2 == 1 {
            b.write_note(&format!("notes/b-{i}.md"), &format!("b cycle {i}\n"))
                .expect("b write");
            sync::sync(&b).expect("b sync 2");
            sync::sync(&a).expect("a sync 2");
        }
    }

    // Converged, clean, and the journal survived 200+ runs.
    let tree_a = flatten_blobs(&a.fs_tree().expect("a tree"));
    let tree_b = flatten_blobs(&b.fs_tree().expect("b tree"));
    assert_eq!(tree_a, tree_b, "clones diverged after 100 cycles");
    assert_eq!(tree_a, flatten_blobs(&a.git.head_tree().expect("a head")));
    assert_eq!(tree_b, flatten_blobs(&b.git.head_tree().expect("b head")));
    assert!(
        a.db.last_run().expect("journal").is_some(),
        "journal must record the cycles"
    );
}

#[test]
fn ten_thousand_note_workspace_round_trips() {
    if !soak_enabled() {
        return;
    }
    // SOAK_NOTES overrides for a quick local run; the nightly target is 10k.
    let notes: usize = std::env::var("SOAK_NOTES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(10_000);
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote_dir = tmp.path().join("remote.git");
    Vault::create_remote(&remote_dir).expect("remote");
    let remote = remote_dir.to_string_lossy().to_string();
    let v = Vault::create(&tmp.path().join("v"), Some(&remote)).expect("vault");

    for i in 0..notes {
        v.write_note(
            &format!("notes/n-{i:05}.md"),
            &format!("# Note {i}\n\ntopic token{i} shared word\n"),
        )
        .expect("write");
    }

    let files = v.fs_files().expect("list");
    assert_eq!(files.len(), notes, "every note must be listed");

    let exact = v
        .search(&format!("token{}", notes - 1), 10)
        .expect("search");
    assert_eq!(exact.len(), 1, "exact token finds exactly its note");
    let common = v.search("shared", 50).expect("search common");
    assert_eq!(common.len(), 50, "common term fills the limit");

    sync::sync(&v).expect("sync the whole workspace");
    assert_eq!(
        flatten_blobs(&v.fs_tree().expect("tree")),
        flatten_blobs(&v.git.head_tree().expect("head")),
        "workspace must be clean after sync"
    );
}

#[test]
fn hundred_restart_cycles() {
    if !soak_enabled() {
        return;
    }
    let tmp = tempfile::tempdir().expect("tempdir");
    let root = tmp.path().join("v");
    {
        let v = Vault::create(&root, None).expect("create");
        v.write_note("a.md", "ping\n").expect("seed");
    }

    for i in 0..100 {
        // Each cycle is a fresh open (new SQLite connection + git repo),
        // one read through each layer, then close.
        let v = Vault::open(&root).expect("reopen");
        assert_eq!(
            fs::read_to_string(v.root.join("a.md")).expect("read"),
            "ping\n",
            "restart cycle {i}"
        );
        v.db.last_run().expect("journal readable");
        v.search("ping", 5).expect("search usable");
    }
}
