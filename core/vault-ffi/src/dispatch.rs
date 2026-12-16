//! JSON dispatcher: one entry point speaking the `docs/api.md` command
//! contract over plain JSON strings, so every native shell (Kotlin now,
//! Swift later, JS via an Expo module) drives the engine through the
//! same shapes Tauri returns — by construction, because results are the
//! `vault-client` DTOs' `Serialize` impls and routing goes only to
//! `vault_client::ops` / `VaultSession` (ARCHITECTURE rule 2: no shell
//! touches the filesystem or Git directly).
//!
//! Blocking contract (same as the rest of this crate): every function
//! here is synchronous and blocking (disk/Git/SQLite work). Native
//! callers must invoke off the main thread. No async and no anyhow
//! crosses this boundary — failures are `VaultClientError` values whose
//! `code()` is the `docs/api.md` vocabulary (`auth | vault |
//! path-escape | invalid-input | io | internal | stale`); an unknown
//! command is `internal`, malformed `args_json` is `invalid-input`.
//!
//! Arguments are a JSON object with the Tauri command's argument names
//! (`dir`, `path`, `remoteUrl`, `credentials`, …; `root` is accepted as
//! an alias for `dir`, matching the typed FFI surface). Results are the
//! JSON serialization of the Tauri return value: DTO objects for
//! `vault_make`/`vault_status`/`vault_set_sync_excluded`/`vault_probe`/
//! `vault_sync`/`vault_sync_from`/`vault_clone`, arrays for
//! `note_list`/`search_notes`/`vault_list`/`broken_links`, a JSON string
//! for `note_read`/`vault_path`/`vaults_home`/`default_vault_dir`/
//! `read_file_bytes` (base64)/`save_image` (vault-relative path), and
//! `null` for the `void` commands.
//!
//! Covered commands (the ones the FFI exports today plus the
//! vault-manager/folder/links, sync-options/file-image, git, and
//! history sets, plus the vault-independent syntax query
//! `md_parse_spans` (`{text}` → `md_syntax::SyntaxSpan` array; the
//! editor spike #130 wired it so native shells can style text from
//! engine spans without the typed UniFFI surface); the remaining
//! `docs/api.md` surface lands in follow-up issues): `vault_make`,
//! `vault_probe`, `vault_status`, `note_list`, `note_read`,
//! `note_write`, `note_delete`, `note_move`, `search_notes`,
//! `vault_sync`, `vault_clone`, `vaults_home`, `default_vault_dir`,
//! `vault_list`, `vault_path`, `folder_create`, `broken_links`,
//! `vault_set_sync_excluded`, `vault_sync_from`, `read_file_bytes`,
//! `save_image`, `git_state_cmd`, `git_action`, `git_branches`,
//! `git_branch_create`, `git_branch_switch`, `git_remotes`,
//! `git_remote_add`, `git_remote_remove`, `git_remote_rename`,
//! `git_remote_set_primary`, `note_history`, `note_revision`,
//! `note_restore`, `vault_history`, `vault_restore`, `md_parse_spans`.
//!
//! History results follow the Tauri shapes too: arrays for
//! `note_history`/`vault_history`, a `{content}` object for
//! `note_revision`, and `null` for `note_restore`/`vault_restore`.
//! `vault_restore` is guarded against unsaved edits in
//! `vault_client::ops` (a pending working tree refuses with `stale`);
//! the session variant inherits the guard and, on success, marks the
//! session dirty like any other write so the restore syncs forward.
//!
//! `read_file_bytes` is dispatcher-capped: a file larger than
//! [`MAX_READ_FILE_BYTES`] (25 MiB) is refused with `invalid-input`
//! before it is read/base64-encoded for the JSON transport (the Tauri
//! command is uncapped). `save_image` takes `{dir, data, ext}` (base64
//! `data`, as on Tauri) and returns the vault-relative
//! `assets/paste-<ms>.<ext>` path, written atomically by the engine.
//!
//! `vault_clone` takes the FFI shape `{ dir, remoteUrl?, credentials? }`
//! (explicit destination, like the typed `vault_clone_url` export) and
//! returns the `SyncDto`. The manager shape `{ home, url, name?,
//! credentials? }` is also accepted (no `dir`) and returns the
//! `VaultInfoDto` of `ops::vault_clone`, mirroring the Tauri command.
//!
//! `vaults_home`/`default_vault_dir` are shell-specific on Tauri (no
//! arguments; the app handle supplies app-data). Here the native module
//! owns the sandbox path, so they take `{ baseDir }` (`base`/`dir`/`root`
//! accepted as aliases) and return `<baseDir>/vaults` /
//! `<baseDir>/vault`, created on demand. `vault_list` takes `{ home }`
//! (the vaults container, as in the `vault_clone` manager shape).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use vault_client::dto::{StatusDto, SyncDto};
use vault_client::ops;
use vault_client::session::{JobState, VaultEvent, VaultSession};
use vault_client::{ClientError, ClientResult, Credentials, VaultClientError};

