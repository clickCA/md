//! vault-client contract tests: the application layer the Tauri commands
//! and FFI both delegate to. Codes must match docs/api.md vocabulary.

use std::path::Path;
use vault_client::dto::vault_status;
use vault_client::ops::*;
use vault_client::{ClientError, Credentials};

#[test]
fn lifecycle_probe_status_and_notes() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");

    let probe = vault_probe(&root);
    assert!(!probe.exists && !probe.is_vault);

    let status = vault_make(&root, None).unwrap();
    assert_eq!(status.root, root.to_string_lossy());
    assert!(!status.pending);

    let probe = vault_probe(&root);
    assert!(probe.is_vault && probe.note_count == Some(0));

    note_write(&root, "a.md", "# Alpha\nbody\n", None).unwrap();
    assert_eq!(note_list(&root).unwrap(), vec!["a.md".to_string()]);
    assert_eq!(note_read(&root, "a.md").unwrap(), "# Alpha\nbody\n");

    let status = vault_status(&root).unwrap();
    assert!(status.pending, "uncommitted note must pend");

    let hits = search_notes(&root, "alpha").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].matches[0].line, 1);

    let snapshot = note_snapshot(&root).unwrap();
    assert_eq!(snapshot.len(), 1);
    assert_eq!(
        snapshot[0].committed, None,
        "untracked has no committed base"
    );

    // Guarded write: wrong base -> stale, disk untouched.
    let err = note_write(&root, "a.md", "v2\n", Some("someone else\n")).unwrap_err();
    assert_eq!(err.code, "stale");
    assert_eq!(note_read(&root, "a.md").unwrap(), "# Alpha\nbody\n");

    // Containment (REL-11) enforced by the engine underneath.
    let err = note_write(&root, "../evil.md", "x", None).unwrap_err();
    assert_eq!(err.code, "path-escape");

    note_move(&root, "a.md", "deep/b.md").unwrap();
    assert_eq!(note_list(&root).unwrap(), vec!["deep/b.md".to_string()]);
    note_delete(&root, "deep/b.md").unwrap();
    assert!(note_list(&root).unwrap().is_empty());
}

#[test]
fn git_state_without_remote_and_history_after_sync() {
    let dir = tempfile::tempdir().unwrap();
    let remote = dir.path().join("remote.git");
    vault_core::Vault::create_remote(&remote).unwrap();
    let root = dir.path().join("v");
    vault_make(&root, Some(remote.to_str().unwrap())).unwrap();

    let state = git_state_cmd(&root).unwrap();
    assert_eq!(state.branch, "main");
    assert_eq!(state.relation, "empty");

    note_write(&root, "h.md", "history me\n", None).unwrap();
    let outcome = vault_sync(&root, None).unwrap();
    assert!(!outcome.action.is_empty());

    let state = git_state_cmd(&root).unwrap();
    assert_eq!(state.relation, "in-sync");

    let history = note_history(&root, "h.md", None).unwrap();
    assert!(!history.is_empty(), "sync must have committed h.md");
    assert_eq!(history[0].change, "added");

    // Restore round-trip: edit, restore revision, content returns.
    let oid = history[0].oid.clone();
    note_write(&root, "h.md", "changed\n", None).unwrap();
    note_restore(&root, "h.md", &oid, "added").unwrap();
    assert_eq!(note_read(&root, "h.md").unwrap(), "history me\n");

    let err = note_revision(&root, "h.md", &oid, "bogus").unwrap_err();
    assert_eq!(err.code, "invalid-input");
    let _ = Credentials {
        username: "u".into(),
        password: "p".into(),
    };
    let _ = ClientError::vault("x");
    let _ = Path::new(&root);
}

#[test]
fn slug_and_name_rules_match_legacy() {
    assert_eq!(safe_name("My Notes"), "My-Notes");
    assert_eq!(safe_name(".."), "vault");
    assert_eq!(
        slug_from_url("https://github.com/owner/notes.git"),
        "owner-notes"
    );
    assert!(validate_remote_url("https://github.com/o/r.git").is_ok());
    assert!(validate_remote_url("git@github.com:o/r.git").is_err());
    assert!(validate_remote_url("ssh://git@host:2222/r").is_err());
}

