//! md — native Linux app (GTK 4, gtk4-rs).
//!
//! Thin idiomatic shell over `core/vault-core` imported DIRECTLY as a Rust
//! crate (zero FFI — the Linux binding in docs/NATIVE_PLAN.md's VetCare
//! table). All domain logic (vault, git sync, search, guarded writes)
//! lives in vault-core; this file owns only widgets and event wiring.
//!
//! Slice scope: open/create vault → note list → editor with guarded save
//! (REL-7 `stale`) → new/delete → search → sync. Engine calls are
//! synchronous here; moving sync/search onto worker threads is the
//! documented follow-up.

use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;

use gtk4::prelude::*;
use gtk4::{
    Application, Button, FileDialog, HeaderBar, Label, ListBox, ListBoxRow, Orientation, Paned,
    ScrolledWindow, SearchEntry, TextView, Window,
};
use vault_core::Vault;

struct State {
    root: Option<PathBuf>,
    current: Option<String>,
    base: Option<String>,
    notes: ListBox,
    editor: TextView,
    status: Label,
    _title: Label,
}

type Shared = Rc<RefCell<State>>;

fn set_status(state: &Shared, msg: &str) {
    state.borrow().status.set_text(msg);
}

fn open_vault(state: &Shared, root: PathBuf) {
    // vault-core create is open-or-create (same semantics as Vault::create
    // in the Tauri commands): a fresh folder becomes a vault, an existing
    // vault opens.
    match Vault::create(&root, None) {
        Ok(_) => {
            state.borrow_mut().root = Some(root.clone());
            state.borrow()._title.set_text(&root.display().to_string());
            refresh_notes(state);
            set_status(state, "Vault opened");
        }
        Err(e) => set_status(state, &format!("vault: {e}")),
    }
}

fn refresh_notes(state: &Shared) {
    let (notes_widget, root) = {
        let borrowed = state.borrow();
        (borrowed.notes.clone(), borrowed.root.clone())
    };
    while let Some(row) = notes_widget.first_child() {
        notes_widget.remove(&row);
    }
    let Some(root) = root else { return };
    let Ok(vault) = Vault::open(&root) else {
        return;
    };
    let Ok(files) = vault.visible_files() else {
        return;
    };
    let mut paths: Vec<String> = files
        .into_iter()
        .map(|(rel, _)| rel)
        .filter(|rel| rel.ends_with(".md"))
        .collect();
    paths.sort();
    for path in paths {
        let label = Label::new(Some(&path));
        label.set_xalign(0.0);
        let row = ListBoxRow::new();
        row.set_child(Some(&label));
        row.set_widget_name(&path); // carry the path on the row
        notes_widget.append(&row);
    }
}

fn load_note(state: &Shared, path: &str) {
    let root = state.borrow().root.clone();
    let Some(root) = root else { return };
    let Ok(vault) = Vault::open(&root) else {
        return;
    };
    match std::fs::read_to_string(root.join(path)) {
        Ok(content) => {
            let borrowed = state.borrow();
            borrowed.editor.buffer().set_text(&content);
            drop(borrowed);
            let mut mutable = state.borrow_mut();
            mutable.current = Some(path.to_string());
            mutable.base = Some(content);
            drop(mutable);
            set_status(state, &format!("Opened {path}"));
            let _ = vault;
        }
        Err(e) => set_status(state, &format!("io: {e}")),
    }
}

fn save_current(state: &Shared) {
    let (root, current, base, text) = {
        let borrowed = state.borrow();
        let buffer = borrowed.editor.buffer();
        let content = buffer
            .text(&buffer.start_iter(), &buffer.end_iter(), false)
            .to_string();
        (
            borrowed.root.clone(),
            borrowed.current.clone(),
            borrowed.base.clone(),
            content,
        )
    };
    let (Some(root), Some(current)) = (root, current) else {
        set_status(state, "No note open");
        return;
    };
    let Ok(vault) = Vault::open(&root) else {
        set_status(state, "vault: cannot open vault");
        return;
    };
    let result = match &base {
        Some(base) => vault.write_note_checked(&current, &text, base),
        None => vault.write_note(&current, &text),
    };
    match result {
        Ok(()) => {
            state.borrow_mut().base = Some(text);
            set_status(state, "Saved");
        }
        // StaleBase surfaces here (REL-7): reload instead of overwriting.
        Err(e) => set_status(state, &format!("{e}")),
    }
}