fn invalid(message: impl Into<String>) -> ClientError {
    ClientError::invalid_input(message)
}

fn internal(message: impl Into<String>) -> ClientError {
    ClientError::internal(message)
}

/// Size cap for `read_file_bytes` on this JSON surface: files larger
/// than 25 MiB are refused with `invalid-input` (see module docs and
/// `docs/api.md` 'Files & images'). Enforced from the file's metadata
/// before the engine reads and base64-encodes it, so an oversized file
/// is never loaded into memory for the JSON transport.
pub const MAX_READ_FILE_BYTES: u64 = 25 * 1024 * 1024;

/// Contained, capped `read_file_bytes`: `ops::vault_path` performs the
/// vault-core containment check (`path-escape`, incl. symlink hops), then
/// the size cap is checked from metadata, then the engine reads and
/// base64-encodes. A post-read length guard covers a file that grows
/// between the metadata check and the read.
fn read_file_bytes_capped(dir: &Path, path: &str) -> ClientResult<String> {
    let abs = ops::vault_path(dir, path)?;
    let len = std::fs::metadata(&abs)?.len();
    if len > MAX_READ_FILE_BYTES {
        return Err(invalid(format!(
            "read_file_bytes: `{path}` is {len} bytes, exceeding the \
             {MAX_READ_FILE_BYTES}-byte (25 MiB) limit of the JSON dispatcher"
        )));
    }
    let b64 = ops::read_file_bytes(dir, path)?;
    // Base64 length for exactly MAX_READ_FILE_BYTES bytes — anything
    // longer means the file grew past the cap after the metadata check.
    let max_b64_len = MAX_READ_FILE_BYTES.div_ceil(3) * 4;
    if b64.len() as u64 > max_b64_len {
        return Err(invalid(format!(
            "read_file_bytes: `{path}` exceeds the {MAX_READ_FILE_BYTES}-byte \
             (25 MiB) limit of the JSON dispatcher"
        )));
    }
    Ok(b64)
}

/// Parse `args_json` into a JSON object. An empty string and `null`
/// mean "no arguments"; anything else that is not an object is
/// `invalid-input`.
fn parse_envelope(args_json: &str) -> ClientResult<Value> {
    let trimmed = args_json.trim();
    if trimmed.is_empty() {
        return Ok(Value::Object(serde_json::Map::new()));
    }
    let value: Value = serde_json::from_str(trimmed)
        .map_err(|e| invalid(format!("args_json is not valid JSON: {e}")))?;
    match value {
        Value::Null => Ok(Value::Object(serde_json::Map::new())),
        obj @ Value::Object(_) => Ok(obj),
        _ => Err(invalid("args_json must be a JSON object of arguments")),
    }
}

fn parse_args<T: serde::de::DeserializeOwned>(command: &str, args: &Value) -> ClientResult<T> {
    serde_json::from_value(args.clone())
        .map_err(|e| invalid(format!("{command}: invalid arguments: {e}")))
}

fn to_json<T: Serialize>(value: &T) -> ClientResult<String> {
    serde_json::to_string(value).map_err(|e| internal(format!("serializing result: {e}")))
}

fn require_path_arg(command: &str, arg: &str, value: Option<String>) -> ClientResult<PathBuf> {
    value
        .filter(|v| !v.trim().is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| invalid(format!("{command}: missing `{arg}` argument")))
}

fn require_dir(command: &str, dir: Option<String>) -> ClientResult<PathBuf> {
    require_path_arg(command, "dir", dir)
}

/// A folder to create must have a name: a blank `path` is `invalid-input`
/// (containment itself is enforced by the engine underneath).
fn require_folder_path<'a>(command: &str, path: &'a str) -> ClientResult<&'a str> {
    if path.trim().is_empty() {
        Err(invalid(format!("{command}: missing `path` argument")))
    } else {
        Ok(path)
    }
}

