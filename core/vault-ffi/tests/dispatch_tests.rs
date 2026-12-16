//! Contract tests for the JSON dispatcher (`vault_invoke` +
//! `JsonVaultSession`): one round trip per covered command over the
//! same JSON shapes Tauri returns, plus the `docs/api.md` error codes
//! (`path-escape`, `stale`, `invalid-input`, unknown command →
//! `internal`). See core/vault-ffi/src/dispatch.rs.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{Value, json};
use vault_client::VaultClientError;
use vault_ffi::dispatch::{JsonVaultSession, vault_invoke};

fn call(command: &str, args: Value) -> Result<String, VaultClientError> {
    vault_invoke(command.to_string(), args.to_string())
}

fn call_json(command: &str, args: Value) -> Result<Value, VaultClientError> {
    let raw = call(command, args)?;
    Ok(serde_json::from_str(&raw).expect("result must be JSON"))
}

fn err_code(command: &str, args: Value) -> String {
    match call(command, args) {
        Ok(raw) => panic!("{command} must fail, got Ok({raw})"),
        Err(e) => e.code().to_string(),
    }
}

/// Mirror of the Tauri `SyncDto` wire shape (vault-client's DTO is
/// Serialize-only, so the test DTO carries the same fields).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncShape {
    action: String,
    head: Option<String>,
    remote: Option<String>,
    conflicts: Vec<ConflictShape>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConflictShape {
    path: String,
    conflict_copy: String,
    winner: String,
    at: String,
}

fn make_bare_remote(dir: &Path) -> PathBuf {
    let remote = dir.join("remote.git");
    vault_core::Vault::create_remote(&remote).expect("create bare remote");
    remote
}

#[test]
fn stateless_round_trip_covers_all_eleven_commands() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();

    // vault_probe (before): nothing there yet.
    let probe = call_json("vault_probe", json!({ "dir": root_s })).expect("probe");
    assert_eq!(probe["exists"], false);
    assert_eq!(probe["isVault"], false);

    // vault_make: create with the local bare remote as origin.
    let status = call_json(
        "vault_make",
        json!({ "dir": root_s, "remoteUrl": remote_url }),
    )
    .expect("vault_make");
    assert_eq!(status["root"], root_s);
    assert_eq!(status["pending"], false);
    assert_eq!(status["conflicts"], json!([]));

    // vault_probe (after) + vault_status.
    let probe = call_json("vault_probe", json!({ "dir": root_s })).expect("probe");
    assert_eq!(probe["isVault"], true);
    assert_eq!(probe["noteCount"], 0);
    let status = call_json("vault_status", json!({ "dir": root_s })).expect("vault_status");
    assert_eq!(status["root"], root_s);

    // note_write + note_list (also via the `root` alias) + note_read.
    let written = call_json(
        "note_write",
        json!({ "dir": root_s, "path": "hello.md", "content": "# Hello dispatcher\n" }),
    )
    .expect("note_write");
    assert_eq!(written, Value::Null);
    let list = call_json("note_list", json!({ "root": root_s })).expect("note_list");
    assert_eq!(list, json!(["hello.md"]));
    let read =
        call_json("note_read", json!({ "dir": root_s, "path": "hello.md" })).expect("note_read");
    assert_eq!(read, json!("# Hello dispatcher\n"));

    // note_move + search_notes.
    let moved = call_json(
        "note_move",
        json!({ "dir": root_s, "from": "hello.md", "to": "deep/world.md" }),
    )
    .expect("note_move");
    assert_eq!(moved, Value::Null);
    let hits = call_json(
        "search_notes",
        json!({ "dir": root_s, "query": "dispatcher" }),
    )
    .expect("search_notes");
    assert_eq!(hits[0]["path"], "deep/world.md");
    assert_eq!(hits[0]["matches"][0]["line"], 1);
    assert!(
        hits[0]["matches"][0]["snippet"]
            .as_str()
            .expect("snippet")
            .contains("dispatcher")
    );

    // note_delete, then a keeper note that sync + clone will carry.
    let deleted = call_json(
        "note_delete",
        json!({ "dir": root_s, "path": "deep/world.md" }),
    )
    .expect("note_delete");
    assert_eq!(deleted, Value::Null);
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "keep.md", "content": "keeper\n" }),
    )
    .expect("note_write keeper");

    // vault_sync: pushes keeper to the bare remote; shape is SyncDto.
    let raw_sync = call("vault_sync", json!({ "dir": root_s })).expect("vault_sync");
    let sync: SyncShape = serde_json::from_str(&raw_sync).expect("sync JSON is a SyncDto");
    assert!(!sync.action.is_empty());
    assert!(sync.head.is_some(), "first sync pushes a head: {sync:?}");
    assert_eq!(sync.remote, sync.head, "pushed head is the remote tip");
    assert!(sync.conflicts.is_empty());

    // vault_clone: explicit destination + remoteUrl (the FFI shape).
    let dest = dir.path().join("clone");
    let dest_s = dest.to_string_lossy().into_owned();
    let raw_clone = call(
        "vault_clone",
        json!({ "dir": dest_s, "remoteUrl": remote_url }),
    )
    .expect("vault_clone");
    let clone: SyncShape = serde_json::from_str(&raw_clone).expect("clone JSON is a SyncDto");
    assert_eq!(clone.action, "fast-forward (initial)");
    assert!(
        clone.head.is_some(),
        "clone adopts the remote head: {clone:?}"
    );
    assert_eq!(clone.remote, clone.head);
    let cloned_read = call_json("note_read", json!({ "dir": dest_s, "path": "keep.md" }))
        .expect("read cloned note");
    assert_eq!(cloned_read, json!("keeper\n"));
}

