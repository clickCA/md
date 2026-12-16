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
use vault_ffi::dispatch::{JsonVaultSession, MAX_READ_FILE_BYTES, vault_invoke};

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

/// Mirror of the Tauri `VaultInfoDto` wire shape (`vault_list` result).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultInfoShape {
    name: String,
    dir: String,
    remote_url: Option<String>,
    note_count: Option<u64>,
}

/// Mirror of the Tauri `BrokenLinkDto` wire shape (`broken_links` result).
#[derive(Debug, Deserialize)]
struct BrokenLinkShape {
    source: String,
    target: String,
    line: u32,
    kind: String,
    text: String,
}

/// Mirror of the Tauri `HistoryEntryDto` wire shape (`note_history`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryEntryShape {
    oid: String,
    message: String,
    author: String,
    time: i64,
    change: String,
    path: String,
}

/// Mirror of the Tauri `CommitDto` wire shape (`vault_history`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitShape {
    oid: String,
    message: String,
    author: String,
    time: i64,
}

/// Mirror of the Tauri `RevisionDto` wire shape (`note_revision`).
#[derive(Debug, Deserialize)]
struct RevisionShape {
    content: String,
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

    // unknown command -> internal with a clear message. (Commands not
    // yet dispatched onto this surface — `git_state_cmd` used to be
    // the example — are unknown here by design.)
    let err = call("note_frobnicate", json!({ "dir": root_s }))
        .expect_err("undispatched command must fail");
    assert_eq!(err.code(), "internal");
    assert!(
        matches!(&err, VaultClientError::Internal { detail } if detail.contains("note_frobnicate")),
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

#[test]
fn vault_manager_folder_and_links_round_trip() {
    let dir = tempfile::tempdir().expect("tempdir");
    let base = dir.path().join("appdata");
    let base_s = base.to_string_lossy().into_owned();

    // vaults_home: explicit base (the native module owns the sandbox
    // path), `<base>/vaults` created, result is a JSON string.
    let raw_home = call("vaults_home", json!({ "baseDir": base_s })).expect("vaults_home");
    let home: String = serde_json::from_str(&raw_home).expect("vaults_home JSON is a string");
    let home_path = base.join("vaults");
    assert_eq!(home, home_path.to_string_lossy());
    assert!(home_path.is_dir(), "vaults_home creates its container");
    // The `base` alias names the same argument.
    let home_alias: String = serde_json::from_str(
        &call("vaults_home", json!({ "base": base_s })).expect("vaults_home alias"),
    )
    .expect("alias home JSON is a string");
    assert_eq!(home_alias, home);
    let home_s = home.clone();

    // default_vault_dir: `<base>/vault`, created.
    let raw_default =
        call("default_vault_dir", json!({ "baseDir": base_s })).expect("default_vault_dir");
    let default_dir: String =
        serde_json::from_str(&raw_default).expect("default_vault_dir JSON is a string");
    assert_eq!(default_dir, base.join("vault").to_string_lossy());
    assert!(base.join("vault").is_dir(), "default_vault_dir is created");

    // Two managed vaults under the home, plus a non-vault entry that
    // vault_list must skip.
    let alpha = Path::new(&home).join("alpha");
    let alpha_s = alpha.to_string_lossy().into_owned();
    let beta = Path::new(&home).join("beta");
    let beta_s = beta.to_string_lossy().into_owned();
    std::fs::create_dir_all(Path::new(&home).join("not-a-vault")).expect("plain dir");
    call_json("vault_make", json!({ "dir": alpha_s })).expect("make alpha");
    call_json("vault_make", json!({ "dir": beta_s })).expect("make beta");
    call_json(
        "note_write",
        json!({ "dir": alpha_s, "path": "b.md", "content": "bee\n" }),
    )
    .expect("alpha b.md");
    call_json(
        "note_write",
        json!({ "dir": alpha_s, "path": "a.md", "content": "see [[ghost]] and [[b]]\n" }),
    )
    .expect("alpha a.md");

    // vault_list: `{home}` in, VaultInfoDto array out (same shape as Tauri).
    let raw_list = call("vault_list", json!({ "home": home_s })).expect("vault_list");
    let vaults: Vec<VaultInfoShape> =
        serde_json::from_str(&raw_list).expect("vault_list JSON is VaultInfoDto[]");
    let names: Vec<&str> = vaults.iter().map(|v| v.name.as_str()).collect();
    assert_eq!(names, ["alpha", "beta"], "sorted by name: {vaults:?}");
    assert_eq!(vaults[0].dir, alpha_s);
    assert_eq!(vaults[0].remote_url, None);
    assert_eq!(vaults[0].note_count, Some(2));
    assert_eq!(vaults[1].dir, beta_s);
    assert_eq!(vaults[1].note_count, Some(0));

    // folder_create: void -> null, folder exists inside the vault.
    let created = call_json(
        "folder_create",
        json!({ "dir": alpha_s, "path": "docs/drafts" }),
    )
    .expect("folder_create");
    assert_eq!(created, Value::Null);
    assert!(alpha.join("docs/drafts").is_dir());

    // vault_path: absolute path as a JSON string (the Tauri shape).
    let raw_path = call(
        "vault_path",
        json!({ "dir": alpha_s, "path": "docs/drafts" }),
    )
    .expect("vault_path");
    let abs: String = serde_json::from_str(&raw_path).expect("vault_path JSON is a string");
    assert_eq!(abs, alpha.join("docs/drafts").to_string_lossy());

    // broken_links: unresolved [[ghost]] only ([[b]] resolves), DTO shape.
    let raw_links = call("broken_links", json!({ "dir": alpha_s })).expect("broken_links");
    let links: Vec<BrokenLinkShape> =
        serde_json::from_str(&raw_links).expect("broken_links JSON is BrokenLinkDto[]");
    assert_eq!(links.len(), 1, "one unresolved link: {links:?}");
    assert_eq!(links[0].source, "a.md");
    assert_eq!(links[0].target, "ghost");
    assert_eq!(links[0].line, 1);
    assert_eq!(links[0].kind, "wiki");
    assert_eq!(links[0].text, "ghost");
}

#[test]
fn vault_manager_folder_and_links_error_cases() {
    let dir = tempfile::tempdir().expect("tempdir");
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();
    call_json("vault_make", json!({ "dir": root_s })).expect("vault_make");

    // invalid-input: shell-specific commands need an explicit base —
    // missing, empty, and blank bases are all refused.
    assert_eq!(err_code("vaults_home", json!({})), "invalid-input");
    assert_eq!(
        err_code("vaults_home", json!({ "baseDir": "" })),
        "invalid-input"
    );
    assert_eq!(err_code("default_vault_dir", json!({})), "invalid-input");
    assert_eq!(
        err_code("default_vault_dir", json!({ "baseDir": "  " })),
        "invalid-input"
    );

    // invalid-input: vault_list needs its `home` container; a
    // nonexistent home is an `io` failure from the engine.
    assert_eq!(err_code("vault_list", json!({})), "invalid-input");
    assert_eq!(
        err_code(
            "vault_list",
            json!({ "home": dir.path().join("missing").to_string_lossy() })
        ),
        "io"
    );

    // invalid-input: folder_create with a bad (blank) name, and
    // broken_links without a dir.
    assert_eq!(
        err_code("folder_create", json!({ "dir": root_s, "path": "" })),
        "invalid-input"
    );
    assert_eq!(
        err_code("folder_create", json!({ "dir": root_s, "path": "   " })),
        "invalid-input"
    );
    assert_eq!(err_code("broken_links", json!({})), "invalid-input");

    // path-escape: `..` climbs are rejected by the engine underneath
    // containment — for folder creation and vault_path alike.
    assert_eq!(
        err_code(
            "folder_create",
            json!({ "dir": root_s, "path": "../escape" })
        ),
        "path-escape"
    );
    assert!(!dir.path().join("escape").exists());
    assert_eq!(
        err_code(
            "vault_path",
            json!({ "dir": root_s, "path": "../outside.md" })
        ),
        "path-escape"
    );
}

#[test]
fn session_dispatch_covers_manager_folder_and_links_commands() {
    let dir = tempfile::tempdir().expect("tempdir");
    let base = dir.path().join("appdata");
    let base_s = base.to_string_lossy().into_owned();
    let root = base.join("vault");
    let root_s = root.to_string_lossy().into_owned();

    let session = JsonVaultSession::create(root_s.clone(), None).expect("session create");
    let invoke = |command: &str, args: Value| -> Result<Value, VaultClientError> {
        let raw = session.invoke(command.to_string(), args.to_string())?;
        Ok(serde_json::from_str(&raw).expect("result must be JSON"))
    };

    // Vault-bound commands use the session root (no `dir` needed).
    invoke("folder_create", json!({ "path": "docs/drafts" })).expect("session folder_create");
    assert!(root.join("docs/drafts").is_dir());
    let abs = invoke("vault_path", json!({ "path": "docs/drafts" })).expect("session vault_path");
    assert_eq!(abs, json!(root.join("docs/drafts").to_string_lossy()));
    invoke(
        "note_write",
        json!({ "path": "a.md", "content": "see [[ghost]]\n" }),
    )
    .expect("session note_write");
    let links = invoke("broken_links", json!({})).expect("session broken_links");
    assert_eq!(links[0]["source"], "a.md");
    assert_eq!(links[0]["target"], "ghost");
    assert_eq!(links[0]["kind"], "wiki");

    // Manager commands are not vault-bound: explicit base/home required,
    // session root ignored.
    let home = invoke("vaults_home", json!({ "baseDir": base_s })).expect("session vaults_home");
    assert_eq!(home, json!(base.join("vaults").to_string_lossy()));
    let default_dir = invoke("default_vault_dir", json!({ "baseDir": base_s }))
        .expect("session default_vault_dir");
    assert_eq!(default_dir, json!(root_s));
    let vaults = invoke(
        "vault_list",
        json!({ "home": base.join("vaults").to_string_lossy() }),
    )
    .expect("session vault_list");
    assert_eq!(vaults.as_array().expect("vault list").len(), 0);

    // Errors through the session carry the same codes.
    let err = invoke("folder_create", json!({ "path": "../escape" }))
        .expect_err("session path-escape must fail");
    assert_eq!(err.code(), "path-escape");
    let err = invoke("vaults_home", json!({})).expect_err("session missing base must fail");
    assert_eq!(err.code(), "invalid-input");
    let err = invoke("folder_create", json!({ "path": "" }))
        .expect_err("session blank folder name must fail");
    assert_eq!(err.code(), "invalid-input");
}

fn remote_named<'v>(remotes: &'v Value, name: &str) -> Option<&'v Value> {
    remotes["remotes"]
        .as_array()
        .expect("remotes array")
        .iter()
        .find(|r| r["name"] == name)
}