/// A required string argument (branch/remote name, action, url, …)
/// must be present and non-blank: a missing/blank one is
/// `invalid-input` (the same judgment as a blank `folder_create`
/// path). Deeper validation (branch-name rules, unknown remote,
/// dirty-tree switch refusal, …) stays in the engine underneath, so
/// its codes match Tauri's exactly.
fn require_nonblank<'a>(command: &str, field: &str, value: &'a str) -> ClientResult<&'a str> {
    if value.trim().is_empty() {
        Err(invalid(format!("{command}: missing `{field}` argument")))
    } else {
        Ok(value)
    }
}

/// `{dir, remoteUrl?}` — Tauri names, `root`/`url` accepted as aliases.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct DirArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    #[serde(alias = "url", alias = "remoteUrl")]
    remote_url: Option<String>,
}

/// `{text}` — `md_parse_spans` input (vault-independent).
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct TextArgs {
    text: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct NotePathArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    path: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct NoteWriteArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    path: String,
    content: String,
    base: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct NoteMoveArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    from: String,
    to: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct SearchArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    query: String,
    limit: Option<u32>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct SyncArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    credentials: Option<Credentials>,
}

/// `{baseDir}` — shell-owned app-data/sandbox base for `vaults_home` /
/// `default_vault_dir`; `base`/`dir`/`root` accepted as aliases.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct BaseArgs {
    #[serde(alias = "baseDir", alias = "base", alias = "dir", alias = "root")]
    base_dir: Option<String>,
}

/// `{home}` — managed-vaults container for `vault_list`; `dir`/`root`
/// accepted as aliases.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct HomeArgs {
    #[serde(alias = "dir", alias = "root")]
    home: Option<String>,
}

/// `{dir, action, credentials?}` — the `git_action` set.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct GitActionArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    action: String,
    credentials: Option<Credentials>,
}

/// `{dir, name}` — branch create/switch and remote remove/set-primary.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct NamedArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    name: String,
}

/// `{dir, name, url}` — `git_remote_add`.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RemoteAddArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    name: String,
    url: String,
}

/// `{dir, from, to}` — `git_remote_rename`.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RemoteRenameArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    from: String,
    to: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct CloneArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    home: Option<String>,
    #[serde(alias = "remoteUrl", alias = "remote_url")]
    url: Option<String>,
    name: Option<String>,
    credentials: Option<Credentials>,
}

/// `{dir, on}` — `on` is presence-checked: a missing flag must not
/// silently default to `false` (it would turn selective sync off).
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct SyncExcludedArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    on: Option<bool>,
}

/// `{dir, remote, credentials?}` — `remote` is a remote *name* (as on
/// Tauri), not a URL.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct SyncFromArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    remote: String,
    credentials: Option<Credentials>,
}

/// `{dir, data, ext}` for `save_image`: `data` is the base64 payload
/// and `ext` the image extension, exactly as the Tauri command takes
/// them. Presence-checked (missing either is `invalid-input`); payload
/// and extension validation itself lives in `ops::save_image`.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct SaveImageArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    data: Option<String>,
    ext: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct NoteHistoryArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    path: String,
    limit: Option<u32>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct VaultHistoryArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    limit: Option<u32>,
}

/// `{path, oid, change}` — one history entry (`note_revision` /
/// `note_restore`); unknown `change` values are `invalid-input`
/// downstream in `vault_client::ops`.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct NoteRevisionArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    path: String,
    oid: String,
    change: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct VaultRestoreArgs {
    #[serde(alias = "root")]
    dir: Option<String>,
    oid: String,
}

/// Validate like the typed `vault_clone_url` export does, then clone
/// into an explicit destination directory.
fn clone_into_validated(
    dir: &Path,
    url: &str,
    credentials: Option<&Credentials>,
) -> ClientResult<SyncDto> {
    // SSH/malformed remotes are caller input errors, matching
    // `ops::validate_remote_url`'s `invalid-input` classification.
    vault_core::Vault::validate_remote_url(url).map_err(|e| invalid(format!("{e:#}")))?;
    ops::clone_into(dir, url, credentials)
}

