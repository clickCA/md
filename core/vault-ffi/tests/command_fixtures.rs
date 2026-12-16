//! Shared command-fixture corpus (issue #160) through `vault_invoke`.
//! Format and exclusions: `tools/contracts/README.md`.

use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use vault_ffi::VaultClientError;
use vault_ffi::dispatch::vault_invoke;

const ADAPTER: &str = "ffi";

fn corpus_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tools/contracts/commands")
        .canonicalize()
        .expect("corpus dir")
}

fn load_fixtures() -> Vec<Value> {
    let mut paths: Vec<PathBuf> = std::fs::read_dir(corpus_dir())
        .expect("read corpus")
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    paths.sort();
    paths
        .iter()
        .map(|p| {
            let text = std::fs::read_to_string(p).expect("read fixture");
            serde_json::from_str(&text).expect("fixture JSON")
        })
        .collect()
}

fn call(command: &str, args: &Value) -> Result<Value, VaultClientError> {
    let raw = vault_invoke(command.to_string(), args.to_string())?;
    Ok(serde_json::from_str(&raw).expect("result must be JSON"))
}

fn call_ok(command: &str, args: &Value) -> Value {
    call(command, args).unwrap_or_else(|e| panic!("{command} {args} failed: {e:?}"))
}

fn subst_str(s: &str, vars: &[(String, String)]) -> String {
    let mut out = s.to_string();
    for (k, v) in vars {
        out = out.replace(k, v);
    }
    out
}

fn subst(v: &Value, vars: &[(String, String)]) -> Value {
    match v {
        Value::String(s) => Value::String(subst_str(s, vars)),
        Value::Array(a) => Value::Array(a.iter().map(|x| subst(x, vars)).collect()),
        Value::Object(o) => {
            Value::Object(o.iter().map(|(k, x)| (k.clone(), subst(x, vars))).collect())
        }
        other => other.clone(),
    }
}

fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti, mut star, mut retry) = (0usize, 0usize, usize::MAX, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = pi;
            retry = ti;
            pi += 1;
        } else if star != usize::MAX {
            pi = star + 1;
            retry += 1;
            ti = retry;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

fn matches(template: &Value, actual: &Value, subset: bool) -> bool {
    match template {
        Value::String(s) if s == "$any" => true,
        Value::String(s) if s == "$anyString" => actual.is_string(),
        Value::String(s) if s == "$anyNumber" => actual.is_number(),
        Value::String(s) if s.strip_prefix("$glob:").is_some() => actual
            .as_str()
            .is_some_and(|a| glob_match(s.strip_prefix("$glob:").unwrap(), a)),
        Value::Object(t) => {
            let Some(a) = actual.as_object() else {
                return false;
            };
            if !subset && t.len() != a.len() {
                return false;
            }
            t.iter()
                .all(|(k, tv)| a.get(k).is_some_and(|av| matches(tv, av, subset)))
        }
        Value::Array(t) => {
            let Some(a) = actual.as_array() else {
                return false;
            };
            t.len() == a.len() && t.iter().zip(a).all(|(tv, av)| matches(tv, av, subset))
        }
        other => other == actual,
    }
}

fn case_applies(case: &Value) -> bool {
    match case.get("adapters") {
        None => true,
        Some(Value::Array(a)) => a.iter().any(|x| x.as_str() == Some(ADAPTER)),
        Some(_) => false,
    }
}

fn seed_bare_remote(bare: &Path, feeder: &Path, notes: &Value) {
    vault_core::Vault::create_remote(bare).expect("create bare remote");
    let Some(notes) = notes.as_object().filter(|n| !n.is_empty()) else {
        return;
    };
    let bare_s = bare.to_string_lossy().into_owned();
    let feeder_s = feeder.to_string_lossy().into_owned();
    call_ok(
        "vault_make",
        &json!({ "dir": feeder_s, "remoteUrl": bare_s }),
    );
    for (rel, content) in notes {
        let path = feeder.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).expect("feeder dirs");
        std::fs::write(&path, content.as_str().expect("note content")).expect("seed feeder");
    }
    call_ok("vault_sync", &json!({ "dir": feeder_s }));
}

fn write_notes(root: &Path, notes: &Value) {
    let Some(notes) = notes.as_object() else {
        return;
    };
    for (rel, content) in notes {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).expect("note dirs");
        std::fs::write(&path, content.as_str().expect("note content")).expect("seed note");
    }
}

