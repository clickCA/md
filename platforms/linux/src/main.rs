//! md — native Linux app (GTK 4, flagship for the TDLib-style architecture).
//!
//! Thin shell over `core/vault-client`: a long-lived `VaultSession` lives
//! on a dedicated worker thread (this file never calls the engine on the
//! GTK main thread), commands/results flow over channels, and session
//! events are applied on the main loop. Markdown highlighting, outline,
//! and preview come from shared `core/md-syntax` spans; colors from the
//! generated design tokens (`tokens-gtk.css` + `app.css`). All domain
//! rules (sync, guarded writes, containment) stay in `core/`.

use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::time::Duration;

use gtk4::prelude::*;
use gtk4::{
    Application, Button, CssProvider, Entry, FileDialog, HeaderBar, Label, ListBox, ListBoxRow,
    Orientation, Paned, ScrolledWindow, SearchEntry, Stack, TextTag, TextView, Window,
};
use md_syntax::HeadingItem;
use vault_client::session::{VaultEvent, VaultSession};
use vault_client::ClientError;

#[derive(Debug, Clone)]
enum UiKind {
    Heading(u32),
    Bold,
    Italic,
    Code,
    Fence,
    Quote,
    Link,
    Task,
}

#[derive(Debug, Clone)]
struct UiSpan {
    kind: UiKind,
    start_char: u32,
    end_char: u32,
}

fn to_ui_spans(text: &str, spans: Vec<md_syntax::SyntaxSpan>) -> Vec<UiSpan> {
    let char_at = |byte: usize| text[..byte.min(text.len())].chars().count() as u32;
    spans
        .into_iter()
        .filter_map(|span| {
            let kind = match &span.kind {
                md_syntax::SpanKind::Heading { level } => UiKind::Heading(*level),
                md_syntax::SpanKind::Bold => UiKind::Bold,
                md_syntax::SpanKind::Italic => UiKind::Italic,
                md_syntax::SpanKind::InlineCode => UiKind::Code,
                md_syntax::SpanKind::FencedCode { .. } => UiKind::Fence,
                md_syntax::SpanKind::Blockquote => UiKind::Quote,
                md_syntax::SpanKind::Link { .. } | md_syntax::SpanKind::Image { .. } => UiKind::Link,
                md_syntax::SpanKind::Task { .. } => UiKind::Task,
                _ => return None,
            };
            Some(UiSpan {
                kind,
                start_char: char_at(span.start_utf8 as usize),
                end_char: char_at(span.end_utf8 as usize),
            })
        })
        .collect()
}

enum Cmd {
    Open(PathBuf),
    Clone { dir: PathBuf, url: String },
    RefreshNotes,
    LoadNote(String),
    Save { path: String, content: String, base: Option<String> },
    NewNote,
    Delete(String),
    Sync,
    GitAction(String),
    Search(String),
    Preview(String),
    Tick,
}

