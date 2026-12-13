//! BUG-05 regression: corrupt or missing `index.db` must never brick
//! vault open — the index is rebuildable (REL-6), and read-only vaults
//! open on an in-memory fallback.

use std::fs;
use vault_core::Vault;

#[test]
fn corrupt_index_db_is_rebuilt_on_open() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");
    {
        let v = Vault::create(&root, None).unwrap();
        v.write_note("a.md", "needle\n").unwrap();
        assert_eq!(v.search("needle", 10).unwrap().len(), 1);
    }
    fs::write(root.join("index.db"), b"this is not a database at all").unwrap();

    let v = Vault::open(&root).expect("corrupt index must recover, not brick open");
    assert_eq!(v.search("needle", 10).unwrap().len(), 1);
    assert!(root.join("index.db").exists(), "index recreated");
    // The corrupt bytes were moved aside, not silently kept.
    let aside: Vec<String> = fs::read_dir(&root)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("index.db.corrupt-"))
        .collect();
    assert_eq!(aside.len(), 1, "corrupt db moved aside: {aside:?}");
}

#[cfg(unix)]
#[test]
fn missing_index_on_readonly_dir_opens_in_memory() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");
    {
        let v = Vault::create(&root, None).unwrap();
        v.write_note("a.md", "hello\n").unwrap();
    }
    fs::remove_file(root.join("index.db")).unwrap();
    fs::set_permissions(&root, fs::Permissions::from_mode(0o555)).unwrap();

    let opened = Vault::open(&root);
    // Restore writability before assertions/tempdir cleanup either way.
    fs::set_permissions(&root, fs::Permissions::from_mode(0o755)).unwrap();
    let v = opened.expect("read-only vault must open on in-memory index");
    assert_eq!(v.read_note("a.md").unwrap(), "hello\n");
}
