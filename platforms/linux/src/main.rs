//! md — native Linux app (GTK 4, flagship for the TDLib-style architecture).
//!
//! Thin shell over `core/vault-client`: a long-lived `VaultSession` lives
//! on a dedicated worker thread (this file never calls the engine on the
//! GTK main thread), commands/execute-results flow over channels, and
//! session events are applied on the main loop. Markdown outline comes
//! from `core/md-syntax`; colors from generated GTK design tokens.
//! All domain rules (sync, guarded writes, containment) stay in `core/`.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::Duration;

use gtk4::prelude::*;
use gtk4::{
    Application, Button, CssProvider, Entry, FileDialog, HeaderBar, Label, ListBox, ListBoxRow,
    Orientation, Paned, ScrolledWindow, SearchEntry, TextView, Window,
};
use md_syntax::HeadingItem;
use vault_client::ClientError;
use vault_client::session::{VaultEvent, VaultSession};

enum Cmd {
    Open(PathBuf),
    Clone {
        dir: PathBuf,
        url: String,
    },
    RefreshNotes,
    LoadNote(String),
    Save {
        path: String,
        content: String,
        base: Option<String>,
    },
    NewNote,
    Delete(String),
    Sync,
    Search(String),
    Tick,
}

enum UiMsg {
    VaultOpened(String),
    Notes(Vec<String>),
    Opened { path: String, content: String },
    Outline(Vec<HeadingItem>),
    Status(String),
    GitLine(String),
    Failed(ClientError),
    Events(Vec<VaultEvent>),
}

fn worker_loop(cmd_rx: Receiver<Cmd>, ui_tx: Sender<UiMsg>) {
    let mut session: Option<Arc<VaultSession>> = None;
    let send_events = |session: &VaultSession, ui_tx: &Sender<UiMsg>| {
        let events = session.poll_events();
        if !events.is_empty() {
            let _ = ui_tx.send(UiMsg::Events(events));
        }
    };
    let refresh = |session: &VaultSession, ui_tx: &Sender<UiMsg>| {
        match session.note_list_inner() {
            Ok(notes) => {
                let _ = ui_tx.send(UiMsg::Notes(notes));
            }
            Err(e) => {
                let _ = ui_tx.send(UiMsg::Failed(e));
            }
        }
        if let Ok(status) = session.status_inner() {
            let line = format!(
                "{} · {} · {} conflict(s)",
                status.root,
                status.remote_main.as_deref().unwrap_or("no remote"),
                status.conflicts.len()
            );
            let _ = ui_tx.send(UiMsg::GitLine(line));
        }
    };

    while let Ok(cmd) = cmd_rx.recv() {
        match cmd {
            Cmd::Open(dir) => match VaultSession::open_path(&dir) {
                Ok(s) => {
                    session = Some(Arc::new(s));
                    let s = session.as_ref().unwrap();
                    send_events(s, &ui_tx);
                    let _ = ui_tx.send(UiMsg::VaultOpened(dir.display().to_string()));
                    refresh(s, &ui_tx);
                }
                Err(e) => {
                    let _ = ui_tx.send(UiMsg::Failed(e));
                }
            },
            Cmd::Clone { dir, url } => match vault_client::ops::clone_into(&dir, &url, None) {
                Ok(_) => match VaultSession::open_path(&dir) {
                    Ok(s) => {
                        session = Some(Arc::new(s));
                        let s = session.as_ref().unwrap();
                        let _ = ui_tx.send(UiMsg::VaultOpened(dir.display().to_string()));
                        refresh(s, &ui_tx);
                    }
                    Err(e) => {
                        let _ = ui_tx.send(UiMsg::Failed(e));
                    }
                },
                Err(e) => {
                    let _ = ui_tx.send(UiMsg::Failed(e));
                }
            },
            Cmd::Tick => {
                if let Some(s) = &session {
                    let _ = s.tick();
                    send_events(s, &ui_tx);
                    refresh(s, &ui_tx);
                }
            }
            Cmd::RefreshNotes => {
                if let Some(s) = &session {
                    refresh(s, &ui_tx);
                }
            }
            Cmd::LoadNote(path) => {
                if let Some(s) = &session {
                    match s.note_read_inner(&path) {
                        Ok(content) => {
                            let outline = md_syntax::extract_outline(&content);
                            let _ = ui_tx.send(UiMsg::Outline(outline));
                            let _ = ui_tx.send(UiMsg::Opened { path, content });
                        }
                        Err(e) => {
                            let _ = ui_tx.send(UiMsg::Failed(e));
                        }
                    }
                }
            }
            Cmd::Save {
                path,
                content,
                base,
            } => {
                if let Some(s) = &session {
                    match s.note_write_inner(&path, &content, base.as_deref()) {
                        Ok(()) => {
                            let _ = ui_tx.send(UiMsg::Status(format!("Saved {path}")));
                            send_events(s, &ui_tx);
                        }
                        Err(e) => {
                            let _ = ui_tx.send(UiMsg::Failed(e));
                            send_events(s, &ui_tx);
                        }
                    }
                }
            }
            Cmd::NewNote => {
                if let Some(s) = &session {
                    let name = format!(
                        "untitled-{}.md",
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_millis())
                            .unwrap_or(0)
                    );
                    match s.note_write_inner(&name, "# Untitled\n", None) {
                        Ok(()) => {
                            refresh(s, &ui_tx);
                            let _ = ui_tx.send(UiMsg::Status(format!("Created {name}")));
                        }
                        Err(e) => {
                            let _ = ui_tx.send(UiMsg::Failed(e));
                        }
                    }
                }
            }
            Cmd::Delete(path) => {
                if let Some(s) = &session {
                    match s.note_delete_inner(&path) {
                        Ok(()) => {
                            let _ = ui_tx.send(UiMsg::Status(format!("Deleted {path}")));
                            refresh(s, &ui_tx);
                        }
                        Err(e) => {
                            let _ = ui_tx.send(UiMsg::Failed(e));
                        }
                    }
                }
            }
            Cmd::Sync => {
                if let Some(s) = &session {
                    match s.sync_inner(None) {
                        Ok(dto) => {
                            let _ = ui_tx.send(UiMsg::Status(dto.action.clone()));
                        }
                        Err(e) => {
                            let _ = ui_tx.send(UiMsg::Failed(e));
                        }
                    }
                    send_events(s, &ui_tx);
                    refresh(s, &ui_tx);
                }
            }
            Cmd::Search(query) => {
                if let Some(s) = &session {
                    match s.search_inner(&query) {
                        Ok(hits) => {
                            let paths: Vec<String> = hits.into_iter().map(|h| h.path).collect();
                            let _ = ui_tx.send(UiMsg::Notes(paths));
                        }
                        Err(e) => {
                            let _ = ui_tx.send(UiMsg::Failed(e));
                        }
                    }
                }
            }
        }
    }
}