#[test]
fn git_commands_round_trip_against_bare_remote() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();

    call_json(
        "vault_make",
        json!({ "dir": root_s, "remoteUrl": remote_url }),
    )
    .expect("vault_make");
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "keep.md", "content": "keeper\n" }),
    )
    .expect("note_write");
    call_json("vault_sync", json!({ "dir": root_s })).expect("vault_sync");

    // git_state_cmd: on main, in sync with the bare remote.
    let state = call_json("git_state_cmd", json!({ "dir": root_s })).expect("git_state_cmd");
    assert_eq!(state["branch"], "main");
    assert_eq!(state["remoteUrl"], json!(remote_url));
    assert_eq!(state["relation"], "in-sync");
    assert!(state["head"].is_string(), "head present: {state}");
    assert_eq!(state["head"], state["remote"], "remote tip is the head");
    let first_head = state["head"].clone();

    // git_action (push): a pending note is committed and pushed to the
    // bare remote — a fresh clone carries it.
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "pushed.md", "content": "pushed\n" }),
    )
    .expect("note_write pushed");
    let pushed = call_json("git_action", json!({ "dir": root_s, "action": "push" }))
        .expect("git_action push");
    assert_eq!(pushed["branch"], "main");
    assert_eq!(pushed["relation"], "in-sync");
    assert_ne!(pushed["head"], first_head, "push moved the head");
    assert_eq!(pushed["head"], pushed["remote"]);
    let dest = dir.path().join("clone");
    let dest_s = dest.to_string_lossy().into_owned();
    call_json(
        "vault_clone",
        json!({ "dir": dest_s, "remoteUrl": remote_url }),
    )
    .expect("vault_clone");
    assert_eq!(
        call_json("note_read", json!({ "dir": dest_s, "path": "pushed.md" }))
            .expect("read pushed note in clone"),
        json!("pushed\n")
    );

    // git_branches + git_branch_create (creates at head, never switches).
    let branches = call_json("git_branches", json!({ "dir": root_s })).expect("git_branches");
    assert_eq!(branches["current"], "main");
    assert_eq!(branches["branches"], json!(["main"]));
    let created = call_json(
        "git_branch_create",
        json!({ "dir": root_s, "name": "feature" }),
    )
    .expect("git_branch_create");
    assert_eq!(created["current"], "main", "create must not switch");
    assert_eq!(created["branches"], json!(["feature", "main"]));

    // git_branch_switch: feature is unpublished; switching back to main
    // restores the in-sync state.
    let switched = call_json(
        "git_branch_switch",
        json!({ "dir": root_s, "name": "feature" }),
    )
    .expect("git_branch_switch feature");
    assert_eq!(switched["branch"], "feature");
    assert_eq!(switched["relation"], "not-published");
    assert_eq!(switched["remote"], Value::Null);
    let back = call_json(
        "git_branch_switch",
        json!({ "dir": root_s, "name": "main" }),
    )
    .expect("git_branch_switch main");
    assert_eq!(back["branch"], "main");
    assert_eq!(back["relation"], "in-sync");

    // git_remotes: just the bare origin, primary, in sync.
    let remotes = call_json("git_remotes", json!({ "dir": root_s })).expect("git_remotes");
    assert_eq!(remotes["primary"], "origin");
    let origin = remote_named(&remotes, "origin").expect("origin remote");
    assert_eq!(origin["url"], json!(remote_url));
    assert_eq!(origin["primary"], true);
    assert_eq!(origin["relation"], "in-sync");

    // git_remote_add: user-facing adds are https-only (origin itself
    // came in through vault_make); the new remote is not the push target.
    let added = call_json(
        "git_remote_add",
        json!({ "dir": root_s, "name": "mirror", "url": "https://example.com/o/r.git" }),
    )
    .expect("git_remote_add");
    assert_eq!(added["primary"], "origin");
    let mirror = remote_named(&added, "mirror").expect("mirror remote");
    assert_eq!(mirror["url"], "https://example.com/o/r.git");
    assert_eq!(mirror["primary"], false);
    assert_eq!(mirror["relation"], "not-published");

    // git_remote_set_primary: designates the push target.
    let primary = call_json(
        "git_remote_set_primary",
        json!({ "dir": root_s, "name": "mirror" }),
    )
    .expect("git_remote_set_primary");
    assert_eq!(primary["primary"], "mirror");
    assert_eq!(
        remote_named(&primary, "mirror").expect("mirror")["primary"],
        true
    );
    assert_eq!(
        remote_named(&primary, "origin").expect("origin")["primary"],
        false
    );

    // git_remote_rename: the primary designation follows the rename.
    let renamed = call_json(
        "git_remote_rename",
        json!({ "dir": root_s, "from": "mirror", "to": "backup" }),
    )
    .expect("git_remote_rename");
    assert_eq!(renamed["primary"], "backup");
    assert!(remote_named(&renamed, "mirror").is_none(), "old name gone");
    assert_eq!(
        remote_named(&renamed, "backup").expect("backup")["primary"],
        true
    );

    // git_remote_remove: removing the primary falls back to origin.
    let removed = call_json(
        "git_remote_remove",
        json!({ "dir": root_s, "name": "backup" }),
    )
    .expect("git_remote_remove");
    assert_eq!(removed["primary"], "origin");
    assert_eq!(
        removed["remotes"].as_array().expect("remotes").len(),
        1,
        "only origin remains: {removed}"
    );
    assert!(remote_named(&removed, "origin").is_some());
}

