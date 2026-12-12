/*
 * vault_ffi.h — C ABI for core/vault-ffi (docs/NATIVE_PLAN.md, Phase 2).
 *
 * One JSON-in/JSON-out entry point, shared by the Linux (direct link) and
 * Windows (P/Invoke) native apps. Kotlin/Swift consume UniFFI-generated
 * bindings over the same Rust API instead.
 *
 * Request:  {"op":"note_list","root":"/path/to/vault"}
 * Ops:      version | vault_create{root,remoteUrl?} | vault_is_vault{root}
 *           note_list{root} | note_read{root,path}
 *           note_write{root,path,content,base?} | note_delete{root,path}
 *           search_notes{root,query,limit?}
 *           vault_sync{root,credentials?} | vault_clone{root,credentials?}
 *           credentials = {"username": "...", "password": "..."}
 *
 * Response: {"ok":true,"result":...} on success, or
 *           {"ok":false,"error":{"code":"...","message":"..."}} on failure.
 *           Codes (docs/api.md): auth|vault|path-escape|invalid-input|io|internal|stale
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
