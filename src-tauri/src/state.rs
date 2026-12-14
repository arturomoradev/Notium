use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use tauri::Manager;

use notium_core::index::Index;
use notium_core::sync::SyncDb;
use notium_core::vault::{self, LocalVault};

use crate::error::CommandError;

/// A single open vault: filesystem + derived index + sync journal. The `watcher`
/// field exists only on desktop.
pub struct VaultHandle {
    pub vault: LocalVault,
    pub index: Index,
    pub sync: SyncDb,
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub watcher: Option<notium_core::watcher::VaultWatcher>,
}

/// Application state. The vault is behind a single-writer `Mutex` — every command
/// serializes its access to keep the index/journal consistent.
pub struct AppState {
    pub vault: Arc<Mutex<Option<VaultHandle>>>,
    pub self_writes: Arc<Mutex<HashMap<String, (Instant, String)>>>,
    pub sync_manager: Arc<Mutex<Option<Arc<crate::sync::SyncManager>>>>,
}

impl AppState {
    pub fn new() -> Self {
        AppState {
            vault: Arc::new(Mutex::new(None)),
            self_writes: Arc::new(Mutex::new(HashMap::new())),
            sync_manager: Arc::new(Mutex::new(None)),
        }
    }
}

/// The app's private data folder, set at startup. Vault state lives under it.
static STATE_BASE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Keep every vault's state (index, sync journal, settings, trash) under
/// `app_data`, outside the vault folder. Without this call (unit tests) vaults
/// keep their state in `<root>/.app`.
pub fn init_state_base(app_data: &Path) {
    let _ = STATE_BASE.set(app_data.to_path_buf());
}

/// The state folder of the vault at `root` under `base`: one per vault path,
/// so a copy of the folder elsewhere starts with its own state.
pub fn state_dir_in(base: &Path, root: &Path) -> PathBuf {
    let key = root
        .to_string_lossy()
        .trim_end_matches(['/', '\\'])
        .replace('\\', "/")
        .to_lowercase();
    let hash = notium_core::hash::content_hash(key.as_bytes());
    base.join("vault-state").join(&hash[..16])
}

/// Where the vault at `root` keeps its state.
pub fn state_dir(root: &Path) -> PathBuf {
    match STATE_BASE.get() {
        Some(base) => state_dir_in(base, root),
        None => root.join(vault::APP_DIR),
    }
}

/// The vault at `root`, with its state where `state_dir` says.
pub fn local_vault(root: &Path) -> LocalVault {
    LocalVault::with_state(root, state_dir(root))
}

/// Move a vault's old in-folder state (`<root>/.app`) to `state`, once. If
/// `state` already holds data the old folder is left alone (never deleted).
pub fn migrate_legacy_state(root: &Path, state: &Path) -> Result<(), CommandError> {
    // The app and Android's background sync may open the vault at once.
    static MIGRATING: Mutex<()> = Mutex::new(());
    let _one_at_a_time = MIGRATING.lock().unwrap_or_else(|e| e.into_inner());
    let legacy = root.join(vault::APP_DIR);
    if legacy.as_path() == state || !legacy.is_dir() {
        return Ok(());
    }
    // Only a sync journal makes the new state worth keeping over the old one.
    if state.exists() && !state.join(vault::SYNC_DB).exists() {
        let aside = state.with_extension(format!("old-{}", vault::now_secs()));
        std::fs::rename(state, &aside)?;
        log::warn!("set aside incomplete vault state {}", aside.display());
    }
    let state_has_data = std::fs::read_dir(state)
        .map(|mut d| d.next().is_some())
        .unwrap_or(false);
    if state_has_data {
        log::warn!(
            "vault {} has both {} and {}; keeping the app-storage state",
            root.display(),
            legacy.display(),
            state.display()
        );
        return Ok(());
    }
    if let Some(parent) = state.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if state.exists() {
        std::fs::remove_dir(state)?;
    }
    match crate::vault_move::move_vault_folder(&legacy, state)? {
        crate::vault_move::MoveOutcome::Renamed => {}
        crate::vault_move::MoveOutcome::Copied {
            original_removed, ..
        } => {
            if !original_removed {
                log::warn!("old state folder {} not fully removed", legacy.display());
            }
        }
    }
    log::info!(
        "moved vault state {} -> {}",
        legacy.display(),
        state.display()
    );
    Ok(())
}

