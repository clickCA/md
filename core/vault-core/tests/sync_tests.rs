use std::fs;
use tempfile::TempDir;
use vault_core::git_backend::GitBackend;
use vault_core::sync;
use vault_core::vault::Vault;

struct Env {
    _tmp: TempDir,
    a: Vault,
    b: Vault,
}

fn setup() -> Env {
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote_dir = tmp.path().join("remote.git");
    Vault::create_remote(&remote_dir).expect("create remote");
    let remote = remote_dir.to_string_lossy().to_string();
    let a = Vault::create(&tmp.path().join("a"), Some(&remote)).expect("vault a");
    let b = Vault::create(&tmp.path().join("b"), Some(&remote)).expect("vault b");
    Env { _tmp: tmp, a, b }
}

fn note(v: &Vault, path: &str) -> String {
    fs::read_to_string(v.root.join(path))
        .unwrap_or_else(|e| panic!("read note {path} in {}: {e}", v.root.display()))
}

/// Inspect fixtures with the real git CLI (never used by the engine itself).
fn git_in(dir: &std::path::Path, args: &[&str]) -> String {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .expect("spawn git");
    assert!(
        out.status.success(),
        "git {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn conflicts(v: &Vault) -> Vec<String> {
    v.db.conflicts()
        .expect("conflicts")
        .into_iter()
        .map(|c| c.path)
        .collect()
}

#[test]
fn happy_path_alternating_edits() {
    let e = setup();

    e.a.write_note("todo.md", "first\n").unwrap();
    let out = sync::sync(&e.a).expect("a initial push");
    assert_eq!(out.action, "push (initial)");

    let out = sync::sync(&e.b).expect("b initial pull");
    assert_eq!(out.action, "fast-forward (initial)");
    assert_eq!(note(&e.b, "todo.md"), "first\n");

    e.b.write_note("todo.md", "first\nsecond\n").unwrap();
    sync::sync(&e.b).expect("b push");
    let out = sync::sync(&e.a).expect("a pull");
    assert_eq!(out.action, "fast-forward");
    assert_eq!(note(&e.a, "todo.md"), "first\nsecond\n");

    e.a.write_note("other.md", "hello\n").unwrap();
    sync::sync(&e.a).expect("a push 2");
    sync::sync(&e.b).expect("b pull 2");
    assert_eq!(note(&e.b, "other.md"), "hello\n");

    let out = sync::sync(&e.a).expect("a up to date");
    assert_eq!(out.action, "up-to-date");
}

#[test]
fn concurrent_nonoverlapping_edits_merge_cleanly() {
    let e = setup();

    e.a.write_note("doc.md", "one\ntwo\nthree\nfour\nfive\n")
        .unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    e.a.write_note("doc.md", "ONE\ntwo\nthree\nfour\nfive\n")
        .unwrap();
    sync::sync(&e.a).expect("a pushes first");

    e.b.write_note("doc.md", "one\ntwo\nthree\nfour\nFIVE\n")
        .unwrap();
    let out = sync::sync(&e.b).expect("b merges");
    assert_eq!(out.action, "merge");
    assert!(
        out.conflicts.is_empty(),
        "no conflicts expected: {:?}",
        out.conflicts
    );
    assert_eq!(note(&e.b, "doc.md"), "ONE\ntwo\nthree\nfour\nFIVE\n");

    sync::sync(&e.a).expect("a fast-forwards");
    assert_eq!(note(&e.a, "doc.md"), "ONE\ntwo\nthree\nfour\nFIVE\n");
}

#[test]
fn concurrent_overlapping_edits_produce_conflict_copy() {
    let e = setup();

    e.a.write_note("doc.md", "alpha\nbeta\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    e.a.write_note("doc.md", "alpha\nA-WINS?\n").unwrap();
    sync::sync(&e.a).expect("a pushes");

    e.b.write_note("doc.md", "alpha\nB-VERSION\n").unwrap();
    let out = sync::sync(&e.b).expect("b merges");
    assert_eq!(out.action, "merge");
    assert_eq!(out.conflicts.len(), 1);
    assert_eq!(out.conflicts[0].path, "doc.md");

    let copies: Vec<String> = fs::read_dir(&e.b.root)
        .unwrap()
        .filter_map(|d| d.ok().map(|e| e.file_name().to_string_lossy().to_string()))
        .filter(|n| n.starts_with("doc.conflict-"))
        .collect();
    assert_eq!(copies.len(), 1, "exactly one conflict copy, got {copies:?}");
    let loser = note(&e.b, &copies[0]);
    assert!(
        loser.contains("A-WINS?") || loser.contains("B-VERSION"),
        "loser version preserved: {loser:?}"
    );
    let winner = note(&e.b, "doc.md");
    assert!(
        winner.contains("A-WINS?") || winner.contains("B-VERSION"),
        "winner present: {winner:?}"
    );

    sync::sync(&e.a).expect("a catches up");
    assert!(fs::read_dir(&e.a.root).unwrap().any(|d| {
        d.ok()
            .map(|e| e.file_name().to_string_lossy().starts_with("doc.conflict-"))
            .unwrap_or(false)
    }));
    assert!(!conflicts(&e.b).is_empty(), "conflict recorded in db");
}

/// A conflict copy of a non-Markdown file keeps the original extension: a
/// losing image must stay an image, not become a `.md` note full of binary.
#[test]
fn binary_conflict_copy_keeps_its_extension() {
    let e = setup();

    e.a.write_note("photo.png", "base\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    e.a.write_note("photo.png", "ours-changed\n").unwrap();
    sync::sync(&e.a).expect("a pushes");
    e.b.write_note("photo.png", "theirs-changed\n").unwrap();
    let out = sync::sync(&e.b).expect("b merges");
    assert_eq!(out.conflicts.len(), 1, "same-line binary clash conflicts");

    let copies: Vec<String> = fs::read_dir(&e.b.root)
        .unwrap()
        .filter_map(|d| d.ok().map(|e| e.file_name().to_string_lossy().to_string()))
        .filter(|n| n.starts_with("photo.conflict-"))
        .collect();
    assert_eq!(copies.len(), 1, "exactly one conflict copy: {copies:?}");
    assert!(
        copies[0].ends_with(".png"),
        "conflict copy keeps the original extension: {copies:?}"
    );
}

#[test]
fn delete_vs_edit_edit_wins_with_conflict_copy() {
    let e = setup();

    e.a.write_note("gone.md", "precious\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    e.a.delete_note("gone.md").unwrap();
    sync::sync(&e.a).expect("a pushes deletion");

    e.b.write_note("gone.md", "precious\nedited\n").unwrap();
    let out = sync::sync(&e.b).expect("b merges");
    assert_eq!(out.action, "merge");
    assert_eq!(out.conflicts.len(), 1);

    assert_eq!(note(&e.b, "gone.md"), "precious\nedited\n");
    let copies: Vec<String> = fs::read_dir(&e.b.root)
        .unwrap()
        .filter_map(|d| d.ok().map(|e| e.file_name().to_string_lossy().to_string()))
        .filter(|n| n.starts_with("gone.conflict-"))
        .collect();
    assert_eq!(copies.len(), 1);
    assert_eq!(note(&e.b, &copies[0]), "precious\n");
}

#[test]
fn offline_then_online_single_sync_reconciles() {
    let e = setup();

    e.a.write_note("a1.md", "a1\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    e.a.write_note("a2.md", "a2\n").unwrap();
    e.a.write_note("a3.md", "a3\n").unwrap();
    e.a.write_note("a1.md", "a1-edited\n").unwrap();

    e.b.write_note("b1.md", "b1\n").unwrap();

    sync::sync(&e.a).expect("a goes online");
    let out = sync::sync(&e.b).expect("b goes online");
    assert_eq!(out.action, "merge");
    assert!(out.conflicts.is_empty());
    sync::sync(&e.a).expect("a catches up");

    for (path, want) in [
        ("a1.md", "a1-edited\n"),
        ("a2.md", "a2\n"),
        ("a3.md", "a3\n"),
        ("b1.md", "b1\n"),
    ] {
        assert_eq!(note(&e.b, path), want);
        assert_eq!(note(&e.a, path), want);
    }
}

#[test]
fn nested_paths_and_subdirectories_sync() {
    let e = setup();

    e.a.write_note("journal/2026/okt.md", "# Okt\n").unwrap();
    e.a.write_note("journal/2026/nov.md", "# Nov\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");
    assert_eq!(note(&e.b, "journal/2026/okt.md"), "# Okt\n");

    e.b.write_note("journal/2026/okt.md", "# Oktober\n")
        .unwrap();
    sync::sync(&e.b).expect("b push");
    sync::sync(&e.a).expect("a pull");
    assert_eq!(note(&e.a, "journal/2026/okt.md"), "# Oktober\n");
}

#[test]
fn respects_gitignore_when_committing() {
    let e = setup();

    e.a.write_note(".gitignore", "node_modules/\n*.log\n")
        .unwrap();
    e.a.write_note("note.md", "real content\n").unwrap();
    e.a.write_note("node_modules/junk.js", "huge dependency\n")
        .unwrap();
    e.a.write_note("debug.log", "noise\n").unwrap();

    sync::sync(&e.a).expect("a push");

    let tracked = e.a.git.head_tree().unwrap();
    let blobs = vault_core::merge::flatten_blobs(&tracked);
    assert!(blobs.contains_key("note.md"));
    assert!(blobs.contains_key(".gitignore"));
    assert!(!blobs.contains_key("node_modules/junk.js"));
    assert!(!blobs.contains_key("debug.log"));

    // note_list must not surface ignored files either
    sync::sync(&e.b).expect("b pull");
    let on_b = std::fs::read_to_string(e.b.root.join("note.md")).unwrap();
    assert_eq!(on_b, "real content\n");
    assert!(!e.b.root.join("node_modules/junk.js").exists());
}

#[test]
fn search_finds_terms_across_notes() {
    let e = setup();

    e.a.write_note("a.md", "the quick brown fox\nsecond line\n")
        .unwrap();
    e.a.write_note("dir/b.md", "brown bears sleep\n").unwrap();
    e.a.write_note("dir/c.md", "nothing relevant\n").unwrap();

    let hits = e.a.search("BROWN", 50).unwrap();
    assert_eq!(hits.len(), 2, "case-insensitive: {hits:?}");

    let hits = e.a.search("quick fox", 50).unwrap();
    assert_eq!(hits.len(), 1, "multi-term AND on one line");
    assert_eq!(hits[0].path, "a.md");
    assert_eq!(hits[0].matches[0].line, 1);

    assert!(e.a.search("zebra", 50).unwrap().is_empty());
    assert!(e.a.search("   ", 50).unwrap().is_empty());
}

#[test]
fn line_merge_unit_cases() {
    use vault_core::merge::try_line_merge;
    let clean = try_line_merge(b"a\nb\nc\n", b"A\nb\nc\n", b"a\nb\nC\n").unwrap();
    assert_eq!(clean, b"A\nb\nC\n");

    let identical = try_line_merge(b"a\nb\n", b"a\nX\n", b"a\nX\n").unwrap();
    assert_eq!(identical, b"a\nX\n");

    let disjoint_inserts = try_line_merge(b"a\nc\n", b"a\nb\nc\n", b"a\nc\nd\n").unwrap();
    assert_eq!(disjoint_inserts, b"a\nb\nc\nd\n");

    assert!(try_line_merge(b"a\nb\n", b"X\nb\n", b"Y\nb\n").is_none());
    assert!(try_line_merge(b"a\nb\n", b"a\nX\nb\n", b"a\nY\nb\n").is_none());

    let added_vs_added = try_line_merge(b"", b"new-a\n", b"new-b\n");
    assert!(added_vs_added.is_none());
}

/// REL-10: a sync that cannot push must report `error` in the journal (never
/// `ok`), keep the local commit and note intact, and converge on retry.
#[test]
fn failed_push_reports_error_and_next_sync_converges() {
    let e = setup();

    e.a.write_note("doc.md", "base\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    // Simulate the network dying only for the push leg: fetch still reads the
    // real remote, push targets a path that does not exist.
    let missing = e._tmp.path().join("gone.git");
    let status = std::process::Command::new("git")
        .args([
            "-C",
            &e.a.root.to_string_lossy(),
            "config",
            "remote.origin.pushurl",
        ])
        .arg(&missing)
        .status()
        .unwrap();
    assert!(status.success());

    e.a.write_note("doc.md", "base\nedit\n").unwrap();
    let err = sync::sync(&e.a).expect_err("rejected push must surface as an error");
    let msg = format!("{err:#}");
    assert!(!msg.is_empty());

    assert_eq!(note(&e.a, "doc.md"), "base\nedit\n", "local edit intact");
    assert!(e.a.git.head_oid().unwrap().is_some(), "local commit kept");
    let run = e.a.db.last_run().unwrap().expect("journal run");
    assert_eq!(
        run.outcome.as_deref(),
        Some("error"),
        "a failed push is never reported as success"
    );

    let status = std::process::Command::new("git")
        .args([
            "-C",
            &e.a.root.to_string_lossy(),
            "config",
            "--unset",
            "remote.origin.pushurl",
        ])
        .status()
        .unwrap();
    assert!(status.success());
    sync::sync(&e.a).expect("retry pushes");
    sync::sync(&e.b).expect("b pulls");
    assert_eq!(note(&e.b, "doc.md"), "base\nedit\n");
}

/// REL-3: sync merges divergent histories (remote commits stay ancestors);
/// only the explicit user actions rewrite history (`force-publish`) or adopt
/// the remote (`take-remote`).
#[test]
fn sync_merges_instead_of_force_pushing() {
    let e = setup();

    e.a.write_note("doc.md", "base\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    e.b.write_note("doc.md", "base\nb\n").unwrap();
    sync::sync(&e.b).expect("b pushes");
    let b_tip = e.b.git.head_oid().unwrap().unwrap();

    e.a.write_note("doc.md", "base\na\n").unwrap();
    let out = sync::sync(&e.a).expect("a merges");
    assert_eq!(out.action, "merge");

    let remote = e.a.git.remote_branch_oid("main").unwrap().unwrap();
    assert_eq!(
        e.a.git.merge_base(&b_tip, &remote).unwrap(),
        Some(b_tip),
        "b's commit must remain an ancestor: no automatic force-push"
    );
}

#[test]
fn explicit_force_publish_rewrites_and_take_remote_adopts() {
    let e = setup();

    e.a.write_note("doc.md", "base\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    e.b.write_note("doc.md", "base\nb\n").unwrap();
    sync::sync(&e.b).expect("b pushes");
    let b_tip = e.b.git.head_oid().unwrap().unwrap();

    // a has not fetched; force-publish is explicit and may rewrite the remote.
    sync::force_publish(&e.a, None).expect("force publish");
    let remote_dir = e._tmp.path().join("remote.git");
    let remote_tip = git_in(&remote_dir, &["rev-parse", "refs/heads/main"]);
    assert_eq!(
        remote_tip,
        e.a.git.head_oid().unwrap().unwrap(),
        "force-publish made the remote match local"
    );
    assert_eq!(
        git_in(&remote_dir, &["rev-list", "--count", "refs/heads/main"]),
        "1",
        "b's commit was dropped by the explicit rewrite"
    );
    assert_ne!(remote_tip, b_tip);

    // take-remote is the opposite resolution: adopt the remote verbatim.
    e.b.write_note("doc.md", "base\nb2\n").unwrap();
    sync::sync(&e.b).expect("b pushes again");
    let b2_tip = e.b.git.head_oid().unwrap().unwrap();
    sync::take_remote(&e.a, None).expect("take remote");
    assert_eq!(e.a.git.head_oid().unwrap(), Some(b2_tip));
    assert_eq!(note(&e.a, "doc.md"), "base\nb2\n");
}

/// Regression (2026-10-31 vault incident): a remote branch literally named
/// `HEAD` is mapped by the fetch refspec onto `refs/remotes/origin/HEAD`,
/// which used to shadow the real `main` tip in `remote_main_oid()`. Every
/// sync then believed the remote never moved, skipped the merge, and pushed
/// a doomed non-fast-forward lineage over the true remote tip.
#[test]
fn stale_remote_head_branch_does_not_shadow_main() {
    let e = setup();

    e.a.write_note("doc.md", "one\ntwo\nthree\nfour\nfive\n")
        .unwrap();
    sync::sync(&e.a).expect("a initial push");
    sync::sync(&e.b).expect("b pull");

    // Plant the trap: a stale branch named `HEAD` on the remote, pointing at
    // the *old* tip. (`git branch` rejects the name; ref plumbing allows it.)
    let stale = e.a.git.remote_branch_oid("main").unwrap().unwrap();
    let remote_dir = e._tmp.path().join("remote.git");
    let out = std::process::Command::new("git")
        .args([
            "--git-dir",
            &remote_dir.to_string_lossy(),
            "update-ref",
            "refs/heads/HEAD",
            &stale,
        ])
        .output()
        .expect("git update-ref");
    assert!(out.status.success(), "planting HEAD branch failed");

    e.b.write_note("doc.md", "one\ntwo\nthree\nfour\nFIVE\n")
        .unwrap();
    sync::sync(&e.b).expect("b pushes its edit");

    e.a.write_note("doc.md", "ONE\ntwo\nthree\nfour\nfive\n")
        .unwrap();
    let out = sync::sync(&e.a).expect("a must merge with the real main tip");
    assert_eq!(out.action, "merge", "a must take the merge path, not push");
    assert_eq!(note(&e.a, "doc.md"), "ONE\ntwo\nthree\nfour\nFIVE\n");

    sync::sync(&e.b).expect("b converges");
    assert_eq!(note(&e.b, "doc.md"), "ONE\ntwo\nthree\nfour\nFIVE\n");
}

/// Clone primitive: a vault created with only a remote, then pulled — the
/// `(None, Some(r))` fast-forward path that backs `vault_clone` on mobile.
#[test]
fn clone_materializes_remote_content() {
    let e = setup();

    e.a.write_note("readme.md", "# hello\n").unwrap();
    e.a.write_note("folder/notes.md", "deep\n").unwrap();
    sync::sync(&e.a).expect("a initial push");
    let remote = e.a.git.remote_url().unwrap().unwrap();

    let c = Vault::create(&e._tmp.path().join("c"), Some(&remote)).expect("open clone target");
    let out = vault_core::sync::clone_with(&c, None).expect("clone");

    assert_eq!(out.action, "fast-forward (initial)");
    assert_eq!(note(&c, "readme.md"), "# hello\n");
    assert_eq!(note(&c, "folder/notes.md"), "deep\n");
    let head = c.git.head_oid().unwrap();
    assert_eq!(head, Some(out.head.clone().unwrap()));
    // clone adopts the remote tip with no spurious local commit
    assert_eq!(
        c.git.remote_branch_oid("main").unwrap(),
        Some(out.head.unwrap())
    );
}

/// `git clone` of a repo with no commits succeeds (empty working tree, remote
/// configured); `vault_clone` must match that instead of erroring on the
/// "nothing to sync" branch.
#[test]
fn clone_tolerates_empty_remote() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote_dir = tmp.path().join("empty.git");
    Vault::create_remote(&remote_dir).expect("create empty remote");
    let remote = remote_dir.to_string_lossy().to_string();

    let c = Vault::create(&tmp.path().join("c"), Some(&remote)).expect("open clone target");
    let out = vault_core::sync::clone_with(&c, None).expect("clone of empty remote");

    assert_eq!(out.action, "clone (empty remote)");
    assert!(c.git.head_oid().unwrap().is_none(), "no local history");
    assert!(
        c.git.remote_branch_oid("main").unwrap().is_none(),
        "remote stays empty"
    );
    assert_eq!(
        c.git.remote_url().unwrap(),
        Some(remote),
        "remote still configured"
    );
}

#[test]
fn clone_propagates_transport_failure_instead_of_empty_remote() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote = tmp.path().join("missing.git").to_string_lossy().to_string();

    let c = Vault::create(&tmp.path().join("c"), Some(&remote)).expect("open clone target");
    let err = vault_core::sync::clone_with(&c, None)
        .expect_err("a failed fetch must not be reported as a successful empty-remote clone");
    assert!(
        !err.to_string().contains("empty remote"),
        "transport failure must surface, got: {err}"
    );
    assert!(
        c.git.head_oid().unwrap().is_none(),
        "nothing may be committed on a failed clone"
    );
}

/// REL-4/REL-10: a merge that cannot materialize (disk/permission failure)
/// leaves the vault valid, reports `error` in the journal, and the next sync
/// converges once the obstacle is gone.
#[cfg(unix)]
#[test]
fn materialize_failure_keeps_vault_valid_and_retry_converges() {
    use std::os::unix::fs::PermissionsExt;

    let e = setup();
    e.a.write_note("sub/doc.md", "one\ntwo\n").unwrap();
    sync::sync(&e.a).expect("a push");
    sync::sync(&e.b).expect("b pull");

    e.a.write_note("sub/doc.md", "one\nA\n").unwrap();
    sync::sync(&e.a).expect("a pushes");

    e.b.write_note("sub/doc.md", "one\nB\n").unwrap();

    let sub = e.b.root.join("sub");
    fs::set_permissions(&sub, fs::Permissions::from_mode(0o555)).unwrap();
    // Root ignores directory permissions; only assert where the fault is real.
    let probe = sub.join("probe");
    if fs::write(&probe, "x").is_ok() {
        let _ = fs::remove_file(&probe);
        fs::set_permissions(&sub, fs::Permissions::from_mode(0o755)).unwrap();
        eprintln!("SKIP materialize-failure test: running as root");
        return;
    }

    sync::sync(&e.b).expect_err("materialize must fail on a read-only dir");
    assert_eq!(note(&e.b, "sub/doc.md"), "one\nB\n", "local content intact");
    let run = e.b.db.last_run().unwrap().expect("journal run");
    assert_eq!(
        run.outcome.as_deref(),
        Some("error"),
        "a failed materialize is never reported as success"
    );

    fs::set_permissions(&sub, fs::Permissions::from_mode(0o755)).unwrap();
    sync::sync(&e.b).expect("retry converges");
    sync::sync(&e.a).expect("a catches up");
    assert_eq!(note(&e.a, "sub/doc.md"), note(&e.b, "sub/doc.md"));

    let copies = fs::read_dir(&sub)
        .unwrap()
        .filter_map(|d| d.ok().map(|e| e.file_name().to_string_lossy().to_string()))
        .filter(|n| n.starts_with("doc.conflict-"))
        .count();
    assert_eq!(copies, 1, "conflict copy materialized after recovery");
}
