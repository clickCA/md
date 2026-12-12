//! C ABI for the Windows (P/Invoke) and Linux (direct link) native apps.
//! One JSON-in/JSON-out entry point keeps the boundary identical across
//! languages while UniFFI bindings are generated for Kotlin/Swift:
//!
//! ```text
//! vault_ffi_call('{"op":"note_list","root":"/vault"}')
//!   -> '{"ok":true,"result":["a.md"]}'
//!   -> '{"ok":false,"error":{"code":"vault","message":"..."}}'
//! ```
//!
//! The returned string is owned by the caller and freed with
//! `vault_ffi_free_string`. Error codes are the `docs/api.md` vocabulary
//! (see `FfiError` in lib.rs). Header: `packages/ffi-bindings/c/vault_ffi.h`.

use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int};

use serde_json::{Value, json};

use crate::{Credentials, FfiError, FfiResult};

fn err_value(error: &FfiError) -> Value {
    json!({ "ok": false, "error": { "code": error.code, "message": error.message } })
}

fn ok_value(result: Value) -> Value {
    json!({ "ok": true, "result": result })
}

fn invalid(message: &str) -> FfiError {
    FfiError {
        code: "invalid-input".to_string(),
        message: message.to_string(),
    }
}

fn creds_of(request: &Value) -> Option<Credentials> {
    let creds = request.get("credentials")?;
    Some(Credentials {
        username: creds.get("username")?.as_str()?.to_string(),
        password: creds.get("password")?.as_str()?.to_string(),
    })
}

fn dispatch(request: &Value) -> FfiResult<Value> {
    let op = request
        .get("op")
        .and_then(Value::as_str)
        .ok_or_else(|| invalid("request needs an \"op\" string"))?;
    let str_arg = |key: &str| -> FfiResult<String> {
        request
            .get(key)
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| invalid(&format!("request needs a \"{key}\" string")))
    };
    let root = str_arg("root")?;

    let result = match op {
        "version" => json!(crate::ffi_version()),
        "vault_create" => {
            let remote = request.get("remoteUrl").and_then(Value::as_str);
            json!(crate::vault_create(&root, remote)?)
        }
        "vault_is_vault" => json!(crate::vault_is_vault(&root)),
        "note_list" => json!(crate::note_list(&root)?),
        "note_read" => json!(crate::note_read(&root, &str_arg("path")?)?),
        "note_write" => {
            let base = request.get("base").and_then(Value::as_str);
            crate::note_write(&root, &str_arg("path")?, &str_arg("content")?, base)?;
            Value::Null
        }
        "note_delete" => {
            crate::note_delete(&root, &str_arg("path")?)?;
            Value::Null
        }
        "search_notes" => {
            let limit = request.get("limit").and_then(Value::as_u64).unwrap_or(200);
            let hits = crate::search_notes(&root, &str_arg("query")?, limit as u32)?;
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
        "vault_sync" | "vault_clone" => {
            let outcome = if op == "vault_sync" {
                crate::vault_sync(&root, creds_of(request).as_ref())?
            } else {
                crate::vault_clone(&root, creds_of(request).as_ref())?
            };
            json!({
                "action": outcome.action,
                "head": outcome.head,
                "remote": outcome.remote,
                "conflicts": outcome.conflicts.iter().map(|c| json!({
                    "path": c.path, "conflictCopy": c.conflict_copy, "winner": c.winner
                })).collect::<Vec<_>>(),
            })
        }
        other => return Err(invalid(&format!("unknown op: {other}"))),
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
    let parsed: Value = match serde_json::from_str(text) {
        Ok(value) => value,
        Err(e) => return err_value(&invalid(&format!("malformed JSON request: {e}"))).to_string(),
    };
    match dispatch(&parsed) {
        Ok(result) => ok_value(result).to_string(),
        Err(error) => err_value(&error).to_string(),
    }
}

fn call_inner(request: *const c_char) -> String {
    if request.is_null() {
        return err_value(&invalid("null request")).to_string();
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
                .new_string(err_value(&invalid("unreadable JNI string")).to_string())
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

        let bad_op = call(r#"{"op":"nope","root":"/tmp"}"#);
        assert_eq!(bad_op["ok"], false);
        assert_eq!(bad_op["error"]["code"], "invalid-input");

        let malformed = call("not json");
        assert_eq!(malformed["error"]["code"], "invalid-input");

        let null_req = call_inner(std::ptr::null());
        assert!(null_req.contains("invalid-input"));
    }

    #[test]
    fn create_write_list_through_c_abi() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("v").to_string_lossy().into_owned();
        let created = call(&format!(r#"{{"op":"vault_create","root":"{root}"}}"#));
        assert_eq!(created["ok"], true, "{created}");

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
}
