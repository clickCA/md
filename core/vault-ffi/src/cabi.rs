//! C ABI for the Windows (P/Invoke) native app and the JNI bridge for
//! Android. One JSON-in/JSON-out entry point keeps the boundary identical
//! across languages; the request shape is a serde-tagged enum (derived,
//! not hand-transcribed), and every response carries a protocol version
//! so a stale binary fails loudly instead of looking like a caller bug:
//!
//! ```text
//! vault_ffi_call('{"op":"note_list","root":"/vault"}')
//!   -> '{"ok":true,"protocol":1,"result":["a.md"]}'
//!   -> '{"ok":false,"protocol":1,"error":{"code":"vault","message":"..."}}'
//! ```
//!
//! The returned string is owned by the caller and freed with
//! `vault_ffi_free_string`. Error codes are the `docs/api.md` vocabulary
//! (see `FfiError` in lib.rs), classified in ONE place
//! (`vault_core::error::error_code`). Header:
//! `packages/ffi-bindings/c/vault_ffi.h`.
//!
//! Panic policy: the workspace release profile builds with
//! `panic = "abort"`, so an engine panic aborts the host process rather
//! than unwinding into it. That is deliberate and safe here — vault-core
//! is crash-convergent by design (REL-4: a kill at any sync state
//! converges on the next run), so "panic = crash" loses no data. The
//! `catch_unwind` below additionally converts panics into a typed
//! `internal` envelope on any profile that builds with unwinding.

use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int};
use std::panic::AssertUnwindSafe;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{VaultCredentials, FfiError, FfiResult};

/// Wire protocol version stamped on every response envelope. Bump on any
/// breaking request/response shape change; clients must refuse unknown
/// versions (fail closed) rather than guess.
pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Serialize)]
struct ErrorBody<'a> {
    code: &'a str,
    message: &'a str,
}

/// The one response shape for both entry points (C ABI + JNI).
#[derive(Serialize)]
struct Envelope<'a> {
    ok: bool,
    protocol: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<ErrorBody<'a>>,
}

fn ok_text(result: Value) -> String {
    serde_json::to_string(&Envelope {
        ok: true,
        protocol: PROTOCOL_VERSION,
        result: Some(result),
        error: None,
    })
    .expect("envelope serializes")
}

fn err_text(error: &FfiError) -> String {
    serde_json::to_string(&Envelope {
        ok: false,
        protocol: PROTOCOL_VERSION,
        result: None,
        error: Some(ErrorBody {
            code: &error.code,
            message: &error.message,
        }),
    })
    .expect("envelope serializes")
}

fn invalid(message: String) -> FfiError {
    FfiError {
        code: "invalid-input".to_string(),
        message,
    }
}

/// Derived request shape — serde is the single transcription of the wire
/// format (no per-field hand parsing). Unknown ops and missing fields are
/// `invalid-input` by construction.
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Request {
    Version,
    VaultCreate {
        root: String,
        #[serde(rename = "remoteUrl", default)]
        remote_url: Option<String>,
    },
    VaultIsVault {
        root: String,
    },
    NoteList {
        root: String,
    },
    NoteRead {
        root: String,
        path: String,
    },
    NoteWrite {
        root: String,
        path: String,
        content: String,
        #[serde(default)]
        base: Option<String>,
    },
    NoteDelete {
        root: String,
        path: String,
    },
    SearchNotes {
        root: String,
        query: String,
        #[serde(default)]
        limit: Option<u32>,
    },
    VaultSync {
        root: String,
        #[serde(default)]
        credentials: Option<VaultCredentials>,
    },
    /// Create-with-remote + clone in one call (`docs/api.md` vault_clone,
    /// with the destination root explicit — see lib.rs).
    VaultClone {
        root: String,
        #[serde(rename = "remoteUrl")]
        remote_url: String,
        #[serde(default)]
        credentials: Option<VaultCredentials>,
    },
}

fn sync_json(outcome: &crate::SyncResult) -> Value {
    json!({
        "action": outcome.action,
        "head": outcome.head,
        "remote": outcome.remote,
        "conflicts": outcome.conflicts.iter().map(|c| json!({
            "path": c.path,
            "conflictCopy": c.conflict_copy,
            "winner": c.winner,
            "at": c.at,
        })).collect::<Vec<_>>(),
    })
}

