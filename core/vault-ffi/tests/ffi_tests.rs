//! Contract tests for the FFI facade: the same guarantees the Tauri command
//! layer enforces today (`stale` guarded writes, `path-escape` rejection),
//! exercised without any UI or platform shell. See docs/ARCHITECTURE.md.

use vault_ffi::{note_delete, note_list, note_read, note_write, search_notes, vault_create};

fn temp_vault() -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("tempdir");
    let root = dir.path().join("vault");
    vault_create(root.to_str().unwrap(), None).expect("create vault");
    dir
}

fn root_of(dir: &tempfile::TempDir) -> String {
    dir.path().join("vault").to_string_lossy().into_owned()
}

#[test]
fn create_write_list_read_search_delete_round_trip() {
    let dir = temp_vault();
    let root = root_of(&dir);

    note_write(&root, "hello.md", "# Hello vault\n", None).expect("write");
    assert_eq!(
        note_list(&root).expect("list"),
        vec!["hello.md".to_string()]
    );
    assert_eq!(
        note_read(&root, "hello.md").expect("read"),
        "# Hello vault\n"
    );

    let hits = search_notes(&root, "hello", 10).expect("search");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "hello.md");
    assert_eq!(hits[0].matches[0].line, 1);

    note_delete(&root, "hello.md").expect("delete");
    assert!(note_list(&root).expect("list after delete").is_empty());
}

#[test]
fn guarded_write_refuses_stale_base() {
    let dir = temp_vault();
    let root = root_of(&dir);
    note_write(&root, "a.md", "v1\n", None).expect("write v1");

    // Caller's base no longer matches disk -> typed `stale`, disk untouched.
    let err = note_write(&root, "a.md", "v2\n", Some("someone else's edit\n"))
        .expect_err("stale write must fail");
    assert_eq!(err.code, "stale");
    assert_eq!(note_read(&root, "a.md").expect("read"), "v1\n");

    // Matching base writes through.
    note_write(&root, "a.md", "v2\n", Some("v1\n")).expect("guarded write");
    assert_eq!(note_read(&root, "a.md").expect("read"), "v2\n");
}

#[test]
fn path_escape_is_rejected_before_touching_disk() {
    let dir = temp_vault();
    let root = root_of(&dir);
    for bad in ["../outside.md", "/etc/passwd", "sub/../../outside.md"] {
        let err = note_write(&root, bad, "x\n", None).expect_err("escape must fail");
        assert_eq!(err.code, "path-escape", "path: {bad}");
        let err = note_read(&root, bad).expect_err("escape must fail");
        assert_eq!(err.code, "path-escape", "path: {bad}");
    }
}
