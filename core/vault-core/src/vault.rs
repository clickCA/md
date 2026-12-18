use crate::db::Db;
use crate::git_backend::{GitBackend, Oid, Tree, TreeEntry};
use crate::gix_backend::GixBackend;
use anyhow::{Result, anyhow};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Monotonic suffix so concurrent writers never share a temp name.
static WRITE_SEQ: AtomicU64 = AtomicU64::new(0);

/// Runaway-inclusion guard for sync: a vault with no usable ignore rules can
/// pick up a build tree or dependency directory wholesale. This is a sanity
/// ceiling, not a capacity claim — the 10k-note soak target syncs below it.
const MAX_SYNC_FILES: usize = 50_000;

fn check_sync_file_count(count: usize) -> Result<()> {
    if count > MAX_SYNC_FILES {
        return Err(anyhow!(
            "vault has {count} eligible files (limit {MAX_SYNC_FILES}) — add a .gitignore for build output and dependencies first"
        ));
    }
    Ok(())
}

/// Typed refusal for [`Vault::write_note_checked`]: the note on disk no
/// longer matches the content the caller last saw, so the caller's buffer
/// is stale and writing would clobber newer external changes.
#[derive(Debug)]
pub struct StaleBase {
    pub path: String,
}

impl std::fmt::Display for StaleBase {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "note changed on disk since it was loaded: {}", self.path)
    }
}

impl std::error::Error for StaleBase {}

