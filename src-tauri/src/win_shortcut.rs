//! Windows only shows toasts from an app it knows through a Start Menu shortcut carrying the
//! app's AppUserModelID. The installer creates one; the bare exe creates its own here.

use std::path::{Path, PathBuf};
use windows::core::{Interface, HSTRING};
use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

/// Creates `Start Menu\Programs\Notium.lnk` for this exe when none exists. Runs on its own
/// thread; failures are only logged (the app works without notifications).
pub fn ensure_start_menu_shortcut(aumid: String) {
    std::thread::spawn(move || {
        if let Err(e) = create(&aumid) {
            log::warn!("Start Menu shortcut not created: {e}");
        }
    });
}

fn create(aumid: &str) -> Result<(), Box<dyn std::error::Error>> {
    let exe = std::env::current_exe()?;
    let dir = exe.parent().ok_or("exe has no folder")?;
    // Same rule as tauri-plugin-notification: builds under target\ notify as PowerShell.
    if dir.ends_with(Path::new("target").join("debug"))
        || dir.ends_with(Path::new("target").join("release"))
    {
        return Ok(());
    }
    let lnk = PathBuf::from(std::env::var_os("APPDATA").ok_or("APPDATA not set")?)
        .join(r"Microsoft\Windows\Start Menu\Programs\Notium.lnk");
    // shortcut: never replaces an existing Notium.lnk (the installer's, or one for an exe that
    // was later moved); a moved bare exe needs that shortcut deleted to get notifications back.
    if lnk.exists() {
        return Ok(());
    }
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(exe.as_os_str()))?;
        link.SetWorkingDirectory(&HSTRING::from(dir.as_os_str()))?;
        let store: IPropertyStore = link.cast()?;
        store.SetValue(&PKEY_AppUserModel_ID, &PROPVARIANT::from(aumid))?;
        store.Commit()?;
        link.cast::<IPersistFile>()?
            .Save(&HSTRING::from(lnk.as_os_str()), true)?;
    }
    log::info!("Created Start Menu shortcut {}", lnk.display());
    Ok(())
}
