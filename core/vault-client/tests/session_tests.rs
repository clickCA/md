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