/// Replace `path` atomically: bytes go to a dot-prefixed temp sibling, are
/// fsynced, then rename(2) swaps it into place — so an interrupted write
/// leaves the previous complete content, never a partial file (REL-2 in
/// docs/PRODUCT_REQUIREMENTS.md). A crash between the temp write and the
/// rename can strand a `.name.*.tmp` stray; the next write of the same
/// target sweeps it, and `.tmp` files are never `.md`, so listing, search
/// and commits never see them. Durability stops at the platform's rename
/// guarantee (the boundary docs/PRODUCT_REQUIREMENTS.md states); no
/// directory fsync — Windows has no portable equivalent and the journal +
/// Git history carry recovery.
pub fn atomic_write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let invalid = |msg: &str| std::io::Error::new(std::io::ErrorKind::InvalidInput, msg);
    let dir = path
        .parent()
        .ok_or_else(|| invalid("write target has no parent"))?;
    let name = path
        .file_name()
        .ok_or_else(|| invalid("write target has no file name"))?
        .to_string_lossy()
        .into_owned();
    let seq = WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!(".{name}.{}-{seq}.tmp", std::process::id()));

    let staged = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut f = fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = staged {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    crate::abort_point("writing");
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    // Self-heal: drop strays from earlier interrupted writes of this target.
    if let Ok(entries) = fs::read_dir(dir) {
        let prefix = format!(".{name}.");
        for entry in entries.flatten() {
            let candidate = entry.file_name();
            let candidate = candidate.to_string_lossy();
            if candidate.starts_with(&prefix) && candidate.ends_with(".tmp") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(())
}

/// Resolve `rel` inside `root`, rejecting escapes (REL-11). Free-function
/// form of [`Vault::resolve_inside`] for callers that hold a root path but
/// no open vault. See the method docs for the exact rules.
pub fn contained_path(root: &Path, rel: &str) -> Result<PathBuf> {
    let joined = root.join(rel);
    let mut normalized = PathBuf::new();
    for comp in joined.components() {
        match comp {
            Component::ParentDir => {
                // `pop` refuses to climb above a root/prefix; the result
                // then no longer starts with the vault root and is
                // rejected below.
                normalized.pop();
            }
            Component::CurDir => {}
            other => normalized.push(other.as_os_str()),
        }
    }
    if !normalized.starts_with(root) {
        return Err(crate::error::PathEscape {
            path: rel.to_string(),
        }
        .into());
    }
    // Symlink escape: canonicalize the deepest existing ancestor and
    // require it to stay under the canonical root. Nonexistent tail
    // segments are lexical by construction (no `..` remains).
    let canon_root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let mut probe = normalized.clone();
    loop {
        if probe.exists() {
            let canon = probe.canonicalize()?;
            if !canon.starts_with(&canon_root) {
                return Err(crate::error::PathEscape {
                    path: rel.to_string(),
                }
                .into());
            }
            break;
        }
        if !probe.pop() {
            break;
        }
    }
    Ok(normalized)
}

pub struct Vault {
    pub root: PathBuf,
    pub git: GixBackend,
    pub db: Db,
}

impl Vault {
    pub fn create_remote(path: &Path) -> Result<()> {
        // Create missing parents, so e.g. `init-remote /tmp/x/remote.git`
        // works on a fresh machine instead of failing on a missing dir.
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        GixBackend::init_bare(path)?;
        Ok(())
    }

    fn at(root: &Path, git: GixBackend) -> Result<Self> {
        Ok(Self {
            root: root.to_path_buf(),
            git,
            db: Db::open(root)?,
        })
    }

    pub fn create(root: &Path, remote: Option<&str>) -> Result<Self> {
        fs::create_dir_all(root)?;
        let mut git = GixBackend::init(root)?;
        if let Some(url) = remote {
            git.set_remote("origin", url)?;
        }
        Self::at(root, git)
    }

    pub fn open(root: &Path) -> Result<Self> {
        if !root.join(".git").exists() {
            return Err(anyhow!("not a vault: {}", root.display()));
        }
        Self::at(root, GixBackend::open(root)?)
    }

    /// Resolve a vault-relative path, rejecting anything that escapes the
    /// vault root (REL-11) — the single containment check for the engine.
    /// Lexical normalization first (`dir/../note.md` stays inside and is
    /// allowed; `../` climbs are rejected), then a symlink check on the
    /// deepest existing ancestor so a symlinked directory inside the
    /// vault cannot smuggle writes outside it.
    pub fn resolve_inside(&self, rel: &str) -> Result<PathBuf> {
        contained_path(&self.root, rel)
    }

    pub fn write_note(&self, rel: &str, content: &str) -> Result<()> {
        let path = self.resolve_inside(rel)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        atomic_write(&path, content.as_bytes())?;
        Ok(())
    }

    /// Read a note's UTF-8 content (containment-checked).
    pub fn read_note(&self, rel: &str) -> Result<String> {
        Ok(fs::read_to_string(self.resolve_inside(rel)?)?)
    }

    /// Read raw bytes of a vault-relative file (containment-checked).
    pub fn read_bytes(&self, rel: &str) -> Result<Vec<u8>> {
        Ok(fs::read(self.resolve_inside(rel)?)?)
    }

    /// Rename a note inside the vault, creating the destination's parent
    /// folders and pruning the source folder if the rename empties it.
    pub fn move_note(&self, from: &str, to: &str) -> Result<()> {
        let src = self.resolve_inside(from)?;
        let dst = self.resolve_inside(to)?;
        // Never silently overwrite an existing destination (BUG-06):
        // uncommitted content there would be destroyed by the rename.
        if dst.exists() {
            anyhow::bail!("destination already exists: {to}");
        }
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(&src, &dst)?;
        if let Some(parent) = src.parent()
            && parent != self.root
        {
            let _ = fs::remove_dir(parent);
        }
        Ok(())
    }

    /// Create a folder (and parents) inside the vault.
    pub fn create_folder(&self, rel: &str) -> Result<()> {
        Ok(fs::create_dir_all(self.resolve_inside(rel)?)?)
    }

    /// Save `content` only if the note on disk still matches `base` — the
    /// content the caller last saw. A mismatch (or a vanished file) refuses
    /// with [`StaleBase`] and leaves the disk byte-identical (REL-7 in
    /// docs/PRODUCT_REQUIREMENTS.md): a stale editor buffer must never
    /// clobber newer external changes; the caller reconciles instead.
    pub fn write_note_checked(&self, rel: &str, content: &str, base: &str) -> Result<()> {
        let path = self.resolve_inside(rel)?;
        let disk = fs::read_to_string(&path).map_err(|_| StaleBase {
            path: rel.to_string(),
        })?;
        if disk != base {
            return Err(StaleBase {
                path: rel.to_string(),
            }
            .into());
        }
        self.write_note(rel, content)
    }

    pub fn delete_note(&self, rel: &str) -> Result<()> {
        let path = self.resolve_inside(rel)?;
        if path.exists() {
            fs::remove_file(&path)?;
        }
        if let Some(parent) = path.parent()
            && parent != self.root
        {
            let _ = fs::remove_dir(parent);
        }
        Ok(())
    }

    pub fn fs_files(&self) -> Result<Vec<(String, PathBuf)>> {
        let files = self.git.list_worktree_files()?;
        Ok(files
            .into_iter()
            .map(|rel| {
                let path = self.root.join(&rel);
                (rel, path)
            })
            .collect())
    }

    /// Files the app should *see*: `fs_files` minus `.quireignore` matches.
    /// File tree, note listing, and search build on this; the sync machinery
    /// uses its own toggle-aware view (`sync_tree`) and git tracking and
    /// history are unaffected either way.
    pub fn visible_files(&self) -> Result<Vec<(String, PathBuf)>> {
        let exclusions = crate::exclude::Exclusions::load(&self.root);
        let files = self.fs_files()?;
        if exclusions.is_empty() {
            return Ok(files);
        }
        Ok(files
            .into_iter()
            .filter(|(rel, _)| !exclusions.is_excluded(rel))
            .collect())
    }

    pub fn fs_tree(&self) -> Result<Tree> {
        let mut tree = Tree::new();
        for (rel, path) in self.fs_files()? {
            let meta = fs::metadata(&path)?;
            let mtime = meta
                .modified()?
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as i64)
                .unwrap_or(0);
            let ctime = ctime_nanos_of(&meta);
            if let Some((size, mt, ct, oid)) = self.db.cached_blob(&rel)
                && size == meta.len() as i64
                && mt == mtime
                && ct == ctime
            {
                tree.insert(rel, TreeEntry { oid, is_dir: false });
                continue;
            }
            let data = fs::read(&path)?;
            let oid = self.git.write_blob(&data)?;
            let _ = self
                .db
                .put_blob_cache(&rel, meta.len() as i64, mtime, ctime, &oid);
            tree.insert(rel, TreeEntry { oid, is_dir: false });
        }
        Ok(tree)
    }
}

#[derive(Debug, Clone)]
pub struct SearchMatch {
    pub line: usize,
    pub snippet: String,
}

#[derive(Debug, Clone)]
pub struct SearchHit {
    pub path: String,
    pub matches: Vec<SearchMatch>,
}

impl Vault {
    /// Search notes for all terms (AND semantics), most relevant first.
    ///
    /// Backed by an FTS5 index in the per-vault SQLite database. The index is
    /// a rebuildable optimization: before every query the current files are
    /// stat-ed and compared against the indexed signature — any drift (new,
    /// edited, deleted, external) triggers an incremental update of just the
    /// drifted files, so an external editor can never make results stale.
    /// The index is never treated as proof that a note exists.
    ///
    /// Non-ASCII queries (Thai, CJK, …) fall back to the line scan when the
    /// tokenizer finds nothing: space-less scripts tokenize poorly, and
    /// correctness beats speed for the MVP.
    ///
    /// Search only ever sees visible files (`visible_files`): `.quireignore`
    /// matches are excluded from the drift comparison, so excluded content
    /// is both never indexed and purged from the index when a file becomes
    /// excluded — no tokens of it survive in `index.db`.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>> {
        let terms: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let files: Vec<(String, PathBuf)> = self
            .visible_files()?
            .into_iter()
            .filter(|(rel, _)| rel.ends_with(".md"))
            .collect();

        // --- freshness check: stat everything, diff against the signature ---
        let indexed: std::collections::BTreeMap<String, (i64, i64, i64)> = self
            .db
            .search_signature()?
            .into_iter()
            .map(|(path, mtime, size, ctime)| (path, (mtime, size, ctime)))
            .collect();
        let mut current = std::collections::BTreeSet::new();
        let mut changed = Vec::new();
        for (rel, path) in &files {
            let mtime = mtime_nanos(path);
            let size = fs::metadata(path).map(|m| m.len() as i64).unwrap_or(0);
            let ctime = file_ctime_nanos(path);
            current.insert(rel.clone());
            if indexed.get(rel) != Some(&(mtime, size, ctime)) {
                let content = fs::read_to_string(path).unwrap_or_default();
                changed.push((rel.clone(), content, mtime, size, ctime));
            }
        }
        let removed: Vec<String> = indexed
            .keys()
            .filter(|rel| !current.contains(*rel))
            .cloned()
            .collect();
        if (!changed.is_empty() || !removed.is_empty())
            && self.db.search_update(&changed, &removed).is_err()
        {
            // The incremental path hit a damaged index: rebuild whole.
            let _ = self.rebuild_search_index(&files);
        }

        // --- ranked FTS query, then per-note line extraction ---
        if let Some(fts_query) = build_fts_query(&terms) {
            // FTS tokenization is not substring matching: punctuation is
            // dropped from the query and diacritics folded. An empty FTS
            // result is therefore never proof of absence — every empty
            // result falls through to the literal scan (BUG-15).
            let mut attempt = self.db.search_query(&fts_query, limit);
            if attempt.is_err() {
                // Corrupt or schema-stale index: rebuild it from the
                // filesystem (the source of truth) and retry once. If the
                // rebuild itself fails, fall through to the scan below —
                // search never breaks because the index is damaged.
                if self.rebuild_search_index(&files).is_ok() {
                    attempt = self.db.search_query(&fts_query, limit);
                }
            }
            match attempt {
                Ok(rows) if !rows.is_empty() => {
                    let mut hits = Vec::new();
                    for (path, _) in rows {
                        if let Some(hit) = read_hit(&self.root.join(&path), &path, &terms) {
                            hits.push(hit);
                            if hits.len() >= limit {
                                break;
                            }
                        }
                    }
                    // Rows matched in FTS but none survived literal
                    // extraction: the two matchers disagree (tokenization),
                    // so fall through to the scan as the source of truth.
                    if !hits.is_empty() {
                        return Ok(hits);
                    }
                }
                Ok(_) => {} // FTS found no whole-token match → literal scan below (substring queries, BUG-15)
                Err(_) => {} // rebuild failed too → scan fallback below
            }
        }

        self.search_scan(&files, &terms, limit)
    }

    /// Repopulate the search index from the filesystem.
    fn rebuild_search_index(&self, files: &[(String, PathBuf)]) -> Result<()> {
        let docs: Vec<(String, String, i64, i64, i64)> = files
            .iter()
            .map(|(rel, path)| {
                let mtime = mtime_nanos(path);
                let size = fs::metadata(path).map(|m| m.len() as i64).unwrap_or(0);
                let ctime = file_ctime_nanos(path);
                (
                    rel.clone(),
                    fs::read_to_string(path).unwrap_or_default(),
                    mtime,
                    size,
                    ctime,
                )
            })
            .collect();
        self.db.search_rebuild(&docs)
    }

    /// Original line-scan search — always correct, O(all notes). Used as the
    /// fallback for non-ASCII queries and when the index cannot answer.
    fn search_scan(
        &self,
        files: &[(String, PathBuf)],
        terms: &[String],
        limit: usize,
    ) -> Result<Vec<SearchHit>> {
        let mut hits = Vec::new();
        for (rel, path) in files {
            if let Some(hit) = read_hit(path, rel, terms) {
                hits.push(hit);
                if hits.len() >= limit {
                    break;
                }
            }
        }
        Ok(hits)
    }
}