fn dispatch(request: &Request) -> FfiResult<Value> {
    let result = match request {
        Request::Version => json!(crate::ffi_version()),
        Request::VaultCreate { root, remote_url } => {
            json!(crate::vault_create(root, remote_url.as_deref())?)
        }
        Request::VaultIsVault { root } => json!(crate::vault_is_vault(root)),
        Request::NoteList { root } => json!(crate::note_list(root)?),
        Request::NoteRead { root, path } => json!(crate::note_read(root, path)?),
        Request::NoteWrite {
            root,
            path,
            content,
            base,
        } => {
            crate::note_write(root, path, content, base.as_deref())?;
            Value::Null
        }
        Request::NoteDelete { root, path } => {
            crate::note_delete(root, path)?;
            Value::Null
        }
        Request::SearchNotes { root, query, limit } => {
            let hits = crate::search_notes(root, query, limit.unwrap_or(200))?;
            json!(
                hits.iter()
                    .map(|hit| json!({
                        "path": hit.path,
                        "matches": hit.matches.iter().map(|m| json!({
                            "line": m.line, "snippet": m.snippet
                        })).collect::<Vec<_>>(),
                    }))
                    .collect::<Vec<_>>()
            )
        }
        Request::VaultSync { root, credentials } => {
            let outcome = crate::vault_sync(root, credentials.as_ref())?;
            sync_json(&outcome)
        }
        Request::VaultClone {
            root,
            remote_url,
            credentials,
        } => {
            let outcome = crate::vault_clone_url(root, remote_url, credentials.as_ref())?;
            sync_json(&outcome)
        }
    };
    Ok(result)
}

/// Engine version string (static, never freed by the caller).
#[unsafe(no_mangle)]
pub extern "C" fn vault_ffi_version() -> *const c_char {
    static VERSION: std::sync::OnceLock<CString> = std::sync::OnceLock::new();
    VERSION
        .get_or_init(|| CString::new(crate::ffi_version()).expect("version is ASCII"))
        .as_ptr()
}

/// Wire protocol version (`PROTOCOL_VERSION`). Clients compare this
/// against the version they were built for and refuse to proceed on a
/// mismatch — a stale binary must fail loudly, not misreport ops.
#[unsafe(no_mangle)]
pub extern "C" fn vault_ffi_protocol() -> c_int {
    PROTOCOL_VERSION as c_int
}

/// Dispatch one JSON request; returns an owned JSON response string.
/// Free it with `vault_ffi_free_string`. Null input yields a JSON
/// `invalid-input` error response (still caller-owned).
///
/// # Safety
/// `request` must be null or point to a valid NUL-terminated C string that
/// outlives the call. (This is the standard C-ABI contract; the Rust side
/// null-checks before dereferencing — see `call_inner`.)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vault_ffi_call(request: *const c_char) -> *mut c_char {
    let response = call_inner(request);
    CString::new(response)
        .expect("JSON response contains no NUL")
        .into_raw()
}

/// Safe core of the C ABI: JSON text in, JSON text out. The C and JNI
/// wrappers below are the only unsafe surface (pointer/VM marshalling).
pub(crate) fn call_text(text: &str) -> String {
    let parsed: Result<Request, _> = serde_json::from_str(text);
    let request = match parsed {
        Ok(request) => request,
        Err(e) => return err_text(&invalid(format!("malformed request: {e}"))),
    };
    // Inert under the workspace's panic=abort release profile (a panic
    // aborts the process and vault crash-convergence applies); converts
    // panics to a typed envelope on unwind builds.
    let outcome = std::panic::catch_unwind(AssertUnwindSafe(|| dispatch(&request)));
    match outcome {
        Ok(Ok(result)) => ok_text(result),
        Ok(Err(error)) => err_text(&error),
        Err(_) => err_text(&FfiError {
            code: "internal".to_string(),
            message: "engine panic".to_string(),
        }),
    }
}

fn call_inner(request: *const c_char) -> String {
    if request.is_null() {
        return err_text(&invalid("null request".to_string()));
    }
    let text = unsafe { CStr::from_ptr(request) }.to_string_lossy();
    call_text(&text)
}

/// Free a string returned by `vault_ffi_call`. Null is a no-op.
///
/// # Safety
/// `ptr` must be null or a pointer previously returned by `vault_ffi_call`
/// that has not been freed already.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vault_ffi_free_string(ptr: *mut c_char) {
    if ptr.is_null() {
        return;
    }
    drop(unsafe { CString::from_raw(ptr) });
}

/// Process exit code helper for `main`-style hosts (unused by GUIs; keeps
/// the C ABI surface symmetric for CLI reuse).
#[unsafe(no_mangle)]
pub extern "C" fn vault_ffi_ping() -> c_int {
    1
}