#[test]
fn vault_sync_json_conflict_at_is_present_not_null() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();

    let make = |name: &str| {
        let root = dir.path().join(name);
        let s = root.to_string_lossy().into_owned();
        call_json("vault_make", json!({ "dir": s, "remoteUrl": remote_url })).expect("vault_make");
        s
    };
    let a = make("a");
    let b = make("b");

    call_json(
        "note_write",
        json!({ "dir": a, "path": "note.md", "content": "base\n" }),
    )
    .expect("a writes base");
    call_json("vault_sync", json!({ "dir": a })).expect("a syncs base");
    call_json("vault_sync", json!({ "dir": b })).expect("b takes base");

    call_json(
        "note_write",
        json!({ "dir": a, "path": "note.md", "content": "a edit\n" }),
    )
    .expect("a edits");
    call_json("vault_sync", json!({ "dir": a })).expect("a syncs edit");
    call_json(
        "note_write",
        json!({ "dir": b, "path": "note.md", "content": "b edit\n" }),
    )
    .expect("b edits");

    // B's sync diverges: the JSON must carry conflicts[].at as a string
    // field (the SyncDto shape), never null.
    let raw = call("vault_sync", json!({ "dir": b })).expect("b syncs into conflict");
    assert!(
        raw.contains("\"at\""),
        "conflict `at` must be present: {raw}"
    );
    assert!(!raw.contains("\"at\":null"), "`at` must not be null: {raw}");
    let sync_value: Value = serde_json::from_str(&raw).expect("sync JSON parses");
    let sync: SyncShape = serde_json::from_str(&raw).expect("sync JSON is a SyncDto");
    assert_eq!(sync.conflicts.len(), 1, "expected one conflict: {raw}");
    assert_eq!(
        sync.conflicts[0].at,
        sync_value["conflicts"][0]["at"]
            .as_str()
            .expect("at is a string"),
        "DTO `at` is the JSON `at` field, present as a string"
    );
    assert_eq!(sync.conflicts[0].path, "note.md");
    assert!(
        sync.head.is_some(),
        "diverged sync still has a head: {sync:?}"
    );
    assert!(
        sync.remote.is_some(),
        "diverged sync still has a remote tip"
    );
    assert!(!sync.conflicts[0].conflict_copy.is_empty());
    assert!(!sync.conflicts[0].winner.is_empty());

    // Status (via the journal) fills `at` with the conflict timestamp.
    let status = call_json("vault_status", json!({ "dir": b })).expect("vault_status");
    assert_eq!(status["conflicts"].as_array().expect("conflicts").len(), 1);
    assert!(
        !status["conflicts"][0]["at"]
            .as_str()
            .expect("at is a string")
            .is_empty(),
        "status conflict at must be filled: {status}"
    );
}