/// `md_parse_spans` shared by both dispatch tables: pure syntax over
/// the supplied text (`md_syntax::parse_spans` — the same export the
/// typed UniFFI surface carries), so it ignores any vault binding.
fn md_parse_spans_json(command: &str, args: &Value) -> ClientResult<String> {
    let a: TextArgs = parse_args(command, args)?;
    to_json(&md_syntax::parse_spans(&a.text))
}

/// Stateless dispatch: route `command` + JSON-object args to
/// `vault_client::ops`, return the JSON-serialized result.
fn invoke_stateless(command: &str, args: &Value) -> ClientResult<String> {
    match command {
        "vault_make" => {
            let a: DirArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::vault_make(&dir, a.remote_url.as_deref())?)
        }
        "vault_probe" => {
            let a: DirArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::vault_probe(&dir))
        }
        "vault_status" => {
            let a: DirArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&vault_client::dto::vault_status(&dir)?)
        }
        "note_list" => {
            let a: DirArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::note_list(&dir)?)
        }
        "note_read" => {
            let a: NotePathArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::note_read(&dir, &a.path)?)
        }
        "note_write" => {
            let a: NoteWriteArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            ops::note_write(&dir, &a.path, &a.content, a.base.as_deref())?;
            to_json(&())
        }
        "note_delete" => {
            let a: NotePathArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            ops::note_delete(&dir, &a.path)?;
            to_json(&())
        }
        "note_move" => {
            let a: NoteMoveArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            ops::note_move(&dir, &a.from, &a.to)?;
            to_json(&())
        }
        "search_notes" => {
            let a: SearchArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let hits = ops::search_notes(&dir, &a.query)?;
            let hits = match a.limit {
                Some(limit) => hits.into_iter().take(limit as usize).collect(),
                None => hits,
            };
            to_json(&hits)
        }
        "vault_sync" => {
            let a: SyncArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::vault_sync(&dir, a.credentials.as_ref())?)
        }
        "vault_clone" => {
            let a: CloneArgs = parse_args(command, args)?;
            if let Some(dir) = a.dir.filter(|d| !d.trim().is_empty()) {
                let dir = PathBuf::from(dir);
                let dto = match a.url.as_deref() {
                    Some(url) => clone_into_validated(&dir, url, a.credentials.as_ref())?,
                    None => ops::clone_existing(&dir, a.credentials.as_ref())?,
                };
                to_json(&dto)
            } else if let Some(home) = a.home.filter(|h| !h.trim().is_empty()) {
                let url = a
                    .url
                    .as_deref()
                    .filter(|u| !u.trim().is_empty())
                    .ok_or_else(|| invalid("vault_clone: missing `url` argument"))?;
                to_json(&ops::vault_clone(
                    &PathBuf::from(home),
                    url,
                    a.name.as_deref(),
                    a.credentials.as_ref(),
                )?)
            } else {
                Err(invalid(
                    "vault_clone: missing `dir` (or `home` + `url`) argument",
                ))
            }
        }
        "vaults_home" => {
            let a: BaseArgs = parse_args(command, args)?;
            let base = require_path_arg(command, "baseDir", a.base_dir)?;
            to_json(&ops::vaults_home(&base)?)
        }
        "default_vault_dir" => {
            let a: BaseArgs = parse_args(command, args)?;
            let base = require_path_arg(command, "baseDir", a.base_dir)?;
            to_json(&ops::default_vault_dir(&base)?)
        }
        "vault_list" => {
            let a: HomeArgs = parse_args(command, args)?;
            let home = require_path_arg(command, "home", a.home)?;
            to_json(&ops::vault_list(&home)?)
        }
        "vault_path" => {
            let a: NotePathArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::vault_path(&dir, &a.path)?)
        }
        "folder_create" => {
            let a: NotePathArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let path = require_folder_path(command, &a.path)?;
            ops::folder_create(&dir, path)?;
            to_json(&())
        }
        "broken_links" => {
            let a: DirArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::broken_links(&dir)?)
        }
        "vault_set_sync_excluded" => {
            let a: SyncExcludedArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let on =
                a.on.ok_or_else(|| invalid("vault_set_sync_excluded: missing `on` argument"))?;
            to_json(&ops::vault_set_sync_excluded(&dir, on)?)
        }
        "vault_sync_from" => {
            let a: SyncFromArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            if a.remote.trim().is_empty() {
                return Err(invalid("vault_sync_from: missing `remote` argument"));
            }
            to_json(&ops::vault_sync_from(
                &dir,
                &a.remote,
                a.credentials.as_ref(),
            )?)
        }
        "read_file_bytes" => {
            let a: NotePathArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&read_file_bytes_capped(&dir, &a.path)?)
        }
        "save_image" => {
            let a: SaveImageArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let data = a
                .data
                .ok_or_else(|| invalid("save_image: missing `data` argument"))?;
            let ext = a
                .ext
                .ok_or_else(|| invalid("save_image: missing `ext` argument"))?;
            to_json(&ops::save_image(&dir, &data, &ext)?)
        }
        "git_state_cmd" => {
            let a: DirArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::git_state_cmd(&dir)?)
        }
        "git_action" => {
            let a: GitActionArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let action = require_nonblank(command, "action", &a.action)?;
            to_json(&ops::git_action(&dir, action, a.credentials.as_ref())?)
        }
        "git_branches" => {
            let a: DirArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::git_branches(&dir)?)
        }
        "git_branch_create" => {
            let a: NamedArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let name = require_nonblank(command, "name", &a.name)?;
            to_json(&ops::git_branch_create(&dir, name)?)
        }
        "git_branch_switch" => {
            let a: NamedArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let name = require_nonblank(command, "name", &a.name)?;
            to_json(&ops::git_branch_switch(&dir, name)?)
        }
        "git_remotes" => {
            let a: DirArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::git_remotes(&dir)?)
        }
        "git_remote_add" => {
            let a: RemoteAddArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let name = require_nonblank(command, "name", &a.name)?;
            let url = require_nonblank(command, "url", &a.url)?;
            to_json(&ops::git_remote_add(&dir, name, url)?)
        }
        "git_remote_remove" => {
            let a: NamedArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let name = require_nonblank(command, "name", &a.name)?;
            to_json(&ops::git_remote_remove(&dir, name)?)
        }
        "git_remote_rename" => {
            let a: RemoteRenameArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let from = require_nonblank(command, "from", &a.from)?;
            let to = require_nonblank(command, "to", &a.to)?;
            to_json(&ops::git_remote_rename(&dir, from, to)?)
        }
        "git_remote_set_primary" => {
            let a: NamedArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let name = require_nonblank(command, "name", &a.name)?;
            to_json(&ops::git_remote_set_primary(&dir, name)?)
        }
        "md_parse_spans" => md_parse_spans_json(command, args),
        "note_history" => {
            let a: NoteHistoryArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::note_history(&dir, &a.path, a.limit)?)
        }
        "note_revision" => {
            let a: NoteRevisionArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let oid = require_nonblank(command, "oid", &a.oid)?;
            let change = require_nonblank(command, "change", &a.change)?;
            to_json(&ops::note_revision(&dir, &a.path, oid, change)?)
        }
        "note_restore" => {
            let a: NoteRevisionArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let oid = require_nonblank(command, "oid", &a.oid)?;
            let change = require_nonblank(command, "change", &a.change)?;
            ops::note_restore(&dir, &a.path, oid, change)?;
            to_json(&())
        }
        "vault_history" => {
            let a: VaultHistoryArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            to_json(&ops::vault_history(&dir, a.limit)?)
        }
        "vault_restore" => {
            let a: VaultRestoreArgs = parse_args(command, args)?;
            let dir = require_dir(command, a.dir)?;
            let oid = require_nonblank(command, "oid", &a.oid)?;
            ops::vault_restore(&dir, oid)?;
            to_json(&())
        }
        other => Err(internal(format!("unknown command: {other}"))),
    }
}