#[test]
fn git_commands_error_codes() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();
    call_json(
        "vault_make",
        json!({ "dir": root_s, "remoteUrl": remote_url }),
    )
    .expect("vault_make");
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "keep.md", "content": "committed\n" }),
    )
    .expect("note_write");
    call_json("vault_sync", json!({ "dir": root_s })).expect("vault_sync");
    call_json(
        "git_branch_create",
        json!({ "dir": root_s, "name": "other" }),
    )
    .expect("git_branch_create other");

    // vault: a switch is refused while the tree is dirty (modified or
    // untracked) — HEAD and the edits are untouched.
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "keep.md", "content": "uncommitted edit\n" }),
    )
    .expect("dirty edit");
    assert_eq!(
        err_code(
            "git_branch_switch",
            json!({ "dir": root_s, "name": "other" })
        ),
        "vault"
    );
    let state = call_json("git_state_cmd", json!({ "dir": root_s })).expect("git_state_cmd");
    assert_eq!(state["branch"], "main", "refused switch leaves HEAD alone");
    assert_eq!(
        call_json("note_read", json!({ "dir": root_s, "path": "keep.md" })).expect("read"),
        json!("uncommitted edit\n")
    );
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "keep.md", "content": "committed\n" }),
    )
    .expect("restore committed content");
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "draft.md", "content": "untracked\n" }),
    )
    .expect("untracked note");
    assert_eq!(
        err_code(
            "git_branch_switch",
            json!({ "dir": root_s, "name": "other" })
        ),
        "vault",
        "untracked notes also block switching"
    );
    call_json("vault_sync", json!({ "dir": root_s })).expect("sync to a clean tree");

    // vault: unknown branch, invalid branch-name syntax, unknown
    // git_action, and remote lookup failures are engine refusals.
    assert_eq!(
        err_code(
            "git_branch_switch",
            json!({ "dir": root_s, "name": "nope" })
        ),
        "vault"
    );
    assert_eq!(
        err_code(
            "git_branch_create",
            json!({ "dir": root_s, "name": "-bad" })
        ),
        "vault"
    );
    assert_eq!(
        err_code("git_action", json!({ "dir": root_s, "action": "bogus" })),
        "vault"
    );
    assert_eq!(
        err_code(
            "git_remote_remove",
            json!({ "dir": root_s, "name": "nope" })
        ),
        "vault"
    );
    assert_eq!(
        err_code(
            "git_remote_rename",
            json!({ "dir": root_s, "from": "nope", "to": "x" })
        ),
        "vault"
    );
    assert_eq!(
        err_code(
            "git_remote_set_primary",
            json!({ "dir": root_s, "name": "nope" })
        ),
        "vault"
    );

    // invalid-input: missing/blank required arguments, and SSH adds
    // (https-only at the user-facing ops layer).
    assert_eq!(err_code("git_state_cmd", json!({})), "invalid-input");
    assert_eq!(err_code("git_branches", json!({})), "invalid-input");
    assert_eq!(
        err_code("git_action", json!({ "dir": root_s, "action": "" })),
        "invalid-input"
    );
    assert_eq!(
        err_code("git_branch_switch", json!({ "dir": root_s })),
        "invalid-input"
    );
    assert_eq!(
        err_code("git_branch_create", json!({ "dir": root_s, "name": "   " })),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "git_remote_add",
            json!({ "dir": root_s, "name": "ssh", "url": "git@github.com:o/r.git" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code("git_remote_add", json!({ "dir": root_s, "name": "x" })),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "git_remote_rename",
            json!({ "dir": root_s, "from": "origin", "to": "" })
        ),
        "invalid-input"
    );

    // vault: re-adding an existing remote name is refused.
    call_json(
        "git_remote_add",
        json!({ "dir": root_s, "name": "mirror", "url": "https://example.com/o/r.git" }),
    )
    .expect("git_remote_add mirror");
    assert_eq!(
        err_code(
            "git_remote_add",
            json!({ "dir": root_s, "name": "mirror", "url": "https://example.com/o/r.git" })
        ),
        "vault"
    );
}

