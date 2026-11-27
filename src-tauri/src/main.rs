#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod hook;
mod install;

use commands::PetRect;
use std::io::Read;
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, WebviewWindow};

const WINDOW_HEIGHT: f64 = 520.0; // tall enough for the stats bubble and dialogs; empty space is click-through

fn main() {
    // CLI mode: used by Claude Code hooks and for install/uninstall. Never starts the UI.
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("hook") => {
            let mut stdin = String::new();
            let _ = std::io::stdin().read_to_string(&mut stdin);
            let _ = hook::run(
                args.get(2).map_or("", String::as_str),
                &stdin,
                &commands::home(),
            );
            return;
        }
        Some("install") => {
            match commands::install_hooks() {
                Ok(()) => {
                    eprintln!("Codepet hooks added to ~/.claude/settings.json (backup saved).")
                }
                Err(e) => eprintln!("Couldn't add hooks: {e}"),
            }
            return;
        }
        Some("uninstall") => {
            match commands::uninstall_hooks() {
                Ok(()) => eprintln!("Codepet hooks removed."),
                Err(e) => eprintln!("Couldn't remove hooks: {e}"),
            }
            return;
        }
        _ => {}
    }

    let windowed =
        args.iter().any(|a| a == "--windowed") || std::env::var("CODEPET_WINDOWED").is_ok();

    tauri::Builder::default()
        .manage(PetRect(Mutex::new((0.0, 0.0, 0.0, 0.0))))
        .invoke_handler(tauri::generate_handler![
            commands::paths,
            commands::read_new_transcript_text,
            commands::ack_offsets,
            commands::read_sessions,
            commands::git_email,
            commands::git_activity,
            commands::run_claude,
            commands::load_state,
            commands::save_state,
            commands::list_pets,
            commands::save_pet,
            commands::set_pet_rect,
            commands::hooks_installed,
            commands::connect_claude_code,
        ])
        .setup(move |app| {
            let win = app.get_webview_window("pet").expect("pet window");
            if windowed {
                // Fallback for desktops without transparent-window support (some Linux setups).
                win.set_decorations(true)?;
                win.set_size(LogicalSize::new(360.0, WINDOW_HEIGHT))?;
                win.set_always_on_top(false)?;
            } else {
                dock_to_bottom(&win);
                start_click_through(win.clone());
            }
            win.show()?;
            let _ = win.emit("windowed", windowed);

            // First launch: connect to Claude Code automatically (a backup of settings.json is kept).
            if !commands::hooks_installed() {
                if let Err(e) = commands::install_hooks() {
                    let _ = win.emit("notice", format!("Couldn't connect to Claude Code: {e}"));
                }
            }

            build_tray(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Codepet");
}

/// Stretch the window across the bottom of the primary screen's work area (above the dock/taskbar).
fn dock_to_bottom(win: &WebviewWindow) {
    let Ok(Some(mon)) = win.primary_monitor() else {
        return;
    };
    let scale = mon.scale_factor();
    let area = mon.work_area();
    let (x, y) = (
        area.position.x as f64 / scale,
        area.position.y as f64 / scale,
    );
    let (w, h) = (
        area.size.width as f64 / scale,
        area.size.height as f64 / scale,
    );
    let _ = win.set_size(LogicalSize::new(w, WINDOW_HEIGHT));
    let _ = win.set_position(LogicalPosition::new(x, y + h - WINDOW_HEIGHT));
}

/// Clicks pass through the window except where the pet is. A transparent window that ignores the
/// mouse can't see the cursor, so we poll the global cursor position instead.
fn start_click_through(win: WebviewWindow) {
    std::thread::spawn(move || {
        let mut ignoring = None;
        loop {
            std::thread::sleep(Duration::from_millis(40));
            let (Ok(cursor), Ok(pos), Ok(scale)) = (
                win.cursor_position(),
                win.outer_position(),
                win.scale_factor(),
            ) else {
                continue;
            };
            let rect = win
                .state::<PetRect>()
                .0
                .lock()
                .map(|r| *r)
                .unwrap_or_default();
            let cx = (cursor.x - pos.x as f64) / scale;
            let cy = (cursor.y - pos.y as f64) / scale;
            let over =
                cx >= rect.0 && cx <= rect.0 + rect.2 && cy >= rect.1 && cy <= rect.1 + rect.3;
            if ignoring != Some(!over) {
                if win.set_ignore_cursor_events(!over).is_ok() {
                    ignoring = Some(!over);
                }
            }
        }
    });
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("stats", "Show stats")?,
            &item("switch", "Switch pet…")?,
            &item("new", "New pet (Claude)…")?,
            &item("import", "Import pet…")?,
            &PredefinedMenuItem::separator(app)?,
            &item("hibernate", "Hibernate / Wake up")?,
            &item("refresh", "Refresh now")?,
            &item("pause", "Hide / Show pet")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "Quit Codepet")?,
        ],
    )?;
    let mut tray = TrayIconBuilder::with_id("codepet")
        .tooltip("Codepet")
        .menu(&menu);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| {
        let id = event.id().as_ref();
        if id == "quit" {
            app.exit(0);
            return;
        }
        if let Some(win) = app.get_webview_window("pet") {
            if id == "pause" {
                let visible = win.is_visible().unwrap_or(true);
                let _ = if visible { win.hide() } else { win.show() };
                return;
            }
            // Dialogs need the mouse even where the pet isn't.
            if matches!(id, "switch" | "new" | "import" | "stats") {
                let _ = win.set_ignore_cursor_events(false);
            }
            let _ = win.emit("tray", id.to_string());
        }
    })
    .build(app)?;
    Ok(())
}
