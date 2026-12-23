//! Object-database maintenance for a vault repository.
//!
//! libgit2 writes one pack per fetch and exposes no repack/gc API, so a
//! long-lived vault accumulates tiny packs. Once the odb crosses a limit,
//! every object is rewritten into a single pack with libgit2's packbuilder,
//! and only after that pack is durable are superseded packs and now-packed
//! loose objects removed. A kill at any point therefore leaves either the old
//! packs or the complete new pack in place: no object is ever lost.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use git2::{Oid, Repository};

/// Consolidate once the pack directory reaches this many packs.
pub const PACK_LIMIT: usize = 20;

/// Consolidate once this many loose objects exist, mirroring `git gc --auto`'s
/// loose-object trigger at a scale meant for a note vault.
pub const LOOSE_LIMIT: usize = 512;

/// What the odb looked like before consolidation started.
struct Snapshot {
    pack_dir: PathBuf,
    old_stems: Vec<String>,
    loose: Vec<(Oid, PathBuf)>,
}

/// A pack that now holds every object of the odb.
struct PreparedPack {
    stem: String,
    packed: HashSet<Oid>,
}

impl Snapshot {
    fn of(repo: &Repository) -> Result<Self, String> {
        let pack_dir = repo.path().join("objects").join("pack");
        Ok(Self {
            old_stems: pack_stems(&pack_dir)?,
            loose: loose_objects(&repo.path().join("objects"))?,
            pack_dir,
        })
    }

    fn due(&self) -> bool {
        self.old_stems.len() >= PACK_LIMIT || self.loose.len() >= LOOSE_LIMIT
    }