/// The vault folder moved or was renamed from `old_root` to `new_root`: take
/// its state along. A stale state folder left at the new place (from a vault
/// that once lived there) is set aside, never deleted.
pub fn move_state_dir(old_root: &Path, new_root: &Path) -> Result<(), CommandError> {
    let (from, to) = (state_dir(old_root), state_dir(new_root));
    if from == to || !from.exists() {
        return Ok(());
    }
    if to.exists() {
        let aside = to.with_extension(format!("old-{}", notium_core::vault::now_secs()));
        std::fs::rename(&to, aside)?;
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    crate::vault_move::move_vault_folder(&from, &to)?;
    Ok(())
}

/// The vault folder `root` is missing or unreadable although this app already
/// has state for it. Opening it then would create an empty vault and the sync
/// would delete every note on the other devices, so it must not be opened.
pub fn vault_unreachable(root: &Path) -> bool {
    let known = state_dir(root).join(vault::INDEX_DB).exists()
        || root.join(vault::APP_DIR).join(vault::INDEX_DB).exists();
    // `notes` exists in both layouts (`notes/markdown` before, `notes` now).
    let readable = std::fs::read_dir(root.join(vault::NOTES_DIR)).is_ok();
    known && !readable
}

/// Open (or initialize) a vault at `root`: create the layout, open the derived
/// index + sync journal, and reconcile the index against files already on disk.
pub fn open_vault(root: &Path) -> Result<VaultHandle, CommandError> {
    let state = state_dir(root);
    migrate_legacy_state(root, &state)?;
    open_vault_with_state(root, &state)
}

/// `open_vault` with an explicit state folder.
pub fn open_vault_with_state(root: &Path, state: &Path) -> Result<VaultHandle, CommandError> {
    let vault = LocalVault::with_state(root, state);
    {
        // Before anything reads the notes: with the old `notes/markdown` layout
        // still on disk the index would see every note as deleted.
        static FLATTENING: Mutex<()> = Mutex::new(());
        let _one = FLATTENING.lock().unwrap_or_else(|e| e.into_inner());
        // Once a vault is known to be flat, a lone user folder named "markdown"
        // must never be taken for the old layout.
        let flat_marker = vault.app_dir().join("flat-notes");
        if !flat_marker.exists() && vault.flatten_legacy_notes()? {
            log::info!(
                "vault {}: notes moved from notes/markdown to notes",
                root.display()
            );
        }
        vault.init()?;
        let _ = std::fs::write(&flat_marker, b"1");
    }
    let mut index = Index::open(&vault.index_db_path())
        .map_err(|e| CommandError::Sql(format!("open_index: {e}")))?;
    index
        .reconcile(&vault)
        .map_err(|e| CommandError::Sql(format!("reconcile: {e}")))?;
    let mut sync = SyncDb::open(&vault.sync_db_path())
        .map_err(|e| CommandError::Sql(format!("open_sync: {e}")))?;
    let now = notium_core::vault::now_ts().parse::<u64>().unwrap_or(0);
    if let Err(e) = sync.maybe_prune(now) {
        log::warn!("sync.db prune failed: {e}");
    }
    Ok(VaultHandle {
        vault,
        index,
        sync,
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        watcher: None,
    })
}

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct VaultRegistry {
    pub active_vault: Option<String>,
    pub recent_vaults: Vec<String>,
    #[serde(default)]
    pub initialized_name: bool,
}

/// Resolve the base application data directory.
pub fn app_base_dir(app: &tauri::AppHandle) -> Result<PathBuf, CommandError> {
    app.path()
        .app_data_dir()
        .map_err(|e| CommandError::Io(e.to_string()))
}

/// Resolve the default vault directory (app-data "MyNotes" on both desktop and mobile).
pub fn default_vault_dir(app: &tauri::AppHandle) -> Result<PathBuf, CommandError> {
    vault_dir_in(&app_base_dir(app)?)
}

/// The vault the app opens from the app data folder `base` (also used without an AppHandle).
pub fn vault_dir_in(base: &Path) -> Result<PathBuf, CommandError> {
    let default_dir = base.join("MyNotes");
    let reg = read_registry(base);
    if let Some(active) = reg.active_vault {
        let p = PathBuf::from(&active);
        if p.exists() || p.parent().map(|pr| pr.exists()).unwrap_or(false) {
            return Ok(p);
        }
    }
    if let Some(first) = reg.recent_vaults.first() {
        let p = PathBuf::from(first);
        if p.exists() {
            return Ok(p);
        }
    }
    Ok(default_dir)
}

pub fn read_registry(base: &Path) -> VaultRegistry {
    let p = base.join("vaults.json");
    if let Ok(s) = std::fs::read_to_string(p) {
        serde_json::from_str(&s).unwrap_or_default()
    } else {
        VaultRegistry::default()
    }
}

pub fn write_registry(base: &Path, reg: &VaultRegistry) -> Result<(), CommandError> {
    std::fs::create_dir_all(base)?;
    let bytes = serde_json::to_vec_pretty(reg).map_err(|e| CommandError::Io(e.to_string()))?;
    notium_core::vault::atomic_write(&base.join("vaults.json"), &bytes)?;
    Ok(())
}

pub fn record_vault_in_registry(
    base: &Path,
    vault_root: &Path,
) -> Result<VaultRegistry, CommandError> {
    let mut reg = read_registry(base);
    let root_str = vault_root.to_string_lossy().to_string();
    reg.active_vault = Some(root_str.clone());
    if !reg.recent_vaults.iter().any(|v| v == &root_str) {
        reg.recent_vaults.insert(0, root_str);
    }
    write_registry(base, &reg)?;
    Ok(reg)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note_count(h: &VaultHandle) -> usize {
        h.index
            .list_notes()
            .unwrap()
            .iter()
            .filter(|n| !n.tombstoned)
            .count()
    }

    #[test]
    fn state_dir_is_stable_per_path_and_ignores_case_and_slashes() {
        let base = Path::new("/data/app");
        let a = state_dir_in(base, Path::new("C:\\Users\\Ana\\Notas"));
        let b = state_dir_in(base, Path::new("c:/users/ana/notas/"));
        let c = state_dir_in(base, Path::new("C:\\Users\\Ana\\Otras"));
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert!(a.starts_with(base.join("vault-state")));
    }

    #[test]
    fn external_state_keeps_the_vault_folder_clean() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Notas");
        let state = tmp.path().join("appdata/vault-state/x");
        let mut h = open_vault_with_state(&root, &state).unwrap();
        let created = crate::commands::create_impl(&mut h, "markdown", Some("Idea"), None).unwrap();
        // (create_impl reads the sync config through the global state base, unset
        // in unit tests, so only the databases and trash are checked here.)
        assert!(!root.join(".app/index.db").exists());
        assert!(!root.join(".app/sync.db").exists());
        assert!(!root.join(".app/trash").exists());
        assert!(state.join("index.db").is_file());
        assert!(state.join("sync.db").is_file());
        // The trash lives in the state folder too, and restores back into the vault.
        let path = created.note.path.clone();
        let trashed = h.vault.delete_to_trash(&path).unwrap();
        assert!(trashed.starts_with(&state));
        assert!(!root.join(&path).exists());
        let id = trashed.file_name().unwrap().to_string_lossy().to_string();
        let (restored, _) = h.vault.restore_from_trash(&id).unwrap();
        assert!(h.vault.abs(&restored).is_file());
        // Flat layout on disk: the note is in `notes/`, not `notes/markdown/`.
        assert!(!root.join("notes/markdown").exists());
    }

    #[test]
    fn a_known_vault_whose_folder_is_gone_is_unreachable() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Notas");
        assert!(!vault_unreachable(&root), "a new folder is fine");
        drop(open_vault(&root).unwrap());
        assert!(!vault_unreachable(&root));
        std::fs::remove_dir_all(root.join(vault::NOTES_DIR)).unwrap();
        assert!(vault_unreachable(&root));
    }

    /// A vault written by an older version (`notes/markdown` on disk, state in
    /// `.app`): opening it moves the notes up into `notes/` without changing
    /// any note id or path the app and the sync see, and journals no delete.
    #[test]
    fn old_layout_vault_is_flattened_without_losing_or_renaming_notes() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("MyNotes");
        let legacy_state = root.join(".app");
        let (ids, paths) = {
            let vault = LocalVault::new(&root);
            vault.init().unwrap();
            let mut index = Index::open(&vault.index_db_path()).unwrap();
            let sync = SyncDb::open(&vault.sync_db_path()).unwrap();
            index.reconcile(&vault).unwrap();
            let mut h = VaultHandle {
                vault,
                index,
                sync,
                #[cfg(not(any(target_os = "android", target_os = "ios")))]
                watcher: None,
            };
            h.vault.create_folder("Proyectos/Vacía").unwrap();
            // A user folder that happens to be called "markdown".
            h.vault.create_folder("markdown").unwrap();
            let a = crate::commands::create_impl(&mut h, "markdown", Some("Idea"), None)
                .unwrap()
                .note;
            let b =
                crate::commands::create_impl(&mut h, "markdown", Some("Plan"), Some("Proyectos"))
                    .unwrap()
                    .note;
            let c =
                crate::commands::create_impl(&mut h, "markdown", Some("Raro"), Some("markdown"))
                    .unwrap()
                    .note;
            assert!(root.join("notes/markdown/Idea.md").is_file());
            (
                vec![a.note_id, b.note_id, c.note_id],
                vec![a.path, b.path, c.path],
            )
        };
        let unpushed_before = SyncDb::open(&legacy_state.join(vault::SYNC_DB))
            .unwrap()
            .get_unpushed_ops()
            .unwrap()
            .len();

        let state = tmp.path().join("appdata/vault-state/abc");
        migrate_legacy_state(&root, &state).unwrap();
        let h = open_vault_with_state(&root, &state).unwrap();

        // On disk: flat, the user's own "markdown" folder kept.
        assert!(root.join("notes/Idea.md").is_file());
        assert!(root.join("notes/Proyectos/Plan.md").is_file());
        assert!(root.join("notes/Proyectos/Vacía").is_dir());
        assert!(root.join("notes/markdown/Raro.md").is_file());
        assert!(!root.join("notes/markdown/Idea.md").exists());
        // In the app: same ids at the same paths, nothing tombstoned or deleted.
        let notes = h.index.list_notes().unwrap();
        for (id, path) in ids.iter().zip(&paths) {
            let rec = notes.iter().find(|n| &n.note_id == id).expect("note kept");
            assert!(!rec.tombstoned, "{path} tombstoned");
            assert_eq!(&rec.path, path);
        }
        let ops = h.sync.get_unpushed_ops().unwrap();
        assert_eq!(
            ops.len(),
            unpushed_before,
            "no new ops from the layout change"
        );
        assert!(ops
            .iter()
            .all(|o| o.kind != notium_core::sync::OpKind::Delete));
        // Opening again changes nothing (the "markdown" user folder stays).
        drop(h);
        let h = open_vault_with_state(&root, &state).unwrap();
        assert!(root.join("notes/markdown/Raro.md").is_file());
        assert_eq!(
            h.index
                .list_notes()
                .unwrap()
                .iter()
                .filter(|n| !n.tombstoned)
                .count(),
            3
        );
    }

    #[test]
    fn a_lone_user_folder_named_markdown_is_never_flattened() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Notas");
        let state = tmp.path().join("appdata/vault-state/x");
        let mut h = open_vault_with_state(&root, &state).unwrap();
        h.vault.create_folder("markdown").unwrap();
        crate::commands::create_impl(&mut h, "markdown", Some("Dentro"), Some("markdown")).unwrap();
        drop(h);
        let h = open_vault_with_state(&root, &state).unwrap();
        assert!(root.join("notes/markdown/Dentro.md").is_file());
        let notes = h.index.list_notes().unwrap();
        assert_eq!(notes[0].path, "notes/markdown/markdown/Dentro.md");
    }

    #[test]
    fn old_in_folder_state_moves_out_once() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("MyNotes");
        let legacy = root.join(".app");
        {
            let mut h = open_vault_with_state(&root, &legacy).unwrap();
            crate::commands::create_impl(&mut h, "markdown", Some("Idea"), None).unwrap();
        }
        let state = tmp.path().join("appdata/vault-state/abc");
        migrate_legacy_state(&root, &state).unwrap();
        assert!(!legacy.exists());
        assert!(state.join("index.db").is_file());
        let h = open_vault_with_state(&root, &state).unwrap();
        assert_eq!(note_count(&h), 1);
        // Nothing left to migrate: a second call changes nothing.
        migrate_legacy_state(&root, &state).unwrap();
        assert!(state.join("sync.db").is_file());
    }

    #[test]
    fn a_stray_new_state_without_journal_does_not_block_migration() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("MyNotes");
        let legacy = root.join(".app");
        drop(open_vault_with_state(&root, &legacy).unwrap());
        let state = tmp.path().join("appdata/vault-state/abc");
        std::fs::create_dir_all(&state).unwrap();
        std::fs::write(state.join("sync_config.json"), "{}").unwrap();
        migrate_legacy_state(&root, &state).unwrap();
        assert!(!legacy.exists());
        assert!(state.join("sync.db").is_file());
    }

    #[test]
    fn old_state_is_never_dropped_when_new_state_exists() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("MyNotes");
        let legacy = root.join(".app");
        drop(open_vault_with_state(&root, &legacy).unwrap());
        let state = tmp.path().join("appdata/vault-state/abc");
        std::fs::create_dir_all(&state).unwrap();
        std::fs::write(state.join("sync.db"), "x").unwrap();
        migrate_legacy_state(&root, &state).unwrap();
        assert!(legacy.join("sync.db").is_file());
    }
}