/// Free-function JSON entry point for stateless commands. See the
/// module docs for the blocking contract and argument/result shapes.
#[uniffi::export]
pub fn vault_invoke(command: String, args_json: String) -> Result<String, VaultClientError> {
    let result = parse_envelope(&args_json).and_then(|args| invoke_stateless(&command, &args));
    result.map_err(VaultClientError::from)
}

/// Session dispatch: same table as [`invoke_stateless`], but bound to
/// the session's vault — a `dir` argument, if present, is ignored (the
/// session root wins) — and note/sync operations go through the
/// session inners so dirty tracking, the external-change watcher, and
/// `NoteStale` events apply exactly as for the typed session methods.
/// The vault-manager commands (`vaults_home`, `default_vault_dir`,
/// `vault_list`) are not vault-bound: they use their explicit
/// `baseDir`/`home` arguments and ignore the session root.
fn invoke_session(session: &VaultSession, command: &str, args: &Value) -> ClientResult<String> {
    let root: PathBuf = session.root_path().to_path_buf();
    match command {
        "vault_make" => {
            let a: DirArgs = parse_args(command, args)?;
            to_json(&ops::vault_make(&root, a.remote_url.as_deref())?)
        }
        "vault_probe" => {
            let _a: DirArgs = parse_args(command, args)?;
            to_json(&ops::vault_probe(&root))
        }
        "vault_status" => {
            let _a: DirArgs = parse_args(command, args)?;
            let status: StatusDto = session.status_inner()?;
            to_json(&status)
        }
        "note_list" => {
            let _a: DirArgs = parse_args(command, args)?;
            to_json(&session.note_list_inner()?)
        }
        "note_read" => {
            let a: NotePathArgs = parse_args(command, args)?;
            to_json(&session.note_read_inner(&a.path)?)
        }
        "note_write" => {
            let a: NoteWriteArgs = parse_args(command, args)?;
            session.note_write_inner(&a.path, &a.content, a.base.as_deref())?;
            to_json(&())
        }
        "note_delete" => {
            let a: NotePathArgs = parse_args(command, args)?;
            session.note_delete_inner(&a.path)?;
            to_json(&())
        }
        "note_move" => {
            let a: NoteMoveArgs = parse_args(command, args)?;
            session.note_move_inner(&a.from, &a.to)?;
            to_json(&())
        }
        "search_notes" => {
            let a: SearchArgs = parse_args(command, args)?;
            let hits = session.search_inner(&a.query)?;
            let hits = match a.limit {
                Some(limit) => hits.into_iter().take(limit as usize).collect(),
                None => hits,
            };
            to_json(&hits)
        }
        "vault_sync" => {
            let a: SyncArgs = parse_args(command, args)?;
            to_json(&session.sync_inner(a.credentials.as_ref())?)
        }
        "vault_clone" => {
            let a: CloneArgs = parse_args(command, args)?;
            let dto = match a.url.as_deref().filter(|u| !u.trim().is_empty()) {
                Some(url) => clone_into_validated(&root, url, a.credentials.as_ref())?,
                None => ops::clone_existing(&root, a.credentials.as_ref())?,
            };
            to_json(&dto)
        }
        "vaults_home" => {
            let a: BaseArgs = parse_args(command, args)?;
            let base = require_path_arg(command, "baseDir", a.base_dir)?;
            to_json(&ops::vaults_home(&base)?)
        }
        "default_vault_dir" => {
            let a: BaseArgs = parse_args(command, args)?;
            let base = require_path_arg(command, "baseDir", a.base_dir)?;
            to_json(&ops::default_vault_dir(&base)?)
        }
        "vault_list" => {
            let a: HomeArgs = parse_args(command, args)?;
            let home = require_path_arg(command, "home", a.home)?;
            to_json(&ops::vault_list(&home)?)
        }
        "vault_path" => {
            let a: NotePathArgs = parse_args(command, args)?;
            to_json(&ops::vault_path(&root, &a.path)?)
        }
        "folder_create" => {
            let a: NotePathArgs = parse_args(command, args)?;
            let path = require_folder_path(command, &a.path)?;
            ops::folder_create(&root, path)?;
            to_json(&())
        }
        "broken_links" => {
            let _a: DirArgs = parse_args(command, args)?;
            to_json(&ops::broken_links(&root)?)
        }
        "vault_set_sync_excluded" => {
            let a: SyncExcludedArgs = parse_args(command, args)?;
            let on =
                a.on.ok_or_else(|| invalid("vault_set_sync_excluded: missing `on` argument"))?;
            to_json(&ops::vault_set_sync_excluded(&root, on)?)
        }
        "vault_sync_from" => {
            let a: SyncFromArgs = parse_args(command, args)?;
            if a.remote.trim().is_empty() {
                return Err(invalid("vault_sync_from: missing `remote` argument"));
            }
            to_json(&ops::vault_sync_from(
                &root,
                &a.remote,
                a.credentials.as_ref(),
            )?)
        }
        "read_file_bytes" => {
            let a: NotePathArgs = parse_args(command, args)?;
            to_json(&read_file_bytes_capped(&root, &a.path)?)
        }
        "save_image" => {
            let a: SaveImageArgs = parse_args(command, args)?;
            let data = a
                .data
                .ok_or_else(|| invalid("save_image: missing `data` argument"))?;
            let ext = a
                .ext
                .ok_or_else(|| invalid("save_image: missing `ext` argument"))?;
            to_json(&ops::save_image(&root, &data, &ext)?)
        }
        "git_state_cmd" => {
            let _a: DirArgs = parse_args(command, args)?;
            to_json(&ops::git_state_cmd(&root)?)
        }
        "git_action" => {
            let a: GitActionArgs = parse_args(command, args)?;
            let action = require_nonblank(command, "action", &a.action)?;
            to_json(&ops::git_action(&root, action, a.credentials.as_ref())?)
        }
        "git_branches" => {
            let _a: DirArgs = parse_args(command, args)?;
            to_json(&ops::git_branches(&root)?)
        }
        "git_branch_create" => {
            let a: NamedArgs = parse_args(command, args)?;
            let name = require_nonblank(command, "name", &a.name)?;
            to_json(&ops::git_branch_create(&root, name)?)
        }
        "git_branch_switch" => {
            let a: NamedArgs = parse_args(command, args)?;
            let name = require_nonblank(command, "name", &a.name)?;
            to_json(&ops::git_branch_switch(&root, name)?)
        }
        "git_remotes" => {
            let _a: DirArgs = parse_args(command, args)?;
            to_json(&ops::git_remotes(&root)?)
        }
        "git_remote_add" => {
            let a: RemoteAddArgs = parse_args(command, args)?;
            let name = require_nonblank(command, "name", &a.name)?;
            let url = require_nonblank(command, "url", &a.url)?;
            to_json(&ops::git_remote_add(&root, name, url)?)
        }
        "git_remote_remove" => {
            let a: NamedArgs = parse_args(command, args)?;
            let name = require_nonblank(command, "name", &a.name)?;
            to_json(&ops::git_remote_remove(&root, name)?)
        }
        "git_remote_rename" => {
            let a: RemoteRenameArgs = parse_args(command, args)?;
            let from = require_nonblank(command, "from", &a.from)?;
            let to = require_nonblank(command, "to", &a.to)?;
            to_json(&ops::git_remote_rename(&root, from, to)?)
        }
        "git_remote_set_primary" => {
            let a: NamedArgs = parse_args(command, args)?;
            let name = require_nonblank(command, "name", &a.name)?;
            to_json(&ops::git_remote_set_primary(&root, name)?)
        }
        "md_parse_spans" => md_parse_spans_json(command, args),
        "note_history" => {
            let a: NoteHistoryArgs = parse_args(command, args)?;
            to_json(&session.note_history_inner(&a.path, a.limit)?)
        }
        "note_revision" => {
            let a: NoteRevisionArgs = parse_args(command, args)?;
            let oid = require_nonblank(command, "oid", &a.oid)?;
            let change = require_nonblank(command, "change", &a.change)?;
            to_json(&session.note_revision_inner(&a.path, oid, change)?)
        }
        "note_restore" => {
            let a: NoteRevisionArgs = parse_args(command, args)?;
            let oid = require_nonblank(command, "oid", &a.oid)?;
            let change = require_nonblank(command, "change", &a.change)?;
            session.note_restore_inner(&a.path, oid, change)?;
            to_json(&())
        }
        "vault_history" => {
            let a: VaultHistoryArgs = parse_args(command, args)?;
            to_json(&session.vault_history_inner(a.limit)?)
        }
        "vault_restore" => {
            let a: VaultRestoreArgs = parse_args(command, args)?;
            let oid = require_nonblank(command, "oid", &a.oid)?;
            session.vault_restore_inner(oid)?;
            to_json(&())
        }
        other => Err(internal(format!("unknown command: {other}"))),
    }
}

