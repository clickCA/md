use super::*;
use std::path::PathBuf;

/// A self-contained fake credential helper: consumes stdin, then answers
/// any `get` with a fixed username/password pair. Lets us test the
/// git-helper fallback hermetically, without any real keyring.
fn fake_helper(dir: &Path) -> PathBuf {
    let helper = dir.join("fake-credential-helper");
    std::fs::write(
        &helper,
        "#!/bin/sh\ncat >/dev/null\nprintf 'username=helper-user\\npassword=helper-pass\\n'\n",
    )
    .expect("write helper script");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(&helper).expect("stat").permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&helper, perms).expect("make helper executable");
    }
    helper
}

/// A backend whose repo-local git config points `credential.helper` at a
/// fake helper script and whose `origin` is an https remote — mirroring a
/// real setup where a token is stored in a local credential store.
fn backend_with_fake_helper(dir: &Path) -> GixBackend {
    let mut backend = GixBackend::init(dir).expect("init backend");
    backend
        .set_remote("origin", "https://github.com/example/repo.git")
        .expect("set https remote");
    let helper = fake_helper(dir);
    let config_path = dir.join(".git/config");
    let mut file = backend
        .repo
        .config_file_mut(&config_path)
        .expect("open config");
    file.set_raw_value_by(
        "credential",
        None,
        "helper",
        helper.to_string_lossy().as_bytes().as_bstr(),
    )
    .expect("set credential.helper");
    file.commit().expect("commit config");
    backend
}

#[test]
fn falls_back_to_git_credential_helper_for_https() {
    let dir = tempfile::tempdir().expect("tempdir");
    let backend = backend_with_fake_helper(dir.path());

    let creds = backend
        .resolve_credentials(None, "origin")
        .expect("resolve helper credentials")
        .expect("helper must supply credentials");

    assert_eq!(creds.username, "helper-user");
    assert_eq!(creds.password, "helper-pass");
}

#[test]
fn explicit_credentials_win_over_helper() {
    let dir = tempfile::tempdir().expect("tempdir");
    let backend = backend_with_fake_helper(dir.path());
    let supplied = Credentials {
        username: "typed-user".into(),
        password: "typed-pass".into(),
    };

    let creds = backend
        .resolve_credentials(Some(&supplied), "origin")
        .expect("resolve explicit credentials");

    assert!(matches!(
        creds,
        Some(c) if c.username == "typed-user" && c.password == "typed-pass"
    ));
}

#[test]
fn helper_is_not_queried_for_local_remotes() {
    let dir = tempfile::tempdir().expect("tempdir");
    let mut backend = GixBackend::init(dir.path()).expect("init backend");
    let remote = tempfile::tempdir().expect("remote tempdir");
    let remote_url = remote.path().join("remote.git");
    backend
        .set_remote("origin", &remote_url.to_string_lossy())
        .expect("set local remote");

    assert!(
        backend
            .resolve_credentials(None, "origin")
            .expect("resolve")
            .is_none(),
        "non-https remotes must not trigger the credential helper"
    );
}
