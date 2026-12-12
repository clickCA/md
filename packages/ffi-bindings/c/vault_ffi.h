/*
 * vault_ffi.h — C ABI for core/vault-ffi (docs/NATIVE_PLAN.md).
 *
 * One JSON-in/JSON-out entry point. Consumers:
 *   - Windows (P/Invoke in platforms/windows/VaultFfi.cs)
 *   - Android (JNI bridge exported from the same library; the Kotlin
 *     facade in platforms/android/.../VaultFfi.kt speaks the same JSON)
 *   - iOS/macOS (Swift JSON client in packages/ffi-bindings/apple)
 * The Linux app imports vault-core directly as a Rust crate and does
 * not use this ABI.
 *
 * Request:  {"op":"note_list","root":"/path/to/vault"}
 * Ops:      version | vault_create{root,remoteUrl?} | vault_is_vault{root}
 *           note_list{root} | note_read{root,path}
 *           note_write{root,path,content,base?} | note_delete{root,path}
 *           search_notes{root,query,limit?}
 *           vault_sync{root,credentials?}
 *           vault_clone{root,remoteUrl,credentials?}
 *           credentials = {"username": "...", "password": "..."}
 *
 * Response: {"ok":true,"protocol":1,"result":...} on success, or
 *           {"ok":false,"protocol":1,"error":{"code":"...","message":"..."}}
 *           on failure. Codes (docs/api.md, classified in ONE place —
 *           vault_core::error::error_code):
 *           auth|vault|path-escape|invalid-input|io|internal|stale
 *
 * Protocol: vault_ffi_protocol() returns the wire version (currently 1).
 * Clients MUST refuse responses carrying an unknown protocol version.
 *
 * Panics: release builds use panic="abort" — an engine panic aborts the
 * host process. vault-core is crash-convergent (REL-4), so an abort is
 * recoverable on next launch and loses no acknowledged writes. On
 * unwind builds, panics are caught at the entry point and returned as
 * a typed "internal" envelope instead.
 *
 * Ownership: vault_ffi_call's return value is caller-owned — free it with
 * vault_ffi_free_string. vault_ffi_version returns a static string.
 */
#ifndef VAULT_FFI_H
#define VAULT_FFI_H

#ifdef __cplusplus
extern "C" {
#endif

/* Engine (workspace) version, e.g. "0.1.0". Static storage, never freed. */
const char *vault_ffi_version(void);

/* Wire protocol version (currently 1). Compare before trusting envelopes. */
int vault_ffi_protocol(void);

/* Dispatch one JSON request; returns a caller-owned JSON response string. */
char *vault_ffi_call(const char *request_json);

/* Free a string returned by vault_ffi_call. NULL is a no-op. */
void vault_ffi_free_string(char *ptr);

/* Liveness probe (returns 1). */
int vault_ffi_ping(void);

#ifdef __cplusplus
}
#endif

#endif /* VAULT_FFI_H */
