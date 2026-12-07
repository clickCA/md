//! Real-Git interoperability (REL-4/REL-5): the product promise is ordinary
//! Markdown files in an ordinary Git repository, so the *system git CLI* acts
//! as a foreign client against a real bare remote, in both directions. No
//! network: everything is temp dirs.
//!
//! Skips loudly (never silently) when the git CLI is unavailable.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;
use vault_core::sync;
use vault_core::vault::Vault;

fn git_available() -> bool {
    Command::new("git")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

macro_rules! require_git {
    () => {
        if !git_available() {
            eprintln!(
                "SKIP interop test: the git CLI is not available on PATH; \
                 real-Git interoperability cannot be verified here."
            );
            return;
        }
    };
}

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .current_dir(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "foreign")
        .env("GIT_AUTHOR_EMAIL", "foreign@example.com")
        .env("GIT_COMMITTER_NAME", "foreign")
        .env("GIT_COMMITTER_EMAIL", "foreign@example.com")
        .output()
        .expect("spawn git");
    assert!(
        out.status.success(),
        "git {:?} failed in {}:\n{}",
        args,
        dir.display(),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

struct Env {
    _tmp: TempDir,
    remote: PathBuf,
    app: Vault,
    foreign: PathBuf,
}

/// Bare remote + app vault with one synced note + a plain `git clone` of the
/// same remote acting as the foreign client (Zed / desktop Git stand-in).
fn setup() -> Env {
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote = tmp.path().join("remote.git");
    Vault::create_remote(&remote).expect("create remote");
    let remote_str = remote.to_string_lossy().to_string();

    let app = Vault::create(&tmp.path().join("app"), Some(&remote_str)).expect("app vault");
    app.write_note("notes/shared.md", "shared v1\n")
        .expect("seed shared");
    app.write_note("notes/doomed.md", "delete me\n")
        .expect("seed doomed");
    sync::sync(&app).expect("initial push");

    let foreign = tmp.path().join("foreign");
    let remote_dir = remote.to_string_lossy().to_string();
    let parent = tmp.path().to_string_lossy().to_string();
    git(Path::new(&parent), &["clone", &remote_dir, "foreign"]);
    // The bare remote may carry a default HEAD the clone cannot resolve;
    // pin the clone to main explicitly and give it an identity.
    git(&foreign, &["checkout", "-B", "main", "origin/main"]);
    git(&foreign, &["config", "user.name", "foreign"]);
    git(&foreign, &["config", "user.email", "foreign@example.com"]);

    Env {
        _tmp: tmp,
        remote,
        app,
        foreign,
    }
}

impl Env {
    fn remote_main(&self) -> String {
        git(&self.remote, &["rev-parse", "refs/heads/main"])
    }

    fn assert_fsck_clean(&self) {
        git(&self.remote, &["fsck", "--strict"]);
        git(&self.app.root, &["fsck", "--strict"]);
        git(&self.foreign, &["fsck", "--strict"]);
    }

    fn app_note(&self, path: &str) -> String {
        fs::read_to_string(self.app.root.join(path))
            .unwrap_or_else(|e| panic!("read {path} from app vault: {e}"))
    }
}

#[test]
fn foreign_commits_flow_into_the_app() {
    require_git!();
    let e = setup();

    // A desktop-Git user edits, adds, renames and deletes notes.
    fs::write(
        e.foreign.join("notes/shared.md"),
        "shared edited by desktop git\n",
    )
    .unwrap();
    fs::write(e.foreign.join("notes/added.md"), "added by desktop git\n").unwrap();
    git(&e.foreign, &["add", "-A"]);
    git(&e.foreign, &["mv", "notes/doomed.md", "notes/renamed.md"]);
    git(&e.foreign, &["commit", "-m", "desktop git edits"]);
    git(&e.foreign, &["push", "origin", "main"]);

    let out = sync::sync(&e.app).expect("app fetches foreign work");
    assert!(
        out.action.contains("fast-forward") || out.action.contains("merge"),
        "unexpected action: {}",
        out.action
    );

    assert_eq!(
        e.app_note("notes/shared.md"),
        "shared edited by desktop git\n"
    );
    assert_eq!(e.app_note("notes/added.md"), "added by desktop git\n");
    assert_eq!(e.app_note("notes/renamed.md"), "delete me\n");
    assert!(!e.app.root.join("notes/doomed.md").exists());

    e.assert_fsck_clean();
}

#[test]
fn app_commits_flow_into_desktop_git() {
    require_git!();
    let e = setup();

    e.app
        .write_note("notes/from-app.md", "written in the app\n")
        .expect("app write");
    e.app
        .write_note("notes/shared.md", "shared edited by app\n")
        .expect("app edit");
    sync::sync(&e.app).expect("app push");

    git(&e.foreign, &["pull", "--ff-only", "origin", "main"]);
    assert_eq!(
        fs::read_to_string(e.foreign.join("notes/from-app.md")).unwrap(),
        "written in the app\n"
    );
    assert_eq!(
        fs::read_to_string(e.foreign.join("notes/shared.md")).unwrap(),
        "shared edited by app\n"
    );

    e.assert_fsck_clean();
}

#[test]
fn diverged_same_file_converges_without_rewriting_remote_history() {
    require_git!();
    let e = setup();

    // Foreign client pushes its version…
    fs::write(e.foreign.join("notes/shared.md"), "foreign version\n").unwrap();
    git(&e.foreign, &["add", "-A"]);
    git(&e.foreign, &["commit", "-m", "foreign edit"]);
    git(&e.foreign, &["push", "origin", "main"]);
    let remote_before = e.remote_main();

    // …while the app edited the same note without syncing first.
    e.app
        .write_note("notes/shared.md", "app version\n")
        .expect("app edit");

    let out = sync::sync(&e.app).expect("app merges diverged history");
    assert!(
        !out.conflicts.is_empty(),
        "same-file divergence must preserve both versions"
    );

    // Both versions survive: the winner in the note, the loser as a copy.
    let winner = e.app_note("notes/shared.md");
    let copy = e.app_note(&out.conflicts[0].conflict_copy);
    let mut both = [winner.as_str(), copy.as_str()];
    both.sort();
    assert_eq!(both, ["app version\n", "foreign version\n"]);

    // Normal sync never rewrites remote history: the old remote tip is an
    // ancestor of the new one (a merge, not a force-push).
    let remote_after = e.remote_main();
    git(
        &e.remote,
        &["merge-base", "--is-ancestor", &remote_before, &remote_after],
    );

    e.assert_fsck_clean();
}
