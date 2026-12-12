//! The single error classifier for every UI boundary (Tauri commands,
//! vault-ffi C ABI/JNI). Both adapters map engine errors through
//! [`error_code`] so a failure can never be classified `auth` in one
//! shell and `vault` in another — that drift is exactly what this module
//! exists to prevent. Codes are the `docs/api.md` vocabulary; the
//! engine-originated subset (`auth | stale | vault | path-escape`) is
//! decided here — `invalid-input`/`io`/`internal` are adapter-local
//! judgments about the call, not the engine error.

use crate::git_backend::AuthRequired;
use crate::vault::StaleBase;

/// Typed refusal for path containment (REL-11): a vault-relative path
/// resolved outside the vault root. Raised by `Vault::resolve_inside`
/// and classified to `path-escape` below.
#[derive(Debug)]
pub struct PathEscape {
    pub path: String,
}

impl std::fmt::Display for PathEscape {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "path escapes vault: {}", self.path)
    }
}

impl std::error::Error for PathEscape {}

/// Classify an engine error by walking the whole anyhow chain.
///
/// Typed markers win first (immune to message wording changing
/// underneath us): `StaleBase` → `stale`, `AuthRequired` → `auth`.
/// Transport errors without a marker (libgit2 push reports auth failures
/// as plain text under a `"libgit2 push"` context) fall back to matching
/// the full chain text for auth signals.
pub fn error_code(error: &anyhow::Error) -> &'static str {
    if error
        .chain()
        .any(|c| c.downcast_ref::<PathEscape>().is_some())
    {
        return "path-escape";
    }
    if error
        .chain()
        .any(|c| c.downcast_ref::<StaleBase>().is_some())
    {
        return "stale";
    }
    if error
        .chain()
        .any(|c| c.downcast_ref::<AuthRequired>().is_some())
    {
        return "auth";
    }
    let lower = format!("{error:#}").to_ascii_lowercase();
    if lower.contains("auth")
        || lower.contains("credential")
        || lower.contains("401")
        || lower.contains("403")
    {
        return "auth";
    }
    "vault"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_marker_wins_under_context() {
        // The libgit2-push shape: marker buried under two contexts.
        let err = anyhow::Error::new(AuthRequired)
            .context("push failed")
            .context("libgit2 push");
        assert_eq!(error_code(&err), "auth");
    }

    #[test]
    fn stale_marker_wins_under_context() {
        let err = anyhow::Error::new(StaleBase {
            path: "a.md".to_string(),
        })
        .context("write_note_checked");
        assert_eq!(error_code(&err), "stale");
    }

    #[test]
    fn plain_text_auth_signals_classify_auth() {
        for text in [
            "authentication failed for https://github.com/x/y",
            "invalid credential: 401",
            "remote returned 403 Forbidden",
        ] {
            let err = anyhow::anyhow!(text.to_string());
            assert_eq!(error_code(&err), "auth", "text: {text}");
        }
    }

    #[test]
    fn everything_else_is_vault() {
        let err = anyhow::anyhow!("network unreachable").context("fetch");
        assert_eq!(error_code(&err), "vault");
    }
}
