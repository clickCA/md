use crate::git_backend::{CommitMeta, Credentials, GitBackend, Oid, Tree, TreeEntry};
use anyhow::{Context, Result, anyhow};
use gix::actor::Signature;
use gix::bstr::ByteSlice;
use gix::objs::tree::{Entry, EntryMode};
use gix::objs::{Commit, Tree as ObjectTree};
use gix::refs::Target;
use gix::refs::transaction::PreviousValue;
use gix::remote::Direction;
use std::collections::BTreeMap;
use std::path::Path;

type HttpOptions = gix::protocol::transport::client::blocking_io::http::Options;
type ReqwestOptions = gix::protocol::transport::client::blocking_io::http::reqwest::Options;

/// Total per-request cap for git HTTP traffic. The reqwest transport backend
/// has no read timeout, so a server that accepts the connection and then
/// stalls would pin the per-vault mutation lock forever (a sync that never
/// returns). Ten minutes is generous for a large pack on a slow link, yet
/// finite.
const HTTP_REQUEST_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(600);

/// Chain a total-request timeout onto whatever client configuration already
/// exists (TLS setup on Android, git config-derived options on desktop).
fn apply_http_timeout(opts: &mut HttpOptions) {
    let backend = opts.backend.get_or_insert_with(|| {
        std::sync::Arc::new(std::sync::Mutex::new(ReqwestOptions::default()))
    });
    let mut backend = backend.lock().unwrap_or_else(|p| p.into_inner());
    let Some(backend) = backend.downcast_mut::<ReqwestOptions>() else {
        return; // a non-reqwest backend: nothing to configure
    };
    let mut previous = backend.configure_client.take();
    backend.configure_client = Some(Box::new(move |builder| {
        let builder = match previous.as_mut() {
            Some(configure) => configure(builder)?,
            None => builder,
        };
        Ok(builder.timeout(HTTP_REQUEST_TIMEOUT))
    }));
}

/// Config-derived HTTP transport options with the request timeout applied.
/// Returns `None` for non-HTTP remotes (file paths, `file://`), whose
/// transport options are not HTTP at all.
#[cfg(not(target_os = "android"))]
fn http_transport_options(
    repo: &gix::Repository,
    url: &gix::bstr::BStr,
    remote: &str,
) -> Result<Option<Box<dyn std::any::Any>>> {
    let is_http = url
        .to_str()
        .map(|u| u.starts_with("http://") || u.starts_with("https://"))
        .unwrap_or(false);
    if !is_http {
        return Ok(None);
    }
    let mut opts = repo
        .transport_options(url, Some(gix::bstr::BStr::new(remote)))?
        .and_then(|o| o.downcast::<HttpOptions>().ok())
        .map(|o| *o)
        .unwrap_or_default();
    apply_http_timeout(&mut opts);
    Ok(Some(Box::new(opts)))
}

#[cfg(target_os = "android")]
mod android_ca;
#[cfg(target_os = "android")]
mod android_tls;

pub struct GixBackend {
    repo: gix::Repository,
}

fn sig() -> Signature {
    Signature {
        name: "md-sync".into(),
        email: "md@localhost".into(),
        time: gix::date::Time::now_local_or_utc(),
    }
}

fn to_hex(oid: gix::ObjectId) -> Oid {
    oid.to_hex().to_string()
}

fn from_hex(oid: &Oid) -> Result<gix::ObjectId> {
    gix::hash::ObjectId::from_hex(oid.as_bytes()).map_err(|e| anyhow!("invalid oid {oid}: {e:?}"))
}

/// Resolve credentials for `url` the same way `git` does: by asking the
/// configured credential helpers (global + repo-local, e.g. the libsecret
/// keychain) via libgit2, which reads the full git configuration. Never prompts
/// on a terminal; returns `None` when nothing usable is stored so the caller can
/// surface the typed "authentication required" error and let the UI ask instead.
fn helper_credentials(workdir: &Path, url: &str) -> Option<Credentials> {
    let repo = git2::Repository::open(workdir).ok()?;
    let cfg = repo.config().ok()?;
    git2::CredentialHelper::new(url)
        .config(&cfg)
        .username(None)
        .execute()
        .map(|(username, password)| Credentials { username, password })
}