/// One search hit for `rel` if `path` is readable and contains every term.
/// Unreadable files are skipped (deleted between index and query, or
/// vanished mid-scan).
fn read_hit(path: &Path, rel: &str, terms: &[String]) -> Option<SearchHit> {
    let content = fs::read_to_string(path).ok()?;
    let matches = matching_lines(&content, terms);
    (!matches.is_empty()).then(|| SearchHit {
        path: rel.to_string(),
        matches,
    })
}

/// Terms as FTS5 sees them: punctuation that the tokenizer splits on is
/// stripped, empty results are dropped. Compared against the raw terms to
/// detect when the FTS query no longer represents what the user typed.
fn cleaned_terms(terms: &[String]) -> Vec<String> {
    terms
        .iter()
        .filter_map(|t| {
            let cleaned: String = t
                .chars()
                .filter(|c| c.is_alphanumeric() || *c == '_' || !c.is_ascii())
                .collect();
            let cleaned = cleaned.trim().to_string();
            (!cleaned.is_empty()).then_some(cleaned)
        })
        .collect()
}

/// Quote each term for FTS5 MATCH; `None` when nothing remains.
fn build_fts_query(terms: &[String]) -> Option<String> {
    let parts: Vec<String> = cleaned_terms(terms)
        .iter()
        .map(|t| format!("\"{t}\""))
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" AND "))
    }
}

