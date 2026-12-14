//! BUG-08 regression: history depth computation must not recurse once
//! per commit (stack overflow abort on long-lived vaults). Builds a
//! 6,000-commit chain and queries it on a 1 MiB-stack thread (Android
//! threads are typically ~1 MiB; the recursive implementation aborted
//! the process around this depth on a 2 MiB stack).

use vault_core::Vault;

#[test]
fn history_depth_is_iterative_on_small_stacks() {
    const N: usize = 6000;
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::create(&dir.path().join("v"), None).unwrap();

    for i in 0..N {
        vault.write_note("n.md", &format!("{i}\n")).unwrap();
        let oid = vault
            .commit_pending(&format!("c{i}"))
            .unwrap()
            .expect("each change commits");
        let _ = oid;
    }

    let handle = std::thread::Builder::new()
        .stack_size(1024 * 1024)
        .spawn(move || {
            let history = vault_core::history::vault_history(&vault, N).unwrap();
            assert_eq!(history.len(), N);
            assert_eq!(history[0].message, format!("c{}", N - 1));
        })
        .unwrap();
    handle
        .join()
        .expect("history thread must not overflow its stack");
}