fn ref_target_oid(r: &gix::Reference<'_>) -> Option<gix::ObjectId> {
    match r.target() {
        gix::refs::TargetRef::Object(id) => Some(id.to_owned()),
        gix::refs::TargetRef::Symbolic(_) => None,
    }
}

enum Node {
    Dir(BTreeMap<String, Node>),
    Blob(gix::hash::ObjectId),
}

fn insert_path(root: &mut BTreeMap<String, Node>, path: &str, oid: gix::hash::ObjectId) {
    match path.split_once('/') {
        Some((first, rest)) => {
            let node = root
                .entry(first.to_string())
                .or_insert_with(|| Node::Dir(BTreeMap::new()));
            if let Node::Dir(map) = node {
                insert_path(map, rest, oid);
            }
        }
        None => {
            root.insert(path.to_string(), Node::Blob(oid));
        }
    }
}

fn write_node(repo: &gix::Repository, map: &BTreeMap<String, Node>) -> Result<gix::hash::ObjectId> {
    let mut entries: Vec<Entry> = Vec::new();
    for (name, node) in map {
        match node {
            Node::Dir(sub) => {
                let oid = write_node(repo, sub)?;
                entries.push(Entry {
                    mode: EntryMode::from(gix::objs::tree::EntryKind::Tree),
                    filename: name.as_bytes().as_bstr().to_owned(),
                    oid,
                });
            }
            Node::Blob(oid) => {
                entries.push(Entry {
                    mode: EntryMode::from(gix::objs::tree::EntryKind::Blob),
                    filename: name.as_bytes().as_bstr().to_owned(),
                    oid: *oid,
                });
            }
        }
    }
    entries.sort();
    let obj = ObjectTree { entries };
    Ok(repo.write_object(&obj)?.detach())
}

impl GixBackend {
    /// Resolve credentials for `remote`: explicit credentials win, otherwise
    /// fall back to git's own credential helpers for https remotes — the same
    /// helpers `git fetch`/`git push` use — so a token already stored locally
    /// (e.g. in the libsecret keychain) is reused instead of prompting on
    /// every sync. Non-https remotes (`file://`, ssh, …) are left untouched.
    fn resolve_credentials(
        &self,
        creds: Option<&Credentials>,
        remote: &str,
    ) -> Result<Option<Credentials>> {
        if let Some(c) = creds {
            return Ok(Some(c.clone()));
        }
        let Some(workdir) = self.repo.workdir() else {
            return Ok(None);
        };
        let Some(url) = self
            .repo
            .find_remote(remote)?
            .url(Direction::Fetch)
            .map(|u| u.to_string())
        else {
            return Ok(None);
        };
        if !url.starts_with("https://") && !url.starts_with("http://") {
            return Ok(None);
        }
        Ok(helper_credentials(workdir, &url))
    }

