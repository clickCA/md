use std::path::{Component, Path, PathBuf};

/// Joins a vault-relative path onto the vault root, rejecting absolute paths
/// and `..` traversal so commands can never escape the vault.
pub(crate) fn safe_join(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let candidate = Path::new(relative);
    if candidate.as_os_str().is_empty() {
        return Err("Empty path".to_string());
    }
    for component in candidate.components() {
        match component {
            Component::Normal(_) => {}
            _ => return Err(format!("Invalid vault-relative path: {relative}")),
        }
    }
    Ok(root.join(candidate))
}

fn to_slash(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn walk(dir: &Path, root: &Path, out: &mut Vec<String>) -> Result<(), String> {
    let entries = std::fs::read_dir(dir).map_err(|err| err.to_string())?;
    for entry in entries {
        let entry = entry.map_err(|err| err.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        // Hidden files/folders (.git, .app-cache, .obsidian, dotfiles) are not
        // notes and are kept out of search, move targets and change lists.
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let file_type = entry.file_type().map_err(|err| err.to_string())?;
        if file_type.is_dir() {
            walk(&path, root, out)?;
        } else if file_type.is_file() {
            let relative = path.strip_prefix(root).map_err(|err| err.to_string())?;
            out.push(to_slash(relative));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_all_paths(vault_path: String) -> Result<Vec<String>, String> {
    let root = Path::new(&vault_path);
    let mut paths = Vec::new();
    walk(root, root, &mut paths)?;
    paths.sort();
    Ok(paths)
}

fn walk_folders(dir: &Path, root: &Path, out: &mut Vec<String>) -> Result<(), String> {
    let entries = std::fs::read_dir(dir).map_err(|err| err.to_string())?;
    for entry in entries {
        let entry = entry.map_err(|err| err.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let file_type = entry.file_type().map_err(|err| err.to_string())?;
        if file_type.is_dir() {
            let relative = path.strip_prefix(root).map_err(|err| err.to_string())?;
            out.push(to_slash(relative));
            walk_folders(&path, root, out)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_folders(vault_path: String) -> Result<Vec<String>, String> {
    let root = Path::new(&vault_path);
    let mut folders = Vec::new();
    if root.exists() {
        walk_folders(root, root, &mut folders)?;
    }
    folders.sort();
    Ok(folders)
}

#[tauri::command]
pub fn create_folder(vault_path: String, path: String) -> Result<(), String> {
    let full_path = safe_join(Path::new(&vault_path), &path)?;
    std::fs::create_dir_all(full_path).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn read_file(vault_path: String, path: String) -> Result<String, String> {
    let full_path = safe_join(Path::new(&vault_path), &path)?;
    std::fs::read_to_string(full_path).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn write_file(vault_path: String, path: String, content: String) -> Result<(), String> {
    let full_path = safe_join(Path::new(&vault_path), &path)?;
    if let Some(parent) = full_path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    std::fs::write(full_path, content).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn delete_path(vault_path: String, path: String) -> Result<(), String> {
    let full_path = safe_join(Path::new(&vault_path), &path)?;
    if full_path.is_dir() {
        std::fs::remove_dir_all(full_path).map_err(|err| err.to_string())
    } else {
        std::fs::remove_file(full_path).map_err(|err| err.to_string())
    }
}

#[tauri::command]
pub fn rename_path(vault_path: String, old_path: String, new_path: String) -> Result<(), String> {
    let root = Path::new(&vault_path);
    let from = safe_join(root, &old_path)?;
    let to = safe_join(root, &new_path)?;
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    std::fs::rename(from, to).map_err(|err| err.to_string())
}
