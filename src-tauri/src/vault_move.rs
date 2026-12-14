//! Move the open vault to another folder (Ajustes › Vault › «Mover vault a…»).
//!
//! The vault is closed by the caller first. On the same volume the folder is
//! renamed; otherwise it is copied, every file is checked against the source by
//! size and BLAKE3, and only then is the original deleted. If anything fails
//! before that point the copy is removed and the original is left untouched.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::error::CommandError;

/// Error details the frontend translates (`vault.move.err.<key>`).
fn move_err(key: &str) -> CommandError {
    CommandError::Io(format!("vault_move:{key}"))
}

/// How the vault reached its new place.
#[derive(Debug, PartialEq, Eq)]
pub enum MoveOutcome {
    /// Same volume: the folder was renamed.
    Renamed,
    /// Copied and verified; `original_removed` is false when some file of the
    /// original could not be deleted (the copy is complete either way).
    Copied {
        files: usize,
        original_removed: bool,
    },
}

fn same_path(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| {
        p.to_string_lossy()
            .trim_end_matches(['/', '\\'])
            .replace('\\', "/")
            .to_lowercase()
    };
    norm(a) == norm(b)
}

fn is_within(child: &Path, parent: &Path) -> bool {
    let c = child.to_string_lossy().replace('\\', "/").to_lowercase();
    let p = parent
        .to_string_lossy()
        .trim_end_matches(['/', '\\'])
        .replace('\\', "/")
        .to_lowercase();
    c.starts_with(&format!("{p}/"))
}

/// Where the vault will live when the user picks `picked`: the folder itself
/// when it is empty or does not exist yet, otherwise a new subfolder named like
/// the vault (`Documentos` → `Documentos\MyNotes`).
pub fn resolve_target(
    current_root: &Path,
    picked: &Path,
    vault_name: &str,
) -> Result<PathBuf, CommandError> {
    if !picked.is_absolute() {
        return Err(move_err("not_absolute"));
    }
    let target = match fs::read_dir(picked) {
        Ok(mut entries) => {
            if entries.next().is_none() {
                picked.to_path_buf()
            } else {
                let sub = picked.join(vault_name);
                if sub.exists() {
                    return Err(move_err("target_exists"));
                }
                sub
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let parent_ok = picked.parent().map(|p| p.is_dir()).unwrap_or(false);
            if !parent_ok {
                return Err(move_err("parent_missing"));
            }
            picked.to_path_buf()
        }
        Err(_) if picked.is_file() => return Err(move_err("not_a_folder")),
        Err(e) => return Err(e.into()),
    };
    if is_notium_vault(picked) {
        return Err(move_err("is_vault"));
    }
    if in_app_private_area(&target) {
        return Err(move_err("app_private_area"));
    }
    if same_path(&target, current_root) {
        return Err(move_err("same_folder"));
    }
    if is_within(&target, current_root) {
        return Err(move_err("inside_vault"));
    }
    if is_within(current_root, &target) {
        return Err(move_err("contains_vault"));
    }
    Ok(target)
}

/// `path` already holds a Notium vault (its notes folder), e.g. one left by an
/// earlier install: it should be opened, not moved into.
pub fn is_notium_vault(path: &Path) -> bool {
    // Either layout: `notes/markdown` (older versions) or `notes`.
    path.join(notium_core::vault::NOTES_DIR).is_dir()
}

/// Android deletes `Android/data`, `Android/obb` and `Android/media` of an app
/// when it is uninstalled: a vault there would go with it.
pub fn in_app_private_area(path: &Path) -> bool {
    let parts: Vec<String> = path
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect();
    parts
        .windows(2)
        .any(|w| w[0] == "android" && matches!(w[1].as_str(), "data" | "obb" | "media"))
}

/// Every file under `root` as (path relative to `root`, size), sorted.
fn list_files(root: &Path) -> io::Result<Vec<(PathBuf, u64)>> {
    let mut out = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let ft = entry.file_type()?;
            let path = entry.path();
            if ft.is_dir() {
                pending.push(path);
            } else if ft.is_file() {
                let rel = path.strip_prefix(root).unwrap_or(&path).to_path_buf();
                out.push((rel, entry.metadata()?.len()));
            }
        }
    }
    out.sort();
    Ok(out)
}

/// Every folder under `root` (relative), so empty folders are kept too.
fn list_dirs(root: &Path) -> io::Result<Vec<PathBuf>> {
    let mut out = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            if entry.file_type()?.is_dir() {
                let path = entry.path();
                out.push(path.strip_prefix(root).unwrap_or(&path).to_path_buf());
                pending.push(path);
            }
        }
    }
    out.sort();
    Ok(out)
}

fn file_hash(path: &Path) -> io::Result<blake3::Hash> {
    let mut hasher = blake3::Hasher::new();
    let mut f = fs::File::open(path)?;
    io::copy(&mut f, &mut hasher)?;
    Ok(hasher.finalize())
}