#[test]
fn session_dispatch_covers_git_commands() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();

    let session =
        JsonVaultSession::create(root_s.clone(), Some(remote_url.clone())).expect("session create");
    let invoke = |command: &str, args: Value| -> Result<Value, VaultClientError> {
        let raw = session.invoke(command.to_string(), args.to_string())?;
        Ok(serde_json::from_str(&raw).expect("result must be JSON"))
    };

    invoke(
        "note_write",
        json!({ "path": "keep.md", "content": "committed\n" }),
    )
    .expect("session note_write");
    invoke("vault_sync", json!({})).expect("session vault_sync");

    // Vault-bound git commands use the session root (no `dir` needed).
    let state = invoke("git_state_cmd", json!({})).expect("session git_state_cmd");
    assert_eq!(state["branch"], "main");
    assert_eq!(state["remoteUrl"], json!(remote_url));
    assert_eq!(state["relation"], "in-sync");
    let branches = invoke("git_branches", json!({})).expect("session git_branches");
    assert_eq!(branches["current"], "main");
    assert_eq!(branches["branches"], json!(["main"]));
    let created = invoke("git_branch_create", json!({ "name": "feature" }))
        .expect("session git_branch_create");
    assert_eq!(created["current"], "main", "create must not switch");
    assert_eq!(created["branches"], json!(["feature", "main"]));

    // A dirty switch through the session is the engine's `vault`
    // refusal; git_action push then commits + publishes the edit.
    invoke(
        "note_write",
        json!({ "path": "keep.md", "content": "v2\n" }),
    )
    .expect("session dirty edit");
    let err = invoke("git_branch_switch", json!({ "name": "feature" }))
        .expect_err("dirty session switch must fail");
    assert_eq!(err.code(), "vault");
    let pushed = invoke("git_action", json!({ "action": "push" })).expect("session git_action");
    assert_eq!(pushed["branch"], "main");
    assert_eq!(pushed["relation"], "in-sync");

    // Switch round trip through the session.
    let switched = invoke("git_branch_switch", json!({ "name": "feature" }))
        .expect("session git_branch_switch feature");
    assert_eq!(switched["branch"], "feature");
    assert_eq!(switched["relation"], "not-published");
    let back = invoke("git_branch_switch", json!({ "name": "main" }))
        .expect("session git_branch_switch main");
    assert_eq!(back["branch"], "main");
    assert_eq!(back["relation"], "in-sync");

    // Remotes round trip through the session.
    let remotes = invoke("git_remotes", json!({})).expect("session git_remotes");
    assert_eq!(remotes["primary"], "origin");
    let added = invoke(
        "git_remote_add",
        json!({ "name": "mirror", "url": "https://example.com/o/r.git" }),
    )
    .expect("session git_remote_add");
    assert_eq!(added["primary"], "origin");
    assert!(remote_named(&added, "mirror").is_some());
    let primary = invoke("git_remote_set_primary", json!({ "name": "mirror" }))
        .expect("session git_remote_set_primary");
    assert_eq!(primary["primary"], "mirror");
    let renamed = invoke(
        "git_remote_rename",
        json!({ "from": "mirror", "to": "backup" }),
    )
    .expect("session git_remote_rename");
    assert_eq!(renamed["primary"], "backup");
    let removed = invoke("git_remote_remove", json!({ "name": "backup" }))
        .expect("session git_remote_remove");
    assert_eq!(removed["primary"], "origin");

    // Errors through the session carry the same codes.
    let err = invoke("git_branch_switch", json!({})).expect_err("session missing name must fail");
    assert_eq!(err.code(), "invalid-input");
    let err = invoke("git_remote_set_primary", json!({ "name": "nope" }))
        .expect_err("session unknown remote must fail");
    assert_eq!(err.code(), "vault");
}