struct Ui {
    notes: ListBox,
    outline: ListBox,
    editor: TextView,
    status: Label,
    git_line: Label,
    title: Label,
    current: Option<String>,
    base: Option<String>,
}

fn set_notes(ui: &Ui, paths: &[String]) {
    while let Some(row) = ui.notes.first_child() {
        ui.notes.remove(&row);
    }
    for path in paths {
        let label = Label::new(Some(path));
        label.set_xalign(0.0);
        let row = ListBoxRow::new();
        row.set_child(Some(&label));
        row.set_widget_name(path);
        ui.notes.append(&row);
    }
}

fn set_outline(ui: &Ui, items: &[HeadingItem]) {
    while let Some(row) = ui.outline.first_child() {
        ui.outline.remove(&row);
    }
    for item in items {
        let label = Label::new(Some(&format!(
            "{}{}",
            "  ".repeat((item.level.saturating_sub(1)) as usize),
            item.text
        )));
        label.set_xalign(0.0);
        let row = ListBoxRow::new();
        row.set_child(Some(&label));
        row.set_widget_name(&item.line.to_string());
        ui.outline.append(&row);
    }
}

fn apply_msg(ui: &mut Ui, msg: UiMsg, cmd_tx: &Sender<Cmd>) {
    match msg {
        UiMsg::VaultOpened(root) => {
            ui.title.set_text(&root);
            ui.status.set_text("Vault opened");
        }
        UiMsg::Notes(paths) => set_notes(ui, &paths),
        UiMsg::Opened { path, content } => {
            ui.editor.buffer().set_text(&content);
            ui.current = Some(path.clone());
            ui.base = Some(content);
            ui.status.set_text(&format!("Opened {path}"));
        }
        UiMsg::Outline(items) => set_outline(ui, &items),
        UiMsg::Status(text) => ui.status.set_text(&text),
        UiMsg::GitLine(text) => ui.git_line.set_text(&text),
        UiMsg::Failed(e) => {
            ui.status.set_text(&format!("{}: {}", e.code, e.message));
        }
        UiMsg::Events(events) => {
            for event in &events {
                match event {
                    VaultEvent::ExternalChanges { paths } => {
                        ui.status
                            .set_text(&format!("External changes: {}", paths.join(", ")));
                        let _ = cmd_tx.send(Cmd::RefreshNotes);
                    }
                    VaultEvent::SyncFinished(dto) => {
                        ui.status.set_text(&dto.action);
                        let _ = cmd_tx.send(Cmd::RefreshNotes);
                    }
                    VaultEvent::SyncFailed { code, message } => {
                        ui.status.set_text(&format!("{code}: {message}"));
                    }
                    VaultEvent::ConflictsDetected(conflicts) => {
                        ui.status.set_text(&format!(
                            "{} conflict(s) preserved as copies",
                            conflicts.len()
                        ));
                    }
                    VaultEvent::NoteStale { path } => {
                        ui.status.set_text(&format!(
                            "stale: {path} changed on disk — reload before saving"
                        ));
                    }
                    _ => {}
                }
            }
        }
    }
}