/// Fold text the way the FTS tokenizer compares it: Unicode-decompose, drop
/// combining marks (`remove_diacritics 2`), lowercase. Without this the
/// per-line extraction disagrees with the index and silently drops hits
/// ("cafe" matches "café" in FTS but not in a literal `contains`).
fn fold(s: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    s.nfd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}

/// Up to 5 lines (1-based) containing every term, with 120-char snippets.
fn matching_lines(content: &str, terms: &[String]) -> Vec<SearchMatch> {
    let folded_terms: Vec<String> = terms.iter().map(|t| fold(t)).collect();
    let mut matches = Vec::new();
    for (i, line) in content.lines().enumerate() {
        let folded = fold(line);
        if folded_terms.iter().all(|t| folded.contains(t.as_str())) {
            let trimmed = line.trim();
            // char-safe truncation: byte slicing would panic mid-UTF-8 (Thai, CJK…)
            let snippet = if trimmed.chars().count() > 120 {
                let head: String = trimmed.chars().take(120).collect();
                format!("{head}…")
            } else {
                trimmed.to_string()
            };
            matches.push(SearchMatch {
                line: i + 1,
                snippet,
            });
            if matches.len() >= 5 {
                break;
            }
        }
    }
    matches
}

/// Sub-second precision matters: two same-size edits within one second
/// would otherwise look unchanged to the index signature and serve stale
/// search results until the next mtime tick.
/// Change-time (ctime) nanos: unlike mtime, ctime cannot be reset by
/// tools that preserve timestamps (`cp -p`, `rsync -a`), so including it
/// in cache signatures makes preserved-mtime edits visible (BUG-13).
/// 0 on platforms without a ctime in std metadata (non-Unix fallback).
fn ctime_nanos_of(meta: &fs::Metadata) -> i64 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.ctime() * 1_000_000_000 + meta.ctime_nsec()
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        0
    }
}

