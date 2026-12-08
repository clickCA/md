//! Bounded soak (M3/E8): repeated sync cycles and repeated vault
//! open/close cycles must keep converging and leave a sane journal. The
//! counts are small enough for every PR; a nightly run can raise them via
//! `SOAK_CYCLES`.

use std::time::Duration;
use tempfile::TempDir;
use vault_core::sync;
use vault_core::vault::Vault;

fn cycles(default: usize) -> usize {
    std::env::var("SOAK_CYCLES")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(default)
}

fn setup() -> (TempDir, Vault, Vault) {
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote_dir = tmp.path().join("remote.git");
    Vault::create_remote(&remote_dir).expect("remote");
    let remote = remote_dir.to_string_lossy().to_string();
    let a = Vault::create(&tmp.path().join("a"), Some(&remote)).expect("a");
    let b = Vault::create(&tmp.path().join("b"), Some(&remote)).expect("b");
    a.write_note("seed.md", "seed\n").unwrap();
    sync::sync(&a).unwrap();
    sync::sync(&b).unwrap();
    (tmp, a, b)
}

#[test]
fn repeated_sync_cycles_stay_convergent() {
    let (_tmp, a, b) = setup();
    let n = cycles(25);

    for i in 0..n {
        let (writer, reader) = if i % 2 == 0 { (&a, &b) } else { (&b, &a) };
        writer
            .write_note("cycle.md", &format!("cycle {i}\n"))
            .expect("write");
        sync::sync(writer).expect("push cycle");
        sync::sync(reader).expect("pull cycle");
        assert_eq!(
            std::fs::read_to_string(writer.root.join("cycle.md")).unwrap(),
            std::fs::read_to_string(reader.root.join("cycle.md")).unwrap(),
            "cycle {i} converged"
        );
    }

    let run = a.db.last_run().unwrap().unwrap();
    assert_eq!(run.outcome.as_deref(), Some("ok"), "journal stays honest");
    assert_eq!(
        a.search("cycle", 10).unwrap().len(),
        1,
        "index matches disk"
    );
}

#[test]
fn repeated_open_close_cycles_keep_the_journal_sane() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote_dir = tmp.path().join("remote.git");
    Vault::create_remote(&remote_dir).unwrap();
    let dir = tmp.path().join("v");
    {
        let v = Vault::create(&dir, Some(remote_dir.to_str().unwrap())).unwrap();
        v.write_note("note.md", "needle in a note\n").unwrap();
        sync::sync(&v).unwrap();
    }

    for i in 0..cycles(20) {
        let v = Vault::open(&dir).unwrap();
        assert_eq!(
            v.search("needle", 5).unwrap().len(),
            1,
            "search after reopen {i}"
        );
        let run = v.db.last_run().unwrap().expect("journal survives reopen");
        assert_eq!(run.outcome.as_deref(), Some("ok"), "run {i}");
        drop(v);
        std::thread::sleep(Duration::from_millis(1));
    }
}