/// Copy `src` into `dst` (which must not exist or be empty) and check that
/// `dst` holds exactly the same files with the same content.
fn copy_verified(src: &Path, dst: &Path) -> Result<usize, CommandError> {
    let files = list_files(src)?;
    fs::create_dir_all(dst)?;
    for rel in list_dirs(src)? {
        fs::create_dir_all(dst.join(rel))?;
    }
    for (rel, _) in &files {
        let to = dst.join(rel);
        fs::copy(src.join(rel), &to)?;
        // Windows needs write access to flush a file.
        fs::OpenOptions::new().write(true).open(&to)?.sync_all()?;
    }
    let copied = list_files(dst)?;
    if copied != files {
        return Err(move_err("verify_failed"));
    }
    for (rel, _) in &files {
        if file_hash(&src.join(rel))? != file_hash(&dst.join(rel))? {
            return Err(move_err("verify_failed"));
        }
    }
    Ok(files.len())
}

/// Remove what a failed copy left in `dst`: the folder itself when we created
/// it, only its contents when it existed (empty) before.
fn undo_copy(dst: &Path, existed: bool) {
    if existed {
        if let Ok(entries) = fs::read_dir(dst) {
            for e in entries.flatten() {
                let p = e.path();
                let _ = if p.is_dir() {
                    fs::remove_dir_all(&p)
                } else {
                    fs::remove_file(&p)
                };
            }
        }
    } else {
        let _ = fs::remove_dir_all(dst);
    }
}

/// Move the (closed) vault folder `src` to `dst`, as returned by `resolve_target`.
pub fn move_vault_folder(src: &Path, dst: &Path) -> Result<MoveOutcome, CommandError> {
    if !src.is_dir() {
        return Err(move_err("source_missing"));
    }
    let existed = dst.exists();
    // A rename needs the destination to be absent (Windows refuses an existing
    // folder even when empty). Restore the empty folder if the rename fails.
    if existed {
        fs::remove_dir(dst)?;
    }
    if fs::rename(src, dst).is_ok() {
        return Ok(MoveOutcome::Renamed);
    }
    if existed {
        fs::create_dir_all(dst)?;
    }
    match copy_verified(src, dst) {
        Ok(files) => {
            let original_removed = match fs::remove_dir_all(src) {
                Ok(()) => true,
                Err(e) => {
                    log::warn!("vault moved, but the original could not be fully removed: {e}");
                    false
                }
            };
            Ok(MoveOutcome::Copied {
                files,
                original_removed,
            })
        }
        Err(e) => {
            undo_copy(dst, existed);
            Err(e)
        }
    }
}

