//! REL-11 path containment lives in vault-core (`Vault::resolve_inside`):
//! every escape shape is refused with the typed `PathEscape` marker,
//! classified `path-escape` by `error::error_code`, and nothing touches
//! the filesystem outside the vault on rejection.

use std::fs;
use vault_core::Vault;
use vault_core::error::error_code;
use vault_core::git_backend::{GitBackend, validate_tree_segment};

fn temp_vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::create(&dir.path().join("v"), None).unwrap();
    (dir, vault)
}

#[test]
fn accepts_inside_paths_and_internal_normalization() {
    let (_dir, vault) = temp_vault();
    for rel in ["note.md", "dir/sub/note.md", "dir/../note.md", "./note.md"] {
        let resolved = vault
            .resolve_inside(rel)
            .unwrap_or_else(|e| panic!("{rel:?} must be accepted: {e:#}"));
        assert!(
            resolved.starts_with(&vault.root),
            "{rel:?} -> {} must stay under {}",
            resolved.display(),
            vault.root.display()
        );
    }
}

#[test]
fn rejects_every_lexical_escape_shape() {
    let (_dir, vault) = temp_vault();
    for rel in [
        "../secret.md",
        "dir/../../secret.md",
        "../../../etc/passwd",
        "/etc/passwd",
        "..",
        "a/../../../b",
    ] {
        let err = vault
            .resolve_inside(rel)
            .expect_err("escape must be rejected");
        assert_eq!(error_code(&err), "path-escape", "rel: {rel}");
    }
}

#[test]
fn writes_reads_moves_and_deletes_are_contained() {
    let (_dir, vault) = temp_vault();
    vault.write_note("inbox/a.md", "hello\n").unwrap();
    assert_eq!(vault.read_note("inbox/a.md").unwrap(), "hello\n");

    // Move: parents created, emptied source pruned (mirrors the legacy
    // command behavior, now enforced by the engine).
    vault.move_note("inbox/a.md", "archive/2026/a.md").unwrap();
    assert!(!vault.root.join("inbox/a.md").exists());
    assert_eq!(vault.read_note("archive/2026/a.md").unwrap(), "hello\n");
    assert!(!vault.root.join("inbox").exists());

    for op in [
        vault.write_note("../evil.md", "x"),
        vault.read_note("../evil.md").map(|_| ()),
        vault.delete_note("../evil.md"),
        vault.move_note("../evil.md", "a.md"),
        vault.move_note("archive/2026/a.md", "../evil.md"),
        vault.create_folder("../evil-dir"),
    ] {
        let err = op.expect_err("escape must be rejected");
        assert_eq!(error_code(&err), "path-escape");
    }
    assert!(!vault.root.parent().unwrap().join("evil.md").exists());
}

#[cfg(unix)]
#[test]
fn rejects_symlink_escapes() {
    let (dir, vault) = temp_vault();
    let outside = dir.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("secret.md"), "secret\n").unwrap();
    std::os::unix::fs::symlink(&outside, vault.root.join("link")).unwrap();

    let err = vault
        .read_note("link/secret.md")
        .expect_err("symlinked escape must be rejected");
    assert_eq!(error_code(&err), "path-escape");

    let err = vault
        .write_note("link/pwned.md", "x")
        .expect_err("symlinked write must be rejected");
    assert_eq!(error_code(&err), "path-escape");
    assert!(!outside.join("pwned.md").exists());
}

#[cfg(windows)]
#[test]
fn rejects_windows_prefix_escapes() {
    let (_dir, vault) = temp_vault();
    for rel in [r"C:\secret.md", r"\\server\share\secret.md"] {
        let err = vault
            .resolve_inside(rel)
            .expect_err("prefix escape rejected");
        assert_eq!(error_code(&err), "path-escape", "rel: {rel}");
    }
}

#[test]
fn tree_segments_from_remotes_are_validated() {
    for bad in ["..", ".", "", "a/b", r"a\b", "/abs"] {
        let err = validate_tree_segment(bad).expect_err("segment must be rejected");
        assert_eq!(error_code(&err), "path-escape", "segment: {bad:?}");
    }
    for good in ["notes", "my.dir", "..hidden", "a..b"] {
        assert!(validate_tree_segment(good).is_ok(), "segment: {good:?}");
    }
}

#[test]
fn materialize_refuses_crafted_tree_paths() {
    let (dir, vault) = temp_vault();
    let oid = vault.git.write_blob(b"PWNED-BY-REMOTE\n").unwrap();
    let mut blobs = std::collections::BTreeMap::new();
    blobs.insert("../evil.txt".to_string(), oid);
    let err = vault
        .materialize(&blobs)
        .expect_err("crafted tree must be refused");
    assert_eq!(error_code(&err), "path-escape");
    assert!(
        !dir.path().join("evil.txt").exists(),
        "no file may be written outside the vault root"
    );
    assert!(!vault.root.join("evil.txt").exists());
}