#[test]
fn save_image_on_fresh_vault_creates_assets_dir() {
    // BUG-02: pre-refactor legacy created assets/; the port dropped it.
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");
    vault_make(&root, None).unwrap();
    let rel = save_image(&root, "aGVsbG8=", "png").unwrap();
    assert!(rel.starts_with("assets/paste-"), "{rel}");
    assert!(root.join(&rel).exists());
    // Second save in the same millisecond must not collide/overwrite.
    let rel2 = save_image(&root, "d29ybGQ=", "png").unwrap();
    assert_ne!(rel, rel2);
    assert!(root.join(&rel2).exists());
}

#[test]
fn snapshot_skips_invalid_utf8_notes() {
    // BUG-07: snapshot must never report an empty-clean entry for
    // non-UTF-8 content (autosave would destroy the bytes).
    let (dir, root) = {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("v");
        vault_make(&root, None).unwrap();
        (dir, root)
    };
    note_write(&root, "text.md", "ok\n", None).unwrap();
    std::fs::write(root.join("bin.md"), [0xFFu8, b'a', 0x80, b'\n']).unwrap();
    let snapshot = note_snapshot(&root).unwrap();
    let paths: Vec<&str> = snapshot.iter().map(|n| n.path.as_str()).collect();
    assert_eq!(
        paths,
        vec!["text.md"],
        "invalid-UTF-8 note must be skipped, not emptied"
    );
    let _ = dir;
}

#[test]
fn conflicts_clear_once_copy_is_resolved() {
    // BUG-03: deleting the conflict copy (keep-winner) must clear status.
    let dir = tempfile::tempdir().unwrap();
    let remote = dir.path().join("remote.git");
    vault_core::Vault::create_remote(&remote).unwrap();
    let url = remote.to_str().unwrap();
    let a_root = dir.path().join("a");
    let b_root = dir.path().join("b");
    vault_make(&a_root, Some(url)).unwrap();
    vault_make(&b_root, Some(url)).unwrap();

    note_write(&a_root, "note.md", "base-a\n", None).unwrap();
    vault_sync(&a_root, None).unwrap();
    vault_sync(&b_root, None).unwrap(); // B gets base

    note_write(&a_root, "note.md", "a edit\n", None).unwrap();
    vault_sync(&a_root, None).unwrap();
    note_write(&b_root, "note.md", "b edit\n", None).unwrap();
    let outcome = vault_sync(&b_root, None).unwrap();
    assert_eq!(
        outcome.conflicts.len(),
        1,
        "expected one conflict on B: {outcome:?}"
    );

    let status = vault_status(&b_root).unwrap();
    assert_eq!(status.conflicts.len(), 1);
    let copy = status.conflicts[0].conflict_copy.clone();
    note_delete(&b_root, &copy).unwrap();

    let status = vault_status(&b_root).unwrap();
    assert!(
        status.conflicts.is_empty(),
        "resolved conflict must leave status, got {:?}",
        status.conflicts
    );
}

#[test]
fn move_note_refuses_existing_destination() {
    // BUG-06
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");
    vault_make(&root, None).unwrap();
    note_write(&root, "a.md", "AAA\n", None).unwrap();
    note_write(&root, "b.md", "BBB precious\n", None).unwrap();
    let err = note_move(&root, "a.md", "b.md").unwrap_err();
    assert_eq!(err.code, "vault");
    assert_eq!(note_read(&root, "b.md").unwrap(), "BBB precious\n");
}

#[test]
fn git_remote_add_accepts_uppercase_scheme() {
    // BUG-19
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");
    vault_make(&root, None).unwrap();
    let remotes = git_remote_add(&root, "up", "HTTPS://github.com/o/r.git").unwrap();
    assert!(remotes.remotes.iter().any(|r| r.name == "up"));
}
