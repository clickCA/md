//! `uniffi-bindgen` CLI binary for vault-ffi: generates Kotlin/Swift
//! bindings from the compiled library (see `make gen-bindings`).
fn main() {
    uniffi::uniffi_bindgen_main()
}
