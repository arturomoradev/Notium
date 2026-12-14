//! Android background sync: `SyncWorker` (WorkManager, Kotlin) calls
//! `runCycle` over JNI to run one sync cycle while the app is closed or hidden.

use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use jni::objects::{JClass, JString};
use jni::sys::jint;
use jni::JNIEnv;

use crate::error::CommandError;
use crate::state;
use crate::sync::{self, SharedVault, SyncCycleResult};

/// The running app's vault, when the worker shares the app's process.
static APP_VAULT: OnceLock<SharedVault> = OnceLock::new();

pub fn register_app_vault(shared: SharedVault) {
    let _ = APP_VAULT.set(shared);
}

/// One sync cycle for the vault the app opens. With the app alive and a vault
/// open, the cycle runs on that same handle; `run_sync_cycle` serializes it with
/// the app's own loop. Otherwise the vault is opened for this cycle only.
fn run(app_data: &Path) -> Result<SyncCycleResult, CommandError> {
    sync::init_install_id(app_data);
    state::init_state_base(app_data);
    if let Some(shared) = APP_VAULT.get() {
        if let Some((root, config)) = sync::snapshot_config(shared) {
            return sync::run_sync_cycle(shared, &root, &config);
        }
    }
    let root = state::vault_dir_in(app_data)?;
    // Folder gone or storage permission withdrawn: nothing to sync until the app
    // has the vault back (it would otherwise look like every note was deleted).
    if state::vault_unreachable(&root) {
        return Ok(SyncCycleResult::default());
    }
    // Never create a vault or a sync config from the background.
    // A vault still in the old layout moves its state out of the folder first,
    // as opening it in the app would.
    state::migrate_legacy_state(&root, &state::state_dir(&root))?;
    if !state::state_dir(&root).join("sync_config.json").is_file() {
        return Ok(SyncCycleResult::default());
    }
    let config = sync::load_sync_config(&root);
    if !config.enabled || config.server_url.trim().is_empty() {
        return Ok(SyncCycleResult::default());
    }
    let shared: SharedVault = Arc::new(Mutex::new(Some(state::open_vault(&root)?)));
    sync::run_sync_cycle(&shared, &root, &config)
}

/// `SyncWorker.runCycle(appDataDir)`: 0 on success, 1 when the cycle failed.
#[no_mangle]
pub extern "system" fn Java_dev_notium_app_SyncWorker_runCycle(
    mut env: JNIEnv,
    _class: JClass,
    app_data: JString,
) -> jint {
    let Ok(dir) = env.get_string(&app_data).map(String::from) else {
        return 1;
    };
    match std::panic::catch_unwind(|| run(Path::new(&dir))) {
        Ok(Ok(_)) => 0,
        Ok(Err(e)) => {
            log::warn!("background sync failed: {e}");
            1
        }
        Err(_) => 1,
    }
}

/// `SyncWorker.setMetered(metered)`: the active network is mobile data.
#[no_mangle]
pub extern "system" fn Java_dev_notium_app_SyncWorker_setMetered(
    _env: JNIEnv,
    _class: JClass,
    metered: jni::sys::jboolean,
) {
    sync::set_metered(metered != 0);
}