fn file_ctime_nanos(path: &Path) -> i64 {
    fs::metadata(path).map(|m| ctime_nanos_of(&m)).unwrap_or(0)
}

fn mtime_nanos(path: &Path) -> i64 {
    path.metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as i64)
        .unwrap_or(0)
}

impl Vault {
    /// Selective sync toggle: when off (the default), the sync machinery
    /// treats `.quireignore` matches as invisible — their edits never
    /// commit, remote churn under them never lands in the working tree.
    /// When on, sync runs full and the on-disk state flows through the
    /// normal commit path — no data loss in either direction.
    pub fn sync_excluded_files(&self) -> bool {
        self.db.get_setting("sync_excluded").as_deref() == Some("1")
    }

    pub fn set_sync_excluded_files(&self, on: bool) -> Result<()> {
        self.db
            .set_setting("sync_excluded", if on { "1" } else { "0" })?;
        if on {
            // Reconcile before the first full commit: a selective device's
            // working copy intentionally lacks excluded paths that HEAD (and
            // the remote) may still carry. Restore exactly those missing
            // paths from HEAD — and nothing else — so the toggle-on commit
            // records real state instead of phantom deletions, while local
            // edits on disk always win. No data loss in either direction.
            let head_tree = self.git.head_tree()?;
            let exclusions = crate::exclude::Exclusions::load(&self.root);
            if !exclusions.is_empty() {
                let mut blobs = crate::merge::flatten_blobs(&head_tree);
                blobs.retain(|rel, _| exclusions.is_excluded(rel));
                let on_disk: std::collections::BTreeSet<String> =
                    self.fs_files()?.into_iter().map(|(rel, _)| rel).collect();
                blobs.retain(|rel, _| !on_disk.contains(rel));
                if !blobs.is_empty() {
                    self.materialize(&blobs)?;
                }
            }
        }
        Ok(())
    }