fn job_state_str(state: JobState) -> &'static str {
    match state {
        JobState::Queued => "queued",
        JobState::Running => "running",
        JobState::Finished => "finished",
        JobState::Failed => "failed",
        JobState::Cancelled => "cancelled",
    }
}

fn value_of<T: Serialize>(value: &T) -> Value {
    serde_json::to_value(value).unwrap_or(Value::Null)
}

/// One queued session event as a JSON object: a `type` tag plus the
/// same DTO payloads the typed `VaultEvent` variants carry.
fn event_value(event: &VaultEvent) -> Value {
    match event {
        VaultEvent::StatusChanged(dto) => serde_json::json!({
            "type": "statusChanged",
            "status": value_of(dto),
        }),
        VaultEvent::SyncPhase { phase } => serde_json::json!({
            "type": "syncPhase",
            "phase": phase.as_str(),
        }),
        VaultEvent::SyncFinished(dto) => serde_json::json!({
            "type": "syncFinished",
            "sync": value_of(dto),
        }),
        VaultEvent::SyncFailed { code, message } => serde_json::json!({
            "type": "syncFailed",
            "code": code,
            "message": message,
        }),
        VaultEvent::ExternalChanges { paths } => serde_json::json!({
            "type": "externalChanges",
            "paths": paths,
        }),
        VaultEvent::ConflictsDetected(conflicts) => serde_json::json!({
            "type": "conflictsDetected",
            "conflicts": value_of(conflicts),
        }),
        VaultEvent::NoteStale { path } => serde_json::json!({
            "type": "noteStale",
            "path": path,
        }),
    }
}