    fn push_refspec(
        &self,
        remote: &str,
        expected_local: &Oid,
        creds: Option<&Credentials>,
        force: bool,
    ) -> Result<()> {
        let repo = self.git2_repo()?;
        // libgit2's OpenSSL on Android is built without stdio, so it cannot read
        // CA files — feed the system trust store in as X509 objects instead.
        #[cfg(target_os = "android")]
        android_ca::install();
        let mut r = repo.find_remote(remote)?;
        let mut cbs = git2::RemoteCallbacks::new();
        let rejected = std::rc::Rc::new(std::cell::RefCell::new(Vec::<String>::new()));
        let rejected_c = rejected.clone();
        cbs.push_update_reference(move |refname, status| {
            if let Some(msg) = status {
                rejected_c.borrow_mut().push(format!("{refname}: {msg}"));
            }
            Ok(())
        });
        // Reuse git's own credential storage when no explicit credentials were
        // supplied, so sync doesn't prompt on every push — mirroring what `git
        // push` would do. The resolved creds also feed the verification fetch
        // below, which previously always failed on `None` even after a
        // successful push.
        let creds = self.resolve_credentials(creds, remote)?;
        let creds_v = creds.clone();
        cbs.credentials(move |_url, _username, _allowed| {
            if let Some(c) = &creds_v {
                return git2::Cred::userpass_plaintext(&c.username, &c.password);
            }
            Err(git2::Error::from_str("authentication required"))
        });
        let mut opts = git2::PushOptions::new();
        opts.remote_callbacks(cbs);
        let branch = self.current_branch()?;
        let force_char = if force { "+" } else { "" };
        let refspec = format!("{force_char}refs/heads/{branch}:refs/heads/{branch}");
        r.push(&[refspec], Some(&mut opts)).map_err(|e| {
            // libgit2 does not type auth failures; rejected credentials
            // surface as raw HTTP strings (e.g. "request failed with
            // status code 401") or as our credentials-callback error
            // below. Map both to the typed marker so the UI prompts for
            // credentials instead of showing a generic sync failure.
            let msg = e.message().to_string();
            if msg.contains("authentication") || msg.contains("401") {
                anyhow!(crate::git_backend::AuthRequired).context(e)
            } else {
                anyhow!(e).context("libgit2 push")
            }
        })?;
        let rejected = rejected.borrow();
        if !rejected.is_empty() {
            return Err(anyhow!("push rejected: {}", rejected.join("; ")));
        }
        r.disconnect()?;
        drop(r);
        drop(repo);
        let actual = self.fetch_from(remote, creds.as_ref())?;
        if actual.as_deref() != Some(expected_local.as_str()) {
            return Err(anyhow!(
                "remote tip diverged after push: expected {expected_local}, got {:?}",
                actual
            ));
        }
        Ok(())
    }

    fn write_tree_object(&self, tree: &Tree) -> Result<Oid> {
        let mut root: BTreeMap<String, Node> = BTreeMap::new();
        for (path, entry) in tree {
            if entry.is_dir {
                continue;
            }
            insert_path(&mut root, path, from_hex(&entry.oid)?);
        }
        Ok(to_hex(write_node(&self.repo, &root)?))
    }
}

impl GixBackend {
    /// The worktree directory (every libgit2 operation below needs it).
    fn workdir(&self) -> Result<&Path> {
        self.repo
            .workdir()
            .ok_or_else(|| anyhow!("requires a worktree repository"))
    }

    /// A libgit2 handle on the same repository, for the operations gix does
    /// not expose (remote management, status, credential helpers, push).
    fn git2_repo(&self) -> Result<git2::Repository> {
        Ok(git2::Repository::open(self.workdir()?)?)
    }

    /// Open a repository with an object-database index slotmap sized by the
    /// packs on disk. gix defaults to a fixed 32 slots (resource cap) and a
    /// syncing vault gains a pack on every fetch, so a long-lived vault
    /// eventually fails with "the object database has too few index slots"
    /// (caught by the 100-cycle soak). The slotmap is fixed at open, so the
    /// minimum covers a long session and the multiplier covers vaults that
    /// already accumulated packs across many sessions.
    fn open_repo(path: impl Into<std::path::PathBuf>) -> Result<gix::Repository> {
        let opts = gix::open::Options::isolated().object_store_slots(
            gix::odb::store::init::Slots::AsNeededByDiskState {
                multiplier: 2.0,
                minimum: 1024,
            },
        );
        Ok(gix::open_opts(path, opts)?)
    }

    /// Reopen the repository after raw config mutations.
    fn reopen(&mut self) -> Result<()> {
        let path = self
            .repo
            .workdir()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| self.repo.git_dir().to_path_buf());
        self.repo = Self::open_repo(path)?;
        self.repo
            .committer_or_set_generic_fallback()
            .context("reopen repository")?;
        Ok(())
    }

    /// Point a ref at `target` (create or move), used by branch operations.
    fn edit_ref(&self, name: &str, target: Target, message: &str) -> Result<()> {
        let edit = gix::refs::transaction::RefEdit::update(
            name.try_into()?,
            target,
            PreviousValue::Any,
            message,
        );
        self.repo.edit_reference(edit)?;
        Ok(())
    }

    /// One commit object by oid (history and tree queries all start here).
    fn commit_of(&self, oid: &Oid) -> Result<gix::Commit<'_>> {
        Ok(self.repo.find_object(from_hex(oid)?)?.try_into_commit()?)
    }

    fn prepare(repo: gix::Repository) -> Result<Self> {
        let mut repo = repo;
        repo.committer_or_set_generic_fallback()
            .context("set committer fallback")?;
        Ok(Self { repo })
    }
}

