#[cfg(target_os = "android")]
mod background_sync;
mod commands;
mod dto;
mod error;
mod opened_files;
mod state;
mod sync;
#[cfg(windows)]
mod tray;
mod vault_move;
#[cfg(windows)]
mod win_shortcut;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // A second launch ("Open with" on a .md while Notium runs) hands its files to this window.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        use tauri::Emitter;
        if opened_files::queue_from_argv(&argv, std::path::Path::new(&cwd)) {
            let _ = app.emit("notium://open-file", ());
        }
        #[cfg(windows)]
        tray::show(app);
        #[cfg(not(windows))]
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));
    #[cfg(windows)]
    let builder = builder
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![tray::MINIMIZED_ARG]),
        ))
        // Closing hides the window in the tray; "Quit" in the tray menu exits.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if let Some(w) = window.app_handle().get_webview_window(window.label()) {
                    api.prevent_close();
                    tray::hide(&w);
                }
            }
        });
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // Created in `setup` instead, with clipboard access (the configuration has no such option).
    #[cfg(windows)]
    for window in &mut context.config_mut().app.windows {
        window.create = false;
    }
    let app = builder
        // Opens http(s) links in the system browser; the webview ignores target="_blank".
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        // Official logging plugin: routes `log::` records to stdout, the app log
        // directory and - on Android - logcat (where `eprintln!` is invisible).
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .setup(|app| {
            if let Ok(dir) = app.path().app_data_dir() {
                sync::init_install_id(&dir);
                state::init_state_base(&dir);
            }
            let app_state = state::AppState::new();
            #[cfg(target_os = "android")]
            background_sync::register_app_vault(app_state.vault.clone());
            app.manage(app_state);
            #[cfg(desktop)]
            if let Ok(cwd) = std::env::current_dir() {
                let argv: Vec<String> = std::env::args().collect();
                opened_files::queue_from_argv(&argv, &cwd);
            }
            #[cfg(windows)]
            win_shortcut::ensure_start_menu_shortcut(app.config().identifier.clone());
            // "Paste" in the note's right-click menu reads the clipboard; without this WebView2
            // asks for permission first.
            #[cfg(windows)]
            for window in &app.config().app.windows {
                tauri::WebviewWindowBuilder::from_config(app, window)?
                    .enable_clipboard_access()
                    .build()?;
            }
            #[cfg(windows)]
            tray::setup(app)?;
            // A click on one of Notium's notifications (task reminder, update notice) brings
            // the window back, also from the tray; the webview then opens what it points to.
            #[cfg(windows)]
            {
                use tauri_plugin_notification::NotificationExt;
                let handle = app.handle().clone();
                let _ = app.notification().on_action(move |performed| {
                    if performed.action_id() == "tap" {
                        tray::show(&handle);
                    }
                });
            }
            #[cfg(desktop)]
            {
                if let Some(window) = app.get_webview_window("main") {
                    if let Some(icon) = app.default_window_icon() {
                        let _ = window.set_icon(icon.clone());
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault_init,
            commands::vault_open,
            commands::vault_create_named,
            commands::vault_rename_current,
            commands::vault_delete_profile,
            commands::vault_list_profiles,
            commands::vault_export_bundle,
            commands::vault_import_bundle,
            commands::vault_get_settings,
            commands::vault_update_settings,
            commands::vault_rebuild_index,
            commands::vault_pick_folder,
            commands::vault_move,
            commands::vault_cloud_provider,
            commands::vault_is_vault,
            commands::vault_create_folder,
            commands::vault_rename_folder,
            commands::vault_delete_folder,
            commands::vault_move_folder_to_vault,
            commands::vault_list_folders,
            commands::vault_import_attachment,
            commands::vault_read_attachment,
            commands::attachment_list,
            commands::attachment_delete,
            commands::attachment_delete_orphans,
            commands::attachments_to_compress,
            commands::attachment_mark_checked,
            commands::attachment_replace,
            commands::note_list,
            commands::note_create,
            commands::note_read,
            commands::note_save,
            commands::proofread_profile_get,
            commands::proofread_profile_change,
            commands::note_set_kind,
            commands::note_rename,
            commands::note_move,
            commands::note_delete,
            commands::trash_list,
            commands::trash_restore,
            commands::trash_delete_item,
            commands::trash_empty,
            commands::note_search_fts,
            commands::note_get_backlinks,
            commands::note_get_outlinks,
            commands::graph_get,
            commands::note_check_link_references,
            commands::note_repair_links,
            commands::note_unlinked_mentions,
            commands::note_suggest_titles,
            commands::get_sync_status,
            commands::sync_now,
            commands::configure_sync_server,
            commands::pause_sync,
            commands::resume_sync,
            commands::autostart_get,
            commands::autostart_set,
            opened_files::take_opened_files,
            opened_files::opened_file_save,
        ])
        .build(context)
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        #[cfg(mobile)]
        {
            // Lifecycle resume-reconcile: on Android there is no inotify/FSEvents
            // watcher, so re-index the vault whenever the app returns to foreground.
            if let tauri::RunEvent::WindowEvent {
                event: tauri::WindowEvent::Resumed,
                ..
            } = event
            {
                commands::reconcile_on_resume(app_handle);
            }
        }
        #[cfg(not(mobile))]
        {
            let _ = (app_handle, event);
        }
    });
}

#[cfg(test)]
mod command_permission_tests {
    /// Every command in `generate_handler!` must also be in the app manifest (build.rs) and
    /// allowed in the main window's capability: otherwise Tauri rejects the call at runtime
    /// ("not allowed"), as happened with "Open with" on Windows.
    #[test]
    fn every_registered_command_is_allowed() {
        let lib = include_str!("lib.rs");
        let build = include_str!("../build.rs");
        let capability = include_str!("../capabilities/default.json");
        let start = lib
            .find("generate_handler![")
            .expect("generate_handler! block");
        let block = &lib[start..start + lib[start..].find(']').expect("end of block")];
        let commands: Vec<&str> = block
            .lines()
            .skip(1)
            .filter_map(|l| l.trim().trim_end_matches(',').rsplit("::").next())
            .filter(|c| !c.is_empty())
            .collect();
        assert!(commands.len() > 10, "parsed too few commands: {commands:?}");
        for c in commands {
            assert!(
                build.contains(&format!("\"{c}\"")),
                "{c} missing from build.rs"
            );
            let perm = format!("\"allow-{}\"", c.replace('_', "-"));
            assert!(
                capability.contains(&perm),
                "{perm} missing from capabilities/default.json"
            );
        }
    }
}