    /// Drop excluded paths from a tree for the sync view (no-op when the
    /// toggle is on or no exclusions exist).
    pub fn filter_sync_tree(&self, tree: Tree) -> Result<Tree> {
        if self.sync_excluded_files() {
            return Ok(tree);
        }
        let exclusions = crate::exclude::Exclusions::load(&self.root);
        if exclusions.is_empty() {
            return Ok(tree);
        }
        Ok(tree
            .into_iter()
            .filter(|(rel, _)| !exclusions.is_excluded(rel))
            .collect())
    }

    /// The sync's view of the working tree (see [`Self::filter_sync_tree`]).
    pub fn sync_tree(&self) -> Result<Tree> {
        let tree = self.fs_tree()?;
        self.filter_sync_tree(tree)
    }

    /// Flattened content of `tree` in the sync view: exclusions dropped
    /// when selective sync is on, so a merge never sees — or conflicts
    /// over — excluded paths.
    pub fn sync_blobs_of(&self, tree: &Tree) -> Result<std::collections::BTreeMap<String, String>> {
        let filtered = self.filter_sync_tree(tree.clone())?;
        Ok(crate::merge::flatten_blobs(&filtered))
    }

    pub fn commit_pending(&self, message: &str) -> Result<Option<Oid>> {
        let fs_tree = self.sync_tree()?;
        let head_tree = self.filter_sync_tree(self.git.head_tree()?)?;
        let fs_blobs = crate::merge::flatten_blobs(&fs_tree);
        let head_blobs = crate::merge::flatten_blobs(&head_tree);
        if fs_blobs == head_blobs {
            return Ok(None);
        }
        check_sync_file_count(fs_blobs.len())?;
        let parent = self.git.head_oid()?;
        let commit =
            self.git
                .create_commit(&fs_tree, &parent.into_iter().collect::<Vec<_>>(), message)?;
        self.git.update_branch(&commit)?;
        Ok(Some(commit))
    }

    /// Branch names to validate. `.gitignore`-free subset of git's ref rules
    /// that covers everything a note vault needs: no empty/whitespace names,
    /// no leading or trailing separators, no path games (`..`, leading dot or
    /// dash), no glob or ref-syntax characters.
    fn validate_branch_name(name: &str) -> Result<()> {
        let bad = |msg: &str| anyhow!("invalid branch name: {msg}");
        if name.is_empty() || name.len() > 100 {
            return Err(bad("empty or over 100 characters"));
        }
        if name.starts_with('-') || name.starts_with('.') || name.ends_with('/') {
            return Err(bad("must not start with '-' or '.', or end with '/'"));
        }
        if name.ends_with(".lock") {
            return Err(bad("must not end with '.lock'"));
        }
        for part in name.split('/') {
            if part.is_empty() || part.starts_with('.') || part.ends_with(".lock") {
                return Err(bad("empty or dot/dot-lock path components"));
            }
        }
        let forbidden = [
            ' ', '~', '^', ':', '?', '*', '[', '\\', '\n', '\t', '@', '<', '>',
        ];
        if name.contains("..") || name.chars().any(|c| forbidden.contains(&c)) {
            return Err(bad("contains whitespace or ref-syntax characters"));
        }
        Ok(())
    }

