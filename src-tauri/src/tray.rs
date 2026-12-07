//! Windows background mode: closing the window hides it in the tray, where
//! sync keeps running every 30 min. "Start with Windows" launches it hidden.

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::state::AppState;

/// Argument the autostart entry passes: start hidden in the tray.
pub const MINIMIZED_ARG: &str = "--minimized";

pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Notium", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Notium")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    if std::env::args().any(|a| a == MINIMIZED_ARG) {
        if let Some(window) = app.get_webview_window("main") {
            hide(&window);
        }
    }
    Ok(())
}

pub fn hide(window: &WebviewWindow) {
    let _ = window.hide();
    crate::sync::set_window_hidden(true);
}

/// Bring the window back and sync at once (it may have waited up to 30 min).
pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    crate::sync::set_window_hidden(false);
    if let Some(state) = app.try_state::<AppState>() {
        let mgr = state.sync_manager.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mgr) = mgr.as_ref() {
            mgr.trigger_sync();
        }
    }
}