fn build_ui(app: &Application) {
    let window = Window::builder()
        .application(app)
        .title("md")
        .default_width(1100)
        .default_height(720)
        .build();

    let header = HeaderBar::new();
    let open_btn = Button::with_label("Open vault…");
    let new_btn = Button::with_label("New note");
    let delete_btn = Button::with_label("Delete");
    let save_btn = Button::with_label("Save");
    let sync_btn = Button::with_label("Sync");
    header.pack_start(&open_btn);
    header.pack_start(&new_btn);
    header.pack_end(&sync_btn);
    header.pack_end(&delete_btn);
    header.pack_end(&save_btn);
    window.set_titlebar(Some(&header));

    let title = Label::new(Some("No vault open"));
    let status = Label::new(Some("Open a vault folder to begin"));
    let title_box = gtk4::Box::new(Orientation::Vertical, 4);
    title_box.append(&title);
    title_box.append(&status);

    let search = SearchEntry::new();
    search.set_placeholder_text(Some("Search notes…"));
    let notes = ListBox::new();
    notes.set_selection_mode(gtk4::SelectionMode::Single);
    let sidebar_scroll = ScrolledWindow::new();
    sidebar_scroll.set_child(Some(&notes));
    let sidebar = gtk4::Box::new(Orientation::Vertical, 6);
    sidebar.append(&search);
    sidebar.append(&sidebar_scroll);

    let editor = TextView::new();
    let editor_scroll = ScrolledWindow::new();
    editor_scroll.set_child(Some(&editor));

    let paned = Paned::new(Orientation::Horizontal);
    paned.set_start_child(Some(&sidebar));
    paned.set_end_child(Some(&editor_scroll));

    let main_box = gtk4::Box::new(Orientation::Vertical, 6);
    main_box.append(&title_box);
    main_box.append(&paned);
    window.set_child(Some(&main_box));

    let state: Shared = Rc::new(RefCell::new(State {
        root: None,
        current: None,
        base: None,
        notes: notes.clone(),
        editor,
        status,
        _title: title,
    }));

    {
        let state = state.clone();
        let window_weak = window.clone();
        open_btn.connect_clicked(move |_| {
            let dialog = FileDialog::new();
            dialog.set_title("Open or create vault folder");
            let state = state.clone();
            dialog.select_folder(
                Some(&window_weak),
                Option::<&gtk4::gio::Cancellable>::None,
                move |result| {
                    if let Ok(file) = result {
                        if let Some(path) = file.path() {
                            open_vault(&state, path);
                        }
                    }
                },
            );
        });
    }
    {
        let state = state.clone();
        new_btn.connect_clicked(move |_| {
            let root = state.borrow().root.clone();
            let Some(root) = root else {
                set_status(&state, "Open a vault first");
                return;
            };
            refresh_notes(&state);
            let name = format!(
                "untitled-{}.md",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0)
            );
            if let Ok(vault) = Vault::open(&root) {
                match vault.write_note(&name, "# Untitled\n") {
                    Ok(()) => {
                        refresh_notes(&state);
                        load_note(&state, &name);
                    }
                    Err(e) => set_status(&state, &format!("vault: {e}")),
                }
            }
        });
    }
    {
        let state = state.clone();
        delete_btn.connect_clicked(move |_| {
            let (root, current) = {
                let borrowed = state.borrow();
                (borrowed.root.clone(), borrowed.current.clone())
            };
            let (Some(root), Some(current)) = (root, current) else {
                set_status(&state, "No note open");
                return;
            };
            if let Ok(vault) = Vault::open(&root) {
                match vault.delete_note(&current) {
                    Ok(()) => {
                        state.borrow().editor.buffer().set_text("");
                        let mut mutable = state.borrow_mut();
                        mutable.current = None;
                        mutable.base = None;
                        drop(mutable);
                        refresh_notes(&state);
                        set_status(&state, "Deleted");
                    }
                    Err(e) => set_status(&state, &format!("vault: {e}")),
                }
            }
        });
    }
    {
        let state = state.clone();
        save_btn.connect_clicked(move |_| save_current(&state));
    }
    {
        let state = state.clone();
        sync_btn.connect_clicked(move |_| {
            let root = state.borrow().root.clone();
            let Some(root) = root else {
                set_status(&state, "Open a vault first");
                return;
            };
            match Vault::open(&root) {
                Ok(vault) => match vault_core::sync::sync_with(&vault, None) {
                    Ok(outcome) => {
                        set_status(&state, &outcome.action);
                        refresh_notes(&state);
                    }
                    Err(e) => set_status(&state, &format!("vault: {e}")),
                },
                Err(e) => set_status(&state, &format!("vault: {e}")),
            }
        });
    }
    {
        let state = state.clone();
        notes.connect_row_selected(move |_, row| {
            if let Some(row) = row {
                let path = row.widget_name().to_string();
                if !path.is_empty() {
                    load_note(&state, &path);
                }
            }
        });
    }
    {
        let state = state.clone();
        search.connect_search_changed(move |entry| {
            let query = entry.text().to_string();
            let root = state.borrow().root.clone();
            let Some(root) = root else { return };
            if query.is_empty() {
                refresh_notes(&state);
                return;
            }
            let Ok(vault) = Vault::open(&root) else {
                return;
            };
            match vault.search(&query, 50) {
                Ok(hits) => {
                    let notes_widget = state.borrow().notes.clone();
                    while let Some(row) = notes_widget.first_child() {
                        notes_widget.remove(&row);
                    }
                    for hit in hits {
                        let label = Label::new(Some(&hit.path));
                        label.set_xalign(0.0);
                        let row = ListBoxRow::new();
                        row.set_child(Some(&label));
                        row.set_widget_name(&hit.path);
                        notes_widget.append(&row);
                    }
                }
                Err(e) => set_status(&state, &format!("vault: {e}")),
            }
        });
    }

    window.present();
}

fn main() {
    let app = Application::builder()
        .application_id("com.clickca.md")
        .build();
    app.connect_activate(|app| build_ui(app));
    app.run();
}