/// JSON-dispatch session handle: a UniFFI object wrapping
/// `vault_client::VaultSession`. The typed session surface stays
/// available from `vault-client`; this wrapper is the JSON-shaped
/// counterpart native shells drive through `invoke`, with pull-based
/// events as a JSON array string.
#[derive(uniffi::Object)]
pub struct JsonVaultSession {
    inner: Arc<VaultSession>,
}

#[uniffi::export]
impl JsonVaultSession {
    /// Open an existing vault as a JSON-dispatch session.
    #[uniffi::constructor]
    pub fn open(root: String) -> Result<Arc<Self>, VaultClientError> {
        VaultSession::open_path(Path::new(&root))
            .map(|s| Arc::new(Self { inner: Arc::new(s) }))
            .map_err(VaultClientError::from)
    }

    /// Create a vault (or open-or-set-remote, like `vault_make`) and
    /// open it as a JSON-dispatch session.
    #[uniffi::constructor]
    pub fn create(root: String, remote_url: Option<String>) -> Result<Arc<Self>, VaultClientError> {
        VaultSession::create_path(Path::new(&root), remote_url.as_deref(), None)
            .map(|s| Arc::new(Self { inner: Arc::new(s) }))
            .map_err(VaultClientError::from)
    }

    /// Absolute path of the session's vault root.
    pub fn root(&self) -> String {
        self.inner.root_path().to_string_lossy().into_owned()
    }