impl GitBackend for GixBackend {
    fn init(path: &Path) -> Result<Self> {
        let repo = gix::init(path)?;
        Self::prepare(repo)
    }

    fn init_bare(path: &Path) -> Result<Self> {
        let repo = gix::init_bare(path)?;
        Self::prepare(repo)
    }

    fn open(path: &Path) -> Result<Self> {
        let repo = Self::open_repo(path)?;
        Self::prepare(repo)
    }

    fn set_remote(&mut self, name: &str, url: &str) -> Result<()> {
        let config_path = self.repo.git_dir().join("config");
        let mut file = self.repo.config_file_mut(&config_path)?;
        file.set_raw_value_by(
            "remote",
            Some(name.as_bytes().as_bstr()),
            "url",
            url.as_bytes().as_bstr(),
        )?;
        file.set_raw_value_by(
            "remote",
            Some(name.as_bytes().as_bstr()),
            "fetch",
            format!("+refs/heads/*:refs/remotes/{name}/*")
                .as_bytes()
                .as_bstr(),
        )?;
        file.commit()?;
        self.reopen()?;
        Ok(())
    }

    fn remote_url(&self) -> Result<Option<String>> {
        let primary = self.primary_remote()?;
        self.remote_url_of(&primary)
    }

    fn remote_url_of(&self, name: &str) -> Result<Option<String>> {
        match self.repo.try_find_remote(name) {
            Some(Ok(remote)) => Ok(remote.url(Direction::Fetch).map(|u| u.to_string())),
            _ => Ok(None),
        }
    }

    fn list_remotes(&self) -> Result<Vec<(String, String)>> {
        let repo = self.git2_repo()?;
        let mut out = Vec::new();
        for entry in repo.remotes()?.iter() {
            // git2 yields Result<Option<&str>> per entry — skip oddities.
            let Some(name) = entry.ok().flatten() else {
                continue;
            };
            if let Ok(r) = repo.find_remote(name) {
                let url = r.url().unwrap_or_default().to_string();
                out.push((name.to_string(), url));
            }
        }
        out.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(out)
    }

    fn add_remote(&mut self, name: &str, url: &str) -> Result<()> {
        self.git2_repo()?.remote(name, url).context("add remote")?;
        self.reopen()?;
        Ok(())
    }

    fn remove_remote(&mut self, name: &str) -> Result<()> {
        self.git2_repo()?
            .remote_delete(name)
            .context("remove remote")?;
        self.reopen()?;
        // A removed remote can't stay primary: CLEAR the stored
        // designation (not "set to origin") so re-adding a same-named
        // remote later doesn't silently resurrect it as primary (BUG-20).
        // primary_remote() then falls back to the first remote.
        let mut cfg = self.git2_repo()?.config()?;
        if cfg.get_string("quire.primaryRemote").ok().as_deref() == Some(name) {
            cfg.remove("quire.primaryRemote")?;
        }
        Ok(())
    }

    fn rename_remote(&mut self, old: &str, new: &str) -> Result<()> {
        self.git2_repo()?
            .remote_rename(old, new)
            .context("rename remote")?;
        self.reopen()?;
        // Keep the primary designation attached through the rename.
        if self.primary_remote()? == old {
            self.set_primary_remote(new)?;
        }
        Ok(())
    }

