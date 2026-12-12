/* Copy of packages/ffi-bindings/c/vault_ffi.h — SwiftPM C target header.
 * Keep in sync with the canonical header (single JSON-in/out C ABI over
 * core/vault-ffi; see docs/NATIVE_PLAN.md). */
#ifndef VAULT_FFI_H
#define VAULT_FFI_H

#ifdef __cplusplus
extern "C" {
#endif

const char *vault_ffi_version(void);
int vault_ffi_protocol(void);
char *vault_ffi_call(const char *request_json);
void vault_ffi_free_string(char *ptr);
int vault_ffi_ping(void);

#ifdef __cplusplus
}
#endif

#endif /* VAULT_FFI_H */
