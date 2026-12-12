/* Placeholder TU so the CVaultFfi C target builds standalone (swift build)
 * before libvault_ffi.a is staged by CI. The real implementations come
 * from the Rust staticlib linked into the app targets. */
int vault_ffi_placeholder(void) { return 0; }