    fn primary_remote(&self) -> Result<String> {
        let stored = self
            .git2_repo()?
            .config()
            .and_then(|c| c.get_string("quire.primaryRemote"))
            .ok();
        let primary = stored.unwrap_or_else(|| "origin".to_string());
        // A primary that no longer exists falls back to the first remote.
        let remotes = self.list_remotes()?;
        if remotes.iter().any(|(name, _)| name == &primary) {
            return Ok(primary);
        }
        Ok(remotes
            .first()
            .map(|(name, _)| name.clone())
            .unwrap_or_else(|| "origin".to_string()))
    }

    fn set_primary_remote(&mut self, name: &str) -> Result<()> {
        if !self.list_remotes()?.iter().any(|(n, _)| n == name) {
            anyhow::bail!("no such remote: {name}");
        }
        let repo = self.git2_repo()?;
        repo.config()?.set_str("quire.primaryRemote", name)?;
        Ok(())
    }

    fn current_branch(&self) -> Result<String> {
        let Some(head) = self.repo.try_find_reference("HEAD")? else {
            return Ok("main".to_string());
        };
        let short = head
            .target()
            .try_name()
            .and_then(|name| name.as_bstr().to_str().ok())
            .and_then(|name| name.strip_prefix("refs/heads/"))
            .map(str::to_string);
        Ok(short.unwrap_or_else(|| "main".to_string()))
    }

    fn list_branches(&self) -> Result<Vec<String>> {
        let mut out = Vec::new();
        for r in self.repo.references()?.all()? {
            let r = r?;
            let name = r.name().as_bstr().to_str().unwrap_or_default().to_string();
            if let Some(short) = name.strip_prefix("refs/heads/") {
                out.push(short.to_string());
            }
        }
        out.sort();
        Ok(out)
    }

    fn branch_oid(&self, branch: &str) -> Result<Option<Oid>> {
        Ok(self
            .repo
            .try_find_reference(format!("refs/heads/{branch}").as_str())?
            .and_then(|r| ref_target_oid(&r).map(to_hex)))
    }

    fn create_branch(&self, branch: &str, at: Option<&Oid>) -> Result<()> {
        let at = match at {
            Some(oid) => oid.clone(),
            None => self
                .head_oid()?
                .ok_or_else(|| anyhow!("cannot create a branch before the first commit"))?,
        };
        self.edit_ref(
            &format!("refs/heads/{branch}"),
            Target::Object(from_hex(&at)?),
            "md: create branch",
        )
    }

    fn set_head_branch(&self, branch: &str) -> Result<()> {
        self.edit_ref(
            "HEAD",
            Target::Symbolic(format!("refs/heads/{branch}").try_into()?),
            "md: switch branch",
        )
    }

    fn remote_branch_oid(&self, branch: &str) -> Result<Option<Oid>> {
        let primary = self.primary_remote()?;
        self.remote_branch_oid_at(&primary, branch)
    }

    fn remote_branch_oid_at(&self, remote: &str, branch: &str) -> Result<Option<Oid>> {
        // `refs/remotes/<remote>/HEAD` is ambiguous: in a normal clone it is
        // a symref to the default branch, but the refspec `+refs/heads/*` also
        // maps a remote branch literally named `HEAD` onto it — shadowing the
        // real tip with a stale oid (seen in the wild). Prefer the explicit
        // branch ref; keep the legacy fallbacks for the default branch.
        let mut names = vec![format!("refs/remotes/{remote}/{branch}")];
        if remote == "origin" && branch == "main" {
            names.push("refs/remotes/origin/master".into());
            names.push("refs/remotes/origin/HEAD".into());
        }
        for name in names {
            if let Some(mut r) = self.repo.try_find_reference(name.as_str())?
                && let Ok(id) = r.follow_to_object()
            {
                return Ok(Some(to_hex(id.detach())));
            }
        }
        Ok(None)
    }

    fn head_oid(&self) -> Result<Option<Oid>> {
        let branch = self.current_branch()?;
        Ok(self
            .repo
            .try_find_reference(format!("refs/heads/{branch}").as_str())?
            .and_then(|r| ref_target_oid(&r).map(to_hex)))
    }