    fn has_keep(&self) -> Result<bool, String> {
        if !self.pack_dir.is_dir() {
            return Ok(false);
        }
        for entry in fs::read_dir(&self.pack_dir).map_err(|err| err.to_string())? {
            let entry = entry.map_err(|err| err.to_string())?;
            if entry.path().extension().is_some_and(|ext| ext == "keep") {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

/// Consolidate the odb when it has crossed [`PACK_LIMIT`] or [`LOOSE_LIMIT`].
/// Returns whether a consolidation ran. Best-effort by contract: callers run
/// this after a successful fetch and ignore failures, since maintenance must
/// never fail the fetch itself.
pub fn consolidate_if_needed(repo: &Repository) -> Result<bool, String> {
    let snapshot = Snapshot::of(repo)?;
    if !snapshot.due() {
        return Ok(false);
    }
    // A `.keep` marks a pack whose refs were not updated yet (in-flight or
    // crashed fetch): leave the whole odb untouched until it resolves.
    if snapshot.has_keep()? {
        return Ok(false);
    }
    let Some(prepared) = write_consolidated_pack(repo, &snapshot)? else {
        return Ok(false);
    };
    remove_superseded_packs(&snapshot, &prepared.stem)?;
    prune_loose_objects(&snapshot, &prepared.packed);
    // Re-scan the odb so the live handle sees the new pack and forgets the
    // removed ones instead of resolving through unlinked files.
    repo.odb()
        .map_err(|err| err.to_string())?
        .refresh()
        .map_err(|err| err.to_string())?;
    Ok(true)
}

/// Rewrite every object into one pack. The pack and its index are fsynced
/// before returning, so callers may delete the old packs afterwards.
fn write_consolidated_pack(
    repo: &Repository,
    snapshot: &Snapshot,
) -> Result<Option<PreparedPack>, String> {
    let odb = repo.odb().map_err(|err| err.to_string())?;
    let mut packed = HashSet::new();
    let mut oids = Vec::new();
    odb.foreach(|oid| {
        if packed.insert(*oid) {
            oids.push(*oid);
        }
        true
    })
    .map_err(|err| err.to_string())?;
    if oids.is_empty() {
        return Ok(None);
    }

    let mut builder = repo.packbuilder().map_err(|err| err.to_string())?;
    for oid in &oids {
        builder
            .insert_object(*oid, None)
            .map_err(|err| err.to_string())?;
    }
    builder
        .write(&snapshot.pack_dir, 0o644)
        .map_err(|err| err.to_string())?;
    let name = builder.name().ok_or("packbuilder produced no pack name")?;
    let stem = if name.starts_with("pack-") {
        name.to_string()
    } else {
        format!("pack-{name}")
    };

    let pack = snapshot.pack_dir.join(format!("{stem}.pack"));
    let idx = snapshot.pack_dir.join(format!("{stem}.idx"));
    if !pack.is_file() || !idx.is_file() {
        return Err(format!("consolidated pack missing at {}", pack.display()));
    }
    fsync_path(&pack);
    fsync_path(&idx);
    fsync_dir(&snapshot.pack_dir);
    Ok(Some(PreparedPack { stem, packed }))
}

/// Remove every pack superseded by `new_stem` (never `new_stem` itself).
fn remove_superseded_packs(snapshot: &Snapshot, new_stem: &str) -> Result<(), String> {
    // A multi-pack-index naming the removed packs is only a cache: drop it
    // first so a crash mid-deletion never leaves it pointing at missing packs.
    remove_matching(&snapshot.pack_dir, |name| {
        name.starts_with("multi-pack-index")
    })?;
    for stem in &snapshot.old_stems {
        if stem != new_stem {
            remove_pack_files(&snapshot.pack_dir, stem)?;
        }
    }
    fsync_dir(&snapshot.pack_dir);
    Ok(())
}

fn remove_pack_files(pack_dir: &Path, stem: &str) -> Result<(), String> {
    remove_matching(pack_dir, |name| name.starts_with(stem))
}

/// Loose objects are duplicates once packed: dropping them is safe, and a
/// failed removal only leaves a redundant copy behind.
fn prune_loose_objects(snapshot: &Snapshot, packed: &HashSet<Oid>) {
    for (oid, path) in &snapshot.loose {
        if packed.contains(oid) {
            let _ = fs::remove_file(path);
        }
    }
}

fn pack_stems(pack_dir: &Path) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(pack_dir) else {
        return Ok(out);
    };
    for entry in entries {
        let path = entry.map_err(|err| err.to_string())?.path();
        if !path.extension().is_some_and(|ext| ext == "pack") {
            continue;
        }
        if let Some(stem) = path.file_stem() {
            out.push(stem.to_string_lossy().into_owned());
        }
    }
    out.sort();
    Ok(out)
}

/// Loose object files (`objects/<2 hex>/<38 hex>`) with their ids.
fn loose_objects(objects: &Path) -> Result<Vec<(Oid, PathBuf)>, String> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(objects) else {
        return Ok(out);
    };
    for entry in entries {
        let entry = entry.map_err(|err| err.to_string())?;
        let dir_name = entry.file_name().to_string_lossy().into_owned();
        if dir_name.len() != 2 || !dir_name.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        for file in fs::read_dir(&dir).map_err(|err| err.to_string())? {
            let file = file.map_err(|err| err.to_string())?;
            let file_name = file.file_name().to_string_lossy().into_owned();
            if file_name.len() != 38 || !file_name.chars().all(|c| c.is_ascii_hexdigit()) {
                continue;
            }
            if let Ok(oid) = Oid::from_str(&format!("{dir_name}{file_name}")) {
                out.push((oid, file.path()));
            }
        }
    }
    Ok(out)
}

/// Remove files (or whole directories, for `multi-pack-index.d`) whose name
/// matches. Individual failures are ignored: on Windows a pack still mapped by
/// a live handle cannot be unlinked, and the next fetch retries.
fn remove_matching(dir: &Path, matches: impl Fn(&str) -> bool) -> Result<(), String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(());
    };
    for entry in entries {
        let entry = entry.map_err(|err| err.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !matches(&name) {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            let _ = fs::remove_dir_all(path);
        } else {
            let _ = fs::remove_file(path);
        }
    }
    Ok(())
}

fn fsync_path(path: &Path) {
    if let Ok(file) = fs::File::open(path) {
        let _ = file.sync_all();
    }
}

/// Directory-entry durability for the pack renames; not supported everywhere,
/// hence best-effort.
fn fsync_dir(dir: &Path) {
    if let Ok(file) = fs::File::open(dir) {
        let _ = file.sync_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use git2::Signature;
    use std::process::Command;

    /// Set only when a parent test re-executes this binary to kill a child
    /// process at a chosen consolidation barrier.
    const CHILD_REPO: &str = "GIT_NOTES_TEST_ODB_REPO";

    struct Env {
        _tmp: tempfile::TempDir,
        a: Repository,
        b: Repository,
        remote: PathBuf,
    }

    fn env() -> Env {
        let tmp = tempfile::tempdir().expect("tempdir");
        let remote = Repository::init_bare(tmp.path().join("remote.git")).expect("remote");
        let url = remote.path().to_string_lossy().into_owned();
        let a = Repository::init(tmp.path().join("a")).expect("a");
        a.set_head("refs/heads/main").expect("a head");
        a.remote("origin", &url).expect("a remote");
        let b = Repository::init(tmp.path().join("b")).expect("b");
        b.set_head("refs/heads/main").expect("b head");
        b.remote("origin", &url).expect("b remote");
        commit(&a, "seed.md", "seed\n");
        push(&a);
        fetch_raw(&b);
        Env {
            _tmp: tmp,
            a,
            b,
            remote: remote.path().to_path_buf(),
        }
    }

    fn commit(repo: &Repository, name: &str, content: &str) -> Oid {
        let workdir = repo.workdir().expect("worktree");
        std::fs::write(workdir.join(name), content).expect("write");
        let mut index = repo.index().expect("index");
        index.add_path(Path::new(name)).expect("add");
        index.write().expect("index write");
        let tree_id = index.write_tree().expect("tree");
        let tree = repo.find_tree(tree_id).expect("find tree");
        let sig = Signature::now("test", "test@example.com").expect("sig");
        let parent = repo.head().ok().and_then(|head| head.peel_to_commit().ok());
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        repo.commit(Some("HEAD"), &sig, &sig, "test commit", &tree, &parents)
            .expect("commit")
    }

    fn push(repo: &Repository) {
        let mut remote = repo.find_remote("origin").expect("origin");
        remote
            .push(&["refs/heads/main:refs/heads/main"], None)
            .expect("push");
    }

    fn fetch_raw(repo: &Repository) {
        let mut remote = repo.find_remote("origin").expect("origin");
        remote.fetch(&["main"], None, None).expect("fetch");
    }

    fn object_set(repo: &Repository) -> HashSet<Oid> {
        let mut set = HashSet::new();
        repo.odb()
            .expect("odb")
            .foreach(|oid| {
                set.insert(*oid);
                true
            })
            .expect("foreach");
        set
    }

    fn pack_count(repo: &Repository) -> usize {
        pack_stems(&repo.path().join("objects").join("pack"))
            .expect("packs")
            .len()
    }

    #[test]
    fn repeated_fetches_keep_pack_count_bounded() {
        let env = env();
        for i in 0..2 * PACK_LIMIT + 5 {
            commit(&env.a, &format!("note-{i}.md"), &format!("note {i}\n"));
            push(&env.a);
            fetch_raw(&env.b);
            consolidate_if_needed(&env.b).expect("maintenance");
            assert!(
                pack_count(&env.b) <= PACK_LIMIT,
                "fetch {i}: {} packs",
                pack_count(&env.b)
            );
        }
        let remote = Repository::open_bare(&env.remote).expect("remote");
        let fetched = object_set(&env.b);
        let missing: Vec<_> = object_set(&remote).difference(&fetched).cloned().collect();
        assert!(
            missing.is_empty(),
            "objects missing after fetches: {missing:?}"
        );
    }

    #[test]
    fn loose_objects_are_consolidated() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let repo = Repository::init(tmp.path()).expect("repo");
        repo.set_head("refs/heads/main").expect("head");
        for i in 0..LOOSE_LIMIT + 32 {
            commit(&repo, &format!("note-{i}.md"), &format!("note {i}\n"));
        }
        let before = object_set(&repo);
        assert!(Snapshot::of(&repo).expect("snapshot").loose.len() >= LOOSE_LIMIT);
        assert!(consolidate_if_needed(&repo).expect("consolidate"));
        assert_eq!(pack_count(&repo), 1);
        assert!(Snapshot::of(&repo).expect("snapshot").loose.len() < LOOSE_LIMIT);
        assert_eq!(object_set(&repo), before);
    }

    #[test]
    fn nothing_to_do_below_the_limits() {
        let env = env();
        assert!(!consolidate_if_needed(&env.b).expect("maintenance"));
        assert_eq!(pack_count(&env.b), 1);
    }

    fn grow_packs(env: &Env) {
        for i in 0..PACK_LIMIT + 2 {
            commit(&env.a, &format!("kill-{i}.md"), &format!("kill {i}\n"));
            push(&env.a);
            fetch_raw(&env.b);
        }
        assert!(pack_count(&env.b) > PACK_LIMIT);
    }

    /// Re-execute this test binary to abort one child test at a barrier, the
    /// way a kill -9 at that instant would, and return the pre-kill objects.
    fn kill_child(test_name: &str, repo: &Repository) -> HashSet<Oid> {
        let before = object_set(repo);
        let status = Command::new(std::env::current_exe().expect("test exe"))
            .args(["--exact", test_name, "--nocapture"])
            .env(CHILD_REPO, repo.workdir().expect("worktree"))
            .status()
            .expect("spawn child");
        assert!(!status.success(), "child {test_name} was expected to abort");
        before
    }

    fn assert_converges(env: &Env, expected: &HashSet<Oid>) {
        let repo = Repository::open(env.b.workdir().expect("worktree")).expect("reopen");
        assert_eq!(
            &object_set(&repo),
            expected,
            "objects lost by the interruption"
        );
        assert!(
            pack_count(&repo) > PACK_LIMIT,
            "setup must leave many packs"
        );
        assert!(consolidate_if_needed(&repo).expect("consolidate"));
        assert_eq!(pack_count(&repo), 1, "packs not consolidated");
        assert_eq!(
            &object_set(&repo),
            expected,
            "objects lost by consolidation"
        );
    }

    #[test]
    fn kill_after_pack_write_converges() {
        let env = env();
        grow_packs(&env);
        let expected = kill_child("tests::child_abort_after_pack_write", &env.b);
        assert_converges(&env, &expected);
    }

    #[test]
    fn kill_mid_deletion_converges() {
        let env = env();
        grow_packs(&env);
        let expected = kill_child("tests::child_abort_mid_deletion", &env.b);
        assert_converges(&env, &expected);
    }

    #[test]
    fn child_abort_after_pack_write() {
        let Some(path) = std::env::var_os(CHILD_REPO) else {
            return;
        };
        let repo = Repository::open(path).expect("open child repo");
        let snapshot = Snapshot::of(&repo).expect("snapshot");
        assert!(snapshot.due(), "child needs a due snapshot");
        write_consolidated_pack(&repo, &snapshot)
            .expect("write pack")
            .expect("pack");
        std::process::abort();
    }

    #[test]
    fn child_abort_mid_deletion() {
        let Some(path) = std::env::var_os(CHILD_REPO) else {
            return;
        };
        let repo = Repository::open(path).expect("open child repo");
        let snapshot = Snapshot::of(&repo).expect("snapshot");
        let prepared = write_consolidated_pack(&repo, &snapshot)
            .expect("write pack")
            .expect("pack");
        let victim = snapshot
            .old_stems
            .iter()
            .find(|stem| **stem != prepared.stem)
            .expect("an old pack");
        remove_pack_files(&snapshot.pack_dir, victim.as_str()).expect("remove one pack");
        std::process::abort();
    }
}