    /// Create a branch at the current head. Never switches to it.
    pub fn create_branch(&self, name: &str) -> Result<()> {
        Self::validate_branch_name(name)?;
        if self.git.list_branches()?.iter().any(|b| b == name) {
            anyhow::bail!("branch already exists: {name}");
        }
        self.git.create_branch(name, None)
    }

    /// Switch the vault to `branch`: refuses on any uncommitted change (the
    /// same pending check sync uses — tracked *and* untracked files), then
    /// checks out the branch content and moves HEAD. A branch that exists
    /// only as `origin/<name>` (fetched, not yet local) is created locally
    /// at its remote tip first — the familiar `git switch` behavior.
    ///
    /// Switching never loses data: a dirty vault is refused with guidance,
    /// and untracked notes are covered by the same refusal.
    pub fn switch_branch(&self, name: &str) -> Result<()> {
        Self::validate_branch_name(name)?;
        let target_tip = match self.git.branch_oid(name)? {
            Some(tip) => tip,
            None => {
                let remote_tip = self
                    .git
                    .remote_branch_oid(name)?
                    .ok_or_else(|| anyhow!("no such branch: {name}"))?;
                // Create the local branch at the remote tip (no switch yet).
                self.git.create_branch(name, Some(&remote_tip))?;
                remote_tip
            }
        };

        // Clean-tree guard, mirroring commit_pending's pending check — in
        // the sync view, so excluded-path edits (never committed) don't
        // block switching, and a switch never rewrites them.
        let fs_blobs = crate::merge::flatten_blobs(&self.sync_tree()?);
        let head_blobs =
            crate::merge::flatten_blobs(&self.filter_sync_tree(self.git.head_tree()?)?);
        if fs_blobs != head_blobs {
            anyhow::bail!(
                "uncommitted changes — save and sync (or commit) before switching branches"
            );
        }

        // Check out the target content, then move HEAD (same order as git:
        // files first, ref last, so a mid-way failure leaves HEAD honest).
        let tree_oid = self.git.commit_tree_of(&target_tip)?;
        let blobs = crate::merge::flatten_blobs(&self.git.tree_of(&tree_oid)?);
        self.materialize(&blobs)?;
        self.git.set_head_branch(name)?;
        Ok(())
    }

    pub fn materialize(&self, blobs: &std::collections::BTreeMap<String, String>) -> Result<()> {
        // Selective sync: excluded paths are never written or deleted by the
        // sync machinery — remote churn under an excluded path does not
        // touch the working copy (edits there stay on disk untouched).
        let skip = if self.sync_excluded_files() {
            None
        } else {
            Some(crate::exclude::Exclusions::load(&self.root))
        };
        let desired: std::collections::BTreeSet<String> = blobs.keys().cloned().collect();
        // Deletion is limited to files tracked in HEAD: a note created
        // DURING this sync cycle (not yet committed anywhere) must
        // survive materialize so the next cycle can commit it — deleting
        // every not-in-desired worktree file destroyed raced writes
        // (BUG-04's deeper half).
        let head_keys: std::collections::BTreeSet<String> = self
            .git
            .head_tree()
            .map(|t| crate::merge::flatten_blobs(&t).keys().cloned().collect())
            .unwrap_or_default();
        for (rel, path) in self.fs_files()? {
            if skip.as_ref().is_some_and(|e| e.is_excluded(&rel)) {
                continue;
            }
            if head_keys.contains(&rel) && !desired.contains(&rel) {
                fs::remove_file(&path)?;
            }
        }
        for (rel, oid) in blobs {
            if skip.as_ref().is_some_and(|e| e.is_excluded(rel)) {
                continue;
            }
            let data = self.git.read_blob(oid)?;
            // Tree-derived paths are untrusted (crafted remote trees):
            // containment is enforced here too, not just for user paths.
            let path = self.resolve_inside(rel)?;
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            let existing = fs::read(&path).unwrap_or_default();
            if existing != data {
                atomic_write(&path, &data)?;
            }
        }
        Ok(())
    }
}