    fn fetch(&self, creds: Option<&Credentials>) -> Result<Option<Oid>> {
        let primary = self.primary_remote()?;
        self.fetch_from(&primary, creds)
    }

    fn fetch_from(&self, remote: &str, creds: Option<&Credentials>) -> Result<Option<Oid>> {
        let r = self.repo.find_remote(remote)?;
        // Without explicit credentials, consult git's own credential helpers
        // (e.g. the libsecret keychain) before giving up — this is what makes
        // sync avoid the credentials dialog when a token is already stored
        // locally for this remote.
        let creds = self.resolve_credentials(creds, remote)?;
        let remote_url = r.url(Direction::Fetch).map(|u| u.to_bstring());
        let mut con = r.connect(Direction::Fetch)?;
        // Android: reqwest's rustls platform-verifier cannot run inside a
        // Tauri app (no Gradle/JNI bridge), so give the transport options that
        // build the HTTP client from the on-device PEM trust store instead.
        // Without this every HTTPS fetch dies in the TLS handshake.
        #[cfg(target_os = "android")]
        con.set_transport_options(
            android_tls::options().context("prepare Android HTTP transport options")?,
        );
        // Desktop: keep gix's config-derived HTTP options (proxy, headers,
        // TLS settings) and only chain the request timeout onto them.
        #[cfg(not(target_os = "android"))]
        if let Some(url) = remote_url.as_ref() {
            let url = gix::bstr::BStr::new(url);
            if let Some(opts) = http_transport_options(&self.repo, url, remote)? {
                con.set_transport_options(opts);
            }
        }
        match creds {
            Some(c) => {
                let account = gix::sec::identity::Account {
                    username: c.username.clone(),
                    password: c.password.clone(),
                    oauth_refresh_token: None,
                };
                con.set_credentials(move |_action| {
                    Ok(Some(gix::credentials::protocol::Outcome {
                        identity: account.clone(),
                        next: gix::credentials::helper::NextAction::from(
                            gix::credentials::protocol::Context::default(),
                        ),
                    }))
                });
            }
            None => {
                con.set_credentials(|_action| {
                    Err(gix::Error::from_error(crate::git_backend::AuthRequired))
                });
            }
        }
        let prep = con
            .prepare_fetch(gix::progress::Discard, Default::default())
            .map_err(|e| {
                // Credentials explicitly provided but rejected (wrong/revoked
                // token) arrive here classified as unauthenticated — surface
                // the typed marker so the command layer maps it to
                // AppError::Auth and the UI shows the sign-in dialog instead
                // of a generic clone failure. The classification is gix's
                // primary signal; the typed downcast is a second, independent
                // one so a classification that failed to propagate (observed
                // once under parallel test load) can't break the auth flow.
                let typed = e
                    .downcast_any_ref::<gix_transport::client::AuthenticationRequired>()
                    .is_some();
                if e.is_unauthenticated() || typed {
                    anyhow!(crate::git_backend::AuthRequired)
                } else {
                    anyhow!("prepare_fetch failed: {e}")
                }
            })?;
        prep.receive(gix::progress::Discard, &gix::interrupt::IS_INTERRUPTED)
            .map_err(|e| anyhow!("fetch receive failed: {e}"))?;
        let branch = self.current_branch()?;
        self.remote_branch_oid_at(remote, &branch)
    }

    fn push_current(&self, expected_local: &Oid, creds: Option<&Credentials>) -> Result<()> {
        let primary = self.primary_remote()?;
        self.push_refspec(&primary, expected_local, creds, false)
    }

    fn force_push_current(&self, expected_local: &Oid, creds: Option<&Credentials>) -> Result<()> {
        let primary = self.primary_remote()?;
        self.push_refspec(&primary, expected_local, creds, true)
    }
    fn merge_base(&self, a: &Oid, b: &Oid) -> Result<Option<Oid>> {
        let oid = self
            .repo
            .merge_base(from_hex(a)?, from_hex(b)?)
            .context("merge_base")?;
        Ok(oid.map(|id| to_hex(id.detach())))
    }