fn build_ui(app: &Application) {
    // Generated GTK design tokens (make gen-tokens).
    let css = CssProvider::new();
    css.load_from_data(include_str!(
        "../../../packages/design-tokens/generated/tokens-gtk.css"
    ));
    gtk4::style_context_add_provider_for_display(
        &gtk4::gdk::Display::default().expect("display"),
        &css,
        gtk4::STYLE_PROVIDER_PRIORITY_APPLICATION,
    );

    let window = Window::builder()
        .application(app)
        .title("md")
        .default_width(1100)
        .default_height(720)
        .build();

    let header = HeaderBar::new();
    let open_btn = Button::with_label("Open vault…");
    let clone_btn = Button::with_label("Clone…");
    let new_btn = Button::with_label("New note");
    let delete_btn = Button::with_label("Delete");
    let save_btn = Button::with_label("Save");
    let sync_btn = Button::with_label("Sync");
    header.pack_start(&open_btn);
    header.pack_start(&clone_btn);
    header.pack_start(&new_btn);
    header.pack_end(&sync_btn);
    header.pack_end(&delete_btn);
    header.pack_end(&save_btn);
    window.set_titlebar(Some(&header));

    let title = Label::new(Some("No vault open"));
    let git_line = Label::new(Some(""));
    let status = Label::new(Some("Open a vault folder to begin"));
    let title_box = gtk4::Box::new(Orientation::Vertical, 4);
    title_box.append(&title);
    title_box.append(&git_line);
    title_box.append(&status);

    let search = SearchEntry::new();
    search.set_placeholder_text(Some("Search notes…"));
    let clone_url = Entry::new();
    clone_url.set_placeholder_text(Some("Clone URL (https://…)"));
    let notes = ListBox::new();
    notes.set_selection_mode(gtk4::SelectionMode::Single);
    let notes_scroll = ScrolledWindow::new();
    notes_scroll.set_child(Some(&notes));
    let outline = ListBox::new();
    let outline_scroll = ScrolledWindow::new();
    outline_scroll.set_child(Some(&outline));
    let outline_label = Label::new(Some("Outline"));
    outline_label.set_xalign(0.0);
    let sidebar = gtk4::Box::new(Orientation::Vertical, 6);
    sidebar.append(&search);
    sidebar.append(&clone_url);
    sidebar.append(&notes_scroll);
    sidebar.append(&outline_label);
    sidebar.append(&outline_scroll);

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

    // Worker thread owns the session; GTK thread only renders + drains.
    let (cmd_tx, cmd_rx) = channel::<Cmd>();
    let (ui_tx, ui_rx) = channel::<UiMsg>();
    std::thread::spawn(move || worker_loop(cmd_rx, ui_tx));

    let ui = std::rc::Rc::new(std::cell::RefCell::new(Ui {
        notes,
        outline,
        editor,
        status,
        git_line,
        title,
        current: None,
        base: None,
    }));

    {
        let ui = ui.clone();
        let tx = cmd_tx.clone();
        let window_c = window.clone();
        open_btn.connect_clicked(move |_| {
            let dialog = FileDialog::new();
            dialog.set_title("Open or create vault folder");
            let tx = tx.clone();
            let _ = &ui;
            dialog.select_folder(
                Some(&window_c),
                Option::<&gtk4::gio::Cancellable>::None,
                move |result| {
                    if let Ok(file) = result
                        && let Some(path) = file.path()
                    {
                        let _ = tx.send(Cmd::Open(path));
                    }
                },
            );
        });
    }
    {
        let tx = cmd_tx.clone();
        let window_c = window.clone();
        clone_btn.connect_clicked(move |_| {
            let url = clone_url.text().to_string();
            if url.trim().is_empty() {
                return;
            }
            let dialog = FileDialog::new();
            dialog.set_title("Clone into folder…");
            let tx = tx.clone();
            dialog.select_folder(
                Some(&window_c),
                Option::<&gtk4::gio::Cancellable>::None,
                move |result| {
                    if let Ok(file) = result
                        && let Some(path) = file.path()
                    {
                        let _ = tx.send(Cmd::Clone {
                            dir: path,
                            url: url.trim().to_string(),
                        });
                    }
                },
            );
        });
    }
    {
        let tx = cmd_tx.clone();
        new_btn.connect_clicked(move |_| {
            let _ = tx.send(Cmd::NewNote);
        });
    }
    {
        let ui = ui.clone();
        let tx = cmd_tx.clone();
        delete_btn.connect_clicked(move |_| {
            if let Some(path) = ui.borrow().current.clone() {
                let _ = tx.send(Cmd::Delete(path));
            }
        });
    }
    {
        let ui = ui.clone();
        let tx = cmd_tx.clone();
        save_btn.connect_clicked(move |_| {
            let borrowed = ui.borrow();
            let Some(path) = borrowed.current.clone() else {
                borrowed.status.set_text("No note open");
                return;
            };
            let buffer = borrowed.editor.buffer();
            let content = buffer
                .text(&buffer.start_iter(), &buffer.end_iter(), false)
                .to_string();
            let base = borrowed.base.clone();
            drop(borrowed);
            let _ = tx.send(Cmd::Save {
                path,
                content,
                base,
            });
        });
    }
    {
        let tx = cmd_tx.clone();
        sync_btn.connect_clicked(move |_| {
            let _ = tx.send(Cmd::Sync);
        });
    }
    {
        let tx = cmd_tx.clone();
        notes_row_selected(ui.clone(), &tx);
    }
    {
        // Outline click: jump the editor to the heading line.
        let ui = ui.clone();
        let outline_widget = ui.borrow().outline.clone();
        outline_widget.connect_row_selected(move |_, row| {
            let Some(row) = row else { return };
            let Ok(line_no) = row.widget_name().parse::<i32>() else {
                return;
            };
            let borrowed = ui.borrow();
            let buffer = borrowed.editor.buffer();
            if let Some(mut iter) = buffer.iter_at_line((line_no - 1).max(0)) {
                borrowed
                    .editor
                    .scroll_to_iter(&mut iter, 0.0, true, 0.0, 0.0);
            }
            borrowed.editor.grab_focus();
        });
    }
    {
        let tx = cmd_tx.clone();
        search.connect_search_changed(move |entry| {
            let query = entry.text().to_string();
            if query.is_empty() {
                let _ = tx.send(Cmd::RefreshNotes);
            } else {
                let _ = tx.send(Cmd::Search(query));
            }
        });
    }

    // Drain worker messages into widgets (100 ms), and tick the session
    // scheduler every second (auto-sync debounce + external-change scan).
    {
        let ui = ui.clone();
        let tx = cmd_tx.clone();
        gtk4::glib::timeout_add_local(Duration::from_millis(100), move || {
            let mut borrowed = ui.borrow_mut();
            while let Ok(msg) = ui_rx.try_recv() {
                apply_msg(&mut borrowed, msg, &tx);
            }
            gtk4::glib::ControlFlow::Continue
        });
    }
    {
        let tx = cmd_tx.clone();
        gtk4::glib::timeout_add_local(Duration::from_millis(1000), move || {
            let _ = tx.send(Cmd::Tick);
            gtk4::glib::ControlFlow::Continue
        });
    }

    window.present();
}

fn notes_row_selected(ui: std::rc::Rc<std::cell::RefCell<Ui>>, tx: &Sender<Cmd>) {
    let tx = tx.clone();
    let notes = ui.borrow().notes.clone();
    notes.connect_row_selected(move |_, row| {
        if let Some(row) = row {
            let path = row.widget_name().to_string();
            if !path.is_empty() {
                let _ = tx.send(Cmd::LoadNote(path));
            }
        }
        let _ = &ui;
    });
}

fn main() {
    let app = Application::builder()
        .application_id("com.clickca.md")
        .build();
    app.connect_activate(|app| build_ui(app));
    app.run();
}