#[test]
fn error_codes_path_escape_stale_invalid_input_unknown() {
    let dir = tempfile::tempdir().expect("tempdir");
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();
    call_json("vault_make", json!({ "dir": root_s })).expect("vault_make");
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "a.md", "content": "v1\n" }),
    )
    .expect("write v1");

    // path-escape: containment is enforced by the engine underneath.
    assert_eq!(
        err_code(
            "note_read",
            json!({ "dir": root_s, "path": "../outside.md" })
        ),
        "path-escape"
    );
    assert_eq!(
        err_code(
            "note_write",
            json!({ "dir": root_s, "path": "../outside.md", "content": "x\n" })
        ),
        "path-escape"
    );

    // stale: guarded write with a mismatched base; disk untouched.
    assert_eq!(
        err_code(
            "note_write",
            json!({ "dir": root_s, "path": "a.md", "content": "v2\n", "base": "elsewhere\n" })
        ),
        "stale"
    );
    let read = call_json("note_read", json!({ "dir": root_s, "path": "a.md" })).expect("read");
    assert_eq!(read, json!("v1\n"));

    // invalid-input: malformed JSON, non-object args, missing dir, bad types.
    let err = vault_invoke("note_list".to_string(), "{not json".to_string())
        .expect_err("malformed args_json must fail");
    assert_eq!(err.code(), "invalid-input");
    let err = vault_invoke("note_list".to_string(), "[1, 2]".to_string())
        .expect_err("non-object args must fail");
    assert_eq!(err.code(), "invalid-input");
    assert_eq!(err_code("note_list", json!({})), "invalid-input");
    assert_eq!(
        err_code("note_read", json!({ "dir": 42, "path": "a.md" })),
        "invalid-input"
    );

    // unknown command -> internal with a clear message. (A real Tauri
    // command outside this issue's eleven is unknown here by design.)
    let err = call("git_state_cmd", json!({ "dir": root_s }))
        .expect_err("undispatched command must fail");
    assert_eq!(err.code(), "internal");
    assert!(
        matches!(&err, VaultClientError::Internal { detail } if detail.contains("git_state_cmd")),
        "unknown command must name itself: {err:?}"
    );
    assert_eq!(err_code("note_frobnicate", json!({})), "internal");

    // vault_clone argument validation.
    assert_eq!(err_code("vault_clone", json!({})), "invalid-input");
    assert_eq!(
        err_code(
            "vault_clone",
            json!({ "dir": dir.path().join("x").to_string_lossy(), "remoteUrl": "git@github.com:o/r.git" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "vault_clone",
            json!({ "home": dir.path().to_string_lossy(), "url": "ssh://git@host/r.git" })
        ),
        "invalid-input"
    );
}

#[test]
fn session_invoke_jobs_and_events() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();

    // `create` constructor: makes the vault and opens the session.
    let session =
        JsonVaultSession::create(root_s.clone(), Some(remote_url)).expect("session create");
    assert_eq!(session.root(), root_s);

    let invoke = |command: &str, args: Value| -> Result<Value, VaultClientError> {
        let raw = session.invoke(command.to_string(), args.to_string())?;
        Ok(serde_json::from_str(&raw).expect("result must be JSON"))
    };

    // Session invoke needs no `dir` (the session root wins).
    let status = invoke("vault_status", json!({})).expect("session vault_status");
    assert_eq!(status["root"], root_s);
    invoke(
        "note_write",
        json!({ "path": "s.md", "content": "session\n" }),
    )
    .expect("session note_write");
    assert_eq!(
        invoke("note_list", json!({})).expect("list"),
        json!(["s.md"])
    );
    assert_eq!(
        invoke("note_read", json!({ "path": "s.md" })).expect("read"),
        json!("session\n")
    );
    let hits = invoke("search_notes", json!({ "query": "session" })).expect("search");
    assert_eq!(hits[0]["path"], "s.md");

    // Stale write through the session: typed error + noteStale event.
    let err = invoke(
        "note_write",
        json!({ "path": "s.md", "content": "v2\n", "base": "not the base\n" }),
    )
    .expect_err("stale session write must fail");
    assert_eq!(err.code(), "stale");
    let events: Value = serde_json::from_str(&session.poll_events_json()).expect("events are JSON");
    assert!(
        events
            .as_array()
            .expect("events array")
            .iter()
            .any(|e| e["type"] == "noteStale" && e["path"] == "s.md"),
        "stale write must emit a noteStale event: {events}"
    );

    // Unknown command through the session is also `internal`.
    let err = invoke("bogus_command", json!({})).expect_err("unknown must fail");
    assert_eq!(err.code(), "internal");

    // vault_sync via invoke, then the async job surface.
    let sync = invoke("vault_sync", json!({})).expect("session vault_sync");
    assert!(!sync["action"].as_str().expect("action").is_empty());

    invoke(
        "note_write",
        json!({ "path": "job.md", "content": "job\n" }),
    )
    .expect("write job note");
    let job_id = session.sync_start(None);
    let deadline = Instant::now() + Duration::from_secs(10);
    let finished = loop {
        let raw = session.poll_job(job_id).expect("job exists");
        let job: Value = serde_json::from_str(&raw).expect("job status is JSON");
        assert_eq!(job["id"], job_id);
        if job["state"] == "finished" || job["state"] == "failed" {
            break job;
        }
        assert!(Instant::now() < deadline, "job never finished: {job}");
        std::thread::sleep(Duration::from_millis(25));
    };
    assert_eq!(finished["state"], "finished", "{finished}");
    assert!(
        !finished["result"].is_null(),
        "finished job carries the SyncDto result: {finished}"
    );

    // Unknown/finished jobs: poll is None, cancel is false.
    assert!(session.poll_job(999_999).is_none());
    assert!(!session.cancel_job(999_999));
    assert!(!session.cancel_job(job_id));

    // note_move / note_delete / vault_probe through the session.
    invoke("note_move", json!({ "from": "s.md", "to": "t.md" })).expect("session note_move");
    assert_eq!(
        invoke("note_read", json!({ "path": "t.md" })).expect("read moved"),
        json!("session\n")
    );
    invoke("note_delete", json!({ "path": "t.md" })).expect("session note_delete");
    let probe = invoke("vault_probe", json!({})).expect("session vault_probe");
    assert_eq!(probe["isVault"], true);

    // `open` constructor on the same root works after the fact.
    let reopened = JsonVaultSession::open(root_s.clone()).expect("session open");
    assert_eq!(reopened.root(), root_s);
}