#[test]
fn sync_options_and_image_commands_round_trip() {
    let dir = tempfile::tempdir().expect("tempdir");
    let primary = make_bare_remote(dir.path());
    let primary_url = primary.to_string_lossy().into_owned();
    let secondary = dir.path().join("secondary.git");
    vault_core::Vault::create_remote(&secondary).expect("create secondary bare remote");
    let secondary_url = secondary.to_string_lossy().into_owned();

    // A feeder vault publishes the shared note to the secondary remote.
    let feeder = dir.path().join("feeder");
    let feeder_s = feeder.to_string_lossy().into_owned();
    call_json(
        "vault_make",
        json!({ "dir": feeder_s, "remoteUrl": secondary_url }),
    )
    .expect("make feeder");
    call_json(
        "note_write",
        json!({ "dir": feeder_s, "path": "shared.md", "content": "from secondary\n" }),
    )
    .expect("feeder writes shared note");
    call_json("vault_sync", json!({ "dir": feeder_s })).expect("feeder syncs to secondary");

    // The target's primary is `primary`; `upstream` (the secondary) is
    // fetch-only for `vault_sync_from`.
    let target = dir.path().join("target");
    let target_s = target.to_string_lossy().into_owned();
    call_json(
        "vault_make",
        json!({ "dir": target_s, "remoteUrl": primary_url }),
    )
    .expect("make target");
    {
        let mut vault = vault_core::Vault::open(&target).expect("open target");
        vault
            .add_remote("upstream", &secondary_url)
            .expect("add upstream remote");
    }

    // vault_sync_from: fetch + merge FROM `upstream`, push to the primary.
    let raw_sync_from = call(
        "vault_sync_from",
        json!({ "dir": target_s, "remote": "upstream" }),
    )
    .expect("vault_sync_from");
    let sync_from: SyncShape =
        serde_json::from_str(&raw_sync_from).expect("sync_from JSON is a SyncDto");
    assert!(!sync_from.action.is_empty());
    assert!(
        sync_from.head.is_some(),
        "sync_from lands a head: {sync_from:?}"
    );
    let read = call_json("note_read", json!({ "dir": target_s, "path": "shared.md" }))
        .expect("read merged note");
    assert_eq!(read, json!("from secondary\n"));

    // sync_from fast-forwarded locally; a primary sync pushes the merged
    // head: a fresh clone of the primary then carries the note (fetching
    // from the still-empty primary alone could not have produced it).
    call_json("vault_sync", json!({ "dir": target_s })).expect("push merged head to primary");
    let verify = dir.path().join("verify");
    let verify_s = verify.to_string_lossy().into_owned();
    call_json(
        "vault_clone",
        json!({ "dir": verify_s, "remoteUrl": primary_url }),
    )
    .expect("clone primary");
    let cloned = call_json("note_read", json!({ "dir": verify_s, "path": "shared.md" }))
        .expect("read note cloned from primary");
    assert_eq!(cloned, json!("from secondary\n"));

    // vault_set_sync_excluded: returns Status, toggle persists across calls.
    let on = call_json(
        "vault_set_sync_excluded",
        json!({ "dir": target_s, "on": true }),
    )
    .expect("set sync excluded on");
    assert_eq!(on["root"], target_s);
    assert_eq!(on["syncExcluded"], true);
    let status = call_json("vault_status", json!({ "dir": target_s })).expect("vault_status");
    assert_eq!(status["syncExcluded"], true, "toggle persisted: {status}");
    let off = call_json(
        "vault_set_sync_excluded",
        json!({ "dir": target_s, "on": false }),
    )
    .expect("set sync excluded off");
    assert_eq!(off["syncExcluded"], false);
    let status = call_json("vault_status", json!({ "dir": target_s })).expect("vault_status");
    assert_eq!(status["syncExcluded"], false);

    // save_image: base64 in, vault-relative `assets/paste-<ms>.<ext>` out,
    // written under the vault exactly as the Tauri command writes it.
    let raw_rel = call(
        "save_image",
        json!({ "dir": target_s, "data": "aGVsbG8=", "ext": "PNG" }),
    )
    .expect("save_image");
    let rel: String = serde_json::from_str(&raw_rel).expect("save_image JSON is a string");
    assert!(
        rel.starts_with("assets/paste-"),
        "saved under assets/: {rel}"
    );
    assert!(rel.ends_with(".png"), "extension lower-cased: {rel}");
    assert_eq!(
        std::fs::read(target.join(&rel)).expect("saved image on disk"),
        b"hello"
    );
    // A second save (same-millisecond prone) must not overwrite the first.
    let raw_rel2 = call(
        "save_image",
        json!({ "dir": target_s, "data": "d29ybGQ=", "ext": "png" }),
    )
    .expect("save_image second");
    let rel2: String = serde_json::from_str(&raw_rel2).expect("second save JSON is a string");
    assert_ne!(rel, rel2);
    assert_eq!(
        std::fs::read(target.join(&rel)).expect("first image intact"),
        b"hello"
    );
    assert_eq!(
        std::fs::read(target.join(&rel2)).expect("second image"),
        b"world"
    );

    // read_file_bytes: base64 JSON string of the saved image, and of
    // arbitrary binary content written directly into the vault.
    let bytes = call_json("read_file_bytes", json!({ "dir": target_s, "path": rel }))
        .expect("read_file_bytes saved image");
    assert_eq!(bytes, json!("aGVsbG8="));
    std::fs::write(target.join("assets/blob.bin"), [0x00u8, 0x01, 0x02, 0xff])
        .expect("write binary blob");
    let blob = call_json(
        "read_file_bytes",
        json!({ "dir": target_s, "path": "assets/blob.bin" }),
    )
    .expect("read_file_bytes binary blob");
    assert_eq!(blob, json!("AAEC/w=="));
}

