mod fs;
mod git;

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            fs::list_all_paths,
            fs::list_folders,
            fs::create_folder,
            fs::read_file,
            fs::write_file,
            fs::delete_path,
            fs::rename_path,
            git::get_repo_state,
            git::read_file_at_head,
            git::clone_repo,
            git::init_local_repo,
            git::fetch,
            git::pull_rebase,
            git::commit_and_push,
            git::checkout_branch,
            git::create_branch,
            git::mark_resolved,
            git::continue_rebase_or_merge,
            git::abort_rebase_or_merge,
            git::get_remote_url,
            git::set_remote_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running md");
}
