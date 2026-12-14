//! VaultSession contract tests (Phase B): REL-5 external changes,
//! REL-9 concurrent edit + sync, REL-12 open/close/reopen, REL-7 stale
//! events, and the auto-sync debounce.

use std::sync::Arc;
use std::time::Duration;
use vault_client::ops::vault_make;
use vault_client::session::{QueueListener, VaultEvent, VaultSession};

fn remote_vault(dir: &tempfile::TempDir) -> std::path::PathBuf {
    let remote = dir.path().join("remote.git");
    vault_core::Vault::create_remote(&remote).unwrap();
    let root = dir.path().join("v");
    vault_make(&root, Some(remote.to_str().unwrap())).unwrap();
    root
}

#[test]
fn session_write_read_and_stale_event() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");
    vault_make(&root, None).unwrap();
    let session = VaultSession::open_path(&root).unwrap();

    session.note_write_inner("a.md", "v1\n", None).unwrap();
    assert_eq!(session.note_read_inner("a.md").unwrap(), "v1\n");
    assert_eq!(session.note_list_inner().unwrap(), vec!["a.md".to_string()]);

    let err = session
        .note_write_inner("a.md", "v2\n", Some("not the base\n"))
        .unwrap_err();
    assert_eq!(err.code, "stale");
    let events = session.poll_events();
    assert!(
        events
            .iter()
            .any(|e| matches!(e, VaultEvent::NoteStale { path } if path == "a.md")),
        "stale write must emit NoteStale, got {events:?}"
    );

    // Debounce: tick right after a write must not sync yet.
    assert!(session.tick().is_none());
}

#[test]
fn sync_job_lifecycle_start_poll_finish() {
    use vault_client::session::JobState;
    let dir = tempfile::tempdir().unwrap();
    let root = remote_vault(&dir);
    let session = VaultSession::open_path(&root).unwrap();
    session.note_write_inner("job.md", "job\n", None).unwrap();

    let id = session.sync_start(None);
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    let status = loop {
        let status = session.poll_job(id).expect("job exists");
        if status.state == JobState::Finished || status.state == JobState::Failed {
            break status;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "job never finished: {status:?}"
        );
        std::thread::sleep(Duration::from_millis(25));
    };
    assert_eq!(status.state, JobState::Finished);
    assert!(status.result.is_some(), "finished job carries the SyncDto");
    assert!(session.poll_job(999_999).is_none());
    assert!(!session.cancel_job(999_999));
    assert!(!session.cancel_job(id), "finished jobs cannot be cancelled");
}

#[test]
fn external_edit_surfaces_as_event() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");
    vault_make(&root, None).unwrap();
    let session = VaultSession::open_path(&root).unwrap();
    session.note_write_inner("a.md", "mine\n", None).unwrap();
    let _ = session.poll_events(); // settle snapshot

    // External editor: plain fs write, exactly like Zed/another clone.
    std::fs::write(root.join("a.md"), "theirs\n").unwrap();
    std::fs::write(root.join("new.md"), "external\n").unwrap();

    let events = session.poll_events();
    let paths: Vec<String> = events
        .iter()
        .filter_map(|e| match e {
            VaultEvent::ExternalChanges { paths } => Some(paths.clone()),
            _ => None,
        })
        .flatten()
        .collect();
    assert!(paths.contains(&"a.md".to_string()), "got {events:?}");
    assert!(paths.contains(&"new.md".to_string()), "got {events:?}");
    assert_eq!(session.note_read_inner("a.md").unwrap(), "theirs\n");
}

#[test]
fn concurrent_writes_during_sync_never_block_or_lose_data() {
    let dir = tempfile::tempdir().unwrap();
    let root = remote_vault(&dir);
    let session = Arc::new(VaultSession::open_path(&root).unwrap());
    session.note_write_inner("seed.md", "seed\n", None).unwrap();
    session.sync_inner(None).unwrap();

    // Sync thread churns cycles on the held handle while the main thread
    // edits via stateless per-call handles (REL-9: editing never blocks
    // behind a running fetch).
    let worker = {
        let session = Arc::clone(&session);
        std::thread::spawn(move || {
            for _ in 0..3 {
                let _ = session.sync_inner(None);
            }
        })
    };
    let started = std::time::Instant::now();
    for i in 0..10 {
        session
            .note_write_inner(&format!("n{i}.md"), "concurrent\n", None)
            .unwrap();
    }
    worker.join().unwrap();
    assert!(
        started.elapsed() < Duration::from_secs(20),
        "writes must not serialize behind sync cycles"
    );

    session.sync_inner(None).unwrap();
    let notes = session.note_list_inner().unwrap();
    assert_eq!(notes.len(), 11, "seed + 10 concurrent notes, got {notes:?}");
}