    fn commit_tree_of(&self, commit: &Oid) -> Result<Oid> {
        Ok(to_hex(self.commit_of(commit)?.tree_id()?.detach()))
    }

    fn commit_time(&self, commit: &Oid) -> Result<i64> {
        Ok(self.commit_of(commit)?.time()?.seconds)
    }

    fn commit_info(&self, commit: &Oid) -> Result<CommitMeta> {
        let c = self.commit_of(commit)?;
        let author = c.author()?;
        Ok(CommitMeta {
            oid: commit.clone(),
            message: String::from_utf8_lossy(c.message_raw()?).to_string(),
            author: author.name.to_str_lossy().to_string(),
            time: c.time()?.seconds,
        })
    }

    fn read_commit_parents(&self, commit: &Oid) -> Result<Vec<Oid>> {
        Ok(self
            .commit_of(commit)?
            .parent_ids()
            .map(|id| to_hex(id.detach()))
            .collect())
    }

    fn tree_of(&self, tree_oid: &Oid) -> Result<Tree> {
        let tree = self.repo.find_tree(from_hex(tree_oid)?)?;
        let mut map = Tree::new();
        for entry in tree.iter() {
            let entry = entry?;
            let name = String::from_utf8_lossy(entry.inner.filename).to_string();
            crate::git_backend::validate_tree_segment(&name)?;
            if entry.inner.mode.is_tree() {
                let sub = self.tree_of(&to_hex(entry.inner.oid.to_owned()))?;
                for (p, e) in sub {
                    map.insert(format!("{name}/{p}"), e);
                }
            } else {
                map.insert(
                    name,
                    TreeEntry {
                        oid: to_hex(entry.inner.oid.to_owned()),
                        is_dir: false,
                    },
                );
            }
        }
        Ok(map)
    }

    fn read_blob(&self, oid: &Oid) -> Result<Vec<u8>> {
        let blob = self.repo.find_blob(from_hex(oid)?)?;
        Ok(blob.data.to_vec())
    }

    fn write_blob(&self, data: &[u8]) -> Result<Oid> {
        Ok(to_hex(self.repo.write_blob(data)?.detach()))
    }

    fn create_commit(&self, tree: &Tree, parents: &[Oid], message: &str) -> Result<Oid> {
        let root_oid = self.write_tree_object(tree)?;
        let commit = Commit {
            message: message.into(),
            tree: from_hex(&root_oid)?,
            author: sig(),
            committer: sig(),
            encoding: None,
            parents: parents
                .iter()
                .map(from_hex)
                .collect::<Result<Vec<_>>>()?
                .into(),
            extra_headers: Default::default(),
        };
        Ok(to_hex(self.repo.write_object(&commit)?.detach()))
    }

    fn update_branch(&self, commit: &Oid) -> Result<()> {
        let branch = self.current_branch()?;
        self.edit_ref(
            &format!("refs/heads/{branch}"),
            Target::Object(from_hex(commit)?),
            "md-sync",
        )
    }

    fn head_tree(&self) -> Result<Tree> {
        match self.head_oid()? {
            Some(head) => {
                let tree_oid = self.commit_tree_of(&head)?;
                self.tree_of(&tree_oid)
            }
            None => Ok(Tree::new()),
        }
    }

    fn list_worktree_files(&self) -> Result<Vec<String>> {
        let workdir = self.workdir()?;
        let repo = self.git2_repo()?;
        let mut opts = git2::StatusOptions::new();
        opts.include_untracked(true)
            .include_unmodified(true)
            .include_ignored(false)
            .recurse_untracked_dirs(true);
        let statuses = repo.statuses(Some(&mut opts))?;
        let mut files = Vec::new();
        for entry in statuses.iter() {
            let Ok(rel) = entry.path() else { continue };
            let name = rel.rsplit('/').next().unwrap_or(rel);
            if name == "index.db" || name.starts_with("index.db-") {
                continue;
            }
            if workdir.join(rel).is_file() {
                files.push(rel.to_string());
            }
        }
        files.sort();
        Ok(files)
    }
}

#[cfg(test)]
mod tests;