/// The cloud client that would also sync `path`, if any. Its copy of the
/// vault's `.app/` (open SQLite databases) could be corrupted or forked.
pub fn cloud_provider(path: &Path) -> Option<&'static str> {
    #[cfg(windows)]
    for var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
        if let Some(dir) = std::env::var_os(var) {
            let dir = PathBuf::from(dir);
            if !dir.as_os_str().is_empty() && (same_path(path, &dir) || is_within(path, &dir)) {
                return Some("OneDrive");
            }
        }
    }
    for comp in path.components() {
        let name = comp.as_os_str().to_string_lossy().to_lowercase();
        if name == "onedrive" || name.starts_with("onedrive - ") {
            return Some("OneDrive");
        }
        if name == "dropbox" || name.starts_with("dropbox (") {
            return Some("Dropbox");
        }
        if matches!(
            name.as_str(),
            "google drive" | "googledrive" | "my drive" | "mi unidad"
        ) {
            return Some("Google Drive");
        }
        if name == "icloud drive" || name == "iclouddrive" || name == "mobile documents" {
            return Some("iCloud Drive");
        }
        if name == "pcloud drive" || name == "mega" || name == "megasync" {
            return Some("pCloud/MEGA");
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_vault(root: &Path) {
        fs::create_dir_all(root.join("notes/markdown/Proyectos/Vacía")).unwrap();
        fs::create_dir_all(root.join("attachments")).unwrap();
        fs::create_dir_all(root.join(".app/trash")).unwrap();
        fs::write(root.join("notes/markdown/Hola.md"), "# Hola\n").unwrap();
        fs::write(root.join("notes/markdown/Proyectos/Plan.md"), "plan ñ\n").unwrap();
        fs::write(root.join("attachments/foto.png"), [0u8, 1, 2, 3, 255]).unwrap();
        fs::write(root.join(".app/index.db"), "index").unwrap();
    }

    #[test]
    fn target_is_picked_folder_when_empty_or_new() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("MyNotes");
        make_vault(&vault);
        let empty = tmp.path().join("Vacía");
        fs::create_dir(&empty).unwrap();
        assert_eq!(resolve_target(&vault, &empty, "MyNotes").unwrap(), empty);
        let new = tmp.path().join("Nueva");
        assert_eq!(resolve_target(&vault, &new, "MyNotes").unwrap(), new);
    }

    #[test]
    fn non_empty_folder_gets_a_named_subfolder() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("a").join("MyNotes");
        make_vault(&vault);
        let docs = tmp.path().join("Documentos");
        fs::create_dir_all(&docs).unwrap();
        fs::write(docs.join("otro.txt"), "x").unwrap();
        assert_eq!(
            resolve_target(&vault, &docs, "MyNotes").unwrap(),
            docs.join("MyNotes")
        );
        fs::create_dir(docs.join("MyNotes")).unwrap();
        assert!(resolve_target(&vault, &docs, "MyNotes").is_err());
    }

    #[test]
    fn refuses_same_inside_or_parent_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("MyNotes");
        make_vault(&vault);
        assert!(resolve_target(&vault, &vault, "MyNotes").is_err());
        assert!(resolve_target(&vault, &vault.join("notes/nuevo"), "MyNotes").is_err());
        // The parent is not empty and its "MyNotes" subfolder is the vault itself.
        assert!(resolve_target(&vault, tmp.path(), "MyNotes").is_err());
        assert!(resolve_target(&vault, Path::new("relativa"), "MyNotes").is_err());
    }

    #[test]
    fn rename_moves_everything() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("MyNotes");
        make_vault(&src);
        let before = list_files(&src).unwrap();
        let dst = tmp.path().join("destino");
        fs::create_dir(&dst).unwrap();
        assert_eq!(move_vault_folder(&src, &dst).unwrap(), MoveOutcome::Renamed);
        assert!(!src.exists());
        assert_eq!(list_files(&dst).unwrap(), before);
        assert!(dst.join("notes/markdown/Proyectos/Vacía").is_dir());
    }

    #[test]
    fn copy_verifies_and_removes_original() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("MyNotes");
        make_vault(&src);
        let before = list_files(&src).unwrap();
        let dst = tmp.path().join("copia");
        let files = copy_verified(&src, &dst).unwrap();
        assert_eq!(files, before.len());
        assert_eq!(list_files(&dst).unwrap(), before);
        assert!(dst.join("notes/markdown/Proyectos/Vacía").is_dir());
        assert_eq!(
            fs::read(dst.join("attachments/foto.png")).unwrap(),
            [0u8, 1, 2, 3, 255]
        );
    }

    #[test]
    fn failed_copy_is_undone_and_keeps_original() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("MyNotes");
        make_vault(&src);
        let dst = tmp.path().join("copia");
        // A file where a folder must go makes the copy fail half-way.
        fs::create_dir_all(&dst).unwrap();
        fs::write(dst.join("notes"), "estorbo").unwrap();
        assert!(copy_verified(&src, &dst).is_err());
        undo_copy(&dst, true);
        assert_eq!(fs::read_dir(&dst).unwrap().count(), 0);
        assert!(src.join("notes/markdown/Hola.md").is_file());
    }

    #[test]
    fn refuses_folders_android_deletes_on_uninstall() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("MyNotes");
        make_vault(&vault);
        for p in [
            "/storage/emulated/0/Android/data/dev.notium.app/files/Notas",
            "/storage/emulated/0/Android/media/dev.notium.app",
            "/storage/emulated/0/Android/obb/x",
        ] {
            assert!(in_app_private_area(Path::new(p)), "{p}");
        }
        assert!(!in_app_private_area(Path::new(
            "/storage/emulated/0/Documents/Notium"
        )));
        let inside = tmp.path().join("Android/data/dev.notium.app");
        std::fs::create_dir_all(&inside).unwrap();
        assert!(resolve_target(&vault, &inside, "MyNotes").is_err());
    }

    #[test]
    fn an_existing_vault_is_not_a_move_target() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("MyNotes");
        make_vault(&vault);
        let old = tmp.path().join("Documentos/Notium");
        make_vault(&old);
        assert!(is_notium_vault(&old));
        let err = resolve_target(&vault, &old, "MyNotes").unwrap_err();
        assert!(format!("{err:?}").contains("is_vault"));
    }

    #[test]
    fn detects_cloud_folders() {
        assert_eq!(
            cloud_provider(Path::new("/home/u/OneDrive/Notas")),
            Some("OneDrive")
        );
        assert_eq!(
            cloud_provider(Path::new("/home/u/OneDrive - Empresa/Notas")),
            Some("OneDrive")
        );
        assert_eq!(
            cloud_provider(Path::new("/home/u/Dropbox/Notas")),
            Some("Dropbox")
        );
        assert_eq!(
            cloud_provider(Path::new("/g/Mi unidad/Notas")),
            Some("Google Drive")
        );
        assert_eq!(cloud_provider(Path::new("/home/u/Documentos/Notas")), None);
    }
}