#[test]
fn sync_options_and_image_error_cases() {
    let dir = tempfile::tempdir().expect("tempdir");
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();
    call_json("vault_make", json!({ "dir": root_s })).expect("vault_make");
    std::fs::write(dir.path().join("outside.png"), b"secret").expect("write outside file");

    // path-escape: `../` climbs are refused by the engine underneath,
    // for a plain parent climb and one hidden behind a subfolder alike.
    assert_eq!(
        err_code(
            "read_file_bytes",
            json!({ "dir": root_s, "path": "../outside.png" })
        ),
        "path-escape"
    );
    assert_eq!(
        err_code(
            "read_file_bytes",
            json!({ "dir": root_s, "path": "assets/../../outside.png" })
        ),
        "path-escape"
    );
    // A symlinked file inside the vault pointing outside is an escape too.
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.path().join("outside.png"), root.join("link.png"))
            .expect("symlink outside file into vault");
        assert_eq!(
            err_code(
                "read_file_bytes",
                json!({ "dir": root_s, "path": "link.png" })
            ),
            "path-escape"
        );
    }

    // Size cap: a file past MAX_READ_FILE_BYTES (sparse, so this stays
    // cheap) is refused with `invalid-input` naming the limit, before
    // any base64 payload is produced.
    let big = std::fs::File::create(root.join("big.bin")).expect("create big file");
    big.set_len(MAX_READ_FILE_BYTES + 1)
        .expect("extend big file past the cap");
    drop(big);
    let err = call(
        "read_file_bytes",
        json!({ "dir": root_s, "path": "big.bin" }),
    )
    .expect_err("oversized read must fail");
    assert_eq!(err.code(), "invalid-input");
    assert!(
        matches!(&err, VaultClientError::InvalidInput { detail } if detail.contains(&MAX_READ_FILE_BYTES.to_string())),
        "cap error must name the limit: {err:?}"
    );

    // invalid-input: vault_set_sync_excluded needs an explicit `on`
    // (missing or wrongly typed must not default to `false`).
    assert_eq!(
        err_code("vault_set_sync_excluded", json!({ "dir": root_s })),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "vault_set_sync_excluded",
            json!({ "dir": root_s, "on": "yes" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code("vault_set_sync_excluded", json!({ "on": true })),
        "invalid-input"
    );

    // invalid-input: vault_sync_from needs a non-blank remote name.
    assert_eq!(
        err_code("vault_sync_from", json!({ "dir": root_s })),
        "invalid-input"
    );
    assert_eq!(
        err_code("vault_sync_from", json!({ "dir": root_s, "remote": "  " })),
        "invalid-input"
    );
    assert_eq!(
        err_code("vault_sync_from", json!({ "remote": "upstream" })),
        "invalid-input"
    );

    // invalid-input: save_image needs both `data` and `ext`, a decodable
    // base64 payload, and an extension with at least one alphanumeric.
    assert_eq!(
        err_code("save_image", json!({ "dir": root_s, "ext": "png" })),
        "invalid-input"
    );
    assert_eq!(
        err_code("save_image", json!({ "dir": root_s, "data": "aGVsbG8=" })),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "save_image",
            json!({ "dir": root_s, "data": "not base64!!", "ext": "png" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "save_image",
            json!({ "dir": root_s, "data": "aGVsbG8=", "ext": "!!!" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code("save_image", json!({ "data": "aGVsbG8=", "ext": "png" })),
        "invalid-input"
    );

    // invalid-input: read_file_bytes needs a dir (and a string path).
    assert_eq!(
        err_code("read_file_bytes", json!({ "path": "a.png" })),
        "invalid-input"
    );
    assert_eq!(
        err_code("read_file_bytes", json!({ "dir": root_s, "path": 42 })),
        "invalid-input"
    );
}

#[test]
fn session_dispatch_covers_sync_options_and_image_commands() {
    let dir = tempfile::tempdir().expect("tempdir");
    let primary = make_bare_remote(dir.path());
    let primary_url = primary.to_string_lossy().into_owned();
    let secondary = dir.path().join("secondary.git");
    vault_core::Vault::create_remote(&secondary).expect("create secondary bare remote");
    let secondary_url = secondary.to_string_lossy().into_owned();

    // Feeder publishes to the secondary; the session vault takes its
    // primary from `primary` and fetches from `upstream` (secondary).
    let feeder = dir.path().join("feeder");
    let feeder_s = feeder.to_string_lossy().into_owned();
    call_json(
        "vault_make",
        json!({ "dir": feeder_s, "remoteUrl": secondary_url }),
    )
    .expect("make feeder");
    call_json(
        "note_write",
        json!({ "dir": feeder_s, "path": "shared.md", "content": "from secondary\n" }),
    )
    .expect("feeder writes shared note");
    call_json("vault_sync", json!({ "dir": feeder_s })).expect("feeder syncs to secondary");

    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();
    call_json(
        "vault_make",
        json!({ "dir": root_s, "remoteUrl": primary_url }),
    )
    .expect("make session vault");
    {
        let mut vault = vault_core::Vault::open(&root).expect("open session vault");
        vault
            .add_remote("upstream", &secondary_url)
            .expect("add upstream remote");
    }
    std::fs::write(dir.path().join("outside.png"), b"secret").expect("write outside file");

    let session = JsonVaultSession::open(root_s.clone()).expect("session open");
    let invoke = |command: &str, args: Value| -> Result<Value, VaultClientError> {
        let raw = session.invoke(command.to_string(), args.to_string())?;
        Ok(serde_json::from_str(&raw).expect("result must be JSON"))
    };

    // Vault-bound commands use the session root (no `dir` needed).
    let on = invoke("vault_set_sync_excluded", json!({ "on": true }))
        .expect("session vault_set_sync_excluded on");
    assert_eq!(on["root"], root_s);
    assert_eq!(on["syncExcluded"], true);
    let status = invoke("vault_status", json!({})).expect("session vault_status");
    assert_eq!(
        status["syncExcluded"], true,
        "toggle visible to session: {status}"
    );
    let off = invoke("vault_set_sync_excluded", json!({ "on": false }))
        .expect("session vault_set_sync_excluded off");
    assert_eq!(off["syncExcluded"], false);

    let sync_from = invoke("vault_sync_from", json!({ "remote": "upstream" }))
        .expect("session vault_sync_from");
    assert!(
        !sync_from["action"].as_str().expect("action").is_empty(),
        "{sync_from}"
    );
    assert!(
        sync_from["head"].is_string(),
        "sync_from lands a head: {sync_from}"
    );
    assert_eq!(
        invoke("note_read", json!({ "path": "shared.md" })).expect("read merged note"),
        json!("from secondary\n")
    );

    let rel = invoke("save_image", json!({ "data": "aGVsbG8=", "ext": "jpg" }))
        .expect("session save_image");
    let rel = rel
        .as_str()
        .expect("save_image returns a string")
        .to_string();
    assert!(
        rel.starts_with("assets/paste-") && rel.ends_with(".jpg"),
        "{rel}"
    );
    assert_eq!(
        std::fs::read(root.join(&rel)).expect("saved image"),
        b"hello"
    );
    assert_eq!(
        invoke("read_file_bytes", json!({ "path": rel })).expect("session read_file_bytes"),
        json!("aGVsbG8=")
    );

    // Push the merged head to the primary remote, then verify by clone.
    invoke("vault_sync", json!({})).expect("session push to primary");
    let verify = dir.path().join("verify");
    let verify_s = verify.to_string_lossy().into_owned();
    call_json(
        "vault_clone",
        json!({ "dir": verify_s, "remoteUrl": primary_url }),
    )
    .expect("clone primary");
    assert_eq!(
        call_json("note_read", json!({ "dir": verify_s, "path": "shared.md" }))
            .expect("read note cloned from primary"),
        json!("from secondary\n")
    );

    // Errors through the session carry the same codes.
    let err = invoke("read_file_bytes", json!({ "path": "../outside.png" }))
        .expect_err("session path-escape must fail");
    assert_eq!(err.code(), "path-escape");
    let big = std::fs::File::create(root.join("big.bin")).expect("create big file");
    big.set_len(MAX_READ_FILE_BYTES + 1)
        .expect("extend big file past the cap");
    drop(big);
    let err = invoke("read_file_bytes", json!({ "path": "big.bin" }))
        .expect_err("session oversized read must fail");
    assert_eq!(err.code(), "invalid-input");
    let err =
        invoke("vault_set_sync_excluded", json!({})).expect_err("session missing `on` must fail");
    assert_eq!(err.code(), "invalid-input");
    let err = invoke("vault_sync_from", json!({ "remote": "  " }))
        .expect_err("session blank remote must fail");
    assert_eq!(err.code(), "invalid-input");
    let err =
        invoke("save_image", json!({ "ext": "png" })).expect_err("session missing data must fail");
    assert_eq!(err.code(), "invalid-input");
}

#[test]
fn history_and_restore_round_trip() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();
    call_json(
        "vault_make",
        json!({ "dir": root_s, "remoteUrl": remote_url }),
    )
    .expect("vault_make");

    // v1 pair, committed by one sync; capture the snapshot oid.
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "h.md", "content": "v1\n" }),
    )
    .expect("write h v1");
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "other.md", "content": "one v1\n" }),
    )
    .expect("write other v1");
    call_json("vault_sync", json!({ "dir": root_s })).expect("sync v1");
    let raw_vault_history =
        call("vault_history", json!({ "dir": root_s })).expect("vault_history v1");
    let v1_commits: Vec<CommitShape> =
        serde_json::from_str(&raw_vault_history).expect("vault_history JSON is CommitDto[]");
    assert_eq!(
        v1_commits.len(),
        1,
        "one commit after first sync: {v1_commits:?}"
    );
    let snapshot_oid = v1_commits[0].oid.clone();
    assert!(!snapshot_oid.is_empty());
    assert!(v1_commits[0].time > 0, "commit time is epoch seconds");

    // v2: edit h.md, add a later note, sync again.
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "h.md", "content": "v2\n" }),
    )
    .expect("write h v2");
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "other.md", "content": "one v2\n" }),
    )
    .expect("write other v2");
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "later.md", "content": "later\n" }),
    )
    .expect("write later");
    call_json("vault_sync", json!({ "dir": root_s })).expect("sync v2");

    // note_history: the DTO shape, newest first (modified over added), and
    // the `limit` argument caps the list.
    let raw_history =
        call("note_history", json!({ "dir": root_s, "path": "h.md" })).expect("note_history");
    let history: Vec<HistoryEntryShape> =
        serde_json::from_str(&raw_history).expect("note_history JSON is HistoryEntryDto[]");
    assert_eq!(history.len(), 2, "two revisions of h.md: {history:?}");
    assert_eq!(history[0].change, "modified");
    assert_eq!(history[0].path, "h.md");
    assert_eq!(history[1].change, "added");
    assert_eq!(history[1].oid, snapshot_oid);
    assert!(!history[0].oid.is_empty() && history[0].oid != snapshot_oid);
    assert!(!history[0].message.is_empty() && history[0].time > 0);
    assert!(
        !history[0].author.is_empty(),
        "author rides along on every entry"
    );
    let limited = call_json(
        "note_history",
        json!({ "dir": root_s, "path": "h.md", "limit": 1 }),
    )
    .expect("note_history limit");
    assert_eq!(limited.as_array().expect("history array").len(), 1);
    assert_eq!(limited[0]["oid"], json!(history[0].oid));

    // vault_history: every commit, newest first, same oids.
    let raw_vault_history =
        call("vault_history", json!({ "dir": root_s, "limit": 50 })).expect("vault_history");
    let vault_history: Vec<CommitShape> =
        serde_json::from_str(&raw_vault_history).expect("vault_history JSON is CommitDto[]");
    assert_eq!(vault_history.len(), 2, "{vault_history:?}");
    assert_eq!(vault_history[0].oid, history[0].oid);
    assert_eq!(vault_history[1].oid, snapshot_oid);
    assert!(
        !vault_history[0].message.is_empty()
            && !vault_history[0].author.is_empty()
            && vault_history[0].time > 0,
        "commit shape carries message/author/time: {vault_history:?}"
    );

    // note_revision: read-only content of the v1 (`added`) entry.
    let raw_revision = call(
        "note_revision",
        json!({ "dir": root_s, "path": "h.md", "oid": snapshot_oid, "change": "added" }),
    )
    .expect("note_revision");
    let revision: RevisionShape =
        serde_json::from_str(&raw_revision).expect("note_revision JSON is RevisionDto");
    assert_eq!(revision.content, "v1\n");

    // note_restore: an explicit single-note restore overwrites the
    // pending edit and returns null.
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "h.md", "content": "changed\n" }),
    )
    .expect("pending edit");
    let restored = call_json(
        "note_restore",
        json!({ "dir": root_s, "path": "h.md", "oid": snapshot_oid, "change": "added" }),
    )
    .expect("note_restore");
    assert_eq!(restored, Value::Null);
    assert_eq!(
        call_json("note_read", json!({ "dir": root_s, "path": "h.md" })).expect("read restored"),
        json!("v1\n")
    );
    // Commit the restore so the tree is clean for vault_restore.
    call_json("vault_sync", json!({ "dir": root_s })).expect("sync restore");

    // vault_restore: every note at the snapshot goes back; the note
    // created later is left alone.
    let restored = call_json(
        "vault_restore",
        json!({ "dir": root_s, "oid": snapshot_oid }),
    )
    .expect("vault_restore");
    assert_eq!(restored, Value::Null);
    assert_eq!(
        call_json("note_read", json!({ "dir": root_s, "path": "h.md" })).expect("read h"),
        json!("v1\n")
    );
    assert_eq!(
        call_json("note_read", json!({ "dir": root_s, "path": "other.md" })).expect("read other"),
        json!("one v1\n")
    );
    assert_eq!(
        call_json("note_read", json!({ "dir": root_s, "path": "later.md" })).expect("read later"),
        json!("later\n"),
        "notes created after the revision survive a snapshot restore"
    );
}