#[test]
fn close_and_reopen_preserves_state_and_listener_sees_sync() {
    let dir = tempfile::tempdir().unwrap();
    let root = remote_vault(&dir);
    let listener = Arc::new(QueueListener::new());
    let session = VaultSession::open_path_with_listener(&root, Some(listener.clone())).unwrap();
    session
        .note_write_inner("keep.md", "durable\n", None)
        .unwrap();
    let dto = session.sync_inner(None).unwrap();
    assert!(!dto.action.is_empty());

    let heard = listener.drain();
    assert!(
        heard
            .iter()
            .any(|e| matches!(e, VaultEvent::SyncFinished(_))),
        "listener must see SyncFinished, got {heard:?}"
    );
    session.close();

    let reopened = VaultSession::open_path(&root).unwrap();
    assert_eq!(reopened.note_read_inner("keep.md").unwrap(), "durable\n");
    assert!(!reopened.status_inner().unwrap().pending);
}

#[test]
fn own_writes_are_not_reported_as_external_changes() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("v");
    vault_make(&root, None).unwrap();
    let session = VaultSession::open_path(&root).unwrap();
    session.note_write_inner("a.md", "mine\n", None).unwrap();
    let events = session.poll_events();
    assert!(
        !events
            .iter()
            .any(|e| matches!(e, VaultEvent::ExternalChanges { paths } if paths.iter().any(|p| p == "a.md"))),
        "own write must not surface as external: {events:?}"
    );
}

#[test]
fn writes_during_sync_still_auto_sync() {
    // BUG-04: an edit landing mid-sync must not have its dirty flag
    // cleared by that cycle's success path.
    let dir = tempfile::tempdir().unwrap();
    let root = remote_vault(&dir);

    // Seed the remote with a sizable vault so syncs take long enough
    // to race against.
    let seed = VaultSession::open_path(&root).unwrap();
    for i in 0..1200 {
        seed.note_write_inner(&format!("seed-{i}.md"), "seed\n", None)
            .unwrap();
    }
    seed.sync_inner(None).unwrap();
    drop(seed);

    // Advance the remote from a second vault so the session's next sync
    // must materialize ~1200 changed files (a real race window).
    let other_root = dir.path().join("other");
    let remote = dir.path().join("remote.git");
    vault_make(&other_root, Some(remote.to_str().unwrap())).unwrap();
    let other = VaultSession::open_path(&other_root).unwrap();
    other.sync_inner(None).unwrap();
    for i in 0..1200 {
        other
            .note_write_inner(&format!("seed-{i}.md"), "seed-v2\n", None)
            .unwrap();
    }
    other.sync_inner(None).unwrap();
    drop(other);

    let session = Arc::new(VaultSession::open_path(&root).unwrap());
    let sync_done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let sync_end = Arc::new(std::sync::Mutex::new(None::<std::time::Instant>));
    let worker = {
        let session = Arc::clone(&session);
        let sync_done = Arc::clone(&sync_done);
        let sync_end = Arc::clone(&sync_end);
        std::thread::spawn(move || {
            // Force a fresh materialize-heavy cycle: touch everything
            // externally is complex; a plain sync of 1200 files with a
            // pending remote change is enough of a race window when we
            // also write continuously below.
            let _ = session.sync_inner(None);
            *sync_end.lock().unwrap() = Some(std::time::Instant::now());
            sync_done.store(true, std::sync::atomic::Ordering::SeqCst);
        })
    };

    let mut raced_writes: Vec<String> = Vec::new();
    let mut n = 0;
    while !sync_done.load(std::sync::atomic::Ordering::SeqCst) {
        let name = format!("race-{n}.md");
        session.note_write_inner(&name, "raced\n", None).unwrap();
        raced_writes.push(name);
        n += 1;
        std::thread::sleep(Duration::from_millis(10));
    }
    worker.join().unwrap();
    assert!(
        !raced_writes.is_empty(),
        "expected writes during sync window"
    );

    // The auto-sync tick must eventually fire and push the raced writes.
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    loop {
        match session.tick() {
            Some(Ok(dto)) => {
                eprintln!(
                    "tick synced: {} (raced writes: {})",
                    dto.action,
                    raced_writes.len()
                );
                break;
            }
            Some(Err(e)) => {
                eprintln!("tick sync failed, retrying: {e:?}");
            }
            None => {}
        }
        assert!(
            std::time::Instant::now() < deadline,
            "tick never succeeded after raced writes (dirty lost?)"
        );
        std::thread::sleep(Duration::from_millis(200));
    }

    // Verify on the remote side via a fresh clone of the shared remote:
    // every raced write must be present.
    let check_root = dir.path().join("check");
    let checker = VaultSession::open_path({
        let remote = dir.path().join("remote.git");
        vault_make(&check_root, Some(remote.to_str().unwrap())).unwrap();
        &check_root
    })
    .unwrap();
    checker.sync_inner(None).unwrap();
    let present = checker.note_list_inner().unwrap();
    let missing: Vec<&String> = raced_writes
        .iter()
        .filter(|n| !present.contains(n))
        .collect();
    assert!(
        missing.is_empty(),
        "{}/{} raced writes missing from remote: {missing:?} (present sample: {:?})",
        missing.len(),
        raced_writes.len(),
        &present[..present.len().min(5)]
    );
}
