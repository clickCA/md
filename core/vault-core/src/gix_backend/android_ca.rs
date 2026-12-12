use base64::Engine as _;
use std::ffi::c_void;
use std::sync::Once;

/// Directory trust store is only read here, then handed to libgit2 in
/// memory; nothing is written to disk.
const STORES: [&str; 2] = [
    "/system/etc/security/cacerts",
    "/apex/com.android.conscrypt/cacerts",
];

unsafe extern "C" {
    fn d2i_X509(cert: *mut *mut c_void, inp: *mut *const u8, len: std::ffi::c_long) -> *mut c_void;
    fn X509_free(cert: *mut c_void);
}

/// Decode one PEM certificate into DER.
fn pem_blocks(pem: &str) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut b64 = String::new();
    let mut inside = false;
    for line in pem.lines() {
        let line = line.trim();
        if line == "-----BEGIN CERTIFICATE-----" {
            inside = true;
            b64.clear();
        } else if line == "-----END CERTIFICATE-----" {
            if inside {
                if let Ok(der) = base64::engine::general_purpose::STANDARD.decode(&b64) {
                    out.push(der);
                }
            }
            inside = false;
        } else if inside {
            b64.push_str(line);
        }
    }
    out
}

/// Add a DER certificate to libgit2's OpenSSL store.
fn add_der(der: &[u8]) -> bool {
    let mut cursor = der.as_ptr();
    // SAFETY: `cursor` is valid for `der.len()` bytes for the call.
    let x509 = unsafe { d2i_X509(std::ptr::null_mut(), &mut cursor, der.len() as _) };
    if x509.is_null() {
        return false;
    }
    // SAFETY: `x509` is a live X509; libgit2 retains its own reference in
    // the store, so releasing ours afterwards is correct.
    let rc = unsafe {
        libgit2_sys::git_libgit2_opts(
            libgit2_sys::GIT_OPT_ADD_SSL_X509_CERT as i32,
            x509 as *const c_void,
        )
    };
    unsafe { X509_free(x509) };
    rc == 0
}

/// Install the device's CA certificates into libgit2 once per process.
/// Must run after libgit2 is initialized (any `git2::Repository` call).
pub fn install() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        for dir in STORES {
            let Ok(entries) = std::fs::read_dir(dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let Ok(pem) = std::fs::read_to_string(entry.path()) else {
                    continue;
                };
                for der in pem_blocks(&pem) {
                    // Duplicates across the two store locations fail to add;
                    // that is harmless and already-covered certs stay.
                    let _ = add_der(&der);
                }
            }
        }
    });
}