#[test]
fn shared_command_fixtures() {
    let fixtures = load_fixtures();
    assert!(!fixtures.is_empty(), "corpus must not be empty");

    let mut covered = Vec::new();
    for fixture in &fixtures {
        let command = fixture["command"].as_str().expect("command");
        let cases: Vec<&Value> = fixture["cases"]
            .as_array()
            .expect("cases")
            .iter()
            .filter(|c| case_applies(c))
            .collect();
        if cases.is_empty() {
            continue;
        }
        covered.push(command.to_string());

        let dir_tmp = tempfile::tempdir().expect("tempdir");
        let base = dir_tmp.path().join("base");
        let mut vars: Vec<(String, String)> = vec![
            (
                "$REMOTE2".into(),
                base.join("remote2.git").to_string_lossy().into_owned(),
            ),
            (
                "$REMOTE".into(),
                base.join("remote.git").to_string_lossy().into_owned(),
            ),
            (
                "$HOME".into(),
                base.join("vaults").to_string_lossy().into_owned(),
            ),
            ("$BASE".into(), base.to_string_lossy().into_owned()),
            (
                "$DIR".into(),
                base.join("vault").to_string_lossy().into_owned(),
            ),
            ("$OLDEST_OID".into(), String::new()),
            ("$OID".into(), String::new()),
        ];
        let setup = &fixture["setup"];
        if let Some(notes) = setup.get("remoteNotes") {
            seed_bare_remote(&base.join("remote.git"), &base.join("feeder"), notes);
        }
        if let Some(notes) = setup.get("secondaryRemoteNotes") {
            seed_bare_remote(&base.join("remote2.git"), &base.join("feeder2"), notes);
        }

        let dir_template = fixture.get("dir").and_then(Value::as_str).unwrap_or("$DIR");
        let root_s = subst_str(dir_template, &vars);
        let root = PathBuf::from(&root_s);

        if setup.get("makeVault").and_then(Value::as_bool) != Some(false) {
            let mut args = json!({ "dir": root_s });
            if let Some(url) = setup.get("remoteUrl").and_then(Value::as_str) {
                args["remoteUrl"] = json!(subst_str(url, &vars));
            }
            call_ok("vault_make", &args);
        }
        if let Some(notes) = setup.get("notes") {
            write_notes(&root, notes);
        }
        if setup.get("sync").and_then(Value::as_bool) == Some(true) {
            call_ok("vault_sync", &json!({ "dir": root_s }));
        }
        if let Some(remotes) = setup.get("remotes").and_then(Value::as_object) {
            let mut vault = vault_core::Vault::open(&root).expect("open for remotes");
            for (name, url) in remotes {
                vault
                    .add_remote(name, &subst_str(url.as_str().expect("remote url"), &vars))
                    .expect("setup remote");
            }
        }
        if let Some(branches) = setup.get("branches").and_then(Value::as_array) {
            let vault = vault_core::Vault::open(&root).expect("open for branches");
            for name in branches {
                vault
                    .create_branch(name.as_str().expect("branch name"))
                    .expect("setup branch");
            }
        }
        if setup.get("sync").and_then(Value::as_bool) == Some(true) {
            let history = call_ok("vault_history", &json!({ "dir": root_s }));
            let oids: Vec<String> = history
                .as_array()
                .expect("history array")
                .iter()
                .filter_map(|c| c["oid"].as_str().map(String::from))
                .collect();
            vars.retain(|(k, _)| k != "$OID" && k != "$OLDEST_OID");
            vars.push(("$OID".into(), oids.first().cloned().unwrap_or_default()));
            vars.push((
                "$OLDEST_OID".into(),
                oids.last().cloned().unwrap_or_default(),
            ));
        }

        let ctx = |case: &Value| {
            format!(
                "fixture {command} case {}",
                case["name"].as_str().unwrap_or("?")
            )
        };
        for case in cases {
            let args = subst(&case["args"], &vars);
            let expect = &case["expect"];
            if let Some(code) = expect.get("error").and_then(Value::as_str) {
                match call(command, &args) {
                    Err(e) => assert_eq!(e.code(), code, "{}", ctx(case)),
                    Ok(v) => panic!("{}: expected error {code}, got {v}", ctx(case)),
                }
            } else if let Some(template) = expect.get("result") {
                let actual = call_ok(command, &args);
                let template = subst(template, &vars);
                assert!(
                    matches(&template, &actual, false),
                    "{}: expected {template}, got {actual}",
                    ctx(case)
                );
            } else if let Some(template) = expect.get("resultSubset") {
                let actual = call_ok(command, &args);
                let template = subst(template, &vars);
                assert!(
                    matches(&template, &actual, true),
                    "{}: expected subset {template}, got {actual}",
                    ctx(case)
                );
            } else {
                panic!("{}: expect needs result, resultSubset or error", ctx(case));
            }
        }
    }

    let expected: Vec<String> = [
        "broken_links",
        "default_vault_dir",
        "folder_create",
        "git_action",
        "git_branch_create",
        "git_branch_switch",
        "git_branches",
        "git_remote_add",
        "git_remote_remove",
        "git_remote_rename",
        "git_remote_set_primary",
        "git_remotes",
        "git_state_cmd",
        "note_delete",
        "note_history",
        "note_list",
        "note_move",
        "note_read",
        "note_restore",
        "note_revision",
        "note_write",
        "read_file_bytes",
        "save_image",
        "search_notes",
        "vault_clone",
        "vault_list",
        "vault_make",
        "vault_path",
        "vault_probe",
        "vault_restore",
        "vault_set_sync_excluded",
        "vault_status",
        "vault_sync",
        "vault_sync_from",
        "vault_history",
        "vaults_home",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let missing: Vec<&String> = expected.iter().filter(|e| !covered.contains(e)).collect();
    let extra: Vec<&String> = covered.iter().filter(|c| !expected.contains(c)).collect();
    assert!(
        missing.is_empty() && extra.is_empty(),
        "ffi coverage drift: missing {missing:?}, extra {extra:?}"
    );
}