    /// Dispatch one command against this session's vault. Same table,
    /// argument shapes, and result shapes as [`vault_invoke`], except
    /// `dir` is not required (the session root is used).
    pub fn invoke(&self, command: String, args_json: String) -> Result<String, VaultClientError> {
        let result = parse_envelope(&args_json)
            .and_then(|args| invoke_session(&self.inner, &command, &args));
        result.map_err(VaultClientError::from)
    }

    /// Drain queued events (including external-change detection) as a
    /// JSON array string of `{type, …}` objects — see
    /// [`event_value`]. Infallible by construction: a serialization
    /// failure (unreachable for these DTOs) yields `"[]"`.
    pub fn poll_events_json(&self) -> String {
        let events: Vec<Value> = self.inner.poll_events().iter().map(event_value).collect();
        serde_json::to_string(&events).unwrap_or_else(|_| "[]".to_string())
    }

    /// Start an asynchronous sync cycle on the session worker thread;
    /// returns the job id for [`Self::poll_job`]/[`Self::cancel_job`].
    pub fn sync_start(&self, credentials: Option<Credentials>) -> u64 {
        self.inner.sync_start(credentials)
    }

    /// Poll a sync job as a JSON object string
    /// (`{id, state, phase, result, errorCode, errorMessage}` —
    /// `result` is the `SyncDto` payload or `null`), or `None` for an
    /// unknown job id.
    pub fn poll_job(&self, id: u64) -> Option<String> {
        self.inner.poll_job(id).map(|status| {
            let result: Value = match &status.result {
                Some(dto) => value_of(dto),
                None => Value::Null,
            };
            serde_json::json!({
                "id": status.id,
                "state": job_state_str(status.state),
                "phase": status.phase,
                "result": result,
                "errorCode": status.error_code,
                "errorMessage": status.error_message,
            })
            .to_string()
        })
    }

    /// Cancel a queued job (returns `true`) or request cancellation of
    /// a running one (returns `false`); unknown/finished ids return
    /// `false`. Mirrors `VaultSession::cancel_job`.
    pub fn cancel_job(&self, id: u64) -> bool {
        self.inner.cancel_job(id)
    }
}
