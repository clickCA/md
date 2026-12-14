use anyhow::Result;
use rusqlite::Connection;
use std::path::Path;

/// Bump when the search schema changes. The index is a rebuildable
/// optimization, never data: a mismatch drops it on open and the next query
/// repopulates it from the filesystem.
const SCHEMA_VERSION: i64 = 2;

const SEARCH_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS search_state (
        path TEXT PRIMARY KEY,
        mtime INTEGER NOT NULL,
        size INTEGER NOT NULL,
        ctime INTEGER NOT NULL DEFAULT 0
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
        path UNINDEXED,
        content,
        tokenize = 'unicode61 remove_diacritics 2'
    );";

pub struct Db {
    conn: Connection,
}

#[derive(Debug)]
pub struct ConflictRow {
    pub path: String,
    pub conflict_copy: String,
    pub winner: String,
    pub at: String,
}

#[derive(Debug)]
pub struct RunRow {
    pub id: i64,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub outcome: Option<String>,
}

impl Db {
    /// Open the vault index, recovering from corruption: the index is a
    /// rebuildable cache (REL-6), so a damaged/unopenable `index.db` is
    /// moved aside and recreated — never a reason the vault won't open.
    /// If the directory itself is unwritable (read-only media), fall back
    /// to an in-memory index so browsing still works (BUG-05).
    pub fn open(root: &Path) -> Result<Self> {
        let path = root.join("index.db");
        match Self::open_at(&path) {
            Ok(db) => Ok(db),
            Err(first_err) => {
                let trash = root.join(format!("index.db.corrupt-{}", Self::now()));
                let _ = std::fs::rename(&path, &trash);
                let _ = std::fs::remove_file(root.join("index.db-wal"));
                let _ = std::fs::remove_file(root.join("index.db-shm"));
                Self::open_at(&path)
                    .or_else(|_| Self::open_in_memory())
                    .map_err(|_| first_err)
            }
        }
    }

    fn open_at(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        Self::init(&conn, true)?;
        Ok(Self { conn })
    }

    fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        Self::init(&conn, false)?;
        Ok(Self { conn })
    }

    fn init(conn: &Connection, wal: bool) -> Result<()> {
        // Every Tauri command opens its own connection to this file, so
        // writers and readers genuinely overlap (sync journaling, search
        // indexing, blob cache). WAL lets readers proceed during a write and
        // the busy timeout turns a momentary writer collision into a wait
        // instead of an immediate SQLITE_BUSY error. The index is rebuildable
        // bookkeeping, so relaxed synchronous is the right durability trade.
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        if wal {
            conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;")?;
        }
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS sync_journal (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                outcome TEXT,
                detail TEXT
            );
            CREATE TABLE IF NOT EXISTS journal_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id INTEGER NOT NULL,
                at TEXT NOT NULL,
                state TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS conflicts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at TEXT NOT NULL,
                path TEXT NOT NULL,
                conflict_copy TEXT NOT NULL,
                winner TEXT NOT NULL,
                resolution TEXT
            );
            CREATE TABLE IF NOT EXISTS blob_cache (
                path TEXT PRIMARY KEY,
                size INTEGER NOT NULL,
                mtime INTEGER NOT NULL,
                ctime INTEGER NOT NULL DEFAULT 0,
                oid TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );",
        )?;
        // Search schema versioning: an old/corrupt index is dropped (it is
        // rebuildable from the Markdown files) and repopulated lazily.
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version != SCHEMA_VERSION {
            conn.execute_batch(&format!(
                "DROP TABLE IF EXISTS search_index;
                 DROP TABLE IF EXISTS search_state;
                 DROP TABLE IF EXISTS blob_cache;
                 PRAGMA user_version = {SCHEMA_VERSION};"
            ))?;
        }
        conn.execute_batch(SEARCH_SCHEMA)?;
        Ok(())
    }

    fn now() -> String {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs().to_string())
            .unwrap_or_default()
    }

    pub fn begin_run(&self) -> Result<i64> {
        self.conn.execute(
            "INSERT INTO sync_journal (started_at) VALUES (?1)",
            [Self::now()],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn event(&self, run: i64, state: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO journal_events (run_id, at, state) VALUES (?1, ?2, ?3)",
            rusqlite::params![run, Self::now(), state],
        )?;
        Ok(())
    }

    pub fn finish_run(&self, run: i64, outcome: &str, detail: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE sync_journal SET finished_at = ?1, outcome = ?2, detail = ?3 WHERE id = ?4",
            rusqlite::params![Self::now(), outcome, detail, run],
        )?;
        Ok(())
    }

    pub fn record_conflict(&self, path: &str, copy: &str, winner: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO conflicts (at, path, conflict_copy, winner) VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![Self::now(), path, copy, winner],
        )?;
        Ok(())
    }

    pub fn conflicts(&self) -> Result<Vec<ConflictRow>> {
        let mut stmt = self
            .conn
            .prepare("SELECT at, path, conflict_copy, winner FROM conflicts ORDER BY id")?;
        let rows = stmt.query_map([], |r| {
            Ok(ConflictRow {
                at: r.get(0)?,
                path: r.get(1)?,
                conflict_copy: r.get(2)?,
                winner: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }

    /// Stat cache: (size, mtime_ns) → blob oid, so unchanged files are
    /// never re-read or re-hashed (the git-index trick, in our own SQLite).
    pub fn cached_blob(&self, path: &str) -> Option<(i64, i64, i64, String)> {
        self.conn
            .query_row(
                "SELECT size, mtime, ctime, oid FROM blob_cache WHERE path = ?1",
                [path],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .ok()
    }

    pub fn put_blob_cache(
        &self,
        path: &str,
        size: i64,
        mtime: i64,
        ctime: i64,
        oid: &str,
    ) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO blob_cache (path, size, mtime, ctime, oid) VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![path, size, mtime, ctime, oid],
        )?;
        Ok(())
    }

    pub fn last_run(&self) -> Result<Option<RunRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, started_at, finished_at, outcome FROM sync_journal ORDER BY id DESC LIMIT 1",
        )?;
        let mut rows = stmt.query_map([], |r| {
            Ok(RunRow {
                id: r.get(0)?,
                started_at: r.get(1)?,
                finished_at: r.get(2)?,
                outcome: r.get(3)?,
            })
        })?;
        Ok(rows.next().transpose()?)
    }

    pub fn events_of(&self, run: i64) -> Result<Vec<(String, String)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT at, state FROM journal_events WHERE run_id = ?1 ORDER BY id")?;
        let rows = stmt.query_map([run], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }

    /// Device-local per-vault settings (the exclusion *list* syncs with the
    /// vault; how this device treats it during sync stays local).
    pub fn get_setting(&self, key: &str) -> Option<String> {
        self.conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                r.get::<_, String>(0)
            })
            .ok()
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
            rusqlite::params![key, value],
        )?;
        Ok(())
    }

    /// Current search-index signature: every indexed path with the mtime and
    /// size it was indexed at. Used to detect drift between the index and the
    /// Markdown files on disk (the index is an optimization, never the source
    /// of truth — a mismatch means "rebuild", not "trust the index").
    pub fn search_signature(&self) -> Result<Vec<(String, i64, i64, i64)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT path, mtime, size, ctime FROM search_state ORDER BY path")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }

    /// Replace the whole search index in one transaction, recreating the
    /// search tables first: this is the recovery primitive for a corrupt or
    /// stale-schema index, so it must succeed even when the FTS table itself
    /// is malformed or missing.
    pub fn search_rebuild(&self, docs: &[(String, String, i64, i64, i64)]) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute_batch(
            "DROP TABLE IF EXISTS search_index;
             DROP TABLE IF EXISTS search_state;",
        )?;
        tx.execute_batch(SEARCH_SCHEMA)?;
        {
            let mut ins_state = tx.prepare(
                "INSERT INTO search_state (path, mtime, size, ctime) VALUES (?1, ?2, ?3, ?4)",
            )?;
            let mut ins_doc =
                tx.prepare("INSERT INTO search_index (path, content) VALUES (?1, ?2)")?;
            for (path, content, mtime, size, ctime) in docs {
                ins_state.execute(rusqlite::params![path, mtime, size, ctime])?;
                ins_doc.execute(rusqlite::params![path, content])?;
            }
        }
        tx.commit()?;
        self.conn
            .execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};"))?;
        Ok(())
    }

    /// Incremental index maintenance: upsert only the drifted files and drop
    /// the deleted ones, in one transaction. Keeps the first search after an
    /// edit O(1 note) instead of O(all notes) — a save bumps one mtime, so
    /// one note is re-tokenized, not the whole vault.
    pub fn search_update(
        &self,
        docs: &[(String, String, i64, i64, i64)],
        removed: &[String],
    ) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        {
            let mut put_state = tx.prepare(
                "INSERT OR REPLACE INTO search_state (path, mtime, size, ctime) VALUES (?1, ?2, ?3, ?4)",
            )?;
            let mut del_doc = tx.prepare("DELETE FROM search_index WHERE path = ?1")?;
            let mut put_doc =
                tx.prepare("INSERT INTO search_index (path, content) VALUES (?1, ?2)")?;
            let mut del_state = tx.prepare("DELETE FROM search_state WHERE path = ?1")?;
            for (path, content, mtime, size, ctime) in docs {
                put_state.execute(rusqlite::params![path, mtime, size, ctime])?;
                del_doc.execute([path])?;
                put_doc.execute(rusqlite::params![path, content])?;
            }
            for path in removed {
                del_state.execute([path])?;
                del_doc.execute([path])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Ranked full-text query. Returns (path, snippet) in bm25 relevance
    /// order. The snippet is plain text — the UI re-derives highlighted lines
    /// from the file itself, so no markup crosses this boundary.
    pub fn search_query(&self, fts_query: &str, limit: usize) -> Result<Vec<(String, String)>> {
        let mut stmt = self.conn.prepare(
            "SELECT path, snippet(search_index, 1, '', '', '…', 18) \
             FROM search_index WHERE search_index MATCH ?1 \
             ORDER BY bm25(search_index) LIMIT ?2",
        )?;
        let rows = stmt.query_map(rusqlite::params![fts_query, limit as i64], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every command opens its own connection, so concurrent writers are
    /// normal: WAL keeps readers unblocked and the busy timeout makes a
    /// momentary writer collision wait instead of failing.
    #[test]
    fn opens_in_wal_mode_with_a_busy_timeout() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let db = Db::open(tmp.path()).expect("open");
        let mode: String = db
            .conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .expect("journal_mode");
        assert_eq!(mode.to_lowercase(), "wal");
        let timeout: i64 = db
            .conn
            .query_row("PRAGMA busy_timeout", [], |r| r.get(0))
            .expect("busy_timeout");
        assert_eq!(timeout, 5000);
    }
}
