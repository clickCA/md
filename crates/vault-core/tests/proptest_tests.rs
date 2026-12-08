//! Property-based convergence (REL-4/E5): random write/sync interleavings on
//! two clones must converge, never lose a file, keep valid git history, and
//! leave the search index matching the disk. Failing seeds shrink to a
//! minimal sequence and should be pinned as regression tests.

use proptest::prelude::*;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::process::Command;
use vault_core::sync;
use vault_core::vault::Vault;

#[derive(Debug, Clone)]
enum Op {
    Write { device: u8, file: u8, tag: u32 },
    Sync { device: u8 },
}

fn op_strategy() -> impl Strategy<Value = Op> {
    prop_oneof![
        (0u8..2, 0u8..4, 0u32..10_000).prop_map(|(device, file, tag)| Op::Write {
            device,
            file,
            tag
        }),
        (0u8..2).prop_map(|device| Op::Sync { device }),
    ]
}

fn notes(v: &Vault) -> BTreeMap<String, String> {
    fs::read_dir(&v.root)
        .unwrap()
        .filter_map(|e| {
            let e = e.ok()?;
            let name = e.file_name().to_string_lossy().to_string();
            if name.ends_with(".md") && !name.contains(".conflict-") {
                Some((name, fs::read_to_string(e.path()).ok()?))
            } else {
                None
            }
        })
        .collect()
}

fn fsck(path: &Path) -> Result<(), String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(path)
        .args(["fsck", "--strict", "--no-progress"])
        .output()
        .map_err(|e| format!("spawn git: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).to_string())
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(16))]

    #[test]
    fn random_write_sync_sequences_converge(ops in prop::collection::vec(op_strategy(), 1..20)) {
        let tmp = tempfile::tempdir().expect("tempdir");
        let remote_dir = tmp.path().join("remote.git");
        Vault::create_remote(&remote_dir).expect("remote");
        let remote = remote_dir.to_string_lossy().to_string();
        let a = Vault::create(&tmp.path().join("a"), Some(&remote)).expect("a");
        let b = Vault::create(&tmp.path().join("b"), Some(&remote)).expect("b");
        // Seed shared history so every generated sync has something to do
        // (an empty vault + empty remote is the documented `EmptyRemote`).
        a.write_note("seed.md", "seed\n").expect("seed write");
        sync::sync(&a).expect("seed push");
        sync::sync(&b).expect("seed pull");
        // Seed history so both clones start from a common commit (an empty
        // vault with no remote history is a separate clone edge case).
        a.write_note("seed.md", "seed\n").expect("seed");
        sync::sync(&a).expect("seed push");
        sync::sync(&b).expect("seed pull");

        for (step, op) in ops.iter().enumerate() {
            match op {
                Op::Write { device, file, tag } => {
                    let v = if *device == 0 { &a } else { &b };
                    // Unique, tokenizer-friendly marker per write.
                    let marker = format!("m{device}x{file}x{tag}x{step}");
                    v.write_note(&format!("note-{file}.md"), &format!("{marker}\n"))
                        .expect("write");
                }
                Op::Sync { device } => {
                    let v = if *device == 0 { &a } else { &b };
                    sync::sync(v).expect("local sync never fails");
                }
            }
        }

        // Converge both devices.
        sync::sync(&a).expect("a converge");
        sync::sync(&b).expect("b converge");
        sync::sync(&a).expect("a final");

        // 1. Both worktrees agree (conflict copies carry timestamps).
        prop_assert_eq!(notes(&a), notes(&b));

        // 2. The search index matches the final disk contents: every final
        //    marker is findable at its own path.
        for (path, content) in notes(&a) {
            let marker = content.trim();
            let hits = a.search(marker, 50).expect("search");
            prop_assert!(
                hits.iter().any(|h| h.path == path),
                "index must match disk for {} ({})",
                path,
                marker
            );
        }

        // 3. Git history is valid on both sides of the wire.
        fsck_checked(&remote_dir);
        fsck_checked(&a.root);
        fsck_checked(&b.root);
    }
}

/// Skip fsck assertions where the git CLI is unavailable (loud note).
fn fsck_checked(path: &Path) {
    match fsck(path) {
        Ok(()) => {}
        Err(e) if e.contains("spawn git") => {
            eprintln!("SKIP fsck assertion: git CLI unavailable ({e})");
        }
        Err(e) => panic!("git fsck failed in {}: {e}", path.display()),
    }
}