enum UiMsg {
    VaultOpened(String),
    Notes(Vec<String>),
    Opened { path: String, content: String, spans: Vec<UiSpan> },
    Preview { content: String, spans: Vec<UiSpan> },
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
        if let Ok(state) = vault_client::ops::git_state_cmd(session.root_path()) {
            let _ = ui_tx.send(UiMsg::GitLine(format!(
                "{} · {} · {}",
                state.branch,
                state.relation,
                state.remote_url.as_deref().unwrap_or("no remote")
            )));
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
                            let spans = to_ui_spans(&content, md_syntax::parse_spans(&content));
                            let _ = ui_tx.send(UiMsg::Outline(outline));
                            let _ = ui_tx.send(UiMsg::Opened { path, content, spans });
                        }
                        Err(e) => {
                            let _ = ui_tx.send(UiMsg::Failed(e));
                        }
                    }
                }
            }
            Cmd::Preview(content) => {
                let spans = to_ui_spans(&content, md_syntax::parse_spans(&content));
                let _ = ui_tx.send(UiMsg::Preview { content, spans });
            }
            Cmd::Save { path, content, base } => {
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
            Cmd::GitAction(action) => {
                if let Some(s) = &session {
                    match vault_client::ops::git_action(s.root_path(), &action, None) {
                        Ok(state) => {
                            let _ = ui_tx.send(UiMsg::Status(format!(
                                "{action}: {}",
                                state.relation
                            )));
                        }
                        Err(e) => {
                            let _ = ui_tx.send(UiMsg::Failed(e));
                        }
                    }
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
    preview: TextView,
    stack: Stack,
    status: Label,
    git_line: Label,
    title: Label,
    current: Option<String>,
    base: Option<String>,
}

fn tag_for(buffer: &gtk4::TextBuffer, kind: &UiKind) -> TextTag {
    let (name, build): (&str, fn() -> TextTag) = match kind {
        UiKind::Bold => (
            "md-bold",
            || TextTag::builder().font("Sans Bold").build(),
        ),
        UiKind::Italic => (
            "md-italic",
            || TextTag::builder().style(gtk4::pango::Style::Italic).build(),
        ),
        UiKind::Code => (
            "md-code",
            || {
                TextTag::builder()
                    .font("Monospace 11")
                    .foreground("#B3CEEB")
                    .build()
            },
        ),
        UiKind::Fence => (
            "md-fence",
            || {
                TextTag::builder()
                    .font("Monospace 11")
                    .foreground("#838383")
                    .build()
            },
        ),
        UiKind::Quote => (
            "md-quote",
            || {
                TextTag::builder()
                    .style(gtk4::pango::Style::Italic)
                    .foreground("#838383")
                    .build()
            },
        ),
        UiKind::Link => (
            "md-link",
            || {
                TextTag::builder()
                    .foreground("#63B3FF")
                    .underline(gtk4::pango::Underline::Single)
                    .build()
            },
        ),
        UiKind::Task => (
            "md-task",
            || TextTag::builder().foreground("#68BEA8").build(),
        ),
        UiKind::Heading(level) => {
            // Distinct tag names per level via leaked static names per arm.
            match level {
                1 => (
                    "md-h1",
                    || {
                        TextTag::builder()
                            .font("Sans Bold 20")
                            .foreground("#EBEBEB")
                            .build()
                    },
                ),
                2 => (
                    "md-h2",
                    || {
                        TextTag::builder()
                            .font("Sans Bold 17")
                            .foreground("#EBEBEB")
                            .build()
                    },
                ),
                _ => (
                    "md-h3",
                    || {
                        TextTag::builder()
                            .font("Sans Bold 15")
                            .foreground("#EBEBEB")
                            .build()
                    },
                ),
            }
        }
    };
    let table = buffer.tag_table();
    if let Some(existing) = table.lookup(name) {
        return existing;
    }
    let tag = build();
    table.add(&tag);
    tag
}

fn apply_spans(buffer: &gtk4::TextBuffer, spans: &[UiSpan]) {
    for span in spans {
        let mut start = buffer.iter_at_offset(span.start_char as i32);
        let mut end = buffer.iter_at_offset(span.end_char as i32);
        if start.offset() >= end.offset() {
            continue;
        }
        let tag = tag_for(buffer, &span.kind);
        buffer.apply_tag(&tag, &mut start, &mut end);
    }
}

fn set_notes(ui: &Ui, paths: &[String]) {
    while let Some(row) = ui.notes.first_child() {
        ui.notes.remove(&row);
    }
    // Folder-grouped tree: header row per directory, files indented.
    let mut groups: Vec<(String, Vec<&String>)> = Vec::new();
    for path in paths {
        let dir = path.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default();
        match groups.iter_mut().find(|(d, _)| *d == dir) {
            Some((_, files)) => files.push(path),
            None => groups.push((dir, vec![path])),
        }
    }
    groups.sort_by(|a, b| a.0.cmp(&b.0));
    for (dir, files) in &groups {
        if !dir.is_empty() || groups.len() > 1 {
            let header = Label::new(Some(&format!("{dir}/")));
            header.set_xalign(0.0);
            header.add_css_class("md-folder");
            let row = ListBoxRow::new();
            row.set_selectable(false);
            row.set_child(Some(&header));
            ui.notes.append(&row);
        }
        for path in files {
            let label = Label::new(Some(&format!("  {}", path.rsplit('/').next().unwrap_or(path))));
            label.set_xalign(0.0);
            let row = ListBoxRow::new();
            row.set_child(Some(&label));
            row.set_widget_name(path);
            ui.notes.append(&row);
        }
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
        UiMsg::Opened { path, content, spans } => {
            let buffer = ui.editor.buffer();
            buffer.set_text(&content);
            apply_spans(&buffer, &spans);
            let preview = ui.preview.buffer();
            preview.set_text(&content);
            apply_spans(&preview, &spans);
            ui.current = Some(path.clone());
            ui.base = Some(content);
            ui.status.set_text(&format!("Opened {path}"));
        }
        UiMsg::Preview { content, spans } => {
            let preview = ui.preview.buffer();
            preview.set_text(&content);
            apply_spans(&preview, &spans);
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
                        ui.status.set_text(&format!("External changes: {}", paths.join(", ")));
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

fn build_ui(app: &Application) -> Sender<Cmd> {
    // Generated design tokens + app chrome CSS (same look as every platform).
    let css = CssProvider::new();
    let combined = format!(
        "{}\n{}",
        include_str!("../../../packages/design-tokens/generated/tokens-gtk.css"),
        include_str!("app.css")
    );
    css.load_from_data(&combined);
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
    save_btn.add_css_class("primary");
    let sync_btn = Button::with_label("Sync");
    let preview_btn = Button::with_label("Preview");
    header.pack_start(&open_btn);
    header.pack_start(&clone_btn);
    header.pack_start(&new_btn);
    header.pack_end(&preview_btn);
    header.pack_end(&sync_btn);
    header.pack_end(&delete_btn);
    header.pack_end(&save_btn);
    window.set_titlebar(Some(&header));

    let title = Label::new(Some("No vault open"));
    let git_line = Label::new(Some(""));
    git_line.add_css_class("md-muted");
    let status = Label::new(Some("Open a vault folder to begin"));
    status.add_css_class("md-muted");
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
    outline_label.add_css_class("md-muted");
    let push_btn = Button::with_label("Push");
    let take_btn = Button::with_label("Take remote");
    let git_box = gtk4::Box::new(Orientation::Horizontal, 6);
    git_box.append(&push_btn);
    git_box.append(&take_btn);
    let sidebar = gtk4::Box::new(Orientation::Vertical, 6);
    sidebar.add_css_class("sidebar");
    sidebar.append(&search);
    sidebar.append(&clone_url);
    sidebar.append(&notes_scroll);
    sidebar.append(&outline_label);
    sidebar.append(&outline_scroll);
    sidebar.append(&git_box);

    let editor = TextView::new();
    let editor_scroll = ScrolledWindow::new();
    editor_scroll.set_child(Some(&editor));
    let preview = TextView::new();
    preview.set_editable(false);
    let preview_scroll = ScrolledWindow::new();
    preview_scroll.set_child(Some(&preview));
    let stack = Stack::new();
    stack.add_named(&editor_scroll, Some("editor"));
    stack.add_named(&preview_scroll, Some("preview"));
    stack.set_visible_child_name("editor");

    let paned = Paned::new(Orientation::Horizontal);
    paned.set_start_child(Some(&sidebar));
    paned.set_end_child(Some(&stack));

    let main_box = gtk4::Box::new(Orientation::Vertical, 6);
    main_box.append(&title_box);
    main_box.append(&paned);
    window.set_child(Some(&main_box));

    // Worker thread owns the session; GTK thread only renders + drains.
    let (cmd_tx, cmd_rx) = channel::<Cmd>();
    let (ui_tx, ui_rx) = channel::<UiMsg>();
    std::thread::spawn(move || worker_loop(cmd_rx, ui_tx));

    let ui = Rc::new(RefCell::new(Ui {
        notes,
        outline,
        editor,
        preview,
        stack,
        status,
        git_line,
        title,
        current: None,
        base: None,
    }));

    {
        let tx = cmd_tx.clone();
        let window_c = window.clone();
        open_btn.connect_clicked(move |_| {
            let dialog = FileDialog::new();
            dialog.set_title("Open or create vault folder");
            let tx = tx.clone();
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
            let _ = tx.send(Cmd::Save { path, content, base });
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
        push_btn.connect_clicked(move |_| {
            let _ = tx.send(Cmd::GitAction("push".to_string()));
        });
    }
    {
        let tx = cmd_tx.clone();
        take_btn.connect_clicked(move |_| {
            let _ = tx.send(Cmd::GitAction("take-remote".to_string()));
        });
    }
    {
        let ui = ui.clone();
        preview_btn.connect_clicked(move |_| {
            let borrowed = ui.borrow();
            let name = borrowed.stack.visible_child_name().unwrap_or_default();
            borrowed
                .stack
                .set_visible_child_name(if name == "preview" { "editor" } else { "preview" });
        });
    }
    {
        let tx = cmd_tx.clone();
        let notes_widget = ui.borrow().notes.clone();
        notes_widget.connect_row_selected(move |_, row| {
            if let Some(row) = row {
                let path = row.widget_name().to_string();
                if path.ends_with(".md") {
                    let _ = tx.send(Cmd::LoadNote(path));
                }
            }
        });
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
                borrowed.editor.scroll_to_iter(&mut iter, 0.0, true, 0.0, 0.0);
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
    {
        // Live preview: debounce buffer changes into Preview commands.
        let pending = Rc::new(RefCell::new(false));
        let editor_widget = ui.borrow().editor.clone();
        let buffer = editor_widget.buffer();
        let tx = cmd_tx.clone();
        buffer.connect_changed(move |buf| {
            if *pending.borrow() {
                return;
            }
            *pending.borrow_mut() = true;
            let pending = Rc::clone(&pending);
            let tx = tx.clone();
            let buf = buf.clone();
            gtk4::glib::timeout_add_local_once(Duration::from_millis(250), move || {
                *pending.borrow_mut() = false;
                let content = buf
                    .text(&buf.start_iter(), &buf.end_iter(), false)
                    .to_string();
                let _ = tx.send(Cmd::Preview(content));
            });
        });
    }

    // Drain worker messages into widgets (100 ms), tick session every 1 s.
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
    cmd_tx
}

fn main() {
    let app = Application::builder()
        .application_id("com.clickca.md")
        .flags(gtk4::gio::ApplicationFlags::HANDLES_OPEN)
        .build();
    app.connect_activate(|app| {
        build_ui(app);
    });
    // `md /path/to/vault` arrives via the open signal (GApplication file
    // handling), not activate — open the vault in the new window.
    app.connect_open(|app, files, _| {
        let tx = build_ui(app);
        if let Some(file) = files.first()
            && let Some(path) = file.path()
        {
            let _ = tx.send(Cmd::Open(path));
        }
    });
    app.run();
}
