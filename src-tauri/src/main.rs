#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod hook;
mod install;

use commands::{PetRect, StartupInfo};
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
                    eprintln!("Bytelet hooks added to ~/.claude/settings.json (backup saved).")
                }
                Err(e) => eprintln!("Couldn't add hooks: {e}"),
            }
            return;
        }
        Some("uninstall") => {
            match commands::uninstall_hooks() {
                Ok(()) => eprintln!("Bytelet hooks removed."),
                Err(e) => eprintln!("Couldn't remove hooks: {e}"),
            }
            return;
        }
        _ => {}
    }

    let windowed =
        args.iter().any(|a| a == "--windowed") || std::env::var("BYTELET_WINDOWED").is_ok();
    fix_path();

    // Connect to Claude Code on first launch, or when the hooks point at an older copy of the app.
    // A settings.json we can't read or parse is never overwritten; the UI shows the reason instead.
    let hook_error = match commands::hooks_installed() {
        Ok(true) => None,
        Ok(false) => commands::install_hooks().err(),
        Err(e) => Some(e),
    };

    tauri::Builder::default()
        .manage(PetRect(Mutex::new((0.0, 0.0, 0.0, 0.0))))
        .manage(StartupInfo {
            windowed,
            hook_error: Mutex::new(hook_error),
        })
        .invoke_handler(tauri::generate_handler![
            commands::paths,
            commands::read_new_transcript_text,
            commands::ack_offsets,
            commands::read_sessions,
            commands::git_activity,
            commands::run_claude,
            commands::load_state,
            commands::save_state,
            commands::list_pets,
            commands::save_pet,
            commands::set_pet_rect,
            commands::startup_info,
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

            build_tray(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Bytelet");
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
            &item("quit", "Quit Bytelet")?,
        ],
    )?;
    let mut tray = TrayIconBuilder::with_id("bytelet")
        .tooltip("Bytelet")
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
            let _ = win.emit("tray", id.to_string());
        }
    })
    .build(app)?;
    Ok(())
}

/// Apps opened from Finder/Dock get a minimal PATH, so `claude` and `git` wouldn't be found.
/// Take PATH from the user's login shell, plus the usual install locations.
#[cfg(unix)]
fn fix_path() {
    use std::process::{Command, Stdio};
    let mut parts: Vec<String> = std::env::var("PATH")
        .unwrap_or_default()
        .split(':')
        .map(String::from)
        .collect();
    if let Ok(shell) = std::env::var("SHELL") {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let out = Command::new(shell)
                .args(["-lc", "printf %s \"$PATH\""])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output();
            let _ = tx.send(
                out.ok()
                    .map(|o| String::from_utf8_lossy(&o.stdout).into_owned()),
            );
        });
        if let Ok(Some(p)) = rx.recv_timeout(Duration::from_secs(3)) {
            parts.extend(p.split(':').map(String::from));
        }
    }
    let home = commands::home();
    for extra in [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin"] {
        parts.push(home.join(extra).to_string_lossy().into_owned());
    }
    parts.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(String::from));
    let mut seen = std::collections::HashSet::new();
    parts.retain(|p| !p.is_empty() && seen.insert(p.clone()));
    std::env::set_var("PATH", parts.join(":"));
}

#[cfg(not(unix))]
fn fix_path() {}