/// JNI bridge for the native Android app (`platforms/android`): Kotlin object
/// `com.clickca.md.VaultFfi.nativeCall(String): String` maps to this symbol
/// by the standard JNI naming rule. Marshals one JSON string each way into
/// the same safe `call_text` core as the C ABI — no extra logic lives here.
#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_clickca_md_VaultFfi_nativeCall(
    mut env: jni::JNIEnv,
    _this: jni::objects::JObject,
    input: jni::objects::JString,
) -> jni::sys::jstring {
    let request: String = match env.get_string(&input) {
        Ok(s) => s.into(),
        Err(_) => {
            return env
                .new_string(err_text(&invalid("unreadable JNI string".to_string())))
                .map(|s| s.into_raw())
                .unwrap_or(std::ptr::null_mut());
        }
    };
    let response = call_text(&request);
    env.new_string(response)
        .map(|s| s.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CString;

    fn call(request: &str) -> Value {
        let c_request = CString::new(request).unwrap();
        let raw = unsafe { vault_ffi_call(c_request.as_ptr()) };
        assert!(!raw.is_null());
        let text = unsafe { CStr::from_ptr(raw) }
            .to_string_lossy()
            .into_owned();
        unsafe { vault_ffi_free_string(raw) };
        serde_json::from_str(&text).expect("response is JSON")
    }

    #[test]
    fn version_and_bad_requests_are_typed_errors() {
        let version = unsafe { CStr::from_ptr(vault_ffi_version()) }.to_string_lossy();
        assert!(!version.is_empty());
        assert_eq!(vault_ffi_protocol(), PROTOCOL_VERSION as c_int);

        let bad_op = call(r#"{"op":"nope","root":"/tmp"}"#);
        assert_eq!(bad_op["ok"], false);
        assert_eq!(bad_op["protocol"], PROTOCOL_VERSION);
        assert_eq!(bad_op["error"]["code"], "invalid-input");

        let missing_field = call(r#"{"op":"note_read","root":"/tmp"}"#);
        assert_eq!(missing_field["error"]["code"], "invalid-input");

        let malformed = call("not json");
        assert_eq!(malformed["error"]["code"], "invalid-input");

        let null_req = call_inner(std::ptr::null());
        assert!(null_req.contains("invalid-input"));
        assert!(null_req.contains(&format!("\"protocol\":{PROTOCOL_VERSION}")));
    }

    #[test]
    fn create_write_list_through_c_abi() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("v").to_string_lossy().into_owned();
        let created = call(&format!(r#"{{"op":"vault_create","root":"{root}"}}"#));
        assert_eq!(created["ok"], true, "{created}");
        assert_eq!(created["protocol"], PROTOCOL_VERSION);

        let written = call(&format!(
            r#"{{"op":"note_write","root":"{root}","path":"a.md","content":"hi\n"}}"#
        ));
        assert_eq!(written["ok"], true, "{written}");

        let listed = call(&format!(r#"{{"op":"note_list","root":"{root}"}}"#));
        assert_eq!(listed["result"], json!(["a.md"]));

        let read = call(&format!(
            r#"{{"op":"note_read","root":"{root}","path":"a.md"}}"#
        ));
        assert_eq!(read["result"], "hi\n");
    }

    /// Shared wire fixtures: every client (Kotlin/Swift/C#) tests against
    /// these same files so a shape drift fails everywhere at once.
    #[test]
    fn shared_fixtures_match_the_wire_contract() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("v").to_string_lossy().into_owned();
        crate::vault_create(&root, None).expect("fixture vault");

        let fixtures_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../packages/ffi-bindings/fixtures");
        let mut seen = 0;
        for entry in std::fs::read_dir(&fixtures_dir).expect("fixtures dir") {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            seen += 1;
            let text = std::fs::read_to_string(&path).unwrap();
            let fixture: Value = serde_json::from_str(&text).unwrap();
            let request_text = fixture["request"].to_string().replace("__ROOT__", &root);
            let response: Value =
                serde_json::from_str(&call_text(&request_text)).expect("response JSON");
            assert_eq!(
                response["protocol"],
                PROTOCOL_VERSION,
                "fixture {} must carry the protocol version",
                path.display()
            );
            assert_eq!(
                response["ok"],
                fixture["expect"]["ok"],
                "fixture {}",
                path.display()
            );
            if let Some(code) = fixture["expect"]["code"].as_str() {
                assert_eq!(
                    response["error"]["code"],
                    code,
                    "fixture {}",
                    path.display()
                );
            }
        }
        assert!(seen >= 4, "expected the shared fixtures, found {seen}");
    }
}
