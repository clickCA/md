//! Property-based sync convergence (REL-4): random operation sequences on two
//! clones of one bare remote, then a final convergence round. Instead of
//! fixed examples, every case asserts the reliability invariants:
//!
//! - both vaults converge to identical trees, clean against their HEAD
//! - the next sync is idempotent (`up-to-date`)
//! - no acknowledged write is silently lost: every last-write token of a slot
//!   that was never deleted survives somewhere (note or conflict copy)
//! - search agrees with the filesystem for a surviving token
//!
//! Shrunk counterexamples print their seed and become named regression tests.
//! Case count is bounded for CI: `PROPTEST_CASES` scales it locally/nightly.

use proptest::prelude::*;
use std::fs;
use vault_core::git_backend::GitBackend;
use vault_core::merge::flatten_blobs;
use vault_core::sync;
use vault_core::vault::Vault;

const SLOTS: usize = 3;

#[derive(Debug, Clone)]
enum Op {
    /// Write a fresh token into a slot.
    Write { slot: usize, vault: usize },
    /// Rename the slot's note on disk.
    Rename { slot: usize, vault: usize },
    /// Delete the slot's note.
    Delete { slot: usize, vault: usize },
}

fn op_strategy() -> impl Strategy<Value = Op> {
    prop_oneof![
        3 => (0..SLOTS, 0..2usize).prop_map(|(slot, vault)| Op::Write { slot, vault }),
        1 => (0..SLOTS, 0..2usize).prop_map(|(slot, vault)| Op::Rename { slot, vault }),
        1 => (0..SLOTS, 0..2usize).prop_map(|(slot, vault)| Op::Delete { slot, vault }),
    ]
}

/// Per vault, per slot: current file name (None = deleted).
type Names = Vec<[Option<String>; SLOTS]>;

fn slot_name(slot: usize) -> String {
    format!("s{slot}.md")
}

fn run_sequence(ops: &[Op]) {
    let tmp = tempfile::tempdir().expect("tempdir");
    let remote_dir = tmp.path().join("remote.git");
    Vault::create_remote(&remote_dir).expect("remote");
    let remote = remote_dir.to_string_lossy().to_string();
    let a = Vault::create(&tmp.path().join("a"), Some(&remote)).expect("vault a");
    let b = Vault::create(&tmp.path().join("b"), Some(&remote)).expect("vault b");
    let vaults = [&a, &b];

    // Common base so both clones start from the same history, with every
    // slot present from the start (rename/delete target real files).
    a.write_note("seed.md", "seed\n").expect("seed");
    for slot in 0..SLOTS {
        a.write_note(&slot_name(slot), &format!("base{slot}\n"))
            .expect("seed slot");
    }
    sync::sync(&a).expect("a initial push");
    sync::sync(&b).expect("b initial pull");

    let mut names: Names = vec![[Some(slot_name(0)), Some(slot_name(1)), Some(slot_name(2)),]; 2];
    let mut ever_deleted = [false; SLOTS];
    let mut last_token: Vec<[Option<String>; SLOTS]> = vec![[None, None, None]; 2];

    for (seq, op) in ops.iter().enumerate() {
        match *op {
            Op::Write { slot, vault } => {
                let v = vaults[vault];
                let name = ensure_name(v, &mut names[vault], slot);
                let token = format!("tok{slot}x{vault}x{seq}");
                v.write_note(&name, &format!("{token}\n")).expect("write");
                last_token[vault][slot] = Some(token);
            }
            Op::Rename { slot, vault } => {
                let v = vaults[vault];
                let Some(from) = names[vault][slot].clone() else {
                    continue;
                };
                let to = format!("moved-{seq}.md");
                fs::rename(v.root.join(&from), v.root.join(&to)).expect("rename");
                names[vault][slot] = Some(to);
            }
            Op::Delete { slot, vault } => {
                let v = vaults[vault];
                let Some(name) = names[vault][slot].clone() else {
                    continue;
                };
                v.delete_note(&name).expect("delete");
                names[vault][slot] = None;
                ever_deleted[slot] = true;
            }
        }
    }

    // Convergence round: alternate syncs until both sides are quiet.
    for _ in 0..2 {
        sync::sync(&a).expect("a converges");
        sync::sync(&b).expect("b converges");
    }

    // Invariant 1: converged and clean on both sides.
    let a_tree = flatten_blobs(&a.fs_tree().expect("a fs_tree"));
    let b_tree = flatten_blobs(&b.fs_tree().expect("b fs_tree"));
    assert_eq!(a_tree, b_tree, "vaults did not converge");
    assert_eq!(
        a_tree,
        flatten_blobs(&a.git.head_tree().expect("a head")),
        "vault A worktree is not clean"
    );
    assert_eq!(
        b_tree,
        flatten_blobs(&b.git.head_tree().expect("b head")),
        "vault B worktree is not clean"
    );

    // Invariant 2: idempotent resync.
    let again = sync::sync(&a).expect("idempotent sync");
    assert_eq!(again.action, "up-to-date", "resync was not idempotent");

    // Real file contents of the converged vault (flatten_blobs yields blob
    // oids, which are only good for structural comparison).
    let contents: Vec<String> = a_tree
        .keys()
        .map(|path| fs::read_to_string(a.root.join(path)).unwrap_or_default())
        .collect();

    // Invariant 3: no acknowledged write silently lost. A token from a slot
    // that was never deleted must survive in some file (note or conflict
    // copy) of the converged vault.
    for slot in 0..SLOTS {
        if ever_deleted[slot] {
            continue;
        }
        for (vault, tokens) in last_token.iter().enumerate() {
            let Some(token) = &tokens[slot] else {
                continue;
            };
            assert!(
                contents.iter().any(|content| content.contains(token)),
                "acknowledged write {token} (slot {slot}, vault {vault}) was lost; \
                 files: {:?}",
                a_tree.keys().collect::<Vec<_>>()
            );
        }
    }

    // Invariant 4: search agrees with the filesystem for a surviving token.
    if let Some(token) = last_token.iter().flatten().flatten().next() {
        if contents.iter().any(|c| c.contains(token)) {
            let hits = a.search(token, 10).expect("search");
            assert!(
                !hits.is_empty(),
                "search missed {token} although it is on disk"
            );
            for hit in hits {
                assert!(
                    a_tree.contains_key(&hit.path),
                    "search returned a path that is not on disk: {}",
                    hit.path
                );
            }
        }
    }
}

/// Recreate a deleted slot under its default name so writes keep working.
fn ensure_name(v: &Vault, names: &mut [Option<String>; SLOTS], slot: usize) -> String {
    match &names[slot] {
        Some(name) => name.clone(),
        None => {
            let name = slot_name(slot);
            names[slot] = Some(name.clone());
            v.write_note(&name, &format!("base{slot}\n"))
                .expect("recreate");
            name
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 24, max_shrink_iters: 200, .. ProptestConfig::default() })]

    #[test]
    fn random_operation_sequences_converge_without_losing_writes(
        ops in prop::collection::vec(op_strategy(), 1..25),
    ) {
        run_sequence(&ops);
    }
}