/// One configured remote and how the current branch relates to it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteState {
    pub name: String,
    pub url: String,
    /// The push target ("primary") — plain `sync` fetches from and pushes
    /// here; other remotes are fetch/merge sources.
    pub primary: bool,
    /// in-sync | ahead | behind | diverged | unrelated | empty |
    /// not-published | remote-only
    pub relation: String,
}

impl Vault {
    /// Validate a remote URL. `file://`, plain absolute paths (tests, local
    /// mirrors) and http(s) are fine; SSH is rejected — the vault model is
    /// HTTPS-only because mobile has no ssh-agent.
    pub fn validate_remote_url(url: &str) -> Result<()> {
        if url.is_empty() {
            anyhow::bail!("remote url is empty");
        }
        if url.starts_with("ssh://") || url.starts_with("git@") {
            anyhow::bail!("ssh remotes are not supported — use an https url");
        }
        if !url.contains("://") && !url.starts_with('/') {
            anyhow::bail!("remote url must include a scheme (https://)");
        }
        Ok(())
    }

    /// All remotes with their per-remote relation to the current branch.
    pub fn remotes(&self) -> Result<Vec<RemoteState>> {
        let primary = self.git.primary_remote()?;
        let branch = self.git.current_branch()?;
        let head = self.git.head_oid()?;
        let mut out = Vec::new();
        for (name, url) in self.git.list_remotes()? {
            let tip = self.git.remote_branch_oid_at(&name, &branch)?;
            let relation = match (&head, &tip) {
                (None, None) => "empty".to_string(),
                (Some(_), None) => "not-published".to_string(),
                (None, Some(_)) => "remote-only".to_string(),
                (Some(h), Some(t)) if h == t => "in-sync".to_string(),
                (Some(h), Some(t)) => match self.git.merge_base(h, t)? {
                    Some(ref mb) if mb == t => "ahead".to_string(),
                    Some(ref mb) if mb == h => "behind".to_string(),
                    Some(_) => "diverged".to_string(),
                    None => "unrelated".to_string(),
                },
            };
            out.push(RemoteState {
                primary: name == primary,
                relation,
                name,
                url,
            });
        }
        Ok(out)
    }

    /// Add a remote (HTTPS/file only — SSH rejected; see
    /// [`Self::validate_remote_url`]). Never switches the push target.
    pub fn add_remote(&mut self, name: &str, url: &str) -> Result<()> {
        Self::validate_branch_name(name)?;
        Self::validate_remote_url(url)?;
        if self.git.remote_url_of(name)?.is_some() {
            anyhow::bail!("remote already exists: {name}");
        }
        self.git.add_remote(name, url)
    }

    /// Remove a remote; if it was the push target, the designation falls
    /// back to the first remaining remote.
    pub fn remove_remote(&mut self, name: &str) -> Result<()> {
        if self.git.remote_url_of(name)?.is_none() {
            anyhow::bail!("no such remote: {name}");
        }
        self.git.remove_remote(name)
    }

    /// Rename a remote; the push-target designation follows the rename.
    pub fn rename_remote(&mut self, old: &str, new: &str) -> Result<()> {
        Self::validate_branch_name(new)?;
        if self.git.remote_url_of(old)?.is_none() {
            anyhow::bail!("no such remote: {old}");
        }
        self.git.rename_remote(old, new)
    }

    /// Designate the push target ("primary"): plain `sync` fetches from and
    /// pushes here; other remotes are fetch/merge sources.
    pub fn set_primary_remote(&mut self, name: &str) -> Result<()> {
        self.git.set_primary_remote(name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sync_file_guard_keeps_the_soak_workspace_and_still_rejects_runaway_trees() {
        assert!(check_sync_file_count(10_001).is_ok(), "10k soak must sync");
        assert!(check_sync_file_count(MAX_SYNC_FILES).is_ok());
        assert!(check_sync_file_count(MAX_SYNC_FILES + 1).is_err());
    }
}
