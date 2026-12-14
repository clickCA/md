//! Search-index correctness (CORE): the FTS5 index is a rebuildable
//! optimization — every test here tries to make the index lie and asserts
//! that search() still tells the truth.

use std::fs;
use tempfile::TempDir;
use vault_core::vault::Vault;

fn setup() -> (TempDir, Vault) {
    let tmp = tempfile::tempdir().expect("tempdir");
    let v = Vault::create(&tmp.path().join("v"), None).expect("vault");
    (tmp, v)
}

fn paths(hits: &[vault_core::vault::SearchHit]) -> Vec<String> {
    hits.iter().map(|h| h.path.clone()).collect()
}

#[test]
fn fts_finds_terms_and_ranks() {
    let (_tmp, v) = setup();

    v.write_note("meeting.md", "# Meeting\n\nthe quarterly budget review\n")
        .unwrap();
    v.write_note("grocery.md", "# Grocery\n\nmilk and eggs\n")
        .unwrap();
    v.write_note(
        "deep/notes/budget-plan.md",
        "# Plan\n\nbudget for next year\n",
    )
    .unwrap();

    let hits = v.search("budget", 20).expect("search");
    let mut got = paths(&hits);
    got.sort();
    assert_eq!(got, vec!["deep/notes/budget-plan.md", "meeting.md"]);

    // AND semantics: both terms must match
    let hits = v.search("budget quarterly", 20).expect("search");
    assert_eq!(paths(&hits), vec!["meeting.md"]);

    // snippet carries the matching line text
    let hits = v.search("quarterly", 20).expect("search");
    assert!(hits[0].matches[0].snippet.contains("quarterly"));
    assert!(hits[0].matches[0].line >= 1);
}

#[test]
fn external_edit_is_visible_without_reindex() {
    let (_tmp, v) = setup();

    v.write_note("a.md", "original content\n").unwrap();
    assert!(!v.search("original", 20).unwrap().is_empty());

    // another editor rewrites the file behind our back
    fs::write(v.root.join("a.md"), "totally rewritten body\n").unwrap();
    let hits = v
        .search("rewritten", 20)
        .expect("search after external edit");
    assert_eq!(paths(&hits), vec!["a.md"]);
    assert!(
        v.search("original", 20)
            .expect("stale term must vanish")
            .is_empty()
    );
}

#[test]
fn externally_created_note_is_found() {
    let (_tmp, v) = setup();

    v.write_note("seed.md", "seed note\n").unwrap();
    let _ = v.search("seed", 20).unwrap(); // build the index

    fs::create_dir_all(v.root.join("inbox")).unwrap();
    fs::write(v.root.join("inbox/new.md"), "fresh externally added note\n").unwrap();

    let hits = v.search("externally", 20).expect("search new note");
    assert_eq!(paths(&hits), vec!["inbox/new.md"]);
}

#[test]
fn externally_deleted_note_disappears() {
    let (_tmp, v) = setup();

    v.write_note("gone.md", "phantom content\n").unwrap();
    v.write_note("stay.md", "real content\n").unwrap();
    let _ = v.search("content", 20).unwrap(); // index both

    fs::remove_file(v.root.join("gone.md")).unwrap();
    let hits = v.search("content", 20).expect("search after delete");
    assert_eq!(paths(&hits), vec!["stay.md"]);
}

#[test]
fn non_ascii_query_falls_back_to_scan() {
    let (_tmp, v) = setup();

    v.write_note("thai.md", "การประชุมประจำสัปดาห์\nบันทึกรายการสำคัญ\n")
        .unwrap();
    v.write_note("fr.md", "résumé of the meeting\ncafé notes\n")
        .unwrap();

    // Thai: no space-separated tokens — scan fallback must find it
    let hits = v.search("บันทึก", 20).expect("thai search");
    assert_eq!(paths(&hits), vec!["thai.md"]);

    // accented Latin matches via diacritic-insensitive tokenization
    let hits = v.search("café", 20).expect("accent search");
    assert_eq!(paths(&hits), vec!["fr.md"]);
}

#[test]
fn index_rebuild_converges_after_many_changes() {
    let (_tmp, v) = setup();

    for i in 0..10 {
        v.write_note(&format!("n{i}.md"), &format!("note number {i}\n"))
            .unwrap();
    }
    let _ = v.search("note", 20).unwrap();

    // edit half, delete a few, add some — all externally
    for i in 0..5 {
        fs::write(v.root.join(format!("n{i}.md")), format!("revised {i}\n")).unwrap();
    }
    fs::remove_file(v.root.join("n5.md")).unwrap();
    fs::remove_file(v.root.join("n6.md")).unwrap();
    fs::write(v.root.join("extra.md"), "an extra file\n").unwrap();

    let revised = v.search("revised", 20).expect("revised");
    assert_eq!(revised.len(), 5);
    let extra = v.search("extra", 20).expect("extra");
    assert_eq!(paths(&extra), vec!["extra.md"]);
    assert!(v.search("number 5", 20).expect("deleted gone").is_empty());
}

#[test]
fn long_thai_line_does_not_panic_on_snippet() {
    let (_tmp, v) = setup();

    let long_line = "ก".repeat(300); // 300 multi-byte chars, single line
    v.write_note("long.md", &format!("{long_line}\n")).unwrap();
    let hits = v.search("กกก", 20).expect("search long line");
    assert_eq!(paths(&hits), vec!["long.md"]);
    // snippet is char-truncated, never panics mid-UTF-8
    assert!(hits[0].matches[0].snippet.chars().count() <= 121);
}