#[test]
fn history_and_restore_error_cases() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();
    call_json(
        "vault_make",
        json!({ "dir": root_s, "remoteUrl": remote_url }),
    )
    .expect("vault_make");
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "a.md", "content": "v1\n" }),
    )
    .expect("write v1");
    call_json("vault_sync", json!({ "dir": root_s })).expect("sync v1");
    let commits = call_json("vault_history", json!({ "dir": root_s })).expect("vault_history");
    let oid = commits[0]["oid"].as_str().expect("commit oid").to_string();

    // invalid-input: unknown `change` kinds (the docs/api.md contract),
    // blank revision selectors, and a missing dir (stateless surface).
    assert_eq!(
        err_code(
            "note_revision",
            json!({ "dir": root_s, "path": "a.md", "oid": oid, "change": "bogus" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "note_restore",
            json!({ "dir": root_s, "path": "a.md", "oid": oid, "change": "bogus" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "note_revision",
            json!({ "dir": root_s, "path": "a.md", "oid": "", "change": "added" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "note_restore",
            json!({ "dir": root_s, "path": "a.md", "oid": oid, "change": "" })
        ),
        "invalid-input"
    );
    assert_eq!(
        err_code("vault_restore", json!({ "dir": root_s, "oid": "" })),
        "invalid-input"
    );
    assert_eq!(
        err_code("note_history", json!({ "path": "a.md" })),
        "invalid-input"
    );
    assert_eq!(
        err_code("vault_restore", json!({ "oid": oid })),
        "invalid-input"
    );
    assert_eq!(
        err_code(
            "note_revision",
            json!({ "path": "a.md", "oid": oid, "change": "added" })
        ),
        "invalid-input"
    );

    // path-escape: a restore target outside the vault is refused by
    // containment underneath.
    assert_eq!(
        err_code(
            "note_restore",
            json!({ "dir": root_s, "path": "../evil.md", "oid": oid, "change": "added" })
        ),
        "path-escape"
    );

    // stale guard: vault_restore refuses while unsaved edits are
    // pending and writes nothing; after a sync it proceeds.
    call_json(
        "note_write",
        json!({ "dir": root_s, "path": "a.md", "content": "unsaved\n" }),
    )
    .expect("unsaved edit");
    assert_eq!(
        err_code("vault_restore", json!({ "dir": root_s, "oid": oid })),
        "stale"
    );
    assert_eq!(
        call_json("note_read", json!({ "dir": root_s, "path": "a.md" })).expect("read untouched"),
        json!("unsaved\n"),
        "a refused vault_restore must not overwrite the unsaved edit"
    );
    call_json("vault_sync", json!({ "dir": root_s })).expect("sync unsaved edit");
    assert_eq!(
        call_json("vault_restore", json!({ "dir": root_s, "oid": oid }))
            .expect("vault_restore after sync"),
        Value::Null
    );
    assert_eq!(
        call_json("note_read", json!({ "dir": root_s, "path": "a.md" })).expect("read restored"),
        json!("v1\n")
    );
}

#[test]
fn session_dispatch_covers_history_and_restore_commands() {
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let remote_url = remote.to_string_lossy().into_owned();
    let root = dir.path().join("vault");
    let root_s = root.to_string_lossy().into_owned();

    let session =
        JsonVaultSession::create(root_s.clone(), Some(remote_url)).expect("session create");
    let invoke = |command: &str, args: Value| -> Result<Value, VaultClientError> {
        let raw = session.invoke(command.to_string(), args.to_string())?;
        Ok(serde_json::from_str(&raw).expect("result must be JSON"))
    };

    // Two committed revisions through the session (no `dir` needed).
    invoke("note_write", json!({ "path": "h.md", "content": "v1\n" })).expect("write v1");
    invoke("vault_sync", json!({})).expect("sync v1");
    invoke("note_write", json!({ "path": "h.md", "content": "v2\n" })).expect("write v2");
    invoke("vault_sync", json!({})).expect("sync v2");

    let history = invoke("note_history", json!({ "path": "h.md" })).expect("session note_history");
    assert_eq!(history.as_array().expect("history array").len(), 2);
    assert_eq!(history[0]["change"], "modified");
    assert_eq!(history[1]["change"], "added");
    let oldest_oid = history[1]["oid"].as_str().expect("oldest oid").to_string();

    let commits = invoke("vault_history", json!({})).expect("session vault_history");
    assert_eq!(commits.as_array().expect("commits array").len(), 2);
    assert_eq!(commits[1]["oid"], json!(oldest_oid));

    let revision = invoke(
        "note_revision",
        json!({ "path": "h.md", "oid": oldest_oid, "change": "added" }),
    )
    .expect("session note_revision");
    assert_eq!(revision["content"], "v1\n");

    // The session inherits the unsaved-edit guard: an unsaved session
    // edit blocks vault_restore with `stale` and survives untouched.
    invoke(
        "note_write",
        json!({ "path": "h.md", "content": "unsaved\n" }),
    )
    .expect("unsaved edit");
    let err = invoke("vault_restore", json!({ "oid": oldest_oid }))
        .expect_err("session vault_restore must refuse unsaved edits");
    assert_eq!(err.code(), "stale");
    assert_eq!(
        invoke("note_read", json!({ "path": "h.md" })).expect("read untouched"),
        json!("unsaved\n")
    );

    // After syncing the edit, vault_restore proceeds through the session.
    invoke("vault_sync", json!({})).expect("sync unsaved edit");
    assert_eq!(
        invoke("vault_restore", json!({ "oid": oldest_oid })).expect("session vault_restore"),
        Value::Null
    );
    assert_eq!(
        invoke("note_read", json!({ "path": "h.md" })).expect("read restored"),
        json!("v1\n")
    );

    // note_restore through the session, then the shared error codes.
    invoke("note_write", json!({ "path": "h.md", "content": "v3\n" })).expect("write v3");
    assert_eq!(
        invoke(
            "note_restore",
            json!({ "path": "h.md", "oid": oldest_oid, "change": "added" })
        )
        .expect("session note_restore"),
        Value::Null
    );
    assert_eq!(
        invoke("note_read", json!({ "path": "h.md" })).expect("read note-restored"),
        json!("v1\n")
    );
    let err = invoke(
        "note_revision",
        json!({ "path": "h.md", "oid": oldest_oid, "change": "bogus" }),
    )
    .expect_err("bogus change must fail");
    assert_eq!(err.code(), "invalid-input");
    let err = invoke("vault_restore", json!({ "oid": "" })).expect_err("blank oid must fail");
    assert_eq!(err.code(), "invalid-input");
}

#[test]
fn md_parse_spans_round_trip_stateless_and_session() {
    // #130: the editor spike styles native text from engine spans over
    // the JSON dispatcher. Offsets are UTF-16 (JS/RN string indexes).
    let text = "# Title\n\nSome **bold** text.\n";
    let spans =
        call_json("md_parse_spans", json!({ "text": text })).expect("stateless md_parse_spans");
    let spans = spans.as_array().expect("spans array");
    assert!(
        spans
            .iter()
            .any(|s| s["kind"] == json!({ "Heading": { "level": 1 } })),
        "heading span missing: {spans:?}"
    );
    let bold = spans
        .iter()
        .find(|s| s["kind"] == "Bold")
        .expect("bold span");
    assert_eq!(bold["start_utf16"], text.find("**bold**").unwrap());
    assert_eq!(bold["end_utf16"], text.find("**bold**").unwrap() + 8);

    // Vault-independent: the session table answers it identically.
    let dir = tempfile::tempdir().expect("tempdir");
    let remote = make_bare_remote(dir.path());
    let vault = dir.path().join("vault");
    call(
        "vault_make",
        json!({ "dir": vault.to_str().unwrap(), "remoteUrl": remote.to_str().unwrap() }),
    )
    .expect("vault_make");
    let session =
        JsonVaultSession::open(vault.to_str().unwrap().to_string()).expect("session open");
    let raw = session
        .invoke(
            "md_parse_spans".to_string(),
            json!({ "text": text }).to_string(),
        )
        .expect("session md_parse_spans");
    let session_spans: Value = serde_json::from_str(&raw).expect("session spans JSON");
    assert_eq!(session_spans.as_array().map(|v| v.len()), Some(spans.len()));

    // Missing text defaults to empty (no spans), never an error.
    let empty = call_json("md_parse_spans", json!({})).expect("empty text");
    assert_eq!(empty.as_array().map(|v| v.len()), Some(0));
}