/// Open the raw SQLite journal to damage it behind the engine's back.
fn raw_db(v: &Vault) -> rusqlite::Connection {
    rusqlite::Connection::open(v.root.join("index.db")).expect("open index.db")
}

fn integrity_ok(v: &Vault) -> bool {
    let conn = raw_db(v);
    let check: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .expect("integrity_check");
    check == "ok"
}

#[test]
fn corrupted_fts_index_is_rebuilt_on_the_next_query() {
    let (_tmp, v) = setup();
    v.write_note("a.md", "needle in the haystack\n").unwrap();
    assert_eq!(v.search("needle", 10).expect("warm search").len(), 1);

    // Corrupt the FTS table behind the engine's back.
    raw_db(&v)
        .execute_batch("DROP TABLE search_index;")
        .expect("drop fts table");

    // The next query still answers (rebuild + retry)...
    assert_eq!(
        v.search("needle", 10)
            .expect("search after corruption")
            .len(),
        1
    );
    // ...and the index is healthy again: the incremental path works.
    v.write_note("b.md", "another needle note\n").unwrap();
    assert_eq!(v.search("needle", 10).expect("search after heal").len(), 2);
    assert!(
        integrity_ok(&v),
        "integrity_check must be clean after rebuild"
    );
}

#[test]
fn schema_version_mismatch_drops_the_index_on_open() {
    let (tmp, v) = setup();
    v.write_note("a.md", "needle\n").unwrap();
    assert_eq!(v.search("needle", 10).expect("warm").len(), 1);

    raw_db(&v)
        .execute_batch("PRAGMA user_version = 999;")
        .expect("bump version");
    drop(v);

    // Reopen: the stale index is dropped; the next query repopulates it
    // from the Markdown files (which are never touched).
    let v = Vault::open(&tmp.path().join("v")).expect("reopen");
    assert_eq!(
        v.search("needle", 10)
            .expect("search after version reset")
            .len(),
        1
    );
    let version: i64 = raw_db(&v)
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .expect("user_version");
    assert_eq!(version, 2, "rebuild stamps the current schema version");
}

#[test]
fn corrupt_update_path_also_recovers() {
    let (_tmp, v) = setup();
    v.write_note("a.md", "needle\n").unwrap();
    assert_eq!(v.search("needle", 10).expect("warm").len(), 1);

    // Damage the index AND create drift, so the incremental update path is
    // the one that hits corruption first.
    raw_db(&v)
        .execute_batch("DROP TABLE search_index;")
        .expect("drop fts table");
    v.write_note("b.md", "second needle\n").unwrap();

    assert_eq!(v.search("needle", 10).expect("search recovers").len(), 2);
    assert!(integrity_ok(&v));
}

/// The FTS query strips punctuation the tokenizer splits on; when that makes
/// the query different from what the user typed, an empty FTS result must not
/// be trusted as "no match" — the literal scan decides.
#[test]
fn punctuation_terms_fall_back_to_literal_scan() {
    let (_tmp, v) = setup();
    v.write_note("code.md", "see foo-bar and v1.2 here\n")
        .unwrap();

    assert_eq!(paths(&v.search("foo-bar", 20).unwrap()), vec!["code.md"]);
    assert_eq!(paths(&v.search("v1.2", 20).unwrap()), vec!["code.md"]);
}

/// FTS folds diacritics; the per-line extraction must agree or it silently
/// drops hits the index found (query without accent, content with one).
#[test]
fn diacritic_folded_terms_match_like_the_index() {
    let (_tmp, v) = setup();
    v.write_note("fr.md", "café notes\n").unwrap();

    assert_eq!(paths(&v.search("cafe", 20).unwrap()), vec!["fr.md"]);
    assert_eq!(paths(&v.search("café", 20).unwrap()), vec!["fr.md"]);
}

#[test]
fn substring_queries_hit_via_scan_fallback() {
    // BUG-15: clean-ASCII FTS-empty must fall through to the literal
    // scan so substring queries behave like the non-ASCII path.
    let (_tmp, v) = setup();
    v.write_note("sub.md", "xfoobary budgeting notes\n")
        .unwrap();
    assert_eq!(paths(&v.search("foobar", 20).unwrap()), vec!["sub.md"]);
    assert_eq!(paths(&v.search("udget", 20).unwrap()), vec!["sub.md"]);
    assert!(v.search("absentterm", 20).unwrap().is_empty());
}

#[test]
fn preserved_mtime_edits_are_detected() {
    // BUG-13: same-size + same-mtime rewrite (cp -p / rsync -a) must
    // still be seen by commit_pending and search (ctime signature).
    let (_tmp, v) = setup();
    v.write_note("a.md", "version one\n").unwrap();
    let first = v.commit_pending("first").unwrap().expect("first commit");
    assert_eq!(paths(&v.search("one", 20).unwrap()), vec!["a.md"]);

    let path = v.root.join("a.md");
    let original_mtime = fs::metadata(&path).unwrap().modified().unwrap();
    fs::write(&path, "version two\n").unwrap();
    let file = fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.set_times(std::fs::FileTimes::new().set_modified(original_mtime))
        .unwrap();

    let second = v.commit_pending("second").unwrap();
    assert!(
        second.is_some() && second.as_deref() != Some(first.as_str()),
        "preserved-mtime edit must commit, got {second:?}"
    );
    assert_eq!(paths(&v.search("two", 20).unwrap()), vec!["a.md"]);
    assert!(v.search("one", 20).unwrap().is_empty());
}
